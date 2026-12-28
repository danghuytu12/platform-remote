#!/usr/bin/python3
"""Kiểm tra phần mật khẩu và khoá máy: ./tests.py (không đụng tới màn hình thật)."""
import io
import json
import os
import socket
import stat
import subprocess
import tempfile
import threading
import time
import unittest
from pathlib import Path

import agent
import bridge
import auth
import chats
import commands
import files
import keep
import desk
import server
import stream


class FakeDesktop:
    def __init__(self):
        self.running, self.is_locked, self.hidden, self.calls = True, False, False, []

    def stop(self, reason):
        self.running = False
        self.calls.append("stop")

    def locked(self):
        return self.is_locked

    def lock_screen(self):
        self.is_locked = True
        self.calls.append("lock")

    def hide_screens(self):
        self.hidden = True
        self.calls.append("hide")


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

    def test_remembered_phone_survives_restart(self):
        t, short = self.sessions.create(remember=True), self.sessions.create()
        again = auth.Sessions(self.file)
        self.assertTrue(again.valid(t) and again.remembered(t))
        self.assertFalse(again.valid(short))
        self.assertFalse(again.valid(""))
        saved = self.sessions.phones_file
        self.assertNotIn(t, saved.read_text())
        self.assertEqual(stat.S_IMODE(saved.stat().st_mode), 0o600)
        again.drop(t)                                       # đăng xuất thì quên hẳn
        self.assertFalse(auth.Sessions(self.file).valid(t))

    def test_new_password_forgets_phones(self):
        t = self.sessions.create(remember=True)
        auth.set_password(self.file, "Mèo Con 88 xinh")
        self.assertFalse(self.sessions.valid(t))            # lúc công cụ đang chạy
        self.assertFalse(auth.Sessions(self.file).valid(t))  # và sau khi chạy lại

    def test_remembered_phones_expire_and_are_limited(self):
        old = self.sessions.create(remember=True)
        self.sessions.phones[auth._digest(old)] = time.time() - 1
        self.assertFalse(self.sessions.valid(old))
        many = [self.sessions.create(remember=True) for _ in range(auth.REMEMBER_MAX + 3)]
        self.assertEqual(len(self.sessions.phones), auth.REMEMBER_MAX)
        self.assertTrue(self.sessions.valid(many[-1]))
        self.sessions.phones_file.write_text("hỏng")
        self.assertFalse(auth.Sessions(self.file).valid(many[-1]))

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


class DeskTest(unittest.TestCase):
    def setUp(self):
        self.usb = Path(tempfile.mkdtemp())
        for name, protocol in (("5-1", "02"), ("5-2", "01"), ("1-3", "00")):      # chuột, bàn phím, tai nghe
            (self.usb / f"{name}:1.0").mkdir()
            (self.usb / f"{name}:1.0/bInterfaceClass").write_text("03\n")
            (self.usb / f"{name}:1.0/bInterfaceProtocol").write_text(protocol + "\n")
            (self.usb / name).mkdir()
            self.count(name, 100)
        self.old, desk.USB, desk.INPUTS = (desk.USB, desk.INPUTS), self.usb, self.usb / "khong-co"
        self.addCleanup(lambda: (setattr(desk, "USB", self.old[0]), setattr(desk, "INPUTS", self.old[1])))
        self.d = desk.DeskTouch(lambda: self.fail("có chuột USB thì không được đoán"))

    def count(self, name, n):
        (self.usb / name / "urbnum").write_text(f"{n}\n")

    def test_only_real_mouse_and_keyboard_count(self):
        self.assertFalse(self.d.touched())
        self.count("1-3", 900)
        self.assertFalse(self.d.touched())
        self.count("5-1", 101)                    # rung nhẹ một cái
        self.assertFalse(self.d.touched())
        self.count("5-1", 104)
        self.assertTrue(self.d.touched())
        self.assertLess(self.d.quiet(), 1)

    def test_forget_ignores_what_came_before(self):
        self.count("5-2", 150)
        self.d.forget()
        self.assertFalse(self.d.touched())
        self.count("5-2", 152)
        self.assertTrue(self.d.touched())

    def test_guesses_when_there_is_no_usb_input(self):
        desk.USB = self.usb / "khong-co"
        self.assertTrue(desk.DeskTouch(lambda: True).touched())


class RelockTest(unittest.TestCase):
    def setUp(self):
        self.set_hide(True)
        self.d = FakeDesktop()
        self.app = server.App(self.d, None)

    def set_hide(self, on):
        old, server.HIDE_SCREENS = server.HIDE_SCREENS, on
        self.addCleanup(setattr, server, "HIDE_SCREENS", old)

    def test_switched_off_means_screens_never_hidden(self):
        self.set_hide(False)
        with self.assertRaises(server.DesktopError):
            self.app.hide()
        self.app.viewers = {"dang-xem": time.monotonic()}
        self.app.just_locked()
        self.assertEqual(self.app.trusted, set())     # không ai được mở khoá màn hình ở bàn mà không có mật khẩu
        self.assertEqual(self.d.calls, [])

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
        self.assertEqual(self.d.calls, ["stop", "lock", "stop"])

    def test_never_locks_if_not_unlocked_remotely(self):
        self.away(500)
        self.assertEqual(self.d.calls, ["stop"])

    def test_hidden_screens_stay_dark_until_locked(self):
        """Màn hình ở bàn đang tắt thì không được ngừng quay suông, vì như vậy màn hình bật lại mà máy chưa khoá."""
        self.app.hide()
        self.away(40)
        self.assertEqual(self.d.calls, ["hide"])
        self.away(130)
        self.assertEqual(self.d.calls, ["hide", "stop"])     # stop của Desktop tự khoá trước khi bật màn hình lại
        self.assertFalse(self.app.relock)

    def test_desk_user_is_not_locked_out_again(self):
        """Có người chạm chuột nên máy khoá, rồi họ mở lại ngay: không được khoá thêm lần nữa."""
        self.app.hide()
        self.d.on_locked()
        self.d.hidden = False
        self.away(500)
        self.assertNotIn("lock", self.d.calls)

    def test_phone_in_use_when_locked_may_continue(self):
        self.app.viewers = {"dang-xem": time.monotonic(), "da-roi": time.monotonic() - 300}
        self.d.on_locked()
        self.assertEqual(self.app.trusted, {"dang-xem"})

    def test_locked_at_desk_cancels_relock(self):
        self.app.relock, self.d.is_locked = True, True
        self.away(5)
        self.d.is_locked = False
        self.away(500)
        self.assertNotIn("lock", self.d.calls)


