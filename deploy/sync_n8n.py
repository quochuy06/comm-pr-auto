"""Synchronize Git-managed workflows using the installed n8n image and live project."""
import contextlib
import fcntl
import json
import os
from pathlib import Path
import re
import shutil
import sqlite3
import time
import urllib.request


def hooks(nodes):
    return {(node["parameters"]["httpMethod"], node["parameters"]["path"])
            for node in nodes if node["type"] == "n8n-nodes-base.webhook"}


def desired_workflows(bundle, existing, credentials, model):
    by_id = {row["id"]: row for row in existing}
    by_hook = {key: row["id"] for row in existing if not row["isArchived"]
               for key in hooks(json.loads(row["nodes"]))}
    seen_ids, seen_hooks, changed, expected_hooks = set(), set(), [], set()
    for workflow in bundle:
        keys = hooks(workflow["nodes"])
        matching = {by_hook[key] for key in keys if key in by_hook}
        workflow_id = workflow["id"]
        if matching and matching != {workflow_id}:
            # The original Content workflow was created in the n8n UI.
            if workflow_id != "commPRContent01" or keys != {("POST", "generate-post")} or len(matching) != 1 or workflow_id in by_id:
                raise RuntimeError("Workflow webhook belongs to a different workflow ID")
            workflow_id = matching.pop()
        if not re.fullmatch(r"[A-Za-z0-9_-]{1,128}", workflow_id) or workflow_id in seen_ids or keys & seen_hooks:
            raise RuntimeError("Invalid or duplicate workflow identity")
        seen_ids.add(workflow_id)
        seen_hooks.update(keys)
        expected_hooks.update((workflow_id, method, path) for method, path in keys)
        previous = by_id.get(workflow_id)
        if previous and previous["isArchived"]:
            raise RuntimeError("Workflow collides with an archived ID")
        workflow["id"] = workflow_id
        workflow["active"] = False
        if previous:
            workflow["settings"] = {**json.loads(previous["settings"] or "{}"), **workflow.get("settings", {})}
        for node in workflow["nodes"]:
            if any(ref["id"] not in credentials for ref in node.get("credentials", {}).values()):
                raise RuntimeError("n8n workflow requires a missing production credential")
            params = node.get("parameters", {})
            url = params.get("url", "")
            if url.startswith("http://172.17.0.1:5000/"):
                params["url"] = url.replace("http://172.17.0.1:5000", "http://backend:5000", 1)
            if model and url.startswith("https://generativelanguage.googleapis.com/v1beta/models/"):
                params["url"] = "https://generativelanguage.googleapis.com/v1beta/models/" + model + ":generateContent"
        if not previous or not previous["active"] or previous["activeVersionId"] != previous["versionId"] or previous["name"] != workflow["name"] or any(
            json.loads(previous[key] or "{}") != workflow.get(key, {}) for key in ("nodes", "connections", "settings")
        ):
            changed.append(workflow)
    if not seen_ids:
        raise RuntimeError("Empty n8n deployment bundle")
    return changed, seen_ids, expected_hooks


def verify(db_path, ids, expected_hooks):
    for _ in range(45):
        try:
            with urllib.request.urlopen("http://127.0.0.1:5678/healthz/readiness", timeout=3) as response:
                ready = response.status == 200
            with contextlib.closing(sqlite3.connect(f"file:{db_path}?mode=ro", uri=True)) as db:
                active = {row[0] for row in db.execute("SELECT id FROM workflow_entity WHERE active=1 AND activeVersionId=versionId AND isArchived=0")}
                registered = set(db.execute("SELECT workflowId,method,webhookPath FROM webhook_entity"))
            if ready and ids <= active and expected_hooks <= registered:
                return
        except (OSError, sqlite3.Error):
            pass
        time.sleep(2)
    raise RuntimeError("n8n readiness or workflow registration failed")


