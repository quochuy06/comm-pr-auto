#!/usr/bin/python3
"""Host half of the VPS disk alarm and verified backup transfer."""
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
import shutil
import stat
import subprocess
import sys
import syslog
import tarfile
import time
from zoneinfo import ZoneInfo

CD = Path("/opt/comm-pr-auto/cd")
DAILY = Path("/root/.local/commpr-backups/archives")
STATE = Path("/var/lib/commpr-storage")
LOW = 8 * 1024**3
SLOT = re.compile(r"[0-9]{4}-[0-9]{2}-[0-9]{2}")
STAMP = re.compile(r"[0-9]{8}T[0-9]{12}Z")
PAYLOAD = {"postgres.dump", "n8n.tar.gz", "media.tar.gz"}
DAILY_FILES = PAYLOAD | {"manifest.json"}
KEEP_DAILY, KEEP_CD = 7, 5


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


def status():
    free = shutil.disk_usage(CD).free
    return {"state": "LOW" if free < LOW else "OK", "free": free}


def health():
    path = STATE / "disk.json"
    old = read(path) if path.exists() else {}
    now, info = int(time.time()), status()
    notified = old.get("notified", 0)
    low = info["state"] == "LOW"
    changed = (old.get("state") == "LOW") != low
    if changed or (low and now - notified >= 86400):
        syslog.openlog("commpr-storage")
        syslog.syslog(syslog.LOG_WARNING if low else syslog.LOG_NOTICE,
                      f"VPS disk {info['state']}: {info['free']/1024**3:.2f} GiB free (limit 8 GiB)")
        notified = now
    atomic(path, dict(info, checked=now, notified=notified))
    print(info["state"], info["free"])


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


def docker(*args):
    return subprocess.check_output(["docker", *args], timeout=30, text=True).strip()


def protected_releases():
    """Protect both receipts even when a non-main release is currently serving."""
    current = read(CD / "current.json")
    done = read(CD / "image-retention/done.json")
    require(not current.get("manualOverride") and not any((CD / "incoming").iterdir()),
            "release not settled")
    require(STAMP.fullmatch(current["deployedAt"]), "invalid CD timestamp")
    latest = CD / "backups" / current["deployedAt"]
    require(not latest.is_symlink() and str(latest) == current["backup"], "missing CD backup")
    stamp(latest / "database.dump")
    metadata = read(latest / "images.json")
    require(metadata["commit"] == current["commit"] and metadata["candidate"] == current["images"]
            and metadata["previous"] == current["previousImages"], "release metadata mismatch")
    ids = set(done["current"].values()) | set(done["rollback"].values())
    label = "org.opencontainers.image.revision"
    for service in ("backend", "frontend"):
        tag = current["images"][service]
        rollback = f"comm-pr-{service}:rollback-{current['deployedAt'].lower()}"
        live, old = json.loads(docker("image", "inspect", tag, rollback))
        require(live["Config"]["Labels"][label] == current["commit"]
                and old["Id"] == current["previousImages"][service], "release or rollback mismatch")
        ids.update((live["Id"], old["Id"]))
    images = json.loads(docker("image", "inspect", *sorted(ids)))
    require({item["Id"] for item in images} == ids, "missing protected image")
    revisions = {item["Config"]["Labels"][label] for item in images}
    revisions.update((current["commit"], done["release"]["commit"]))
    return current, done["release"], revisions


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


def cd_candidates():
    current, prior, revisions = protected_releases()
    base = CD / "backups"
    require(not base.is_symlink(), "unexpected CD directory")
    releases = {}
    for folder in sorted(base.iterdir()):
        if not STAMP.fullmatch(folder.name) or folder.is_symlink() or not folder.is_dir():
            continue
        if not (folder / "database.dump").exists() or not (folder / "images.json").exists():
            continue
        stamp(folder / "database.dump")
        stamp(folder / "images.json")
        data = read(folder / "images.json")
        if (not re.fullmatch("[a-f0-9]{40}", data.get("commit", ""))
                or set(data.get("candidate", {})) != {"backend", "frontend"}):
            continue
        if (folder / "n8n.sqlite").exists():
            stamp(folder / "n8n.sqlite")
        releases[folder] = data["commit"]
    keep = {current["deployedAt"], prior["deployedAt"]}
    keep.update(d.name for d in list(releases)[-KEEP_CD:])
    latest_sqlite = next((d for d in reversed(releases) if (d / "n8n.sqlite").exists()), None)
    if latest_sqlite:
        keep.add(latest_sqlite.name)
    result = {}
    for folder, revision in releases.items():
        if folder.name in keep or revision in revisions or folder.name >= current["deployedAt"]:
            continue
        if any((folder / ("n8n.sqlite" + s)).exists() for s in ("-wal", "-shm", "-journal")):
            continue
        names = {"database.dump", "images.json"}
        if (folder / "n8n.sqlite").is_file():
            names.add("n8n.sqlite")
        result["cd/" + folder.name] = names
    return result


def candidates(stamps=None):
    return cd_candidates() | daily_candidates(stamps)


def folder(key):
    kind, name = key.split("/")
    require((kind == "daily" and SLOT.fullmatch(name)) or (kind == "cd" and STAMP.fullmatch(name)),
            "invalid backup key")
    root = DAILY if kind == "daily" else CD / "backups"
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
            else:
                # CD needs the images.json history. Never transfer or remove secrets.
                for name in ("n8n.sqlite", "database.dump"):
                    if name in files:
                        (path / name).unlink()
                        removed += files[name][0]
    print(json.dumps({"archived": len(plan), "bytes": removed}))


def inventory():
    return (
        sorted(docker("image", "ls", "-a", "--no-trunc", "--format",
                      "{{.ID}} {{.Repository}}:{{.Tag}}").splitlines()),
        sorted(docker("ps", "-a", "--no-trunc", "--format", "{{.ID}} {{.Image}}").splitlines()),
        sorted(docker("volume", "ls", "-q").splitlines()),
    )


def cache(apply, backup):
    """Manual only. The health and offsite timers never invoke this command."""
    print(docker("builder", "du"))
    if not apply:
        return
    require(backup is not None and backup.is_dir(), "pass a verified backup directory")
    env = dict(os.environ, PATH="/opt/commpr-backup/bin:/usr/sbin:/usr/bin:/sbin:/bin")
    subprocess.run(["/usr/bin/python3", "-IB", "/opt/commpr-backup/backup_runner.py",
                    "verify", str(backup)], check=True, env=env, timeout=3600)
    with locked(CD / "image-retention/worker.lock"), locked(CD / "deployment.lock"):
        protected_releases()
        processes = subprocess.check_output(["ps", "-eo", "args="], text=True)
        require(not re.search(r"^(?:\S*/)?docker (?:build|buildx build)\b", processes, re.M),
                "local build in progress")
        before = inventory()
        subprocess.run(["docker", "builder", "prune", "--all", "--force", "--filter", "until=1h"],
                       check=True, timeout=300)
        require(inventory() == before, "Docker inventory changed during cache maintenance")
        print("Images, containers and volumes unchanged")


def main():
    os.umask(0o077)
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="action", required=True)
    for name in ("health", "status", "plan", "fetch", "commit"):
        commands.add_parser(name)
    manual = commands.add_parser("cache")
    manual.add_argument("--apply", action="store_true")
    manual.add_argument("--backup", type=Path)
    args = parser.parse_args()
    if args.action == "status":
        print(json.dumps(status()))
    elif args.action == "health":
        health()
    elif args.action == "cache":
        cache(args.apply, args.backup)
    else:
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
