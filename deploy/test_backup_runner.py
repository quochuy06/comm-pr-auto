"""Run with a disposable PostgreSQL installation on PATH. All state is temporary."""
import contextlib
import hashlib
import http.client
import json
import os
from pathlib import Path
import secrets
import socket
import sqlite3
import subprocess
import sys
import tarfile
import tempfile
import time
import unittest

SCRIPT = Path(__file__).with_name("backup_runner.py").resolve()


def run(*args, env=None):
    return subprocess.run(args, env=env, text=True, stdout=subprocess.PIPE, check=True, timeout=45).stdout


@contextlib.contextmanager
def postgres(folder):
    folder.mkdir()
    data = folder / "data"
    shares = os.environ.get("BACKUP_TEST_PG_SHARE")
    init = ["initdb", "-D", data, "--auth=trust", "--no-locale", "--encoding=UTF8", "--no-sync"]
    if shares:
        init += ["-L", shares]
    # Use a unique Unix socket and disable TCP listening on both clusters.
    run(*init)
    run("pg_ctl", "-D", data, "-l", folder / "postgres.log", "-o",
        f"-c listen_addresses='' -c unix_socket_directories={folder}", "-w", "start")
    try:
        env = {key: value for key, value in os.environ.items() if not key.startswith("PG")}
        env.update(PGHOST=str(folder), PGPORT="5432", PGDATABASE="postgres")
        yield env
    finally:
        run("pg_ctl", "-D", data, "-m", "immediate", "-w", "stop")


@contextlib.contextmanager
def runner(folder, database, n8n, media, root):
    token = secrets.token_hex(32)
    token_file = folder / "runner.token"
    token_file.write_text(token)
    token_file.chmod(0o600)
    with socket.socket() as endpoint:
        endpoint.bind(("127.0.0.1", 0))
        port = endpoint.getsockname()[1]
    process = subprocess.Popen([sys.executable, SCRIPT, "serve", "--n8n", n8n, "--media", media,
                                "--root", root, "--token-file", token_file, "--port", str(port)], env=database)

    def request(method, path, body=None, authenticated=True):
        conn = http.client.HTTPConnection("127.0.0.1", port, timeout=3)
        try:
            conn.request(method, path, body, {"x-comm-token": token} if authenticated else {})
            response = conn.getresponse()
            return response.status, json.loads(response.read())
        finally:
            conn.close()

    try:
        for _ in range(100):
            try:
                request("GET", "/ready", authenticated=False)
                break
            except OSError:
                if process.poll() is not None:
                    raise RuntimeError("Backup runner exited")
                time.sleep(0.05)
        else:
            raise RuntimeError("Backup runner did not listen")
        yield request
    finally:
        process.terminate()
        process.wait(timeout=10)


def finish(request, receipt):
    for _ in range(200):
        status, receipt = request("GET", "/backup/" + receipt["runId"])
        if status != 200:
            raise AssertionError(f"Unexpected backup status HTTP {status}")
        if receipt["status"] != "RUNNING":
            return receipt
        time.sleep(0.1)
    raise AssertionError("Backup never completed")


def extract(archive, target):
    target.mkdir()
    with tarfile.open(archive, "r:gz") as stream:
        stream.extractall(target, filter="data")