class LockedClaudeTest(unittest.TestCase):
    """Dùng Claude khi máy khoá: chỉ điện thoại đã nhập mật khẩu Ubuntu, và chỉ phần chat."""
    SCREEN = {"get_copied", "get_sound", "get_files", "get_download", "post_upload", "post_command", "post_run",
              "post_chat_open", "post_chat_send", "post_chat_stop"}
    CHAT = {"get_chats", "get_chat", "get_chat_step", "get_chat_options", "post_chat_new", "post_chat_say",
            "post_chat_answer", "post_chat_halt", "post_chat_set"}

    def setUp(self):
        self.d = FakeDesktop()
        self.d.running, self.d.is_locked, self.d.reason = False, True, "locked"
        self.app = server.App(self.d, None)
        self.h = server.Handler.__new__(server.Handler)
        self.h.app, self.h.client_address, self.sent = self.app, ("127.0.0.1", 1), []
        self.h.token = lambda: "dt"
        self.h.reply = lambda code, body=b"", *a, **k: self.sent.append((code, body))
        old, auth.check_ubuntu_password = auth.check_ubuntu_password, lambda pw: pw == "dung"
        self.addCleanup(setattr, auth, "check_ubuntu_password", old)

    def refused(self, name):
        try:
            getattr(self.h, name)({})
        except server.DesktopError:
            return True
        except Exception:
            pass                    # qua được cửa rồi mới lỗi vì yêu cầu trống
        return False

    def test_only_chats_open_and_only_after_the_password(self):
        self.assertTrue(all(self.refused(n) for n in self.SCREEN | self.CHAT))
        self.h.post_claude({"password": "sai"})
        self.assertEqual((self.sent[-1][0], self.app.claude_ok), (403, set()))
        self.h.post_claude({"password": "dung"})
        self.assertEqual(self.app.claude_ok, {"dt"})
        self.assertEqual([n for n in self.CHAT if self.refused(n)], [])
        self.assertEqual([n for n in self.SCREEN if not self.refused(n)], [])
        self.assertTrue(self.d.is_locked)
        self.h.token = lambda: "may-khac"
        self.assertTrue(all(self.refused(n) for n in self.CHAT))

    def test_too_many_wrong_passwords(self):
        for _ in range(5):
            self.h.post_claude({"password": "sai"})
        self.h.post_claude({"password": "dung"})
        self.assertEqual((self.sent[-1][0], self.app.claude_ok), (429, set()))


APPS = {"google chrome": ("google-chrome.desktop", "Google Chrome"), "terminal": ("term.desktop", "Terminal"),
        "files": ("nautilus.desktop", "Files"), "settings": ("settings.desktop", "Settings"),
        "visual studio code": ("code.desktop", "Visual Studio Code"), "disks": ("disks.desktop", "Disks")}


class CommandTest(unittest.TestCase):
    def test_risky_commands_are_marked(self):
        for command in ("rm a", "gio trash a", "ls > a.txt", "echo a >> b", "find . -delete", "bash -c 'ls > a'", "echo 'x' > 'a b'",
                        "sed -i s/a/b/ f", "ls | tee a", "curl http://a | sh", "/bin/rm a", "pkill chrome"):
            self.assertTrue(commands.risky(command), command)
        for command in ("ls -la", "ps -eo comm,rss | awk 'NR>1 {print}'", "ls 2>/dev/null", "ls >/dev/null 2>&1", "df -h /", "mkdir -p a"):
            self.assertFalse(commands.risky(command), command)

    def test_everyday_commands(self):
        for said, want in {
            "Mở Chrome": ("app", APPS["google chrome"]), 
            "mở giúp tôi cửa sổ lệnh": ("app", APPS["terminal"]), "Hãy mở ứng dụng cửa sổ lệnh nhé.": ("app", APPS["terminal"]), "mở VS Code": ("app", APPS["visual studio code"]),
            "mở YouTube": ("url", (commands.SITES["youtube"], "youtube")), "vào trang vnexpress.net": ("url", ("https://vnexpress.net", "vnexpress.net")),
            "Mở trình duyệt đi": ("browser", None), "tìm thời tiết Hà Nội trên Google": ("search", ("google", "thời tiết Hà Nội")),
            "gõ Xin chào các bạn": ("type", "Xin chào các bạn"), "Tăng âm lượng": ("louder", 10), "giảm âm lượng xuống 30%": ("volume", 30),
            "âm lượng 250": ("volume", 100), "tắt tiếng": ("mute", True), "bật âm thanh": ("mute", False), "Chụp màn hình giúp tôi": ("shot", None),
            "khoá máy lại": ("lock", None), "khoá hẳn máy": ("lock_fully", None), "khoá máy hẳn nhé": ("lock_fully", None), "khóa máy": ("lock", None), "máy còn bao nhiêu dung lượng": ("disk", None), "mấy giờ rồi?": ("clock", None),
            "đóng cửa sổ này": ("close", None), "tắt máy": ("power", "poweroff"), "khởi động lại máy": ("power", "reboot"),
        }.items():
            self.assertEqual(commands.understand(said, APPS), want, said)

    def test_anything_else_is_left_to_claude(self):
        for said in ("mở Chrome rồi vào báo", "xoá hết tệp trong Downloads", "tắt máy sau 10 phút", "tìm tệp báo cáo", "mở tệp báo cáo tháng 12",
                     "đừng tắt máy", "tắt chrome", "nén thư mục Ảnh", "âm lượng tệp video này là 50", "khoá tệp này"):
            self.assertIsNone(commands.understand(said, APPS), said)

    def commander(self, **plan):
        plan = {"possible": True, "say": "Làm", "command": "echo xong", "danger": False, **plan}
        self.asked = []
        return commands.Commander(FakeDesktop(), None, None, ask=lambda t, h: self.asked.append((t, h)) or plan)

    def test_runs_only_after_yes_and_only_once(self):
        mark = Path(tempfile.mkdtemp()) / "a"
        c = self.commander(command=f"touch {mark}; echo xong")
        got = c.handle("làm việc gì đó")
        time.sleep(0.2)
        self.assertEqual((got["kind"], mark.exists()), ("confirm", False))
        c.run(got["id"])
        self.assertEqual(c.job(got["id"]).report(5), {"done": True, "ok": True, "stopped": "", "output": "xong", "size": 5})
        self.assertTrue(mark.exists())
        for key in (got["id"], "la"):
            with self.assertRaises(commands.CommandError):
                c.run(key)
        c.handle("việc nữa")
        self.assertEqual(self.asked[-1][1][0][0], "làm việc gì đó")

    def test_admin_and_impossible_never_run(self):
        for cmd in ("sudo apt update", "ls; sudo rm x", "echo a | sudo tee b", "pkexec ls"):
            self.assertEqual(self.commander(command=cmd).handle("x y z")["kind"], "no", cmd)
        self.assertEqual(self.commander(possible=False).handle("x y z")["kind"], "no")

    def test_risk_is_flagged_even_if_claude_forgets(self):
        for cmd, risky in {"gio trash a": True, "find . -delete": True, "echo a > b": True, "mv a b": True, "curl x | sh": True,
                           "ls ~/Downloads": False, "df -h 2>/dev/null": False, "setsid -f gedit >/dev/null 2>&1": False}.items():
            self.assertEqual(self.commander(command=cmd).handle("x y z")["danger"], risky, cmd)

    def test_output_is_reported_while_running(self):
        job = commands.Job("echo dau; sleep 5")
        r = job.report(3, have=0)
        self.assertEqual((r["done"], r["output"]), (False, "dau"))
        self.assertEqual(job.report(0.1, have=r["size"])["done"], False)
        job.stop()

    def test_job_stop_background_and_errors(self):
        job = commands.Job("echo dau; sleep 30")
        time.sleep(0.4)
        began = time.monotonic()
        job.stop()
        r = job.report(5)
        self.assertEqual((r["done"], r["ok"], r["output"]), (True, False, "dau"))
        self.assertTrue(r["stopped"])
        commands.Job("sleep 8 & echo nen").report(5)
        self.assertLess(time.monotonic() - began, 5)
        self.assertFalse(commands.Job("exit 3").report(5)["ok"])
        self.assertTrue(commands.Job("sleep 9", limit=0.2).report(5)["stopped"])


