#!/usr/bin/python3
"""Host half of the VPS verified backup transfer."""
import argparse
import contextlib
from datetime import date, datetime
import fcntl
import gzip
import hashlib
import json
import os
from pathlib import Path
import re
import stat
import sys
import tarfile
from zoneinfo import ZoneInfo

CD = Path("/opt/comm-pr-auto/cd")
DAILY = Path("/root/.local/commpr-backups/archives")
STATE = Path("/var/lib/commpr-storage")
SLOT = re.compile(r"[0-9]{4}-[0-9]{2}-[0-9]{2}")
PAYLOAD = {"postgres.dump", "n8n.tar.gz", "media.tar.gz"}
DAILY_FILES = PAYLOAD | {"manifest.json"}
KEEP_DAILY = 7


def require(test, message):
    if not test:
        raise RuntimeError(message)


def read(path):
    return json.loads(path.read_bytes())


def atomic(path, value):
    tmp = path.with_suffix(".tmp")
    with tmp.open("w") as out:
        json.dump(value, out, sort_keys=True)
        out.flush()
        os.fsync(out.fileno())
    os.replace(tmp, path)


@contextlib.contextmanager
def locked(path):
    with path.open("a") as handle:
        fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
        yield


def stamp(path):
    info = path.lstat()
    require(stat.S_ISREG(info.st_mode) and info.st_nlink == 1 and info.st_size > 0,
            "expected a nonempty regular file")
    return info.st_dev, info.st_ino, info.st_size, info.st_ctime_ns


def signature(path, stamps):
    # Remember identity before hashing and check it again under the deployment lock.
    before = stamp(path)
    with path.open("rb") as stream:
        digest = hashlib.file_digest(stream, "sha256").hexdigest()
    require(before == stamp(path), "backup changed while hashing")
    stamps[path] = before
    return [before[2], digest]


def daily_candidates(stamps):
    require(not DAILY.is_symlink() and not any(DAILY.glob(".*.running")), "daily backup in progress")
    today = datetime.now(ZoneInfo("Asia/Ho_Chi_Minh")).date()
    dates = []
    for day in sorted(DAILY.iterdir()):
        if not SLOT.fullmatch(day.name) or day.is_symlink() or not day.is_dir():
            continue
        if date.fromisoformat(day.name) > today or {p.name for p in day.iterdir()} != DAILY_FILES:
            continue
        stamp(day / "manifest.json")
        manifest = read(day / "manifest.json")
        if (manifest.get("status") != "VERIFIED" or manifest.get("runId") != day.name
                or manifest.get("version") != 1):
            continue
        artifacts = manifest["artifacts"]
        require(len(artifacts) == len(PAYLOAD) and {i["name"] for i in artifacts} == PAYLOAD,
                "unexpected manifest entries")
        for item in artifacts:
            path = day / item["name"]
            require(stamp(path)[2] == item["bytes"], "incorrect daily file size")
        dates.append(day)
    # Only count fully verified backups towards the minimum. Do the expensive
    # reads outside deployment.lock and recheck the file stamps before deleting.
    if stamps is not None and len(dates) > KEEP_DAILY:
        for day in dates[-KEEP_DAILY:]:
            signature(day / "manifest.json", stamps)
            for item in read(day / "manifest.json")["artifacts"]:
                require(signature(day / item["name"], stamps)[1] == item["sha256"],
                        "protected daily archive damaged")
    return {"daily/" + d.name: DAILY_FILES for d in dates[:-KEEP_DAILY]
            if (today - date.fromisoformat(d.name)).days >= KEEP_DAILY}


def candidates(stamps=None):
    return daily_candidates(stamps)


def folder(key):
    kind, name = key.split("/")
    require(kind == "daily" and SLOT.fullmatch(name), "invalid backup key")
    root = DAILY
    path = root / name
    require(not root.is_symlink() and not path.is_symlink() and path.is_dir(), "unsafe backup directory")
    return path


def snapshot():
    stamps, result = {}, {}
    for key, names in candidates(stamps).items():
        path = folder(key)
        files = {name: signature(path / name, stamps) for name in sorted(names)}
        if key.startswith("daily/"):
            for item in read(path / "manifest.json")["artifacts"]:
                require(files[item["name"]] == [item["bytes"], item["sha256"]], "manifest mismatch")
        result[key] = files
    return result, stamps


def stream(items):
    with (gzip.GzipFile(fileobj=sys.stdout.buffer, mode="wb", compresslevel=1) as gz,
          tarfile.open(fileobj=gz, mode="w|", bufsize=1024**2) as output):
        for key, files in sorted(items.items()):
            for name in sorted(files):
                path = folder(key) / name
                require(stamp(path)[2] == files[name][0], "changed file")
                output.add(path, arcname=key + "/" + name, recursive=False)


def rotate(receipt):
    plan, stamps = snapshot()
    require(plan and receipt == plan, "backup copy does not match eligible files")
    with locked(CD / "image-retention/worker.lock"), locked(CD / "deployment.lock"):
        require({k: set(v) for k, v in plan.items()} == candidates(), "eligibility changed")
        for path, previous in stamps.items():
            require(previous == stamp(path), "modified backup")
        atomic(STATE / "last-transfer.json", plan)
        removed = 0
        for key, files in sorted(plan.items()):
            path = folder(key)
            if key.startswith("daily/"):
                require(set(files) == DAILY_FILES and {p.name for p in path.iterdir()} == DAILY_FILES,
                        "unknown daily files")
                stage = path.with_name(".archived-" + path.name)
                require(not stage.exists(), "review interrupted rotation")
                path.rename(stage)
                for name in sorted(DAILY_FILES):
                    (stage / name).unlink()
                    removed += files[name][0]
                stage.rmdir()
    print(json.dumps({"archived": len(plan), "bytes": removed}))


def main():
    os.umask(0o077)
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="action", required=True)
    for name in ("plan", "fetch", "commit"):
        commands.add_parser(name)
    args = parser.parse_args()
    with locked(STATE / "transfer.lock"):
        if args.action == "plan":
            print(json.dumps(snapshot()[0], sort_keys=True))
            return
        receipt = json.loads(sys.stdin.buffer.read(4 * 1024**2))
        if args.action == "fetch":
            plan, _ = snapshot()
            require(receipt == plan, "changed plan")
            stream(plan)
        else:
            rotate(receipt)


if __name__ == "__main__":
    main()