def sync(app, workflow_path, backup, compose, run):
    with Path("/run/lock/commpr-n8n-workflows.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        return sync_locked(app, workflow_path, backup, compose, run)


def sync_locked(app, workflow_path, backup, compose, run):
    container = compose(app, "--profile", "automation", "ps", "-q", "n8n").decode().strip()
    if not container:
        raise RuntimeError("Running n8n container is required")
    info = json.loads(run(["docker", "inspect", container]))[0]
    volume = app / "deploy/runtime/n8n-data"
    if not any(m["Destination"] == "/home/node/.n8n" and Path(m["Source"]) == volume for m in info["Mounts"]):
        raise RuntimeError("Unexpected n8n data mount")
    db_path = volume / "database.sqlite"
    connect = lambda: sqlite3.connect(f"file:{db_path}?mode=ro", uri=True)
    with contextlib.closing(connect()) as db:
        db.row_factory = sqlite3.Row
        existing = db.execute("SELECT id,name,nodes,connections,settings,active,isArchived,versionId,activeVersionId FROM workflow_entity").fetchall()
        credentials = {row[0] for row in db.execute("SELECT id FROM credentials_entity")}
        projects = {row[0] for row in db.execute("SELECT id FROM project WHERE type='personal'")}
    if len(projects) != 1:
        raise RuntimeError("Expected one n8n personal project")
    model = next((line.split("=", 1)[1].strip() for line in (app / "deploy/runtime/backend.env").read_text().splitlines() if line.startswith("GEMINI_MODEL=")), "")
    if not model:
        models = set()
        for row in existing:
            if row["isArchived"]:
                continue
            nodes = json.loads(row["nodes"])
            if ("POST", "generate-post") not in hooks(nodes):
                continue
            for node in nodes:
                match = re.fullmatch(r"https://generativelanguage.googleapis.com/v1beta/models/([^/:]+):generateContent",
                                     node.get("parameters", {}).get("url", ""))
                if match:
                    models.add(match.group(1))
        if len(models) > 1:
            raise RuntimeError("Cannot determine current n8n Gemini model")
        model = next(iter(models), "")
    if model and not re.fullmatch(r"[A-Za-z0-9.-]+", model):
        raise RuntimeError("Invalid configured Gemini model")
    changed, ids, expected_hooks = desired_workflows(json.loads(workflow_path.read_text()), existing, credentials, model)
    if not changed:
        verify(db_path, ids, expected_hooks)
        print(f"n8n verified {len(ids)} workflows, no changes")
        return
    for _ in range(24):
        with contextlib.closing(connect()) as db:
            busy = db.execute("SELECT count(*) FROM execution_entity WHERE status IN ('running','new','waiting')").fetchone()[0]
        if not busy:
            break
        time.sleep(5)
    else:
        raise RuntimeError("n8n executions are still active")
    env_file = backup / "n8n.cli.env"
    env = info["Config"]["Env"]
    if any("\n" in entry or "\r" in entry for entry in env):
        raise RuntimeError("Unsupported multiline n8n container environment")
    env_file.write_text("\n".join(env) + "\n")
    stage = volume / (".workflow-release-" + backup.name + ".json")
    snapshot = backup / "n8n.sqlite"
    cli_name = "commpr-n8n-release-" + backup.name.lower()
    cli = ["docker", "run", "--rm", "--name", cli_name, "--volumes-from", container,
           "--env-file", str(env_file), "--entrypoint", "n8n", info["Image"]]
    stopped = False
    import_started = False
    try:
        run(["docker", "stop", "--time", "45", container], timeout=60)
        stopped = True
        with contextlib.closing(connect()) as db, contextlib.closing(sqlite3.connect(snapshot)) as target:
            db.backup(target)
            if target.execute("PRAGMA integrity_check").fetchone()[0] != "ok":
                raise RuntimeError("n8n backup integrity check failed")
        owner = db_path.stat()
        stage.write_text(json.dumps(changed, ensure_ascii=False))
        os.chown(stage, owner.st_uid, owner.st_gid)
        import_started = True
        run([*cli, "import:workflow", "--input=/home/node/.n8n/" + stage.name, "--projectId=" + projects.pop()], timeout=90)
        for workflow in changed:
            run([*cli, "publish:workflow", "--id=" + workflow["id"]], timeout=90)
        run(["docker", "start", container], timeout=30)
        stopped = False
    except BaseException:
        if stopped:
            with contextlib.suppress(RuntimeError):
                run(["docker", "rm", "-f", cli_name], timeout=30)
            if import_started:
                for suffix in ("-wal", "-shm"):
                    sidecar = Path(str(db_path) + suffix)
                    if sidecar.exists():
                        sidecar.rename(backup / sidecar.name)
                shutil.copyfile(snapshot, db_path)
            run(["docker", "start", container], timeout=30)
        raise
    finally:
        stage.unlink(missing_ok=True)
        env_file.unlink(missing_ok=True)
    verify(db_path, ids, expected_hooks)
    print(f"n8n published {len(changed)} changes, verified {len(ids)} workflows")
