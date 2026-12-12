#!/usr/bin/env python3
"""Private, fixed-purpose runner for HUY-OPS01 and HUY-WF07."""

import argparse
import contextlib
import datetime as dt
import fcntl
import hashlib
import hmac
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import re
import sqlite3
import subprocess
import tarfile
import tempfile
import threading
from zoneinfo import ZoneInfo

FILES = ("postgres.dump", "n8n.tar.gz", "media.tar.gz")
N8N_LOCAL_SECRETS = {"config"}
N8N_DATABASE_FILES = {"database.sqlite", "database.sqlite-wal", "database.sqlite-shm", "database.sqlite-journal"}
SLOT = re.compile(r"[0-9]{4}-[0-9]{2}-[0-9]{2}")
TIMEZONE = ZoneInfo("Asia/Ho_Chi_Minh")


def now():
    return dt.datetime.now(dt.timezone.utc)


def utc_stamp(value):
    return value.isoformat(timespec="seconds")


class BackupError(Exception):
    """A fixed error code safe to include in an execution receipt."""


def postgres_dump(app):
    if app is None:
        # Use PostgreSQL's standard settings in the operator's environment.
        return ["pg_dump", "--format=custom", "--no-password"]
    deploy = app / "deploy"
    return ["docker", "compose", "--project-directory", str(deploy),
            "--env-file", str(deploy / "runtime/compose.env"),
            "-f", str(deploy / "compose.vps.yml"), "exec", "-T", "postgres",
            "pg_dump", "--format=custom", "--no-password", "-U", "commpr", "-d", "comm_pr_db"]


def run_pg(command, output=None):
    subprocess.run(command, stdout=output or subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                   timeout=3600, check=True)


def check_sqlite(db):
    if list(db.execute("PRAGMA integrity_check")) != [("ok",)]:
        raise BackupError("N8N_INTEGRITY")
    for table in ("workflow_entity", "credentials_entity"):
        db.execute(f"SELECT 1 FROM {table} LIMIT 1").fetchone()


def snapshot_n8n(source, stage):
    n8n = source / "database.sqlite"
    snapshot = stage / "database.sqlite"
    with (contextlib.closing(sqlite3.connect(n8n.as_uri() + "?mode=ro", uri=True)) as live,
          contextlib.closing(sqlite3.connect(snapshot)) as copy):
        # SQLite's online backup includes committed WAL transactions.
        def check_deadline(status, remaining, total):
            if now() >= deadline:
                raise BackupError("N8N_TIMEOUT")

        deadline = now() + dt.timedelta(hours=1)
        live.backup(copy, pages=256, progress=check_deadline)
        check_sqlite(copy)
    with tarfile.open(stage / "n8n.tar.gz", "w:gz", compresslevel=3) as archive:
        archive.add(snapshot, arcname="database.sqlite")
        for path in sorted(source.iterdir()):
            if (path.name not in N8N_DATABASE_FILES | N8N_LOCAL_SECRETS
                    and not path.name.startswith(".workflow-release-")):
                archive.add(path, arcname=path.name, filter=regular_archive_entry)
    snapshot.unlink()


def regular_archive_entry(entry):
    if not (entry.isdir() or entry.isfile()):
        raise BackupError("UNSUPPORTED_ARCHIVE_ENTRY")
    return entry


def artifact_details(folder, name):
    path = folder / name
    with path.open("rb") as stream:
        sha256 = hashlib.file_digest(stream, "sha256").hexdigest()
    size = path.stat().st_size
    if size <= 0:
        raise BackupError("EMPTY_ARTIFACT")
    return {"name": name, "bytes": size, "sha256": sha256}


def check_archive(path, required=()):
    with tarfile.open(path, "r:gz") as archive:
        seen = set()
        for entry in archive:
            regular_archive_entry(entry)
            name = Path(entry.name)
            if name.is_absolute() or ".." in name.parts or entry.name in seen:
                raise BackupError("INVALID_ARCHIVE")
            seen.add(entry.name)
            if entry.isfile():
                with archive.extractfile(entry) as stream:
                    while stream.read(1024 * 1024):
                        pass
        if not set(required) <= seen:
            raise BackupError("MISSING_ARCHIVE_ENTRY")


