"""Offline checks for the post-deploy image retention policy."""
from contextlib import ExitStack, redirect_stdout
import io
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from deploy import image_retention as ir


SHA = "abcd012345" * 4
STAMP = "20261223T160624757362Z"
BACKEND = "comm-pr-backend:"
FRONTEND = "comm-pr-frontend:"
ROLLBACK = "rollback-" + STAMP.lower()


def workflow_run(**changes):
    return {
        "id": 12345,
        "path": ".github/workflows/build-push.yml",
        "event": "push",
        "head_branch": "main",
        "head_sha": SHA,
        "status": "completed",
        "conclusion": "success",
        "run_started_at": "2026-12-23T16:00:00Z",
        "updated_at": "2026-12-23T16:07:30Z",
        **changes,
    }


def image(digit, *tags, revision=SHA):
    labels = {"org.opencontainers.image.revision": revision} if revision else None
    return {
        "Id": "sha256:" + digit * 64,
        "RepoTags": list(tags),
        "Config": {"Labels": labels},
    }


class DeploymentConfirmation(unittest.TestCase):
    def test_push_and_manual_runs_covering_this_deploy(self):
        for event in ("push", "workflow_dispatch"):
            with self.subTest(event=event):
                runs = [workflow_run(id=1, head_branch="dev"), workflow_run(event=event)]
                self.assertEqual(ir.check_run(runs, SHA, STAMP), 12345)

    def test_requires_success_of_exact_main_workflow_and_sha(self):
        for changes in (
            {"head_sha": "f" * 40},
            {"head_branch": "release/main"},
            {"path": ".github/workflows/other.yml"},
            {"event": "pull_request"},
            {"status": "in_progress"},
            {"conclusion": "failure"},
            {"conclusion": "cancelled"},
            {"conclusion": None},
        ):
            with self.subTest(changes=changes), self.assertRaises(RuntimeError):
                ir.check_run([workflow_run(**changes)], SHA, STAMP)
        with self.assertRaises(RuntimeError):
            ir.check_run([], SHA, STAMP)

    def test_success_before_or_after_failed_attempt_of_same_sha_is_insufficient(self):
        runs = [
            workflow_run(id=1, updated_at="2026-12-23T16:03:00Z"),
            workflow_run(id=2, conclusion="failure"),
            workflow_run(id=3, run_started_at="2026-12-23T16:07:00Z"),
        ]
        with self.assertRaises(RuntimeError):
            ir.check_run(runs, SHA, STAMP)

    def test_ambiguous_or_unfinished_run_does_not_authorize_removal(self):
        for runs in ([workflow_run(), workflow_run(id=2)],
                     [workflow_run(status="in_progress", conclusion=None)]):
            with self.assertRaises(RuntimeError):
                ir.check_run(runs, SHA, STAMP)


class RetentionCandidates(unittest.TestCase):
    def test_eligible_old_images_include_all_known_aliases(self):
        images = [
            image("1", BACKEND + SHA, BACKEND + ROLLBACK),
            image("2", FRONTEND + SHA),
            image("3", FRONTEND + "ui-" + SHA[:12], FRONTEND + ROLLBACK, revision=None),
            image("4", BACKEND + "fix5-" + SHA[:12], BACKEND + "rollback-ui-" + SHA[:12],
                  BACKEND + "rollback-fix5-" + SHA[:12], revision=None),
        ]
        expected = {tag: item["Id"] for item in images for tag in item["RepoTags"]}
        self.assertEqual(ir.candidates(images, set(), set()), expected)

    def test_protection_and_container_references_apply_to_every_alias(self):
        current = image("1", BACKEND + SHA, BACKEND + ROLLBACK)
        previous = image("2", FRONTEND + SHA, FRONTEND + ROLLBACK)
        other_container = image("3", FRONTEND + "fix5-" + SHA[:12], revision=None)
        old = image("4", BACKEND + "b" * 40, revision="b" * 40)
        result = ir.candidates(
            [current, previous, other_container, old],
            {current["Id"], previous["Id"]},
            {current["Id"], other_container["Id"]},
        )
        self.assertEqual(result, {BACKEND + "b" * 40: old["Id"]})

    def test_unknown_alias_preserves_entire_image(self):
        for alias in (
            BACKEND + "latest", BACKEND + "rollback-latest", BACKEND + "ui-" + SHA[:11],
            BACKEND + "fix5-" + SHA[:13], "other/comm-pr-backend:" + SHA, "n8nio/n8n:latest",
        ):
            with self.subTest(alias=alias):
                item = image("1", BACKEND + SHA, BACKEND + ROLLBACK, alias)
                self.assertEqual(ir.candidates([item], set(), set()), {})

    def test_foreign_digest_preserves_entire_image(self):
        item = image("1", FRONTEND + SHA)
        item["RepoDigests"] = ["other/comm-pr-frontend@" + item["Id"]]
        self.assertEqual(ir.candidates([item], set(), set()), {})

    def test_no_dangling_unverified_rollback_only_or_unrelated_images(self):
        images = [
            image("1"),
            image("2", BACKEND + ROLLBACK),
            image("3", FRONTEND + "rollback-fix5-" + SHA[:12]),
            image("4", FRONTEND + SHA, revision="b" * 40),
            image("5", BACKEND + SHA, revision=None),
            image("6", "comm-pr-postgres:" + SHA),
            image("7", "n8nio/n8n:" + SHA),
            image("8", "postgres:16"),
            image("9", "comm-pr-frontend-dev:" + SHA),
            image("a", BACKEND + SHA, BACKEND + "b" * 40),
            image("b", FRONTEND + SHA[:12]),
        ]
        self.assertEqual(ir.candidates(images, set(), set()), {})


