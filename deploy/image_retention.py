#!/usr/bin/env python3
"""One-shot VPS maintenance for the comm-pr-auto host. Default: inspect only."""
import argparse
import contextlib
import datetime as dt
import fcntl
import gzip
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tarfile
import tempfile
import urllib.request

STORE = Path("/opt/comm-pr-auto/cd")
ROOT = STORE / "image-retention"
CONFIG = Path("/etc/commpr-cd.json")
SERVICES = ("backend", "frontend")
STAMP = re.compile(r"[0-9]{8}T[0-9]{12}Z")
SHA = re.compile(r"[0-9a-f]{40}")
IMAGE_ID = re.compile(r"sha256:[0-9a-f]{64}")
PATCH = re.compile(r"(ui|fix5)-[0-9a-f]{12}")
ALIAS = re.compile(r"rollback-([0-9]{8}t[0-9]{12}z|(ui|fix5)-[0-9a-f]{12})")
REVISION = "org.opencontainers.image.revision"
WORKFLOW = "https://api.github.com/repos/quochuy06/comm-pr-auto/actions/workflows/build-push.yml"
URLS = [
    "https://top2lowcode.io.vn/health", "https://top2lowcode.io.vn/login",
    "https://www.top2lowcode.io.vn/health", "https://www.top2lowcode.io.vn/login",
    "https://n8n.top2lowcode.io.vn/healthz/readiness", "https://docker.top2lowcode.io.vn/api/status",
]
RESERVE = 3 * 1024**3


class Waiting(RuntimeError):
    """The deploy job has yet to finish public checks."""


def require(ok, reason):
    if not ok:
        raise RuntimeError(reason)


def read(path):
    return json.loads(path.read_bytes())


def write(path, value):
    temp = path.with_suffix(".tmp")
    with temp.open("w") as output:
        json.dump(value, output, indent=2, sort_keys=True)
        output.flush()
        os.fsync(output.fileno())
    os.replace(temp, path)
    sync_dir(path.parent)


