#!/usr/bin/python3
"""Desktop backup client. A verified local copy is required before rotation."""
import argparse
import contextlib
from datetime import datetime
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import sqlite3
import subprocess
import sys
import tarfile
import tempfile
import time
from zoneinfo import ZoneInfo

ROOT = Path(os.environ.get("COMMPR_LOCAL_ROOT", Path.home() / ".local/share/commpr"))
ARCHIVE = ROOT / "backups/vps-offsite"
FILES = {"daily": {"manifest.json", "postgres.dump", "media.tar.gz", "n8n.tar.gz"},
         "cd": {"database.dump", "images.json", "n8n.sqlite"}}


def check(condition, message):
    if not condition:
        raise RuntimeError(message)


def ssh(action):
    check(action in ("status", "plan", "fetch", "commit"), "unsupported action")
    server = os.environ.get("COMMPR_VPS_SSH", "")
    check(re.fullmatch(r"(?:[a-zA-Z0-9_][\w.-]*@)?[a-zA-Z0-9][a-zA-Z0-9.-]*", server),
          "configure COMMPR_VPS_SSH with an SSH alias or user@hostname")
    return ["/usr/bin/ssh", "-T", "-i", str(ROOT / "vps-access/id_ed25519"),
            "-o", "IdentitiesOnly=yes", "-o", "BatchMode=yes", "-o", "StrictHostKeyChecking=yes",
            "-o", "ConnectTimeout=12", "-o", "ServerAliveInterval=20", "-o", "ServerAliveCountMax=4",
            "-o", "ClearAllForwardings=yes", "-o", "ForwardAgent=no", server,
            "/usr/bin/python3 -IB /usr/local/sbin/commpr-storage", action]


def remote(action, data=None):
    payload = b"" if data is None else json.dumps(data).encode()
    return json.loads(subprocess.check_output(ssh(action), input=payload, timeout=150))


def save_json(path, data):
    tmp = path.with_suffix(".tmp")
    with tmp.open("w") as out:
        json.dump(data, out, sort_keys=True, indent=2)
        out.flush()
        os.fsync(out.fileno())
    os.replace(tmp, path)


