"""Offline checks for the desktop archive client. Never connect to the VPS."""
import hashlib
import io
import sqlite3
import tarfile
import tempfile
import unittest
from pathlib import Path
from unittest.mock import call, patch

from deploy.capacity import offsite


class OffsiteTests(unittest.TestCase):
    key = "cd/20261223T161122123456Z"

    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.directory = self.root / self.key
        self.directory.mkdir(parents=True)
        self.files = {}
        for name, data in (("database.dump", b"dump"), ("images.json", b"{}")):
            (self.directory / name).write_bytes(data)
            self.files[name] = [len(data), hashlib.sha256(data).hexdigest()]
        self.plan = {self.key: self.files}
        self.enterContext(patch.object(offsite, "ARCHIVE", self.root))
        self.remote = self.enterContext(patch.object(offsite, "remote", return_value=self.plan))
        self.download = self.enterContext(patch.object(offsite, "download"))
        self.command = self.enterContext(patch.object(offsite.subprocess, "run"))
        self.command.return_value.returncode = 0

    def test_plan_restricts_paths_and_file_names(self):
        offsite.check_plan(self.plan)
        for key in ("cd/../other", "/tmp/backup", "cd/latest", self.key + "/extra"):
            with self.subTest(key=key), self.assertRaises(RuntimeError):
                offsite.check_plan({key: self.files})
        for name in ("backend.env", "../database.dump", "n8n-config"):
            with self.subTest(name=name), self.assertRaises(RuntimeError):
                offsite.check_plan({self.key: {**self.files, name: [1, "a" * 64]}})

    def test_same_size_corruption_blocks_rotation(self):
        self.assertEqual(offsite.signatures(self.root, self.plan), self.plan)
        (self.directory / "database.dump").write_bytes(b"oops")
        with self.assertRaises(RuntimeError):
            offsite.run("rotate")
        self.remote.assert_called_once_with("plan")

    def test_missing_download_never_authorizes_expiry(self):
        for path in self.directory.iterdir():
            path.unlink()
        self.directory.rmdir()
        with self.assertRaises(RuntimeError):
            offsite.run("rotate")
        self.download.assert_called_once_with(self.plan)
        self.remote.assert_called_once_with("plan")

    def test_invalid_backup_never_authorizes_expiry(self):
        with patch.object(offsite, "verify", side_effect=RuntimeError("invalid backup")):
            with self.assertRaisesRegex(RuntimeError, "invalid backup"):
                offsite.run("rotate")
        self.remote.assert_called_once_with("plan")

    def test_copy_only_does_not_commit(self):
        with patch.object(offsite, "verify") as verify:
            offsite.run("copy")
            verify.assert_called_once_with(self.directory, "cd")
        self.remote.assert_called_once_with("plan")
        self.assertFalse((self.root / "successful").exists())

    def test_rotation_submits_verified_receipt(self):
        self.remote.side_effect = [self.plan, {"archived": 1, "bytes": 4}]
        with patch.object(offsite, "verify"):
            offsite.run("rotate")
        self.assertEqual(self.remote.call_args_list, [call("plan"), call("commit", self.plan)])
        self.assertTrue((self.root / "successful").exists())

    def write_archive(self, name, member, data=None):
        with tarfile.open(self.root / name, "w:gz") as archive:
            entry = tarfile.TarInfo(member)
            if data is None:
                entry.type = tarfile.DIRTYPE
                archive.addfile(entry)
            else:
                entry.size = len(data)
                archive.addfile(entry, io.BytesIO(data))

    def test_daily_requires_sqlite_file_and_storage_directory(self):
        (self.root / "postgres.dump").write_bytes(b"dump")
        snapshot = self.root / "fixture.sqlite"
        db = sqlite3.connect(snapshot)
        try:
            db.executescript("CREATE TABLE workflow_entity(id); CREATE TABLE credentials_entity(id);")
        finally:
            db.close()
        for sqlite_data, media_data in ((None, None), (snapshot.read_bytes(), b"file")):
            self.write_archive("n8n.tar.gz", "database.sqlite", sqlite_data)
            self.write_archive("media.tar.gz", "storage", media_data)
            with self.subTest(media_is_file=media_data is not None), self.assertRaises(RuntimeError):
                offsite.verify(self.root, "daily")
        self.write_archive("media.tar.gz", "storage")
        offsite.verify(self.root, "daily")
        self.write_archive("n8n.tar.gz", "database.sqlite", b"not a database")
        with self.assertRaises((sqlite3.DatabaseError, RuntimeError)):
            offsite.verify(self.root, "daily")

    def test_scheduled_checks_status_during_backup_window_and_respects_six_hours(self):
        ok = {"state": "OK", "free": 12 * 1024**3}
        self.remote.side_effect = [ok, ok, ok, {}]
        with patch.object(offsite, "datetime") as clock:
            clock.now.return_value.hour = 2
            offsite.run("scheduled")
            self.assertEqual(self.remote.call_args_list, [call("status")])
            last = self.root / "successful"
            last.touch()
            clock.now.return_value.hour = 7
            offsite.run("scheduled")
            self.assertEqual(self.remote.call_args_list, [call("status")] * 2)
            with patch.object(offsite.time, "time", return_value=last.stat().st_mtime + 21600):
                offsite.run("scheduled")
            self.assertEqual(self.remote.call_args_list, [call("status")] * 3 + [call("plan")])

    def test_notifications_are_deduplicated_until_recovery_or_next_day(self):
        low = {"state": "LOW", "free": 7 * 1024**3}
        ok = {"state": "OK", "free": 9 * 1024**3}
        with patch.object(offsite.time, "time") as clock:
            for when, status, calls in ((100, ok, 0), (101, low, 1), (102, low, 1),
                                        (86600, low, 2), (86601, ok, 2), (86602, low, 3)):
                clock.return_value = when
                offsite.notification(status)
                self.assertEqual(self.command.call_count, calls)


if __name__ == "__main__":
    unittest.main()
