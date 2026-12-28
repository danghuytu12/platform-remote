#!/usr/bin/python3
"""Kiểm tra phần mật khẩu và khoá máy: ./tests.py (không đụng tới màn hình thật)."""
import stat
import tempfile
import time
import unittest
from pathlib import Path

import auth
import server


class FakeDesktop:
    def __init__(self):
        self.running, self.is_locked, self.calls = True, False, []

    def stop(self, reason):
        self.running = False
        self.calls.append("stop")

    def locked(self):
        return self.is_locked

    def lock_screen(self):
        self.is_locked = True
        self.calls.append("lock")


class AuthTest(unittest.TestCase):
    def setUp(self):
        self.file = Path(tempfile.mkdtemp()) / "password.json"
        self.password = auth.new_password(self.file)
        self.sessions = auth.Sessions(self.file)

    def test_password(self):
        self.assertTrue(self.sessions.check_password(f" {self.password.upper()} "))
        self.assertFalse(self.sessions.check_password(""))
        self.assertFalse(self.sessions.check_password(self.password[:-1]))

    def test_file_is_private_and_hashed(self):
        self.assertEqual(stat.S_IMODE(self.file.stat().st_mode), 0o600)
        self.assertNotIn(self.password, self.file.read_text())

    def test_session_expires_and_drops(self):
        t = self.sessions.create()
        self.assertTrue(self.sessions.valid(t))
        self.assertFalse(self.sessions.valid(""))
        self.sessions.tokens[t] = time.time() - 1
        self.assertFalse(self.sessions.valid(t))
        t = self.sessions.create()
        self.sessions.drop(t)
        self.assertFalse(self.sessions.valid(t))

    def test_throttle(self):
        now = [0]
        t = auth.Throttle(clock=lambda: now[0])
        for _ in range(4):
            t.fail("a")
        self.assertEqual(t.wait("a"), 0)
        t.fail("a")
        self.assertEqual((t.wait("a"), t.wait("b")), (60, 0))
        now[0] = 61
        t.fail("a")
        self.assertEqual(t.wait("a"), 120)
        for _ in range(9):
            t.fail("a")
        self.assertEqual(t.wait("a"), 900)
        t.ok("a")
        self.assertEqual(t.wait("a"), 0)


class RelockTest(unittest.TestCase):
    def setUp(self):
        self.d = FakeDesktop()
        self.app = server.App(self.d, None)

    def away(self, seconds):
        self.app.last_seen = time.monotonic() - seconds
        self.app.watch()

    def test_stops_capture_then_relocks(self):
        self.app.relock = True
        self.away(5)
        self.assertEqual(self.d.calls, [])
        self.away(40)
        self.assertEqual(self.d.calls, ["stop"])
        self.away(130)
        self.away(135)
        self.assertEqual(self.d.calls, ["stop", "lock"])

    def test_never_locks_if_not_unlocked_remotely(self):
        self.away(500)
        self.assertEqual(self.d.calls, ["stop"])

    def test_locked_at_desk_cancels_relock(self):
        self.app.relock, self.d.is_locked = True, True
        self.away(5)
        self.d.is_locked = False
        self.away(500)
        self.assertNotIn("lock", self.d.calls)


if __name__ == "__main__":
    unittest.main()