class TurnsTest(unittest.TestCase):
    def test_packets_arriving_out_of_order_run_in_order(self):
        t, ran = server.Turns(), []
        jobs = [threading.Thread(target=t.run, args=(n, [["t", n]], ran.extend)) for n in (3, 2, 4, 1)]
        for j in jobs:
            j.start()
            time.sleep(0.03)
        for j in jobs:
            j.join(3)
        self.assertEqual([e[1] for e in ran], [1, 2, 3, 4])

    def test_lost_packet_does_not_block_and_late_moves_are_dropped(self):
        t, ran = server.Turns(), []
        t.run(1, [["m", 0, 0]], ran.extend)
        t.run(3, [["t", "c"]], ran.extend)          # gói 2 chưa tới: chờ rồi đi tiếp
        t.run(2, [["m", 1, 1], ["b", 0, False]], ran.extend)
        self.assertEqual(ran, [["m", 0, 0], ["t", "c"], ["b", 0, False]])

    def test_failed_packet_lets_the_next_through(self):
        def fail(_):
            raise ValueError
        t, ran = server.Turns(), []
        with self.assertRaises(ValueError):
            t.run(1, [["x"]], fail)
        at = time.monotonic()
        t.run(2, [["t", "a"]], ran.extend)
        self.assertTrue(ran and time.monotonic() - at < 0.5)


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

    def test_stays_light_while_congested(self):
        self.trip(0.02)
        for _ in range(100):
            self.trip(0.25)                 # nghẽn 25 giây liền: không được tưởng là mạng thông
        self.assertEqual(self.flow.level, 0)

    def test_near_link_gets_more_frames(self):
        self.assertEqual(self.flow.gap(), stream.FAR_GAP)
        self.trip(0.005)
        self.assertEqual(self.flow.gap(), stream.MIN_GAP)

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
        for mode, level in (("net", 3), ("nhe", 0), ("la", 2)):
            self.assertEqual(stream.Flow(mode).level, level)


class ChatHelp(unittest.TestCase):
    A, B = "aaaaaaaa-0000-4000-8000-000000000001", "bbbbbbbb-0000-4000-8000-000000000002"

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.home = Path(self.tmp.name)
        for d in ("sessions", "projects/-du-an", "projects/-tmp-x"):
            (self.home / d).mkdir(parents=True)
        self.calls = []
        self.chats = chats.Chats(self.home)
        self.chats._code = lambda *a: self.calls.append(a)

    def put(self, chat, *rows, folder="-du-an", end="\n"):
        with open(self.home / "projects" / folder / f"{chat}.jsonl", "a") as f:
            f.write("".join(json.dumps({"cwd": self.tmp.name, "timestamp": "2026-12-28T01:00:00Z", **r}) + end for r in rows))

    def session(self, chat, status, start=None, **more):
        start = start or Path("/proc/self/stat").read_text().rsplit(")", 1)[1].split()[19]
        (self.home / "sessions" / f"{os.getpid()}.json").write_text(json.dumps(
            {"pid": os.getpid(), "sessionId": chat, "procStart": start, "status": status, "entrypoint": "claude-vscode", **more}))

    @staticmethod
    def me(text, **more):
        return {"type": "user", "message": {"content": [{"type": "text", "text": text}]}, **more}

    @staticmethod
    def ai(text, stop="end_turn"):
        return {"type": "assistant", "message": {"content": [{"type": "text", "text": text}], "stop_reason": stop}}

    def items(self, chat):
        return [(i["k"], i["t"]) for i in self.chats.read(chat, 0, "")["items"]]


