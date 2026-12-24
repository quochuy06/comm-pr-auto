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

if __name__ == "__main__":
    unittest.main()