def sync(path):
    fd = os.open(path, os.O_RDONLY | os.O_DIRECTORY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def check_plan(data):
    for key, files in data.items():
        check(re.fullmatch(r"daily/[0-9]{4}-[0-9]{2}-[0-9]{2}|cd/[0-9]{8}T[0-9]{12}Z", key),
              "invalid backup key")
        kind = key.split("/")[0]
        check(set(files) == FILES[kind] or (kind == "cd" and set(files) == {"images.json", "database.dump"}),
              "unexpected files")
        for size, sha in files.values():
            check(type(size) is int and size > 0 and re.fullmatch("[0-9a-f]{64}", sha), "bad size or SHA-256")


def signatures(root, plan):
    matched = {}
    for key, record in plan.items():
        folder = root / key
        check(folder.is_dir() and not folder.is_symlink() and not folder.parent.is_symlink(), "missing archive")
        matched[key] = {}
        for name in record:
            path = folder / name
            check(path.is_file() and not path.is_symlink(), "unsafe file")
            with path.open("rb") as stream:
                matched[key][name] = [path.stat().st_size, hashlib.file_digest(stream, "sha256").hexdigest()]
        check(matched[key] == record, "offsite checksum error")
    return matched


def db_integrity(path):
    with contextlib.closing(sqlite3.connect(path.as_uri() + "?immutable=1&mode=ro", uri=True)) as db:
        check(db.execute("PRAGMA integrity_check").fetchall() == [("ok",)], "SQLite integrity check failed")
        for table in ("workflow_entity", "credentials_entity"):
            db.execute(f"SELECT 1 FROM {table} LIMIT 1").fetchall()


def verify(path, kind):
    pg = path / ("postgres.dump" if kind == "daily" else "database.dump")
    subprocess.run(["/usr/bin/pg_restore", "--no-owner", "--no-acl", "--file=/dev/null", str(pg)],
                   check=True, timeout=180, stdout=subprocess.DEVNULL)
    if kind == "cd":
        if (path / "n8n.sqlite").exists():
            db_integrity(path / "n8n.sqlite")
        return
    for filename, required in (("media.tar.gz", "storage"), ("n8n.tar.gz", "database.sqlite")):
        with tarfile.open(path / filename, "r:gz") as archive:
            seen = set()
            for entry in archive:
                check((entry.isfile() or entry.isdir()) and not entry.name.startswith("/")
                      and ".." not in Path(entry.name).parts and entry.name not in seen, "bad archive entry")
                seen.add(entry.name)
                if entry.name == required:
                    check(entry.isdir() if required == "storage" else entry.isfile(), "wrong entry type")
                if not entry.isfile():
                    continue
                with archive.extractfile(entry) as stream:
                    if entry.name == required:
                        with tempfile.TemporaryDirectory(dir=ARCHIVE) as tmp:
                            snapshot = Path(tmp) / "snapshot.sqlite"
                            with snapshot.open("wb") as out:
                                shutil.copyfileobj(stream, out)
                            db_integrity(snapshot)
                    else:
                        while stream.read(1024**2):
                            pass
            check(required in seen, "missing archive member")


def receive(source, stage, plan):
    expected = {key + "/" + name: size for key, files in plan.items() for name, (size, _) in files.items()}
    with tarfile.open(fileobj=source, mode="r|gz", bufsize=1024**2) as stream:
        for member in stream:
            check(member.isfile() and member.name in expected and expected.pop(member.name) == member.size,
                  "unexpected archive member")
            target = stage / member.name
            target.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
            with stream.extractfile(member) as src, target.open("xb") as out:
                shutil.copyfileobj(src, out)
                out.flush()
                os.fsync(out.fileno())
    check(not expected, "incomplete backup transfer")
    while source.read(1024**2):
        pass


def download(plan):
    total = sum(size for files in plan.values() for size, _ in files.values())
    check(shutil.disk_usage(ARCHIVE).free > total + 3 * 1024**3, "insufficient space on local backup disk")
    with tempfile.TemporaryDirectory(dir=ARCHIVE) as tmp:
        stage = Path(tmp)
        with subprocess.Popen(ssh("fetch"), stdin=subprocess.PIPE, stdout=subprocess.PIPE) as proc:
            try:
                proc.stdin.write(json.dumps(plan).encode())
                proc.stdin.close()
                receive(proc.stdout, stage, plan)
                check(proc.wait(timeout=45) == 0, "interrupted transfer")
            except BaseException:
                proc.kill()
                raise
        signatures(stage, plan)
        for key in sorted(plan):
            verify(stage / key, key.split("/")[0])
            target = ARCHIVE / key
            target.parent.mkdir(mode=0o700, exist_ok=True)
            check(not target.parent.is_symlink(), "unsafe destination")
            if not target.exists():
                sync(stage / key)
                os.rename(stage / key, target)
                sync(target.parent)
    sync(ARCHIVE)


def notification(info):
    now = int(time.time())
    path = ARCHIVE / "notice.json"
    old = json.loads(path.read_text()) if path.exists() else {}
    state = info["state"]
    if state == "LOW" and (old.get("state") != "LOW" or now - old.get("notified", 0) >= 86400):
        message = f"VPS còn {info['free']/1024**3:.2f} GiB trống, dưới ngưỡng 8 GiB. Kiểm tra trước khi deploy."
        print(message)
        result = subprocess.run(["/usr/bin/notify-send", "-u", "critical", "Cảnh báo dung lượng comm-pr-auto",
                                 message], timeout=12)
        if result.returncode:
            return
        old["notified"] = now
    if old.get("state") != state or old.get("notified") == now:
        save_json(path, dict(state=state, notified=old.get("notified", 0)))


def run(mode):
    if mode == "scheduled":
        info = remote("status")
        try:
            notification(info)
        except (OSError, subprocess.TimeoutExpired) as exc:
            print(f"Desktop notification unavailable: {exc}", file=sys.stderr)
        now = datetime.now(ZoneInfo("Asia/Ho_Chi_Minh"))
        if 2 <= now.hour < 7:
            return  # Daily backup window
        last = ARCHIVE / "successful"
        if last.exists() and time.time() - last.stat().st_mtime < 6 * 3600:
            return
    plan = remote("plan")
    check_plan(plan)
    print("Eligible dated backups:", {k: sum(v.startswith(k + "/") for v in plan) for k in FILES}, flush=True)
    if plan:
        if not all((ARCHIVE / k).is_dir() for k in plan):
            download(plan)
        receipt = signatures(ARCHIVE, plan)
        for key in plan:
            verify(ARCHIVE / key, key.split("/")[0])
        history = ARCHIVE / "receipts"
        history.mkdir(mode=0o700, exist_ok=True)
        check(not history.is_symlink(), "unsafe receipt directory")
        save_json(history / time.strftime("%Y%m%dT%H%M%SZ.json", time.gmtime()), receipt)
        sync(history)
        sync(ARCHIVE)
        if mode == "copy":
            return
        result = remote("commit", receipt)
        check(result["archived"] == len(plan), "incomplete rotation")
        print("Server rotation:", result)
    if mode != "copy":
        (ARCHIVE / "successful").touch()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("mode", choices=("copy", "rotate", "scheduled"))
    mode = parser.parse_args().mode
    os.umask(0o077)
    check(ROOT.is_absolute(), "use an absolute COMMPR_LOCAL_ROOT")
    ARCHIVE.mkdir(mode=0o700, parents=True, exist_ok=True)
    check(not ARCHIVE.is_symlink() and ARCHIVE.stat().st_uid == os.getuid()
          and ARCHIVE.stat().st_mode & 0o077 == 0, "unsafe archive directory")
    with (ARCHIVE / "pull.lock").open("a") as handle:
        fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
        run(mode)


if __name__ == "__main__":
    main()
