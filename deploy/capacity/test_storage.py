"""Exercise the VPS policy with disposable directories and no live Docker calls."""
import contextlib
import hashlib
import io
import json
from pathlib import Path
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

from deploy.capacity import offsite, storage


class StorageTests(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.enterContext(patch.multiple(storage, CD=self.root / "cd", DAILY=self.root / "days",
                                         STATE=self.root / "state"))
        self.enterContext(contextlib.redirect_stdout(io.StringIO()))
        self.base = storage.CD / "backups"
        for path in (storage.DAILY, storage.STATE, self.base, storage.CD / "image-retention",
                     storage.CD / "incoming"):
            path.mkdir(parents=True)
        self.read_protected_releases = storage.protected_releases
        self.release = self.enterContext(patch.object(storage, "protected_releases"))
        self.release.return_value = ({"deployedAt": self.stamp(10)}, {"deployedAt": self.stamp(1)}, {"b" * 40})

    def stamp(self, index):
        return f"202501{index:02d}T110000123456Z"

    def daily(self, index):
        day = storage.DAILY / f"2025-01-{index:02d}"
        day.mkdir()
        records = []
        for name in storage.PAYLOAD:
            body = name.encode()
            (day / name).write_bytes(body)
            records.append({"name": name, "sha256": hashlib.sha256(body).hexdigest(), "bytes": len(body)})
        storage.atomic(day / "manifest.json", dict(version=1, runId=day.name, status="VERIFIED", artifacts=records))
        return day

    def release_dir(self, index, sha="a" * 40):
        folder = self.base / self.stamp(index)
        folder.mkdir()
        (folder / "database.dump").write_bytes(b"dump")
        (folder / "backend.env").write_text("private")
        storage.atomic(folder / "images.json", dict(commit=sha, candidate={"backend": "b", "frontend": "f"}))
        return folder

    def test_daily_keeps_seven_and_skips_extra_files(self):
        days = [self.daily(i) for i in range(1, 11)]
        (days[0] / "notes").touch()
        plan, _ = storage.snapshot()
        self.assertEqual(set(plan), {"daily/2025-01-02", "daily/2025-01-03"})
        storage.rotate(plan)
        self.assertEqual([i for i, d in enumerate(days, 1) if d.exists()], [1, 4, 5, 6, 7, 8, 9, 10])

    def test_running_backup_or_damaged_kept_snapshot_stops_expiry(self):
        days = [self.daily(i) for i in range(1, 9)]
        lock = storage.DAILY / ".2025-01-09.running"
        lock.touch()
        with self.assertRaisesRegex(RuntimeError, "in progress"):
            storage.snapshot()
        lock.unlink()
        (days[-1] / "media.tar.gz").write_bytes(b"x" * len("media.tar.gz"))
        with self.assertRaisesRegex(RuntimeError, "archive damaged"):
            storage.snapshot()
        self.assertTrue(days[0].is_dir())

    def test_current_last_confirmed_rollback_newest_sqlite_and_five_dumps_survive(self):
        folders = {i: self.release_dir(i, "b" * 40 if i == 2 else "a" * 40) for i in range(1, 11)}
        for i in (3, 4):
            (folders[i] / "n8n.sqlite").write_bytes(b"sqlite")
        plan, _ = storage.snapshot()
        self.assertEqual(set(plan), {"cd/" + self.stamp(i) for i in (3, 5)})
        self.assertEqual(set(plan["cd/" + self.stamp(3)]), {"images.json", "database.dump", "n8n.sqlite"})
        storage.rotate(plan)
        for i, folder in folders.items():
            self.assertTrue((folder / "images.json").exists())
            self.assertTrue((folder / "backend.env").exists())
            self.assertEqual((folder / "database.dump").exists(), i not in (3, 5))
        self.assertTrue((folders[4] / "n8n.sqlite").exists())
        self.assertFalse((folders[3] / "n8n.sqlite").exists())

    def test_release_receipts_must_match_live_and_rollback_images(self):
        latest = self.release_dir(10)
        tags = {"backend": "b", "frontend": "f"}
        previous = {"backend": "old-b", "frontend": "old-f"}
        current = dict(deployedAt=latest.name, commit="a" * 40, backup=str(latest),
                       images=tags, previousImages=previous)
        prior = dict(deployedAt=self.stamp(9), commit="b" * 40)
        storage.atomic(storage.CD / "current.json", current)
        storage.atomic(latest / "images.json", dict(candidate=tags, previous=previous, commit="a" * 40))
        storage.atomic(storage.CD / "image-retention/done.json",
                       dict(release=prior, current=previous, rollback={"backend": "prior-b", "frontend": "prior-f"}))

        def image(name, revision):
            return {"Id": name, "Config": {"Labels": {"org.opencontainers.image.revision": revision * 40}}}

        backend = [image("b", "a"), image("old-b", "b")]
        frontend = [image("f", "a"), image("old-f", "b")]
        all_images = backend + frontend + [image("prior-b", "c"), image("prior-f", "c")]
        with patch.object(storage, "docker", side_effect=[json.dumps(x) for x in (backend, frontend, all_images)]):
            self.assertEqual(self.read_protected_releases(), (current, prior, {v * 40 for v in "abc"}))
        with patch.object(storage, "docker", return_value=json.dumps([backend[0], frontend[1]])):
            with self.assertRaisesRegex(RuntimeError, "rollback mismatch"):
                self.read_protected_releases()
        (storage.CD / "incoming" / "upload.tar.gz").touch()
        with self.assertRaisesRegex(RuntimeError, "not settled"):
            self.read_protected_releases()

    def test_symlink_and_pending_sqlite_are_not_archived(self):
        folders = [self.release_dir(i) for i in range(1, 10)]
        (folders[1] / "n8n.sqlite-wal").touch()
        self.assertNotIn("cd/" + folders[1].name, storage.snapshot()[0])
        file = folders[2] / "database.dump"
        file.unlink()
        file.symlink_to(folders[2] / "backend.env")
        with self.assertRaisesRegex(RuntimeError, "regular file"):
            storage.snapshot()

    def test_receipt_must_match_current_files_and_locks(self):
        days = [self.daily(i) for i in range(1, 9)]
        plan, _ = storage.snapshot()
        with self.assertRaisesRegex(RuntimeError, "does not match"):
            storage.rotate({"cd/anything": {}})
        with storage.locked(storage.CD / "deployment.lock"), self.assertRaises(BlockingIOError):
            storage.rotate(plan)
        real_snapshot = storage.snapshot

        def changed():
            result = real_snapshot()
            (days[0] / "media.tar.gz").write_bytes(b"y" * len("media.tar.gz"))
            return result

        with patch.object(storage, "snapshot", side_effect=changed), self.assertRaisesRegex(RuntimeError, "modified"):
            storage.rotate(plan)
        self.assertTrue(days[0].is_dir())

    def test_transfer_protocol_round_trip(self):
        for i in range(1, 9):
            self.daily(i)
        plan, _ = storage.snapshot()
        wire = io.BytesIO()
        with patch.object(storage.sys, "stdout", SimpleNamespace(buffer=wire)):
            storage.stream(plan)
        wire.seek(0)
        dst = self.root / "client"
        offsite.receive(wire, dst, plan)
        self.assertEqual(offsite.signatures(dst, plan), plan)

    def test_alarm_threshold_and_recovery(self):
        with patch.object(storage.shutil, "disk_usage") as usage, patch.object(storage.syslog, "syslog") as log:
            for free, expected in ((storage.LOW, 0), (storage.LOW-1, 1), (1, 1), (storage.LOW, 2)):
                usage.return_value.free = free
                storage.health()
                self.assertEqual(log.call_count, expected)
            self.assertEqual(json.loads((storage.STATE / "disk.json").read_text())["state"], "OK")

    def test_cache_is_manual_and_requires_a_verified_backup(self):
        with patch.object(storage, "docker", return_value=""), patch.object(storage.subprocess, "run") as run, \
                patch.object(storage.subprocess, "check_output", return_value=""):
            storage.cache(False, None)
            run.assert_not_called()
            with self.assertRaises(RuntimeError):
                storage.cache(True, None)
            run.side_effect = RuntimeError("bad dump")
            with self.assertRaisesRegex(RuntimeError, "bad dump"):
                storage.cache(True, self.root)
            self.assertEqual(run.call_count, 1)
            run.reset_mock(side_effect=True)
            with patch.object(storage.subprocess, "check_output", return_value="/usr/bin/docker buildx build ."):
                with self.assertRaisesRegex(RuntimeError, "in progress"):
                    storage.cache(True, self.root)
            self.assertEqual(run.call_count, 1)
            run.reset_mock()
            storage.cache(True, self.root)
            self.assertEqual(run.call_args_list[0].args[0][-2:], ["verify", str(self.root)])
            self.assertEqual(run.call_args_list[1].args[0],
                             ["docker", "builder", "prune", "--all", "--force", "--filter", "until=1h"])


if __name__ == "__main__":
    unittest.main()
