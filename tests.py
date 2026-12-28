#!/usr/bin/python3
"""Kiểm tra phần mật khẩu và khoá máy: ./tests.py (không đụng tới màn hình thật)."""
import io
import os
import stat
import tempfile
import time
import unittest
from pathlib import Path

import auth
import files
import server
import stream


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

    def test_own_password(self):
        old = self.sessions.create()
        auth.set_password(self.file, "Mèo Con 88 xinh")
        self.assertFalse(self.sessions.valid(old))          # đổi mật khẩu thì phải đăng nhập lại
        self.assertTrue(self.sessions.check_password("Mèo Con 88 xinh"))
        self.assertTrue(self.sessions.check_password("Me\u0300o Con 88 xinh"))   # cách bỏ dấu khác
        self.assertFalse(self.sessions.check_password("mèo con 88 xinh"))
        self.assertFalse(self.sessions.check_password(self.password))
        self.assertEqual(stat.S_IMODE(self.file.stat().st_mode), 0o600)
        self.assertTrue(self.sessions.valid(self.sessions.create()))

    def test_weak_passwords(self):
        before = self.file.read_text()
        for bad in ("", "ngan1", "1234567890", "aaaaaaaab", " co dau cach", "Password99", "x" * 201):
            with self.assertRaises(ValueError, msg=bad):
                auth.set_password(self.file, bad)
        self.assertEqual(before, self.file.read_text())

    def test_old_file_still_works(self):
        cfg = auth.json.loads(self.file.read_text())
        del cfg["exact"]
        self.file.write_text(auth.json.dumps(cfg))
        self.assertTrue(auth.Sessions(self.file).check_password(self.password.upper()))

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


class FlowTest(unittest.TestCase):
    def setUp(self):
        self.now = 0.0
        self.flow = stream.Flow(clock=lambda: self.now)

    def trip(self, seconds):
        n = self.flow.sent()
        self.now += seconds
        self.flow.ack(n)

    def test_far_but_clear_link_goes_sharp(self):
        for _ in range(30):
            self.trip(0.2)                  # xa nhưng thông: trễ đều
        self.assertEqual(self.flow.level, 3)

    def test_congested_link_goes_light(self):
        self.trip(0.1)
        for _ in range(4):
            self.trip(0.9)
        self.assertEqual(self.flow.level, 0)

    def test_never_piles_up(self):
        self.trip(0.1)
        for _ in range(stream.MAX_FLYING):
            self.assertTrue(self.flow.ready())
            self.flow.sent()
        self.assertFalse(self.flow.ready())
        self.flow.ack(self.flow.number)
        self.flow.sent()
        self.now += 0.5                     # chưa thấy báo nhận: đừng gửi thêm
        self.assertFalse(self.flow.ready())

    def test_modes(self):
        for mode, level in (("net", 3), ("nhe", 0), ("la", 1)):
            self.assertEqual(stream.Flow(mode).level, level)


class CertTest(unittest.TestCase):
    def test_renewed_only_for_new_address(self):
        d = Path(tempfile.mkdtemp())

        def made(*ips):
            return server.ensure_cert(d, *ips)[0].read_bytes()

        home = made("192.168.0.88", "")
        self.assertEqual(home, made("192.168.0.88", ""))
        both = made("192.168.0.88", "100.101.102.103")
        self.assertNotEqual(home, both)
        self.assertEqual(both, made("192.168.0.88", ""))    # Tailscale tạm tắt thì giữ nguyên
        self.assertNotEqual(both, made("10.0.0.5", "100.101.102.103"))
        self.assertEqual(stat.S_IMODE((d / "key.pem").stat().st_mode), 0o600)


class FilesTest(unittest.TestCase):
    def setUp(self):
        self.outside = Path(tempfile.mkdtemp())
        self.root = Path(tempfile.mkdtemp())
        (self.outside / "x").write_text("x")
        (self.root / "Ảnh").mkdir()
        (self.root / "Ảnh" / "a.txt").write_text("a")
        (self.root / ".ssh").mkdir()
        os.symlink(self.outside, self.root / "ra-ngoai")
        os.symlink(self.root / ".ssh", self.root / "toi-ssh")

    def test_only_visible_files_inside_home(self):
        self.assertEqual(files.resolve(self.root, "/Ảnh/a.txt").read_text(), "a")
        for bad in ("../x", "Ảnh/../../x", ".ssh", "ra-ngoai/x", "toi-ssh", "a\0b"):
            with self.assertRaises(files.FileError, msg=bad):
                files.resolve(self.root, bad)
        self.assertNotIn(".ssh", [f["name"] for f in files.listing(self.root, "")])

    def test_names(self):
        for raw, want in {"../../a b.txt": "a b.txt", ".bashrc": "bashrc", "": "tep-tu-iphone",
                          "C:\\x\\y.png": "y.png", "a\nb.txt": "ab.txt"}.items():
            self.assertEqual(files.clean_name(raw), want)
        self.assertLessEqual(len(files.clean_name("ữ" * 300 + ".jpg").encode()), 200)

    def test_save_never_overwrites_and_drops_partial(self):
        one = files.save(self.root, "a.txt", io.BytesIO(b"1"), 1)
        two = files.save(self.root, "a.txt", io.BytesIO(b"22"), 2)
        self.assertEqual((one.name, two.name, one.read_bytes()), ("a.txt", "a (1).txt", b"1"))
        with self.assertRaises(ConnectionResetError):
            files.save(self.root, "dut.bin", io.BytesIO(b"123"), 10)
        self.assertFalse((self.root / "dut.bin").exists())


if __name__ == "__main__":
    unittest.main()