def verify_artifacts(folder):
    run_pg(["pg_restore", "--list", str(folder / "postgres.dump")])
    check_archive(folder / "n8n.tar.gz", ("database.sqlite",))
    check_archive(folder / "media.tar.gz", ("storage",))
    return [artifact_details(folder, name) for name in FILES]


def verify_bundle(folder):
    manifest = json.loads((folder / "manifest.json").read_text())
    if (manifest.get("version") != 1 or manifest.get("status") != "VERIFIED"
            or manifest.get("artifacts") != verify_artifacts(folder)):
        raise BackupError("MANIFEST_MISMATCH")
    return manifest


def make_backup(app, n8n, media, root, slot, started):
    if not n8n.is_dir() or not media.is_dir():
        raise BackupError("SOURCE_MISSING")
    final = root / slot
    with tempfile.TemporaryDirectory(prefix=".staging-", dir=root) as temporary:
        stage = Path(temporary) / "bundle"
        stage.mkdir(mode=0o700)
        try:
            with (stage / "postgres.dump").open("wb") as dump:
                run_pg(postgres_dump(app), output=dump)
        except (OSError, subprocess.SubprocessError) as exc:
            raise BackupError("POSTGRES_DUMP") from exc
        try:
            snapshot_n8n(n8n, stage)
        except (OSError, sqlite3.Error, tarfile.TarError) as exc:
            raise BackupError("N8N_SNAPSHOT") from exc
        try:
            with tarfile.open(stage / "media.tar.gz", "w:gz", compresslevel=3) as archive:
                archive.add(media, arcname="storage", filter=regular_archive_entry)
        except (OSError, tarfile.TarError) as exc:
            raise BackupError("MEDIA_SNAPSHOT") from exc
        manifest = {"version": 1, "runId": slot, "status": "VERIFIED", "startedAt": started,
                    "artifacts": verify_artifacts(stage), "finishedAt": utc_stamp(now())}
        (stage / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n")
        for path in stage.iterdir():
            with path.open("rb") as stream:
                os.fsync(stream.fileno())
        sync_directory(stage)
        stage.rename(final)
        sync_directory(root)


def sync_directory(path):
    fd = os.open(path, os.O_RDONLY | os.O_DIRECTORY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


class Runner:
    def __init__(self, app, n8n, media, root):
        self.app, self.n8n, self.media, self.root = app, n8n, media, root
        self.guard = threading.Lock()
        self.worker = None
        self.worker_slot = None

    def failure(self, slot, code):
        receipt = {"runId": slot, "status": "FAILED", "code": code, "finishedAt": utc_stamp(now())}
        temp = self.root / f".{slot}.failure.tmp"
        # The service journal is an independent alert when the caller has stopped polling.
        print(json.dumps(receipt), flush=True)
        temp.write_text(json.dumps(receipt) + "\n")
        temp.replace(self.root / f".{slot}.failed.json")
        return receipt

    def status(self, slot):
        with self.guard:
            return self._status(slot)

    def _status(self, slot):
        folder = self.root / slot
        failure = self.root / f".{slot}.failed.json"
        pending = self.root / f".{slot}.running"
        if folder.is_dir():
            return json.loads((folder / "manifest.json").read_text())
        if failure.is_file():
            return json.loads(failure.read_text())
        if pending.is_file():
            if slot == self.worker_slot and self.worker and self.worker.is_alive():
                return {"runId": slot, "status": "RUNNING"}
            return self.failure(slot, "INTERRUPTED")
        return {"runId": slot, "status": "UNKNOWN"}

    def start(self):
        started = now()
        slot = started.astimezone(TIMEZONE).date().isoformat()
        with self.guard:
            status = self._status(slot)
            if status["status"] != "UNKNOWN":
                return status
            if self.worker and self.worker.is_alive():
                return self.failure(slot, "PREVIOUS_BACKUP_RUNNING")
            (self.root / f".{slot}.running").touch(exist_ok=False)
            self.worker_slot = slot
            self.worker = threading.Thread(target=self.run, args=(slot, utc_stamp(started)))
            self.worker.start()
            return {"runId": slot, "status": "RUNNING"}

    def run(self, slot, started):
        pending = self.root / f".{slot}.running"
        try:
            make_backup(self.app, self.n8n, self.media, self.root, slot, started)
        except Exception as exc:
            code = str(exc) if isinstance(exc, BackupError) else "BACKUP_IO_OR_VALIDATION"
            try:
                self.failure(slot, code)
            except OSError:
                # Preserve the marker so a later poll still sees an interrupted backup.
                return
        pending.unlink(missing_ok=True)


def serve(args, runner):
    token_info = args.token_file.stat()
    if token_info.st_uid != os.geteuid() or token_info.st_mode & 0o077:
        raise ValueError("Token file must be owned by the runner and private (0600)")
    token = args.token_file.read_bytes().rstrip(b"\r\n")
    if len(token) < 32 or any(byte < 33 or byte > 126 for byte in token):
        raise ValueError("Expected a private ASCII token of at least 32 characters")

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *_):
            pass

        def reply(self, status, body):
            data = json.dumps(body).encode()
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def dispatch(self):
            provided = self.headers.get_all("x-comm-token") or []
            if len(provided) != 1 or not hmac.compare_digest(provided[0].encode(), token):
                return self.reply(401, {"code": "UNAUTHORIZED"})
            if self.headers.get("Transfer-Encoding") or self.headers.get("Content-Length") not in (None, "0"):
                return self.reply(400, {"code": "BODY_NOT_ALLOWED"})
            if self.command == "POST" and self.path == "/backup":
                return self.reply(200, runner.start())
            slot = self.path.removeprefix("/backup/")
            if self.command == "GET" and SLOT.fullmatch(slot) and self.path == f"/backup/{slot}":
                status = runner.status(slot)
                return self.reply(404 if status["status"] == "UNKNOWN" else 200, status)
            return self.reply(404, {"code": "NOT_FOUND"})

        def handle_request(self):
            try:
                self.dispatch()
            except OSError:
                self.reply(503, {"code": "RUNNER_UNAVAILABLE"})

        do_GET = handle_request
        do_POST = handle_request

    with ThreadingHTTPServer((args.bind, args.port), Handler) as server:
        server.serve_forever()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    modes = parser.add_subparsers(dest="mode", required=True)
    service = modes.add_parser("serve")
    service.add_argument("--app", type=Path, help="VPS checkout with the existing Compose PostgreSQL service")
    service.add_argument("--n8n", type=Path, required=True)
    service.add_argument("--media", type=Path, required=True)
    service.add_argument("--root", type=Path, required=True)
    service.add_argument("--token-file", type=Path, required=True)
    service.add_argument("--bind", default="127.0.0.1")
    service.add_argument("--port", default=8766, type=int)
    verify = modes.add_parser("verify")
    verify.add_argument("folder", type=Path)
    args = parser.parse_args()
    if args.mode == "verify":
        try:
            verify_bundle(args.folder)
        except (BackupError, OSError, ValueError, tarfile.TarError, subprocess.SubprocessError):
            parser.exit(1, "Backup verification failed\n")
        print("Backup manifest and all three archives verified")
        return

    os.umask(0o077)
    n8n, media, root = (path.resolve() for path in (args.n8n, args.media, args.root))
    if any(root == path or root.is_relative_to(path) or path.is_relative_to(root) for path in (n8n, media)):
        parser.error("Backup root and sources must be in separate directories")
    root.mkdir(mode=0o700, parents=True, exist_ok=True)
    if root.stat().st_uid != os.geteuid() or root.stat().st_mode & 0o077:
        parser.error("Backup root must be owned by the runner and private (0700)")
    app = args.app.resolve() if args.app else None
    with (root / ".runner.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        serve(args, Runner(app, n8n, media, root))


if __name__ == "__main__":
    main()