class ChatTest(ChatHelp):
    def test_state_of_open_and_closed_chats(self):
        self.put(self.A, self.me("sửa"), self.ai("đang sửa", "tool_use"))
        self.put(self.B, self.me("hỏi"), self.ai("xong"))
        for status, want in (("busy", "run"), ("waiting", "wait"), ("idle", "done")):
            self.session(self.A, status)
            self.assertEqual([(r["id"], r["open"], r["state"]) for r in self.chats.listing()],
                             [(self.A, True, want), (self.B, False, "done")])
        self.session(self.A, "busy", start="1")       # số tiến trình cũ nay là của chương trình khác
        self.assertEqual({r["id"]: r["state"] for r in self.chats.listing()}, {self.A: "cut", self.B: "done"})

    def test_automatic_chats_are_left_out(self):
        self.put(self.A, self.me("x"), self.ai("y"), folder="-tmp-x")
        self.assertEqual(self.chats.listing(), [])

    def test_only_what_people_wrote(self):
        self.put(self.A, self.me("<ide_opened_file>a.py</ide_opened_file>\nlàm đi"), self.me("nội bộ", isMeta=True),
                 self.me("<task-notification>x</task-notification>", origin={"kind": "task-notification"}),
                 self.me("việc phụ", isSidechain=True), self.ai("rồi"))
        self.assertEqual(self.items(self.A), [("me", "làm đi"), ("ai", "rồi")])

    def test_half_written_line_waits(self):
        self.put(self.A, self.me("một"))
        self.assertEqual(self.items(self.A), [("me", "một")])
        self.put(self.A, self.ai("hai"), end="")
        self.assertEqual(self.items(self.A), [("me", "một")])
        with open(self.home / "projects/-du-an" / f"{self.A}.jsonl", "a") as f:
            f.write("\nkhông phải json\n")
        self.put(self.A, self.me("ba"))
        self.assertEqual(self.items(self.A), [("me", "một"), ("ai", "hai"), ("me", "ba")])

    def test_waiting_returns_as_soon_as_there_is_news(self):
        self.put(self.A, self.me("một"))
        first = self.chats.read(self.A, 0, "")
        threading.Timer(0.3, lambda: self.put(self.A, self.ai("hai"))).start()
        t = time.monotonic()
        got = self.chats.read(self.A, first["size"], first["mark"], seconds=5)
        self.assertLess(time.monotonic() - t, 1.5)
        self.assertEqual([i["t"] for i in got["items"]], ["hai"])

    def test_queued_message_counts_as_received(self):
        self.put(self.A, self.me("một"))
        before = self.chats.log(self.A).received
        self.assertFalse(self.chats.arrived(self.A, before, seconds=0.2))
        self.put(self.A, {"type": "queue-operation", "operation": "enqueue"})
        self.assertTrue(self.chats.arrived(self.A, before, seconds=0.2))

    def test_bad_ids_are_refused(self):
        for bad in ("", "../../etc/passwd", self.A + "/..", self.A):
            with self.assertRaises(chats.ChatError):
                self.chats.read(bad, 0, "")

    def test_opens_the_right_window(self):
        self.put(self.A, self.me("một"))
        link = f"vscode://anthropic.claude-code/open?session={self.A}"
        self.chats.windows = lambda: [([self.tmp.name], None)]
        self.assertFalse(self.chats.bring(self.A))
        self.chats.windows = lambda: [(["/noi/khac"], 1), ([self.tmp.name], 2)]
        self.assertTrue(self.chats.bring(self.A))
        self.assertEqual(self.calls, [("--open-url", link), ("--open-url", link + "&windowId=2")])
        self.chats.windows = lambda: [(["/noi/khac"], 1), ([self.tmp.name], None)]
        with self.assertRaises(chats.ChatError):       # không chắc cửa sổ nào thì không đoán
            self.chats.bring(self.A)
        self.session(self.A, "idle", entrypoint="cli")
        with self.assertRaises(chats.ChatError):
            self.chats.bring(self.A)

    def test_window_that_holds_an_open_chat(self):
        self.put(self.A, self.me("một"))
        self.session(self.A, "idle")
        self.chats.numbers = lambda: {os.getppid(): 3}
        self.chats.bring(self.A)
        self.assertTrue(self.calls[0][1].endswith("&windowId=3"))

    def test_who_listens(self):
        with socket.socket() as s:
            s.bind(("127.0.0.1", 0))
            s.listen()
            self.assertTrue(chats.listens(os.getpid(), s.getsockname()[1]))
            self.assertFalse(chats.listens(os.getppid(), s.getsockname()[1]))


FAKE_CLAUDE = """#!/usr/bin/python3
import json, sys
def out(**k): print(json.dumps(k), flush=True)
def state(s): out(type="system", subtype="session_state_changed", state=s)
def text(t, i="m1"):
    out(type="stream_event", event={"type": "message_start", "message": {"id": i}})
    out(type="stream_event", event={"type": "content_block_start", "content_block": {"type": "text"}})
    for c in t.split("|"): out(type="stream_event", event={"type": "content_block_delta", "delta": {"type": "text_delta", "text": c}})
    out(type="assistant", message={"id": i, "content": [{"type": "text", "text": t.replace("|", "")}]})
print("args " + " ".join(sys.argv[1:]), file=sys.stderr)
for line in sys.stdin:
    d = json.loads(line)
    if d["type"] == "control_request":
        r = d["request"]
        got = {"models": [{"value": "opus", "displayName": "Opus"}], "commands": [{"name": "compact"}]} if r["subtype"] == "initialize" else {}
        bad = r.get("mode") == "auto"
        out(type="control_response", response={"subtype": "error" if bad else "success", "request_id": d["request_id"], "error": "khong co", "response": got})
        if r["subtype"] == "interrupt": state("idle")
    elif d["type"] == "control_response":
        got = d["response"]["response"]
        text("tra loi " + json.dumps(got, sort_keys=True), "m2"); state("idle")
    else:
        t = d["message"]["content"][-1].get("text", "")
        out(type="user", message=d["message"], uuid=d.get("uuid"), origin=d.get("origin"), isReplay=True)
        state("running")
        if t == "chet" or t.startswith("(Tự chạy tiếp)") and "--resume-dies" in open(sys.argv[0] + ".mode").read(): sys.exit(3)
        if t.startswith("het"):
            out(type="rate_limit_event", rate_limit_info={"status": "rejected", "resetsAt": 4000000000})
            out(type="assistant", error="rate_limit", message={"id": "e", "model": "<synthetic>", "content": [{"type": "text", "text": "het luot"}]})
            out(type="result", is_error=True, result="het luot"); state("idle"); continue
        if t.startswith("rot"): out(type="result", subtype="error_during_execution", is_error=True); state("idle"); continue
        if t == "sai":
            out(type="assistant", error="authentication_failed", message={"id": "e", "model": "<synthetic>", "content": [{"type": "text", "text": "dang nhap lai"}]})
            out(type="result", is_error=True, result="dang nhap lai"); state("idle"); continue
        if t == "chay": out(type="control_request", request_id="q1", request={"subtype": "can_use_tool", "tool_name": "Bash", "input": {"command": "rm x"},
            "permission_suggestions": [{"type": "addDirectories", "directories": ["/"]}, {"type": "addRules", "behavior": "allow", "rules": [{"toolName": "Bash", "ruleContent": "rm x"}]}]})
        elif t == "hoi": out(type="control_request", request_id="q2", request={"subtype": "can_use_tool", "tool_name": "AskUserQuestion",
            "input": {"questions": [{"question": "Mau?", "options": [{"label": "Do"}]}]}})
        elif t == "viet do": text("mot phan")
        elif t not in ("lau", "tin xếp hàng"): text("xin |chao"); state("idle")
"""