class LiveInventory(unittest.TestCase):
    def setUp(self):
        stack = ExitStack()
        self.addCleanup(stack.close)
        self.root = Path(stack.enter_context(TemporaryDirectory()))
        stack.enter_context(patch.object(ir, "STORE", self.root))
        stack.enter_context(patch.object(ir, "CONFIG", self.root / "config.json"))
        ir.write(ir.CONFIG, {"app": str(self.root)})
        (self.root / "incoming").mkdir()
        env = self.root / "deploy/runtime/compose.env"
        env.parent.mkdir(parents=True)
        project = "commpr-1234567890ab"
        env.write_text(f"COMPOSE_PROJECT_NAME={project}\n")
        self.images = []
        self.current, self.old, self.older = {}, {}, {}
        self.containers = []
        for i, service in enumerate(("backend", "frontend", "n8n", "postgres")):
            repo = "comm-pr-" + service + ":"
            item = image(str(i), repo + SHA)
            mounts = []
            if i < 2:
                prev = image(str(i + 2), repo + "b" * 40, repo + ROLLBACK, revision="b" * 40)
                other = image(str(i + 4), repo + "c" * 40, revision="c" * 40)
                self.images.extend([item, prev, other])
                self.current[service], self.old[service], self.older[service] = (
                    item["Id"], prev["Id"], other["Id"])
            if service == "backend":
                mounts.append({"Destination": "/app/backend/storage", "Source": str(self.root / "backend/storage")})
            if service == "n8n":
                mounts.append({"Destination": "/home/node/.n8n", "Source": str(self.root / "deploy/runtime/n8n-data")})
            self.containers.append({
                "Config": {"Labels": {"com.docker.compose.project": project, "com.docker.compose.service": service}},
                "State": {"Running": True}, "Image": item["Id"], "Mounts": mounts,
            })
        self.release = {"commit": SHA, "deployedAt": STAMP, "previousImages": self.old,
                        "images": {"backend": BACKEND + SHA, "frontend": FRONTEND + SHA}}
        ir.write(self.root / "current.json", self.release)
        history = self.root / "backups/20261222T160624757362Z"
        history.mkdir(parents=True)
        ir.write(history / "images.json", {"previous": self.older, "candidate": {}})
        stack.enter_context(patch.object(ir, "docker", self.docker))

    def docker(self, *args):
        if args[0] == "ps":
            return "1 2 3 4"
        if args[:2] == ("container", "inspect"):
            return json.dumps(self.containers)
        if args[:2] == ("image", "ls"):
            return " ".join(i["Id"] for i in self.images)
        if args[:2] == ("image", "inspect"):
            return json.dumps(self.images)
        self.fail(f"Unexpected Docker command {args}")

    def test_ordinary_release_and_pending_upload(self):
        _, current, rollback, plan = ir.inventory(self.release, {"current": self.old})
        self.assertEqual((current, rollback), (self.current, self.old))
        self.assertEqual(set(plan.values()), set(self.older.values()))
        (self.root / "incoming" / ("c" * 40 + ".tar.gz")).touch()
        self.assertEqual(ir.inventory(self.release, {"current": self.old})[3], {})

    def test_unconfirmed_intermediate_pair_and_last_good_pair_are_both_protected(self):
        _, _, rollback, plan = ir.inventory(self.release, {"current": self.older})
        self.assertEqual(rollback, self.older)
        self.assertEqual(plan, {})

    def test_repeated_deploy_keeps_last_distinct_pair(self):
        for item in self.images:
            if item["Id"] in self.old.values():
                item["RepoTags"].pop()
            if item["Id"] in self.current.values():
                item["RepoTags"].append(item["RepoTags"][0].split(":")[0] + ":" + ROLLBACK)
        self.release["previousImages"] = self.current
        ir.write(self.root / "current.json", self.release)
        last = {"current": self.current, "rollback": self.older}
        _, _, rollback, plan = ir.inventory(self.release, last)
        self.assertEqual(rollback, self.older)
        self.assertFalse(set(self.older.values()).intersection(plan.values()))
        with self.assertRaisesRegex(RuntimeError, "distinct rollback"):
            ir.inventory(self.release, {})

    def test_invalid_rollback_mount_or_health_cannot_proceed(self):
        self.containers[0]["State"]["Health"] = {"Status": "unhealthy"}
        with self.assertRaisesRegex(RuntimeError, "unhealthy"):
            ir.inventory(self.release, {})
        self.containers[0]["State"].pop("Health")
        self.release["previousImages"] = self.older
        ir.write(self.root / "current.json", self.release)
        with self.assertRaisesRegex(RuntimeError, "rollback image mismatch"):
            ir.inventory(self.release, {})
        self.containers[2]["Mounts"] = []
        with self.assertRaisesRegex(RuntimeError, "backup source"):
            ir.inventory(self.release, {})


