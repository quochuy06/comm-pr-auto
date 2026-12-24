"""Deployment-clock checks using temporary files only. No network or real Docker."""
import datetime as dt
import io
import json
import os
from pathlib import Path
from types import SimpleNamespace
import tempfile
import unittest
from unittest.mock import Mock, call, patch

from deploy import cd_receiver as cd
from deploy import image_retention as worker
from deploy import install_cicd as installer


def ns(text):
    return int(dt.datetime.fromisoformat(text).timestamp()) * 10**9


SHA = "a" * 40
OLD_TIME = ns("2026-12-24T02:24:50+00:00")
GOOD_TIME = ns("2026-12-24T09:21:37+00:00")
RUN = dict(id=55, head_sha=SHA, head_branch="main", event="push",
           path=".github/workflows/build-push.yml",
           run_started_at="2026-12-24T09:14:21Z", updated_at="2026-12-24T09:22:01Z",
           status="completed", conclusion="success")


class ClockTests(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.path = self.root / "synchronized"
        self.enterContext(patch.multiple(cd, STORE=self.root, CONFIG=self.root / "config",
                                         SYNC_TIMEOUT=4, SYNC_MARKER=self.path))
        self.offset = GOOD_TIME
        self.elapsed = 0
        self.on_tick = lambda: None
        self.enterContext(patch.object(cd, "time", SimpleNamespace(
            monotonic=lambda: self.elapsed,
            time_ns=lambda: self.offset + self.elapsed * 10**9,
            sleep=self.tick)))
        self.command = self.enterContext(patch.object(cd, "run", side_effect=AssertionError("external command")))
        self.write_marker(OLD_TIME)

    def tick(self, seconds):
        self.elapsed += seconds
        self.on_tick()

    def write_marker(self, when):
        self.path.touch()
        os.utime(self.path, ns=(when, when))

    def test_deploy_during_vm_lag_waits_until_new_ntp_sample(self):
        self.offset = OLD_TIME
        with self.assertRaisesRegex(RuntimeError, "successful Actions"):
            worker.check_run([RUN], SHA, "20261224T022450507363Z")

        def ntp():
            if self.elapsed == 2:
                self.offset = GOOD_TIME
                self.write_marker(GOOD_TIME + self.elapsed * 10**9)
        self.on_tick = ntp
        stamp = cd.deployment_stamp(cd.sync_marker())
        self.assertEqual(stamp, "20261224T092139000000Z")
        self.assertEqual(worker.check_run([RUN], SHA, stamp), 55)
        for changes in (dict(conclusion="failure"), dict(status="in_progress"),
                        dict(head_branch="feat/example"), dict(head_sha="b" * 40)):
            with self.assertRaises(RuntimeError):
                worker.check_run([{**RUN, **changes}], SHA, stamp)
        with self.assertRaises(RuntimeError):
            worker.check_run([RUN, {**RUN, "id": 56}], SHA, stamp)

    def test_stale_marker_never_counts_as_new_even_if_clock_looks_right(self):
        self.write_marker(GOOD_TIME)
        with self.assertRaisesRegex(RuntimeError, "fresh NTP"):
            cd.deployment_stamp(cd.sync_marker())
        self.assertEqual(self.elapsed, 4)

    def test_future_or_obsolete_marker_times_out(self):
        for offset in (GOOD_TIME + 3600 * 10**9, OLD_TIME):
            self.write_marker(offset)
            with self.assertRaisesRegex(RuntimeError, "fresh NTP"):
                cd.deployment_stamp(None)

    def test_no_signal_at_boot_then_synced(self):
        self.path.unlink()
        self.on_tick = lambda: self.write_marker(GOOD_TIME)
        self.assertEqual(cd.deployment_stamp(cd.sync_marker()), "20261224T092138000000Z")

    def test_current_and_previous_confirmed_deploy_are_ordered(self):
        self.write_marker(GOOD_TIME)
        later = {"deployedAt": "20261224T102139000000Z"}
        (cd.STORE / "image-retention").mkdir()
        for name, value in [("current.json", later), ("image-retention/done.json", {"release": later})]:
            p = cd.STORE / name
            p.write_text(json.dumps(value))
            with self.assertRaisesRegex(RuntimeError, "not ahead"):
                cd.deployment_stamp(OLD_TIME)
            self.assertEqual(json.loads(p.read_text()), value)
            p.unlink()

    def test_no_stale_upload_when_time_service_offline(self):
        self.path.unlink()
        with patch.object(cd.shutil, "disk_usage", return_value=SimpleNamespace(free=10 * 1024**3)), \
             patch.object(cd.sys, "stdin", SimpleNamespace(buffer=io.BytesIO(b"test data"))):
            with self.assertRaisesRegex(RuntimeError, "fresh NTP"):
                cd.upload(SHA)
        self.assertEqual(list((cd.STORE / "incoming").iterdir()), [])
        self.command.assert_not_called()

    def test_timeout_stops_before_docker_or_backup(self):
        cd.CONFIG.write_text(json.dumps({"app": str(self.root), "prismaFingerprint": "ok"}))
        (cd.STORE / "incoming").mkdir()
        archive = cd.STORE / "incoming" / (SHA + ".tar.gz")
        archive.write_bytes(b"local fixture")
        with patch.object(cd, "unpack_release", return_value={}):
            with self.assertRaisesRegex(RuntimeError, "fresh NTP"):
                cd.apply_release(SHA)
        self.command.assert_not_called()
        self.assertEqual(archive.read_bytes(), b"local fixture")
        self.assertFalse((cd.STORE / "current.json").exists())
        self.assertFalse((cd.STORE / "backups").exists())


class ClockInstallerTests(unittest.TestCase):
    def setUp(self):
        root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.policy = root / "timesyncd.conf.d" / "90-commpr-time.conf"
        self.enterContext(patch.object(installer, "TIME_CONFIG", self.policy))
        self.command = self.enterContext(patch.object(installer.subprocess, "run"))
        self.command.return_value.returncode = 0
        self.receiver = Mock()
        self.receiver.sync_marker.return_value = OLD_TIME
        self.restart = call(["systemctl", "restart", "systemd-timesyncd.service"], check=True)

    def test_install_and_recheck_without_restarting_a_second_time(self):
        for _ in range(2):
            installer.ensure_deployment_clock(self.receiver)
        self.assertEqual(self.policy.read_bytes(), (installer.HERE / self.policy.name).read_bytes())
        self.assertEqual(self.policy.stat().st_mode & 0o777, 0o644)
        self.assertEqual(self.command.call_args_list.count(self.restart), 1)
        self.assertEqual(self.receiver.checked_utc.call_args_list, [call(OLD_TIME, max_age=5)] * 2)

    def test_no_write_on_inactive_service_or_conflicting_policy(self):
        self.command.return_value.returncode = 3
        with self.assertRaisesRegex(RuntimeError, "active systemd-timesyncd"):
            installer.ensure_deployment_clock(self.receiver)
        self.assertFalse(self.policy.exists())
        self.command.return_value.returncode = 0
        self.policy.parent.mkdir()
        self.policy.write_text("custom policy")
        with self.assertRaisesRegex(RuntimeError, "existing NTP policy"):
            installer.ensure_deployment_clock(self.receiver)
        self.assertEqual(self.policy.read_text(), "custom policy")
        self.assertNotIn(self.restart, self.command.call_args_list)

    def test_sync_failure_rolls_back_only_new_policy(self):
        self.receiver.checked_utc.side_effect = RuntimeError("timeout")
        with self.assertRaisesRegex(RuntimeError, "timeout"):
            installer.ensure_deployment_clock(self.receiver)
        self.assertFalse(self.policy.exists())
        self.assertEqual(self.command.call_args_list.count(self.restart), 2)
        self.policy.write_bytes((installer.HERE / self.policy.name).read_bytes())
        with self.assertRaisesRegex(RuntimeError, "timeout"):
            installer.ensure_deployment_clock(self.receiver)
        self.assertTrue(self.policy.exists())
        self.assertEqual(self.command.call_args_list.count(self.restart), 2)


if __name__ == "__main__":
    unittest.main()