def sync_dir(path):
    fd = os.open(path, os.O_RDONLY | os.O_DIRECTORY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def check_run(runs, sha, stamp):
    when = dt.datetime.strptime(stamp, "%Y%m%dT%H%M%S%fZ").replace(tzinfo=dt.timezone.utc)
    matching = [r for r in runs if r["head_sha"] == sha and r["head_branch"] == "main"
                and r["event"] in ("push", "workflow_dispatch")
                and r["path"] == ".github/workflows/build-push.yml"
                and r.get("run_started_at") and dt.datetime.fromisoformat(r["run_started_at"]) <= when
                and (r["status"] != "completed" or dt.datetime.fromisoformat(r["updated_at"]) >= when)]
    if len(matching) == 1 and matching[0]["status"] != "completed":
        raise Waiting("waiting for Actions")
    require(len(matching) == 1 and matching[0]["status"] == "completed"
            and matching[0]["conclusion"] == "success", "no unique successful Actions run yet")
    return matching[0]["id"]


def confirm(release):
    sha = release["commit"]
    req = urllib.request.Request(f"{WORKFLOW}/runs?head_sha={sha}&branch=main&per_page=20",
                                 headers={"Cache-Control": "no-cache"})
    with urllib.request.urlopen(req, timeout=15) as response:
        runs = json.load(response)["workflow_runs"]
    run_id = check_run(runs, sha, release["deployedAt"])
    for url in URLS:
        result = subprocess.check_output([
            "curl", "--silent", "--show-error", "--fail", "--location", "--max-redirs", "4",
            "--proto", "=https", "--max-time", "15", "-o", "/dev/null", "--write-out",
            "%{http_code} %{url_effective}", url], text=True)
        require(result in ("200 " + url, "200 " + url.replace("https://www.", "https://")),
                "unexpected public health result")
    return run_id


def validate(release):
    stamp, sha, old = release["deployedAt"], release["commit"], release["previousImages"]
    require(STAMP.fullmatch(stamp) and SHA.fullmatch(sha) and "manualOverride" not in release,
            "unrecognized release or manual override")
    tags = {s: f"comm-pr-{s}:{sha}" for s in SERVICES}
    folder = STORE / "backups" / stamp
    require(release["images"] == tags and set(old) == set(SERVICES)
            and all(IMAGE_ID.fullmatch(i) for i in old.values())
            and release["backup"] == str(folder) and not folder.is_symlink()
            and read(folder / "images.json") == {"commit": sha, "candidate": tags, "previous": old}
            and (folder / "database.dump").stat().st_size > 0, "inconsistent release backup")


def revision(image):
    return ((image.get("Config") or {}).get("Labels") or {}).get(REVISION)


def candidates(images, protected, used):
    result = {}
    for image in images:
        ident = image["Id"]
        tags = image.get("RepoTags") or []
        if ident in protected or ident in used or not tags or not IMAGE_ID.fullmatch(ident):
            continue
        repo = tags[0].partition(":")[0]
        if repo not in ("comm-pr-backend", "comm-pr-frontend"):
            continue
        if any(d != f"{repo}@{ident}" for d in image.get("RepoDigests") or []):
            continue
        versions = []
        for ref in tags:
            name, _, tag = ref.partition(":")
            if name != repo:
                break
            if (SHA.fullmatch(tag) and tag == revision(image)) or PATCH.fullmatch(tag):
                versions.append(tag)
            elif not ALIAS.fullmatch(tag):
                break
        else:
            if len(versions) == 1:
                result.update(dict.fromkeys(tags, ident))
    return result


def docker(*args):
    return subprocess.check_output(["docker", *args], text=True, timeout=60).strip()


def inventory(release, last):
    """Take a fresh view, including references from containers which have stopped."""
    require(read(STORE / "current.json") == release, "changed deployment")
    pending = set()
    for path in (STORE / "incoming").iterdir():
        sha = path.name.removesuffix(".tar.gz")
        require(path.name.endswith(".tar.gz") and SHA.fullmatch(sha) and sha != release["commit"],
                "upload in progress or incomplete deployment")
        pending.add(sha)  # older failed uploads can remain in incoming
    app = Path(read(CONFIG)["app"])
    project = next(line.split("=", 1)[1] for line in (app / "deploy/runtime/compose.env")
                   .read_text().splitlines() if line.startswith("COMPOSE_PROJECT_NAME="))
    require(re.fullmatch(r"commpr-[0-9a-f]{12}", project), "unexpected Compose project")
    containers = json.loads(docker("container", "inspect", *docker("ps", "-aq", "--no-trunc").split()))
    used = {c["Image"] for c in containers}
    live = {}
    for c in containers:
        labels = c["Config"].get("Labels") or {}
        service = labels.get("com.docker.compose.service")
        if (labels.get("com.docker.compose.project") == project and c["State"]["Running"]
                and service in (*SERVICES, "postgres", "n8n")):
            require(service not in live and c["State"].get("Health", {}).get("Status", "healthy") == "healthy",
                    "ambiguous or unhealthy container")
            live[service] = c
    require(set(live) == {*SERVICES, "postgres", "n8n"}, "missing service")
    for svc, dest, source in (("backend", "/app/backend/storage", app / "backend/storage"),
                              ("n8n", "/home/node/.n8n", app / "deploy/runtime/n8n-data")):
        require(any(m["Destination"] == dest and m["Source"] == str(source) for m in live[svc]["Mounts"]),
                "unexpected backup source")
    ids = set(docker("image", "ls", "-aq", "--no-trunc", "--filter", "reference=comm-pr-backend:*",
                     "--filter", "reference=comm-pr-frontend:*").split())
    images = json.loads(docker("image", "inspect", *sorted(ids)))
    refs = {tag: i for i in images for tag in i.get("RepoTags") or []}
    current = {s: live[s]["Image"] for s in SERVICES}
    previous = release["previousImages"]
    for s in SERVICES:
        tag = release["images"][s]
        rollback = f"comm-pr-{s}:rollback-{release['deployedAt'].lower()}"
        require(refs[tag]["Id"] == current[s] and revision(refs[tag]) == release["commit"]
                and refs[rollback]["Id"] == previous[s], "live or rollback image mismatch")
    # On a retry the receiver may have tagged the same pair twice. Preserve the
    # last distinct, confirmed pair, even across failed intermediate deployments.
    fallback = last.get("current", {})
    if current == fallback:
        fallback = last["rollback"]
    rollback = fallback or previous
    require(set(rollback) == set(SERVICES) and rollback != current and set(rollback.values()) <= ids,
            "cannot prove a distinct rollback pair")
    protected = set(current.values()) | set(rollback.values()) | set(previous.values())
    protected.update(i["Id"] for i in images if revision(i) in pending)
    plan = candidates(images, protected, used)
    # A matching name alone is insufficient. Require an earlier CD record.
    recorded = set()
    for path in (STORE / "backups").glob("*/images.json"):
        if STAMP.fullmatch(path.parent.name) and path.parent.name < release["deployedAt"]:
            history = read(path)
            recorded.update(history["previous"].values())
            recorded.update(history["candidate"].values())
    known = {ident for tag, ident in plan.items() if tag in recorded or ident in recorded}
    return app, current, rollback, {t: i for t, i in plan.items() if i in known}


def file_digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def verify_images(archive, expected):
    """Stream Docker's OCI archive. Never extract image layers on the host."""
    metadata, sizes = {}, {}
    with gzip.open(archive, "rb") as stream:
        with tarfile.open(fileobj=stream, mode="r|", bufsize=1024**2) as entries:
            for entry in entries:
                if entry.isdir():
                    continue
                name = entry.name.removeprefix("./")
                require(entry.isfile() and name not in sizes and not name.startswith("/")
                        and ".." not in Path(name).parts, "unsafe archive member")
                sizes[name] = entry.size
                with entries.extractfile(entry) as src:
                    if entry.size <= 2 * 1024**2:
                        data = src.read()
                        digest = hashlib.sha256(data).hexdigest()
                        if data.startswith((b"{", b"[")):
                            metadata[name] = json.loads(data)
                    else:
                        digest = hashlib.file_digest(src, "sha256").hexdigest()
                if name.startswith("blobs/"):
                    require(name == "blobs/sha256/" + digest, "damaged image blob")
        while stream.read(1024**2):
            pass  # validate the gzip trailer

    def blob(desc):
        path = "blobs/" + desc["digest"].replace(":", "/")
        require(IMAGE_ID.fullmatch(desc["digest"]) and sizes[path] == desc["size"], "missing blob")
        return path

    def tag(value):
        return value.removeprefix("docker.io/library/")

    found = {}
    for target in metadata["index.json"]["manifests"]:
        ref = tag(target["annotations"]["io.containerd.image.name"])
        found[ref] = target["digest"]
        top = metadata[blob(target)]
        platforms = [p for p in top.get("manifests", [target])
                     if p.get("platform", {}).get("os", "linux") == "linux"
                     and p.get("platform", {}).get("architecture", "amd64") == "amd64"]
        require(len(platforms) == 1, "missing or ambiguous linux/amd64 image")
        manifest = metadata[blob(platforms[0])]
        config = blob(manifest["config"])
        layers = [blob(layer) for layer in manifest["layers"]]
        spec = metadata[config]
        require(spec["os"] == "linux" and spec["architecture"] == "amd64" and layers
                and len(layers) == len(spec["rootfs"]["diff_ids"])
                and any(row["Config"] == config and row["Layers"] == layers
                        and ref in map(tag, row["RepoTags"]) for row in metadata["manifest.json"]),
                "incomplete Docker save archive")
    require(found == expected and found, "archived tags or image IDs changed")


def save_images(path, plan):
    with subprocess.Popen(["docker", "image", "save", *sorted(plan)], stdout=subprocess.PIPE) as proc:
        try:
            with path.open("xb") as output:
                with gzip.GzipFile(fileobj=output, mode="wb", compresslevel=1) as gz:
                    while chunk := proc.stdout.read(4 * 1024**2):
                        require(shutil.disk_usage(path.parent).free > RESERVE, "disk reserve reached")
                        gz.write(chunk)
                output.flush()
                os.fsync(output.fileno())
            require(proc.wait() == 0, "docker save failed")
        except BaseException:
            proc.kill()
            raise
    verify_images(path, plan)


def backup(folder, app, release, plan):
    # Import only the separately installed, root-owned host backup runner.
    sys.path.insert(0, "/opt/commpr-backup")
    import backup_runner as runner

    n8n = app / "deploy/runtime/n8n-data"
    media = app / "backend/storage"
    needed = sum(p.stat().st_size for root in (media, n8n) for p in root.rglob("*") if p.is_file())
    require(shutil.disk_usage(folder).free > RESERVE + 2 * needed + 512 * 1024**2,
            "insufficient backup space")
    runner.make_backup(app, n8n, media, folder, "data", runner.utc_stamp(runner.now()))
    runner.verify_bundle(folder / "data")
    config = n8n / "config"
    require(not config.is_symlink() and read(config).get("encryptionKey"), "missing n8n config")
    with (folder / "n8n-config").open("xb") as copy:
        copy.write(config.read_bytes())
        copy.flush()
        os.fsync(copy.fileno())
    require(file_digest(config) == file_digest(folder / "n8n-config"), "n8n config changed")
    save_images(folder / "images.tar.gz", plan)
    receipt = {"release": release, "tags": plan, "sha256": file_digest(folder / "images.tar.gz"),
               "configSha256": file_digest(folder / "n8n-config")}
    write(folder / "receipt.json", receipt)
    print("Verified PostgreSQL, n8n, media and Docker image backup", receipt["sha256"], flush=True)


def prepare(app, release, plan):
    stamp = release["deployedAt"]
    dest = ROOT / stamp
    if dest.exists():
        # A failed/partially completed attempt must never overwrite its archive.
        receipt = read(dest / "receipt.json")
        require(receipt["release"] == release and plan.items() <= receipt["tags"].items()
                and receipt["configSha256"] == file_digest(dest / "n8n-config")
                == file_digest(app / "deploy/runtime/n8n-data/config")
                and file_digest(dest / "images.tar.gz") == receipt["sha256"], "conflicting prior backup")
        verify_images(dest / "images.tar.gz", receipt["tags"])
        sys.path.insert(0, "/opt/commpr-backup")
        import backup_runner as runner
        runner.verify_bundle(dest / "data")
    else:
        with tempfile.TemporaryDirectory(dir=ROOT) as tmp:
            stage = Path(tmp) / "bundle"
            stage.mkdir(mode=0o700)
            backup(stage, app, release, plan)
            stage.rename(dest)
            sync_dir(ROOT)
    return stamp


def rotate(stamp):
    """Only the prior generation referenced by our own completed receipt can expire."""
    require(STAMP.fullmatch(stamp), "invalid prior generation")
    path = ROOT / stamp
    require(not path.is_symlink() and read(path / "receipt.json")["release"]["deployedAt"] == stamp,
            "unknown backup owner")
    files = {"receipt.json", "n8n-config", "images.tar.gz", "data/manifest.json",
             "data/postgres.dump", "data/n8n.tar.gz", "data/media.tar.gz"}
    members = list(path.rglob("*"))
    require(all(not p.is_symlink() for p in members)
            and {str(p.relative_to(path)) for p in members} == files | {"data"},
            "unexpected backup contents")
    for name in sorted(files):
        (path / name).unlink()
    (path / "data").rmdir()
    path.rmdir()


@contextlib.contextmanager
def lock(name):
    with name.open("a") as handle:
        fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
        yield


def retire(plan):
    # Remove rollback aliases first. If interrupted, the revision tag still
    # identifies the image for the next attempt.
    for tag, ident in sorted(plan.items(), key=lambda entry: ":rollback-" not in entry[0]):
        require(docker("image", "inspect", "--format", "{{.Id}}", tag) == ident,
                "tag changed during cleanup")
        require(not docker("ps", "-aq", "--filter", "ancestor=" + ident),
                "image acquired a container reference")
        docker("image", "rm", "--no-prune", tag)
    # Some engines leave an untagged image after the last alias is removed.
    # Recheck only the IDs in the verified archive; never prune other images.
    remaining = set(plan.values()).intersection(docker("image", "ls", "-aq", "--no-trunc").split())
    for ident in sorted(remaining):
        image, = json.loads(docker("image", "inspect", ident))
        repos = {ref.partition(":")[0] for ref, i in plan.items() if i == ident}
        require(image["Id"] == ident and not image.get("RepoTags")
                and all(d in {r + "@" + ident for r in repos} for d in image.get("RepoDigests") or [])
                and not docker("ps", "-aq", "--filter", "ancestor=" + ident),
                "leftover image acquired another reference")
        docker("image", "rm", "--no-prune", ident)


def execute(mode):
    marker = ROOT / "done.json"
    last = read(marker) if marker.is_file() else {}
    release = read(STORE / "current.json")
    if mode == "apply" and last.get("release") == release:
        return
    validate(release)
    require(mode != "initialize" or not last, "already initialized")
    require(mode != "apply" or last, "initialize a verified baseline first")
    if mode == "apply":
        require(release["deployedAt"] > last["release"]["deployedAt"], "replayed release")
    run_id = confirm(release)
    snapshot = inventory(release, last)
    app, current, rollback, plan = snapshot
    print(mode, release["commit"], "Actions", run_id, "healthy", len(URLS),
          "eligible images", len(set(plan.values())), "tags", len(plan), flush=True)
    if mode == "preview":
        return
    old = last.get("backup")
    generation = old
    if plan:
        if mode == "initialize":
            # Exercise the entire backup and verification path without removing any tag.
            with tempfile.TemporaryDirectory(dir=ROOT) as tmp:
                backup(Path(tmp), app, release, plan)
        else:
            generation = prepare(app, release, plan)
        require(confirm(release) == run_id, "deployment confirmation changed")
    # The receiver takes this lock non-blocking. Do not hold it during backup/network I/O.
    with lock(STORE / "deployment.lock"):
        validate(release)
        require(inventory(release, last) == snapshot, "Docker state changed during backup")
        if mode == "apply" and plan:
            retire(plan)
            require(inventory(release, last) == (app, current, rollback, {}), "post-cleanup mismatch")
        write(marker, {"release": release, "current": current, "rollback": rollback,
                       "backup": generation, "run": run_id})
    if old and generation != old:
        rotate(old)
    print("Completed", mode, "removed tags", len(plan) if mode == "apply" else 0)
    if shutil.disk_usage(ROOT).free < 6 * 1024**3:
        print("WARNING: below 6 GiB deployment threshold", file=sys.stderr)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--mode", choices=["preview", "initialize", "apply"], default="preview")
    args = parser.parse_args()
    os.umask(0o077)
    ROOT.mkdir(mode=0o700, exist_ok=True)
    require(not ROOT.is_symlink() and ROOT.stat().st_uid == 0 and not ROOT.stat().st_mode & 0o077,
            "unsafe state directory")
    with lock(ROOT / "worker.lock"):
        try:
            execute(args.mode)
        except Waiting:
            if args.mode != "apply":
                raise
            print("Waiting for Actions to finish. Timer will retry.")


if __name__ == "__main__":
    main()