class MaintenanceTransaction(unittest.TestCase):
    def setUp(self):
        stack = ExitStack()
        self.addCleanup(stack.close)
        stack.enter_context(redirect_stdout(io.StringIO()))
        store = Path(stack.enter_context(TemporaryDirectory()))
        stack.enter_context(patch.object(ir, "STORE", store))
        stack.enter_context(patch.object(ir, "ROOT", store))
        self.marker = store / "done.json"
        self.release = {"commit": SHA, "deployedAt": STAMP}
        ir.write(store / "current.json", self.release)
        self.old = {"release": {"deployedAt": "20261222T160624757362Z"}, "backup": None}
        ir.write(self.marker, self.old)
        self.plan = {FRONTEND + SHA: "sha256:" + "b" * 64}
        self.view = (store, {"frontend": "active"}, {"frontend": "rollback"}, self.plan)
        for method in ("confirm", "validate", "inventory", "prepare", "docker", "backup"):
            setattr(self, method, stack.enter_context(patch.object(ir, method)))
        self.confirm.return_value = 123
        self.inventory.return_value = self.view
        self.prepare.return_value = STAMP

    def test_initialize_exercises_backup_but_never_removes_images(self):
        self.marker.unlink()
        ir.execute("initialize")
        self.backup.assert_called_once()
        self.docker.assert_not_called()
        self.assertEqual(ir.read(self.marker)["release"], self.release)
        ir.execute("apply")
        self.assertEqual(self.confirm.call_count, 2)
        self.prepare.assert_not_called()
        self.docker.assert_not_called()

    def test_failed_backup_never_allows_removal_or_marker_advance(self):
        self.prepare.side_effect = RuntimeError("archive damaged")
        with self.assertRaisesRegex(RuntimeError, "archive damaged"):
            ir.execute("apply")
        self.docker.assert_not_called()
        self.assertEqual(ir.read(self.marker), self.old)

    def test_changed_plan_or_health_during_snapshot_stops_before_removal(self):
        self.confirm.side_effect = [123, 321]
        with self.assertRaisesRegex(RuntimeError, "confirmation changed"):
            ir.execute("apply")
        self.confirm.side_effect = None
        self.inventory.side_effect = [self.view, (*self.view[:3], {})]
        with self.assertRaisesRegex(RuntimeError, "state changed"):
            ir.execute("apply")
        self.docker.assert_not_called()
        self.assertEqual(ir.read(self.marker), self.old)

    def test_new_container_or_changed_tag_blocks_deletion(self):
        for answers in (["changed-id"], [self.plan[FRONTEND + SHA], "stopped-container"]):
            self.docker.side_effect = answers
            with self.assertRaises(RuntimeError):
                ir.execute("apply")
            self.assertEqual(ir.read(self.marker), self.old)
        self.assertFalse(any("rm" in c.args for c in self.docker.call_args_list))

    def test_only_the_planned_tag_is_removed_and_second_run_does_nothing(self):
        self.inventory.side_effect = [self.view, self.view, (*self.view[:3], {})]
        self.docker.side_effect = [self.plan[FRONTEND + SHA], "", "untagged", ""]
        ir.execute("apply")
        ir.execute("apply")
        self.prepare.assert_called_once()
        self.docker.assert_any_call("image", "rm", "--no-prune", FRONTEND + SHA)
        self.assertEqual(self.docker.call_count, 4)
        self.assertEqual(ir.read(self.marker)["backup"], STAMP)

    def test_only_verified_untagged_remnant_can_be_removed_by_id(self):
        ident = self.plan[FRONTEND + SHA]
        remaining = ident + "\nsha256:" + "a" * 64
        item = {"Id": ident, "RepoTags": [], "RepoDigests": ["comm-pr-frontend@" + ident]}
        self.docker.side_effect = [ident, "", "", remaining, json.dumps([item]), "", ""]
        ir.retire(self.plan)
        self.docker.assert_called_with("image", "rm", "--no-prune", ident)
        item["RepoTags"] = ["other-app:manual"]
        self.docker.side_effect = [ident, "", "", remaining, json.dumps([item])]
        with self.assertRaisesRegex(RuntimeError, "another reference"):
            ir.retire(self.plan)

    def test_unrecognized_backup_cannot_be_rotated(self):
        folder = ir.ROOT / STAMP
        folder.mkdir()
        ir.write(folder / "receipt.json", {"release": self.release})
        (folder / "other.dump").write_bytes(b"keep")
        with self.assertRaisesRegex(RuntimeError, "unexpected backup contents"):
            ir.rotate(STAMP)
        self.assertTrue((folder / "other.dump").exists())


if __name__ == "__main__":
    unittest.main()