class BackupRestoreTest(unittest.TestCase):
    def test_backup_and_restore_into_new_destinations(self):
        with tempfile.TemporaryDirectory(prefix="commpr-backup-test-") as scratch:
            root = Path(scratch)
            n8n, media, backups = (root / name for name in ("n8n", "media", "backups"))
            n8n.mkdir()
            (media / "nested").mkdir(parents=True)
            media_file = media / "nested" / "cà phê.mp4"
            media_file.write_bytes(bytes(range(256)) * 128)
            (n8n / "config").write_text('{"encryptionKey":"test-fixture"}')
            n8n_db = n8n / "database.sqlite"
            with (postgres(root / "source") as source, postgres(root / "restore") as destination,
                  contextlib.closing(sqlite3.connect(n8n_db)) as sqlite):
                sqlite.execute("PRAGMA journal_mode=WAL")
                sqlite.execute("CREATE TABLE workflow_entity (id TEXT, name TEXT)")
                sqlite.execute("CREATE TABLE credentials_entity (id TEXT, data TEXT)")
                sqlite.execute("INSERT INTO workflow_entity VALUES ('test-workflow', 'backup fixture')")
                sqlite.execute("INSERT INTO credentials_entity VALUES ('test-credential', 'encrypted-fixture')")
                sqlite.commit()
                self.assertTrue((n8n / "database.sqlite-wal").is_file())
                run("psql", "-v", "ON_ERROR_STOP=1", "-c",
                    "CREATE TABLE backup_fixture (id int PRIMARY KEY, label text); "
                    "INSERT INTO backup_fixture VALUES (7, 'nguyên bản')", env=source)

                with runner(root, source, n8n, media, backups) as request:
                    self.assertEqual(request("POST", "/backup", authenticated=False)[0], 401)
                    self.assertEqual(request("POST", "/backup", '{"command":"irrelevant"}')[0], 400)
                    self.assertEqual(request("GET", "/backup/../postgres.dump")[0], 404)
                    code, first = request("POST", "/backup")
                    self.assertEqual(code, 200)
                    self.assertEqual(request("POST", "/backup")[1]["runId"], first["runId"])
                    receipt = finish(request, first)
                    self.assertEqual(receipt["status"], "VERIFIED", receipt)
                    self.assertEqual(request("POST", "/backup")[1], receipt)
                    self.assertEqual(len(list(backups.glob("*/manifest.json"))), 1)

                bundle = backups / receipt["runId"]
                self.assertEqual(json.loads((bundle / "manifest.json").read_text()), receipt)
                self.assertEqual(len(receipt["artifacts"]), 3)
                for artifact in receipt["artifacts"]:
                    path = bundle / artifact["name"]
                    self.assertEqual(path.stat().st_mode & 0o777, 0o600)
                    self.assertEqual(path.stat().st_size, artifact["bytes"])
                    self.assertEqual(hashlib.sha256(path.read_bytes()).hexdigest(), artifact["sha256"])
                run(sys.executable, SCRIPT, "verify", bundle)

                self.assertEqual(run("psql", "-Atc", "SELECT to_regclass('backup_fixture')", env=destination).strip(), "")
                run("pg_restore", "--exit-on-error", "--single-transaction", "--no-owner", "--no-acl",
                    "--dbname=postgres", bundle / "postgres.dump", env=destination)
                self.assertEqual(run("psql", "-Atc", "SELECT id, label FROM backup_fixture", env=destination).strip(),
                                 "7|nguyên bản")
                self.assertEqual(run("psql", "-Atc", "SELECT count(*) FROM backup_fixture", env=source).strip(), "1")

                restored_n8n, restored_media = root / "restored-n8n", root / "restored-media"
                extract(bundle / "n8n.tar.gz", restored_n8n)
                extract(bundle / "media.tar.gz", restored_media)
                self.assertFalse((restored_n8n / "database.sqlite-wal").exists())
                with contextlib.closing(sqlite3.connect(restored_n8n / "database.sqlite")) as sqlite_restore:
                    self.assertEqual(sqlite_restore.execute("PRAGMA integrity_check").fetchone(), ("ok",))
                    self.assertEqual(sqlite_restore.execute("SELECT * FROM workflow_entity").fetchall(),
                                     [("test-workflow", "backup fixture")])
                    self.assertEqual(sqlite_restore.execute("SELECT * FROM credentials_entity").fetchall(),
                                     [("test-credential", "encrypted-fixture")])
                self.assertFalse((restored_n8n / "config").exists())
                self.assertEqual((restored_media / "storage/nested/cà phê.mp4").read_bytes(), media_file.read_bytes())
                with (bundle / "media.tar.gz").open("ab") as corrupt:
                    corrupt.write(b"trailing corruption")
                corrupted = subprocess.run([sys.executable, SCRIPT, "verify", bundle], capture_output=True, timeout=10)
                self.assertEqual(corrupted.returncode, 1)

                with runner(root, source, n8n, root / "missing-media", root / "failed") as request:
                    failure = finish(request, request("POST", "/backup")[1])
                    self.assertEqual((failure["status"], failure["code"]), ("FAILED", "SOURCE_MISSING"))
                    self.assertEqual(request("POST", "/backup")[1], failure)
                    self.assertFalse(list((root / "failed").glob("*/manifest.json")))


if __name__ == "__main__":
    unittest.main()