class AgentTest(ChatHelp):
    def setUp(self):
        super().setUp()
        self.program = self.home / "claude"
        self.program.write_text(FAKE_CLAUDE)
        self.program.chmod(0o755)
        (self.home / "claude.mode").write_text("")
        self.inbox = self.home / "tep-gui-claude"
        self.inbox.mkdir()
        self.agents = agent.Agents(self.chats, str(self.program), folder=self.home, inbox=self.inbox)
        self.addCleanup(self.agents.close)
        for name, value in (("may_skip", lambda: False), ("IDLE", 600)):
            old = getattr(agent, name)
            setattr(agent, name, value)
            self.addCleanup(setattr, agent, name, old)

    def until(self, check, seconds=5):
        end = time.monotonic() + seconds
        while not check():
            self.assertLess(time.monotonic(), end, "chờ quá lâu")
            time.sleep(0.01)

    def start(self, text):
        self.put(self.A, self.me("cũ"), self.ai("rồi"))
        self.assertIsNone(self.agents.say(self.A, text))
        return self.agents.get(self.A)

    def test_words_appear_then_give_way_to_the_log(self):
        r = self.start("chào")
        self.until(lambda: r.state == "done" and r.view()["texts"])
        self.assertEqual((r.view()["texts"], r.view()["mine"]), (["xin chao"], ["chào"]))
        self.put(self.A, self.me("chào", timestamp="2099-01-01T00:00:00Z"), self.ai("xin chao"))
        got = self.chats.read(self.A, 0, "")
        self.assertEqual([i["t"] for i in got["items"]], ["cũ", "rồi", "chào", "xin chao"])
        self.assertEqual((got["live"]["texts"], got["live"]["mine"], got["where"], got["state"]), ([], [], "phone", "done"))

    def test_permission_is_asked_and_answered_once(self):
        for do, want in (("allow", {"behavior": "allow", "updatedInput": {"command": "rm x"}}),
                         ("always", {"behavior": "allow", "updatedInput": {"command": "rm x"}, "updatedPermissions": [
                             {"type": "addRules", "behavior": "allow", "rules": [{"toolName": "Bash", "ruleContent": "rm x"}]}]})):
            r = self.start("chay")
            self.until(lambda: r.asks)
            a = r.view()["asks"][0]
            self.assertEqual((r.state, a["detail"], a["always"]), ("wait", "rm x", "Luôn cho phép: rm x"))
            r.answer("q1", do)
            self.until(lambda: r.state == "done")
            self.assertEqual(json.loads(r.view()["texts"][-1].removeprefix("tra loi ")), want)
            with self.assertRaises(chats.ChatError):
                r.answer("q1", "allow")

    def test_refusing_with_a_word_of_advice(self):
        r = self.start("chay")
        self.until(lambda: r.asks)
        r.answer("q1", "deny", "dùng mv")
        self.until(lambda: r.state == "done")
        got = json.loads(r.view()["texts"][-1].removeprefix("tra loi "))
        self.assertEqual((got["behavior"], got.get("interrupt")), ("deny", None))
        self.put(self.A, {"type": "user", "message": {"content": [{"type": "tool_result", "tool_use_id": "x", "is_error": True, "content": got["message"]}]}})
        self.assertEqual(self.items(self.A)[-1], ("me", "dùng mv"))

    def test_only_real_questions_are_answered(self):
        r = self.start("hoi")
        self.until(lambda: r.asks)
        r.answer("q2", "allow", answers={"Mau?": "Do", "la": "x"})
        self.until(lambda: r.state == "done")
        self.assertIn('"answers": {"Mau?": "Do"}', r.view()["texts"][-1])

    def test_stop_and_modes(self):
        r = self.start("lau")
        self.until(lambda: r.state == "run")
        r.halt()
        self.until(lambda: r.state == "done")
        r.set(mode="acceptEdits")
        self.until(lambda: r.mode == "acceptEdits")
        r.set(mode="auto")
        self.until(lambda: "Không đổi được" in r.notice)
        self.assertEqual(r.mode, "acceptEdits")
        for bad in ("bypassPermissions", "la"):        # không hỏi gì: chỉ khi người dùng đã tự bật trong VS Code
            with self.assertRaises(chats.ChatError):
                r.set(mode=bad)

    def test_claude_dying_is_told_and_the_chat_can_go_on(self):
        r = self.start("chet")
        self.until(lambda: r.ended)
        self.assertIn("hãy gửi lại: chet", r.notice)
        self.assertIsNone(self.agents.get(self.A))
        self.assertIsNone(self.agents.say(self.A, "chào"))
        self.assertIsNot(self.agents.get(self.A), r)

    def test_message_sent_while_closing_is_not_lost(self):
        r = self.start("chào")
        self.until(lambda: r.state == "done")
        r.closing = True
        threading.Timer(0.3, r.close).start()
        self.assertIsNone(self.agents.say(self.A, "nữa"))
        self.assertEqual(self.agents.get(self.A).view()["mine"], ["nữa"])

    def test_one_holder_at_a_time(self):
        self.put(self.A, self.me("một"))
        self.session(self.A, "idle")
        self.assertEqual(self.agents.say(self.A, "chào"), "take")
        self.session(self.A, "busy")
        self.assertEqual(self.agents.say(self.A, "chào", take=True), "screen")
        self.session(self.A, "idle", entrypoint="cli")
        with self.assertRaises(chats.ChatError):
            self.agents.say(self.A, "chào", take=True)
        self.assertEqual(self.agents.all, {})
        other = subprocess.Popen(["sleep", "30"])
        self.addCleanup(other.kill)
        (self.home / "sessions" / f"{os.getpid()}.json").unlink()
        (self.home / "sessions" / f"{other.pid}.json").write_text(json.dumps({
            "pid": other.pid, "sessionId": self.A, "status": "idle", "entrypoint": "claude-vscode",
            "procStart": Path(f"/proc/{other.pid}/stat").read_text().rsplit(")", 1)[1].split()[19]}))
        threading.Thread(target=other.wait, daemon=True).start()
        self.assertIsNone(self.agents.say(self.A, "chào", take=True))
        self.assertEqual(other.wait(3), -15)

    def test_gives_way_when_vs_code_opens_the_chat(self):
        r = self.start("chào")
        self.until(lambda: r.state == "done")
        self.agents.tidy()
        self.assertFalse(r.closing)
        self.session(self.A, "idle")
        self.agents.tidy()
        self.until(lambda: r.ended)

    def test_going_back_to_vs_code_refuses_what_is_waiting(self):
        for word in ("chay", "hoi"):
            r = self.start(word)
            self.until(lambda: r.asks)
            self.agents.release(self.A)
            self.assertTrue(r.ended)
            got = json.loads(r.texts[-1]["t"].removeprefix("tra loi "))
            self.assertEqual((got["behavior"], got["interrupt"]), ("deny", True))
            self.assertIsNone(self.agents.get(self.A))

    def test_running_work_is_not_cut_by_going_back(self):
        r = self.start("lau")
        self.until(lambda: r.state == "run")
        with self.assertRaises(chats.ChatError):
            self.agents.release(self.A)
        r.halt()
        self.until(lambda: r.state == "done")
        r = self.start("chay")
        self.until(lambda: r.asks)
        r.tasks = ["việc nền"]                         # còn việc nền thì giữ nguyên, kể cả câu đang hỏi
        with self.assertRaises(chats.ChatError):
            self.agents.release(self.A)
        self.assertEqual((list(r.asks), r.ended), (["q1"], False))

    def test_new_chat(self):
        with self.assertRaises(chats.ChatError):
            self.agents.new("/etc", "chào")
        with self.assertRaises(chats.ChatError):
            self.agents.new(str(Path.home()), "  ".strip())
        chat = self.agents.new(str(Path.home()), "chào\nbạn")
        got = self.chats.read(chat, 0, "")
        self.assertEqual((got["name"], got["items"], got["where"]), ("chào", [], "phone"))
        self.assertEqual([(c["id"], c["name"]) for c in self.chats.listing()], [(chat, "chào")])
        self.until(lambda: self.agents.commands)
        self.assertEqual(self.agents.options(chat)["commands"][0]["name"], "compact")

    # --- Effort, tệp, tệp dự án ---
    def test_effort_is_changed_live_and_kept(self):
        r = self.start("chào")
        self.until(lambda: r.state == "done")
        got = self.agents.set(self.A, effort="max", model="opus")
        self.assertEqual((got["picked"], got["model"]), ({"model": "opus", "effort": "max"}, "opus"))
        with self.assertRaises(chats.ChatError):
            self.agents.set(self.A, effort="la")
        r.close()
        self.until(lambda: r.ended)
        self.agents.say(self.A, "nữa")                  # mở lại sau khi rảnh lâu: vẫn đúng lựa chọn cũ
        args = " ".join(map(str, self.agents.get(self.A).p.args))
        self.assertIn("--model opus --effort max --add-dir", args)
        self.until(lambda: self.agents.get(self.A).state == "done")
        self.agents.release(self.A)                     # về VS Code thì để bên đó chọn
        self.assertEqual(self.agents.chosen(self.A)["picked"], {"model": "", "effort": ""})

    def test_files_go_with_the_message(self):
        name = self.agents.receive("../báo cáo.txt", io.BytesIO(b"abc"), 3)
        self.assertEqual((name, (self.inbox / name).read_bytes()), ("báo cáo.txt", b"abc"))
        plain = self.agents.receive("a.txt", io.BytesIO(b"x"), 1)
        self.assertEqual(self.agents._with_files("xem", [name, plain]), f'xem\n\n@"{self.inbox}/báo cáo.txt"\n@{self.inbox}/a.txt')
        for bad in (["../claude"], ["khong-co"], [5], [plain] * 11):
            with self.assertRaises(chats.ChatError):
                self.agents._with_files("x", bad)
        with self.assertRaises(chats.ChatError):
            self.agents.receive("to.bin", io.BytesIO(b""), agent.MAX_FILE + 1)

    def test_project_files(self):
        root = self.home / "du an"
        for f in ("app.py", "src/Bao cao.md", "src/app.js", ".env", ".git/x", "node_modules/app.js"):
            (root / f).parent.mkdir(parents=True, exist_ok=True)
            (root / f).write_text("")
        self.assertEqual(agent.project_files(str(root), ""), ["app.py", "src/app.js", "src/Bao cao.md"])
        self.assertEqual(agent.project_files(str(root), "APP"), ["app.py", "src/app.js"])
        self.assertEqual(agent.project_files(str(root), "src cao"), ["src/Bao cao.md"])
        self.assertEqual(agent.mention("src/Bao cao.md"), '@"src/Bao cao.md"')
        with self.assertRaises(chats.ChatError):
            self.agents.find("", "/etc", "")

    # --- Tự chạy tiếp ---
    def auto(self, word):
        self.put(self.A, self.me("cũ"), self.ai("rồi"))
        self.agents.set(self.A, auto=True)
        self.agents.say(self.A, word)
        r = self.agents.get(self.A)
        self.until(lambda: r.state == "done")
        return self.agents.keep.get(self.A)

    def test_interrupted_turn_is_booked_only_when_asked(self):
        k = self.auto("het")
        self.assertEqual((k["why"], k["at"]), ("limit", 4000000060))
        self.assertEqual(self.chats.read(self.A, 0, "")["auto"], {"on": True, "at": 4000000060, "why": "limit"})
        k = self.auto("rot")
        self.assertEqual((k["why"], 50 < k["at"] - time.time() < 70), ("net", True))
        self.assertNotIn("at", self.auto("sai"))         # phải đăng nhập lại: chạy tiếp cũng vô ích
        self.agents.set(self.A, auto=False)
        self.agents.say(self.A, "rot")
        self.until(lambda: self.agents.get(self.A).state == "done")
        self.assertNotIn("at", self.agents.keep.get(self.A))

    def due(self):
        self.agents.keep.put(self.A, at=1)
        self.agents.checking.acquire()
        self.agents._go_on()

    def test_goes_on_by_itself(self):
        self.auto("rot")
        self.due()
        r = self.agents.get(self.A)
        self.assertIn(keep.GO_ON, [m["t"] for m in r.mine])
        self.until(lambda: r.state == "done")
        self.assertEqual({k: v for k, v in self.agents.keep.get(self.A).items() if k in ("at", "tries", "why", "busy")}, {})

    def test_keeps_trying_while_the_network_is_still_down(self):
        self.auto("rot")
        (self.home / "claude.mode").write_text("--resume-dies")
        r = self.agents.get(self.A)
        self.due()
        self.until(lambda: r.ended)
        k = self.agents.keep.get(self.A)
        self.assertEqual((k["why"], k["tries"], k["at"] > time.time() + 100), ("died", 2, True))
        self.assertNotIn("gửi lại", r.notice)

    def test_dying_mid_turn_goes_on_unless_a_message_was_lost(self):
        self.agents.keep.put(self.A, auto=True)
        for more, want in ((None, "died"), ("tin xếp hàng", None)):
            r = self.start("viet do")                    # Claude đã trả lời một phần, điện thoại không mở xem
            self.until(lambda: r.texts)
            if more:
                r.say(more)
            r.p.kill()
            self.until(lambda: r.ended)
            self.assertEqual(self.agents.keep.get(self.A).get("why"), want)
            self.assertEqual("gửi lại" in r.notice, bool(more))

    def test_does_not_go_on_after_the_user_took_over(self):
        for row in (self.me("tự làm", timestamp="2099-01-01T00:00:00Z"), self.me("[Request interrupted by user]")):
            self.auto("rot")
            self.agents.keep.put(self.A, seen=self.chats.log(self.A).last("me")["at"])
            self.put(self.A, row)
            self.due()
            self.assertNotIn("at", self.agents.keep.get(self.A))
            self.assertNotIn(keep.GO_ON, [m["t"] for m in self.agents.get(self.A).mine])

    def test_gives_up_after_many_tries(self):
        self.auto("rot")
        for _ in keep.WAITS:
            self.agents.keep.broke(self.A, "net")
        self.assertEqual({k: v for k, v in self.agents.keep.get(self.A).items() if k in ("at", "why")}, {"why": "gave"})

    def test_stopping_by_hand_is_not_an_interruption(self):
        self.agents.keep.put(self.A, auto=True)
        r = self.start("lau")
        self.until(lambda: r.state == "run")
        r.halt()
        self.until(lambda: r.state == "done")
        self.assertNotIn("at", self.agents.keep.get(self.A))

    def test_goes_on_after_the_machine_was_off(self):
        self.agents.keep.put(self.A, auto=True)
        self.agents.keep.put(self.B, auto=True)
        self.start("lau")
        self.put(self.A, self.me("lau"))
        self.agents.close()                              # tắt giữa chừng
        self.put(self.B, self.me("x"), self.ai("xong"))
        self.agents.keep.put(self.B, busy=True)
        later = agent.Agents(self.chats, str(self.program), folder=self.home, inbox=self.inbox)
        self.addCleanup(later.close)
        later.wake()
        self.assertEqual((later.keep.get(self.A)["why"], later.keep.get(self.A)["at"] > time.time()), ("off", True))
        self.assertNotIn("at", later.keep.get(self.B))   # đã xong trước khi tắt
        self.assertEqual(stat.S_IMODE((self.home / "chats.json").stat().st_mode), 0o600)

    def test_bad_pictures_are_refused(self):
        for bad in (["data:text/html,x"], [5], ["QQ=="] * 5):
            with self.assertRaises(chats.ChatError):
                agent.message("x", bad)
        self.assertEqual(agent.message("", ["QQ=="])[0]["source"]["data"], "QQ==")


class SharedTest(ChatHelp):
    """Điện thoại và VS Code dùng chung một tiến trình Claude qua cầu nối. Ở đây bài thử đóng vai VS Code."""
    def setUp(self):
        super().setUp()
        old, state = os.environ.get("XDG_RUNTIME_DIR"), os.environ.pop(bridge.STATE, None)     # chạy thử từ trong chat Claude thì có sẵn biến này
        self.addCleanup(lambda: state and os.environ.update({bridge.STATE: state}))
        os.environ["XDG_RUNTIME_DIR"] = self.tmp.name
        self.addCleanup(lambda: os.environ.update(XDG_RUNTIME_DIR=old) if old else os.environ.pop("XDG_RUNTIME_DIR"))
        program = self.home / "claude"
        program.write_text(FAKE_CLAUDE)
        program.chmod(0o755)
        (self.home / "claude.mode").write_text("")
        self.code = subprocess.Popen([Path(server.__file__).with_name("bridge.py"), program, "--input-format", "stream-json"],
                                     stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
        self.addCleanup(lambda: (self.code.kill(), self.code.wait(), self.code.stdin.close(), self.code.stdout.close()))
        self.seen = []
        threading.Thread(target=lambda: [self.seen.append(json.loads(l)) for l in self.code.stdout], daemon=True).start()
        self.until(lambda: list(bridge.folder().glob("*.sock")))
        self.pid = int(next(bridge.folder().glob("*.sock")).stem)
        self.send(type="control_request", request_id="vs1", request={"subtype": "initialize"})
        self.until(lambda: self.seen)
        self.put(self.A, self.me("cũ"), self.ai("rồi"))
        (self.home / "sessions" / f"{self.pid}.json").write_text(json.dumps({
            "pid": self.pid, "sessionId": self.A, "status": "idle", "entrypoint": "claude-vscode", "cwd": self.tmp.name,
            "procStart": Path(f"/proc/{self.pid}/stat").read_text().rsplit(")", 1)[1].split()[19]}))
        self.agents = agent.Agents(self.chats, "/khong/co")      # lỡ chạy Claude riêng thì hỏng ngay
        self.addCleanup(self.agents.close)

    def until(self, check, seconds=5):
        end = time.monotonic() + seconds
        while not check():
            self.assertLess(time.monotonic(), end, "chờ quá lâu")
            time.sleep(0.01)

    def send(self, **o):
        self.code.stdin.write(json.dumps(o).encode() + b"\n")
        self.code.stdin.flush()

    def say(self, text):
        self.send(type="user", uuid="vs", message={"role": "user", "content": [{"type": "text", "text": text}]})

    def got(self, kind, **has):
        return [d for d in self.seen if d["type"] == kind and all(d.get(k) == v for k, v in has.items())]

    def test_phone_message_shows_in_vs_code(self):
        self.assertIsNone(self.agents.say(self.A, "từ điện thoại"))
        self.until(lambda: self.got("assistant"))
        u = self.got("user")[0]
        self.assertEqual((u["message"]["content"][0]["text"], u["origin"], u["isReplay"]), ("từ điện thoại", {"kind": "human"}, True))
        self.assertTrue(u["uuid"])
        r = self.agents.get(self.A)
        self.until(lambda: r.state == "done" and r.view()["texts"] == ["xin chao"])
        self.assertTrue(self.chats.read(self.A, 0, "")["shared"])
        self.assertEqual([c["name"] for c in r.commands], ["compact"])
        self.assertEqual(self.got("system", subtype="session_state_changed"), [])   # VS Code không hỏi thì không thấy

    def test_phone_may_change_effort_but_no_other_setting(self):
        self.chats.read(self.A, 0, "")
        self.assertEqual(self.agents.chosen(self.A)["picked"], {"model": "", "effort": None})
        self.assertEqual(self.agents.set(self.A, effort="low")["picked"]["effort"], "low")
        ok = {"subtype": "apply_flag_settings", "settings": {"effortLevel": None}}
        self.assertTrue(bridge.may_ask(ok))
        for bad in ({"effortLevel": "x"}, {"effortLevel": "low", "env": {}}, {"permissions": {}}, None):
            self.assertFalse(bridge.may_ask({**ok, "settings": bad}))
        self.assertFalse(bridge.may_ask({"subtype": "get_settings"}))

    def test_vs_code_message_shows_on_the_phone(self):
        self.chats.read(self.A, 0, "")
        r = self.agents.get(self.A)
        self.say("từ máy")
        self.until(lambda: r.view()["texts"] == ["xin chao"])

    def test_a_reply_already_in_the_log_is_not_a_notice(self):
        self.agents.say(self.A, "lau")
        r = self.agents.get(self.A)
        r._take({"type": "result", "result": "rồi"})      # kết quả lượt trước tới muộn
        self.assertEqual(self.chats.read(self.A, 0, "")["live"]["notice"], "")

    def test_either_side_may_answer_once(self):
        self.say("chay")                              # hỏi trước khi điện thoại mở chat
        self.until(lambda: self.got("control_request"))
        self.chats.read(self.A, 0, "")
        r = self.agents.get(self.A)
        self.until(lambda: r.asks and r.state == "wait")
        r.answer("q1", "allow")
        self.until(lambda: self.got("control_cancel_request", request_id="q1"))
        self.send(type="control_response", response={"subtype": "success", "request_id": "q1", "response": {"behavior": "deny"}})
        self.until(lambda: r.state == "done")
        self.say("chay")
        self.until(lambda: r.asks)
        self.send(type="control_response", response={"subtype": "success", "request_id": "q1", "response": {"behavior": "deny"}})
        self.until(lambda: not r.asks and r.state == "done")
        said = [b["text"] for d in self.got("assistant") for b in d["message"]["content"]]
        self.assertEqual([json.loads(t.removeprefix("tra loi "))["behavior"] for t in said], ["allow", "deny"])

    def test_phone_requests_are_not_answered_to_vs_code(self):
        self.assertIsNone(self.agents.say(self.A, "lau"))
        r = self.agents.get(self.A)
        self.until(lambda: r.state == "run")
        r.halt()
        self.until(lambda: r.state == "done")
        self.assertEqual([d["response"]["request_id"] for d in self.got("control_response")], ["vs1"])

    def test_leaving_never_stops_vs_code(self):
        self.agents.say(self.A, "lau")
        r = self.agents.get(self.A)
        self.agents.release(self.A)
        self.assertFalse(r.ended)
        self.agents.close()
        self.until(lambda: r.ended)
        self.assertIsNone(self.code.poll())
        self.say("chào")
        self.until(lambda: self.got("assistant"))
        self.code.stdin.close()                       # VS Code đóng tab
        self.assertEqual(self.code.wait(5), 0)
        self.assertEqual(list(bridge.folder().glob("*.sock")), [])

    def test_exit_code_signals_and_other_commands_pass_through(self):
        self.say("chet")
        self.assertEqual(self.code.wait(5), 3)
        path = Path(server.__file__).with_name("bridge.py")
        self.assertEqual(subprocess.run([path, "/bin/echo", "auth", "status"], capture_output=True, text=True).stdout, "auth status\n")
        p = subprocess.Popen([path, "/bin/sleep", "30 --input-format stream-json"], stderr=subprocess.DEVNULL)
        self.assertEqual(p.wait(5), 1)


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
