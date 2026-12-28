#!/usr/bin/python3
"""Điều khiển máy Ubuntu này từ iPhone bằng Safari.

  ./server.py               chạy (dừng bằng Ctrl+C)
  ./server.py dat-mat-khau  tự đặt mật khẩu đăng nhập
  ./server.py mat-khau-moi  để máy tạo mật khẩu ngẫu nhiên mới
  ./server.py dia-chi       hiện địa chỉ và mã vuông để mở trên iPhone
  ./server.py tu-chay       tự chạy mỗi khi đăng nhập vào máy
  ./server.py bo-tu-chay    thôi tự chạy
"""
import argparse
import getpass
import ipaddress
import json
import logging
import os
import signal
import socket
import ssl
import subprocess
import sys
import threading
import time
from collections import OrderedDict
from concurrent.futures import ThreadPoolExecutor
from http.cookies import SimpleCookie
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, quote, urlsplit

from gi.repository import GLib

import agent
import auth
import chats
import commands
import files
import stream
from desktop import Desktop, DesktopError
from sound import Sound

WEB = Path(__file__).resolve().parent / "web"
STATIC = {
    "/": ("index.html", "text/html; charset=utf-8"),
    "/app.js": ("app.js", "text/javascript; charset=utf-8"),
    "/style.css": ("style.css", "text/css; charset=utf-8"),
    "/icon.png": ("icon.png", "image/png"),
}
TAILSCALE_NET = ipaddress.ip_network("100.64.0.0/10")
MAX_BODY = 256 * 1024
MAX_CHAT = 12 * 1024 * 1024    # tin nhắn cho Claude có thể kèm ảnh
STOP_AFTER = 30     # giây không ai xem thì ngừng quay màn hình
MUTE_AFTER = 5      # giây không ai nghe thì ngừng lấy âm thanh
STILL_VIEWING = 40  # giây kể từ lần cuối thấy iPhone, vẫn coi là đang điều khiển
RELOCK_AFTER = 120  # giây không ai xem thì khoá lại máy đã mở khoá từ xa
# Tắt màn hình ở bàn trong lúc dùng từ điện thoại. Đang khoá lại, vì ngày 2026-12-28 GNOME trên máy thật bị sập
# 18 giây sau khi làm việc này, mất mọi ứng dụng đang mở. Đừng bật nếu chưa đổi sang cách không thêm, gỡ màn hình.
HIDE_SCREENS = False
log = logging.getLogger("server")


class Turns:
    """iPhone gửi nhiều gói thao tác cùng lúc cho nhanh; ở đây xếp lại đúng thứ tự đã bấm."""

    def __init__(self):
        self.cond, self.done = threading.Condition(), 0

    def run(self, n, events, act):
        with self.cond:
            # Gói trước bị mất trên đường thì chỉ chờ một lúc rồi đi tiếp.
            self.cond.wait_for(lambda: self.done >= n - 1, 1.5)
            if n <= self.done:          # tới quá muộn: con trỏ đã ở chỗ mới, đừng kéo nó về chỗ cũ
                events = [e for e in events if e[0] != "m"]
            try:
                act(events)
            finally:
                self.done = max(self.done, n)
                self.cond.notify_all()


class App:
    def __init__(self, desktop, sessions, sound=None, root=None, inbox=None, folder=None, claude_inbox=None):
        self.desktop, self.sessions, self.sound = desktop, sessions, sound
        self.root, self.inbox = root or Path.home(), inbox
        self.throttle = auth.Throttle()
        self.last_seen, self.relock = 0.0, False
        desktop.on_locked = self.just_locked
        self.viewers = {}     # lần cuối mỗi iPhone điều khiển lúc máy đang mở
        self.trusted = set()  # iPhone đã nhập đúng mật khẩu Ubuntu trong lần đăng nhập này
        self.claude_ok = set()  # iPhone đã nhập đúng mật khẩu Ubuntu: được dùng Claude cả khi máy khoá
        self.commander = commands.Commander(desktop, self.hide if HIDE_SCREENS else None, self.lock_now)
        self.chats, self.chat_lock, self.chat_monitor = chats.Chats(), threading.Lock(), None
        self.agents = agent.Agents(self.chats, folder=folder, inbox=claude_inbox)
        self.flows = {}       # mỗi iPhone đang xem có một luồng hình
        self.turns = OrderedDict()   # thứ tự thao tác của mỗi trang đang mở
        self.turns_lock = threading.Lock()

    def turn(self, key):
        with self.turns_lock:
            t = self.turns.setdefault(key, Turns())
            self.turns.move_to_end(key)
            while len(self.turns) > 20:
                self.turns.popitem(last=False)
            return t

    def watch(self):
        """Mỗi 5 giây: không còn ai xem thì ngừng quay, rồi khoá lại nếu cần."""
        away = time.monotonic() - self.last_seen
        try:
            self.agents.tidy()
            self.agents.go_on()
            if self.sound and time.monotonic() - self.sound.last_used > MUTE_AFTER:
                self.sound.stop()
            if away > STOP_AFTER and self.desktop.running and not self.desktop.hidden:
                self.desktop.stop("idle")
            if self.relock and self.desktop.locked():
                self.relock = False     # ai đó đã khoá tại máy rồi
            elif self.relock and away > RELOCK_AFTER:
                self.lock_now()
        except Exception:
            log.exception("lỗi khi dọn phiên")
        return True

    def just_locked(self):
        """Máy vừa khoá ở bàn. Từ đây ai mở ở bàn thì cứ để họ dùng, đừng khoá lại sau lưng họ.

        iPhone nào đang điều khiển lúc đó thì được dùng tiếp mà không phải nhập mật khẩu Ubuntu.
        """
        self.relock = False
        if not HIDE_SCREENS:
            return
        now = time.monotonic()
        self.trusted |= {t for t, at in self.viewers.items() if now - at < STILL_VIEWING}

    def lock_now(self):
        """Khoá hẳn: màn hình ở bàn hiện màn hình khoá, điện thoại cũng không xem được."""
        if not self.desktop.hidden:       # đang tắt màn hình ở bàn thì stop() tự khoá trước
            self.desktop.lock_screen()
        self.desktop.stop("locked")
        self.relock = False

    def hide(self):
        """Tắt màn hình ở bàn, điện thoại vẫn dùng tiếp."""
        if not HIDE_SCREENS:
            raise DesktopError("Chức năng này đang tạm tắt.")
        self.desktop.hide_screens()
        self.relock = True

    def open_for_phone(self):
        """Máy đang khoá: mở cho điện thoại dùng, màn hình ở bàn vẫn tắt."""
        if not self.desktop.locked():
            return
        if HIDE_SCREENS:
            self.desktop.unlock_hidden()
        else:
            self.desktop.unlock_screen()
        self.relock = True


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    timeout = 60
    app = None
    disable_nagle_algorithm = True     # gửi trả lời ngay, không chờ gom gói

    def setup(self):
        # Bắt tay TLS ở luồng riêng, để một máy chậm không làm nghẽn máy khác.
        self.request.settimeout(10)
        self.request.do_handshake()
        super().setup()

    def log_message(self, fmt, *args):
        log.debug("%s %s", self.client_address[0], fmt % args)

    # --- Trả lời ---------------------------------------------------------
    def reply(self, code, body=b"", ctype="application/json", headers=()):
        if isinstance(body, dict):
            body = json.dumps(body, ensure_ascii=False).encode()
        self.send_response(code)
        if code != 204:
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Content-Security-Policy",
                         "default-src 'self'; img-src 'self' data: blob:; frame-ancestors 'none'")
        for k, v in headers:
            self.send_header(k, v)
        self.end_headers()
        if code != 204:
            self.wfile.write(body)

    def error(self, code, message, **extra):
        self.reply(code, {"error": message, **extra})

    def token(self):
        try:
            c = SimpleCookie(self.headers.get("Cookie", "")).get("phien")
        except Exception:
            return ""
        return c.value if c else ""

    def allowed(self):
        """Chỉ nhận máy trong mạng nội bộ, hoặc máy đi qua mạng riêng Tailscale."""
        ip = ipaddress.ip_address(self.client_address[0])
        if ip in TAILSCALE_NET:
            # Vài nhà mạng cũng dùng dải này, nên phải đúng là đi vào bằng địa chỉ Tailscale của máy.
            return self.connection.getsockname()[0] == tailscale_ip()
        return ip.is_private or ip.is_loopback

    # --- Đường dẫn -------------------------------------------------------
    def do_GET(self):
        self.route("GET")

    def do_POST(self):
        self.route("POST")

    def route(self, method):
        try:
            if not self.allowed():
                self.close_connection = True
                return self.error(403, "Chỉ dùng được trong mạng nội bộ hoặc qua Tailscale.")
            url = urlsplit(self.path)
            if method == "GET" and url.path in STATIC:
                name, ctype = STATIC[url.path]
                return self.reply(200, (WEB / name).read_bytes(), ctype)
            upload = method == "POST" and url.path in ("/api/upload", "/api/chat_file")
            signed = self.app.sessions.valid(self.token())
            big = signed and url.path in ("/api/chat_say", "/api/chat_new")
            data = self.read_json(MAX_CHAT if big else MAX_BODY) if method == "POST" and not upload else None
            if method == "POST" and url.path == "/api/login":
                return self.login(data)
            self.close_connection |= upload    # lỡ từ chối thì không đọc tiếp phần tệp gửi dở
            if not signed:
                return self.error(401, "Bạn cần đăng nhập lại.")
            self.app.last_seen = time.monotonic()
            if self.app.desktop.running:
                self.app.viewers[self.token()] = self.app.last_seen
            fn = getattr(self, f"{method.lower()}_{url.path.removeprefix('/api/')}", None)
            if not url.path.startswith("/api/") or fn is None:
                return self.error(404, "Không có mục này.")
            fn(data if data is not None else parse_qs(url.query))
        except (BrokenPipeError, ConnectionResetError, TimeoutError, ssl.SSLError):
            self.close_connection = True
        except DesktopError as e:
            self.error(409, str(e), reason=self.app.desktop.reason)
        except (files.FileError, commands.CommandError, chats.ChatError) as e:
            log.info("không làm được %s: %s", urlsplit(self.path).path, e)
            self.error(400, str(e))
        except (ValueError, KeyError, TypeError, IndexError) as e:
            log.warning("yêu cầu không hợp lệ: %s", e)
            self.error(400, "Yêu cầu không hợp lệ.")
        except Exception:
            log.exception("lỗi khi xử lý %s", self.path)
            self.error(500, "Máy Ubuntu gặp lỗi, xem chi tiết ở cửa sổ đang chạy công cụ.")

    def read_json(self, limit=MAX_BODY):
        try:
            size = int(self.headers.get("Content-Length", 0))
        except ValueError:
            size = -1
        # Bắt buộc kiểu JSON: trang web khác không gửi lén được yêu cầu loại này.
        if not 0 <= size <= limit or self.headers.get("Content-Type") != "application/json":
            self.close_connection = True
            raise ValueError("nội dung gửi lên không đúng dạng")
        data = json.loads(self.rfile.read(size) or b"{}")
        if not isinstance(data, dict):
            raise ValueError("nội dung gửi lên không đúng dạng")
        return data

    def guarded(self, key, check, wrong):
        """Kiểm tra mật khẩu có giới hạn số lần sai. Trả True nếu đúng."""
        t = self.app.throttle
        if wait := t.wait(key):
            self.error(429, f"Sai quá nhiều lần. Thử lại sau {wait} giây.")
            return False
        if not check():
            t.fail(key)
            log.warning("sai mật khẩu từ %s", self.client_address[0])
            self.error(403, wrong)
            return False
        t.ok(key)
        return True

    def login(self, data):
        pw = str(data.get("password", ""))[:200]
        if self.guarded(("login", self.client_address[0]),
                        lambda: self.app.sessions.check_password(pw), "Mật khẩu chưa đúng."):
            log.info("%s đã đăng nhập", self.client_address[0])
            self.reply(200, {"ok": True}, headers=[("Set-Cookie", self.new_cookie(data.get("remember") is True))])

    def new_cookie(self, remember):
        age = auth.REMEMBER_DAYS * 86400 if remember else auth.SESSION_HOURS * 3600
        return (f"phien={self.app.sessions.create(remember)}; Path=/; HttpOnly; Secure; "
                f"SameSite=Strict; Max-Age={age}")

    def post_logout(self, _):
        self.app.sessions.drop(self.token())
        self.app.trusted.discard(self.token())
        self.app.claude_ok.discard(self.token())
        self.app.viewers.pop(self.token(), None)
        self.app.desktop.stop("idle")
        if self.app.relock:
            self.app.lock_now()
        self.reply(200, {"ok": True})

    def get_state(self, _):
        d = self.app.desktop
        self.reply(200, {"locked": d.locked(), "running": d.running, "reason": d.reason,
                         "monitors": d.monitors(), "monitor": d.monitor, "hidden": d.hidden,
                         "trusted": self.token() in self.app.trusted, "claude": self.token() in self.app.claude_ok,
                         "can_hide": HIDE_SCREENS, "quiet": round(d.desk.quiet(), 1)})

    def post_start(self, data):
        self.app.desktop.start(data.get("monitor"))
        self.get_state(None)

    def post_unlock(self, data):
        pw, known = str(data.get("password", ""))[:500], self.token() in self.app.trusted
        if known or self.guarded("unlock", lambda: auth.check_ubuntu_password(pw), "Mật khẩu Ubuntu chưa đúng."):
            if HIDE_SCREENS:
                self.app.trusted.add(self.token())
            if not known:
                self.app.claude_ok.add(self.token())
            self.app.open_for_phone()
            log.info("%s đã mở máy để dùng từ xa", self.client_address[0])
            self.reply(200, {"ok": True})

    def post_claude(self, data):
        """Cho điện thoại này dùng chat Claude mà không mở khoá máy."""
        pw = str(data.get("password", ""))[:500]
        if self.guarded("unlock", lambda: auth.check_ubuntu_password(pw), "Mật khẩu Ubuntu chưa đúng."):
            self.app.claude_ok.add(self.token())
            log.info("%s được dùng Claude khi máy khoá", self.client_address[0])
            self.reply(200, {"ok": True})

    def post_hide(self, _):
        self.app.hide()
        self.reply(200, {"ok": True})

    def post_show(self, _):
        self.app.desktop.show_screens()
        self.reply(200, {"ok": True})

    def post_lock(self, _):
        self.app.lock_now()
        self.reply(200, {"ok": True})

    def post_input(self, data):
        if ack := data.get("ack"):
            self.take_ack(ack)
        if events := data.get("events"):
            if "n" in data:
                self.app.turn((self.token(), str(data["id"])[:40])).run(int(data["n"]), events, self.app.desktop.input)
            else:
                self.app.desktop.input(events)
        self.reply(204)

    def get_frame(self, q):
        after = int(q.get("seq", ["-1"])[0])
        width = min(max(int(q.get("w", ["1280"])[0]), 320), 3840)
        quality = min(max(int(q.get("q", ["60"])[0]), 20), 90)
        got = self.app.desktop.frame(after, width, quality)
        self.app.last_seen = time.monotonic()
        if got is None:
            return self.reply(204)
        self.reply(200, got[1], "image/jpeg", [("X-Seq", str(got[0]))])


    # --- Chữ, âm thanh, tệp ------------------------------------------------
    def need_screen(self):
        """Máy đang khoá hoặc không chia sẻ thì cũng không cho lấy chữ, tiếng hay tệp."""
        d = self.app.desktop
        if not d.running or d.locked():
            raise DesktopError("Cần mở màn hình Ubuntu trước.")

    def get_copied(self, _):
        self.need_screen()
        self.reply(200, {"text": self.app.desktop.copied_text()})

    def get_sound(self, q):
        self.need_screen()
        try:
            seq, pcm = self.app.sound.read(int(q.get("seq", ["-1"])[0]))
        except OSError:
            return self.error(503, "Không lấy được âm thanh của máy Ubuntu.")
        if not pcm:
            return self.reply(204)
        self.reply(200, pcm, "application/octet-stream", [("X-Seq", str(seq))])

    def get_files(self, q):
        self.need_screen()
        self.reply(200, {"files": files.listing(self.app.root, q.get("path", [""])[0])})

    def get_download(self, q):
        self.need_screen()
        path = files.resolve(self.app.root, q["path"][0])
        if not path.is_file():
            raise files.FileError("Tệp này không còn nữa.")
        try:
            f = open(path, "rb")
        except OSError as e:
            raise files.FileError("Không đọc được tệp này.") from e
        with f:
            size = os.fstat(f.fileno()).st_size
            self.send_response(200)
            self.send_header("Content-Type", "application/octet-stream")
            self.send_header("Content-Length", str(size))
            self.send_header("Content-Disposition", f"attachment; filename*=UTF-8''{quote(path.name)}")
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            while size and (block := f.read(min(size, 1 << 18))):
                self.wfile.write(block)
                size -= len(block)
                self.app.last_seen = time.monotonic()
        if size:                       # tệp bị cắt ngắn trong lúc gửi
            self.close_connection = True

    def upload_size(self):
        # Kiểu này trang web khác không gửi lén được (giống lý do ở read_json).
        if self.headers.get("Content-Type") != "application/octet-stream":
            raise ValueError("sai kiểu nội dung")
        size = int(self.headers["Content-Length"])
        if size < 0:
            raise ValueError("sai kích thước")
        return size

    def still_here(self):
        self.app.last_seen = time.monotonic()

    def post_upload(self, q):
        self.need_screen()
        path = files.save(self.app.inbox or files.download_dir(), q["name"][0], self.rfile, self.upload_size(), self.still_here)
        log.info("đã nhận tệp từ %s", self.client_address[0])
        self.close_connection = False
        self.reply(200, {"name": path.name, "folder": path.parent.name})


    # --- Ra lệnh ----------------------------------------------------------
    def post_command(self, data):
        self.need_screen()
        self.reply(200, self.app.commander.handle(data["text"]))

    def post_run(self, data):
        self.need_screen()
        self.app.commander.run(str(data["id"]))
        self.reply(200, {"ok": True})

    def get_job(self, q):
        self.reply(200, self.app.commander.job(q["id"][0]).report(wait=15, have=int(q.get("have", ["0"])[0])))

    def post_cancel(self, data):
        self.app.commander.job(str(data["id"])).stop()
        self.reply(200, {"ok": True})

    # --- Chat Claude Code ----------------------------------------------------
    def need_claude(self):
        """Chat không cần màn hình, nên máy khoá vẫn dùng được nếu điện thoại này đã nhập mật khẩu Ubuntu."""
        if self.token() not in self.app.claude_ok:
            self.need_screen()

    def get_chats(self, q):
        self.need_claude()
        seconds = 20 if q.get("wait") else 0
        self.reply(200, self.app.chats.wait_listing(q.get("mark", [""])[0], seconds))

    def get_chat(self, q):
        self.need_claude()
        self.reply(200, self.app.chats.read(q["id"][0], int(q.get("have", ["0"])[0]), q.get("mark", [""])[0]))

    def get_chat_step(self, q):
        self.need_claude()
        self.reply(200, self.app.chats.step(q["id"][0], q["step"][0]))

    def get_chat_options(self, q):
        self.need_claude()
        self.reply(200, self.app.agents.options(q.get("id", [""])[0]))

    @staticmethod
    def said(data):
        return {"text": str(data.get("text", "")).strip(), "pictures": list(data.get("pictures") or []), "names": list(data.get("files") or []),
                "mode": str(data.get("mode") or ""), "model": str(data.get("model") or "")[:80], "effort": str(data.get("effort") or "")}

    def post_chat_file(self, q):
        """Nhận một tệp để kèm vào tin nhắn sắp gửi cho Claude."""
        self.need_claude()
        name = self.app.agents.receive(q["name"][0], self.rfile, self.upload_size(), self.still_here)
        self.close_connection = False
        self.reply(200, {"name": name})

    def get_chat_find(self, q):
        self.need_claude()
        self.reply(200, {"files": self.app.agents.find(q.get("id", [""])[0], q.get("folder", [""])[0], q.get("q", [""])[0])})

    def post_chat_new(self, data):
        self.need_claude()
        self.reply(200, {"id": self.app.agents.new(str(data["folder"]), auto=data.get("auto") is True, **self.said(data))})

    def post_chat_say(self, data):
        """Nhắn thẳng cho Claude. Trả `need` nếu phải hỏi người dùng trước hoặc phải nhắn qua màn hình."""
        self.need_claude()
        self.reply(200, {"need": self.app.agents.say(str(data["id"]), take=data.get("take") is True, **self.said(data))})

    def post_chat_answer(self, data):
        self.need_claude()
        if data["do"] not in ("allow", "always", "deny"):
            raise ValueError("không có câu trả lời này")
        self.app.agents.running(str(data["id"])).answer(str(data["ask"]), data["do"], str(data.get("text", "")).strip()[:4000], data.get("answers"))
        self.reply(200, {"ok": True})

    def post_chat_halt(self, data):
        self.need_claude()
        self.app.agents.running(str(data["id"])).halt()
        self.reply(200, {"ok": True})

    def post_chat_set(self, data):
        self.need_claude()
        auto = data.get("auto")
        self.reply(200, self.app.agents.set(str(data["id"]), str(data.get("mode") or ""), str(data.get("model") or "")[:80],
                                            str(data.get("effort") or ""), auto if isinstance(auto, bool) else None))

    def post_chat_open(self, data):
        """Đưa đúng tab ra trước. Chưa gõ gì: người dùng nhìn hình rồi mới quyết định gửi."""
        self.need_screen()
        chat = str(data["id"])
        with self.app.chat_lock:
            # Hai việc mỗi việc hơn một giây, làm cùng lúc cho nhanh.
            with ThreadPoolExecutor(1) as other:
                raising = other.submit(self.app.desktop.bring_vscode)
                many = self.app.chats.bring(chat)
                raising.result()
        self.reply(200, {"monitor": self.app.chat_monitor, "many": many})

    def post_chat_send(self, data):
        self.need_screen()
        chat, text, d = str(data["id"]), str(data["text"]).strip(), self.app.desktop
        if not text:
            raise chats.ChatError("Chưa có chữ nào để gửi.")
        with self.app.chat_lock:
            before = self.app.chats.log(chat).received
            # Gọi lại lần nữa khi tab đã hiện: ô nhắn tự nhận chữ, và chắc chắn là đúng tab.
            self.app.chats.bring(chat)
            time.sleep(0.3)
            d.input([["p", text]])
            time.sleep(0.4)           # VS Code nhận chữ dán chậm hơn các ứng dụng khác
            d.input([["k", [], "Enter"]])
            ok = self.app.chats.arrived(chat, before)
        if ok:
            self.app.chat_monitor = d.monitor
        self.reply(200, {"ok": ok})

    def post_chat_stop(self, data):
        self.need_screen()
        chat = str(data["id"])
        with self.app.chat_lock:
            self.app.chats.bring(chat)
            time.sleep(0.3)
            self.app.desktop.input([["k", [], "Escape"]])
            ok = self.app.chats.stopped(chat)
        self.reply(200, {"ok": ok})

    # --- Hình liên tục -----------------------------------------------------
    def get_stream(self, q):
        name, token = q["id"][0][:40], self.token()
        if not self.app.desktop.running:
            raise DesktopError("Chưa chia sẻ màn hình.")
        flow = self.app.flows[name] = stream.Flow(q.get("q", ["auto"])[0])
        self.close_connection = True
        self.send_response(200)
        self.send_header("Content-Type", "application/octet-stream")
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Connection", "close")
        self.end_headers()
        try:
            stream.run(self.app.desktop, flow, self.wfile.write,
                       lambda: self.app.flows.get(name) is flow and self.app.sessions.valid(token))
        except (OSError, ssl.SSLError):
            pass                        # iPhone rời trang
        except Exception:
            log.exception("lỗi khi gửi hình")
        finally:
            if self.app.flows.get(name) is flow:
                del self.app.flows[name]

    def take_ack(self, ack):
        if flow := self.app.flows.get(str(ack["id"])):
            flow.ack(int(ack["n"]))

    def post_ack(self, data):
        self.take_ack(data)
        self.reply(204)

    def post_password(self, data):
        old, new = str(data.get("old", ""))[:200], str(data.get("new", ""))
        if not self.guarded(("login", self.client_address[0]),
                            lambda: self.app.sessions.check_password(old), "Mật khẩu hiện tại chưa đúng."):
            return
        if why := auth.weakness(new):
            return self.error(400, why)
        remember = self.app.sessions.remembered(self.token())
        auth.set_password(self.app.sessions.path, new)
        self.app.sessions.check_password(new)      # nạp mật khẩu mới, mọi phiên cũ hết hiệu lực
        log.info("%s đã đổi mật khẩu", self.client_address[0])
        self.reply(200, {"ok": True}, headers=[("Set-Cookie", self.new_cookie(remember))])


class Server(ThreadingHTTPServer):
    daemon_threads = True
    request_queue_size = 64

    def handle_error(self, request, client_address):
        log.debug("kết nối từ %s bị ngắt", client_address[0], exc_info=True)


# --- Khởi động ---------------------------------------------------------------
def lan_ip():
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
        try:
            s.connect(("192.0.2.1", 9))   # không gửi gì, chỉ hỏi máy sẽ đi đường mạng nào
            return s.getsockname()[0]
        except OSError:
            return "127.0.0.1"


def tailscale_ip():
    """Địa chỉ Tailscale của máy này; chuỗi rỗng nếu chưa cài hoặc chưa bật."""
    try:
        out = subprocess.run(["ip", "-j", "-4", "addr", "show", "dev", "tailscale0"],
                             capture_output=True, text=True, timeout=3).stdout
        found = [a["local"] for link in json.loads(out or "[]") for a in link.get("addr_info", [])]
    except (OSError, ValueError, KeyError, subprocess.SubprocessError):
        return ""
    return next((ip for ip in found if ipaddress.ip_address(ip) in TAILSCALE_NET), "")


def wait_for_network(seconds=60):
    """Lúc máy vừa bật, mạng có thể chưa sẵn sàng."""
    for _ in range(seconds):
        if (ip := lan_ip()) != "127.0.0.1":
            return ip
        time.sleep(1)
    return "127.0.0.1"


def show_address(ip, port):
    url = f"https://{ip}:{port}"
    print(f"\n  Mở Safari trên iPhone (cùng mạng): {url}", flush=True)
    if away := tailscale_ip():
        url = f"https://{away}:{port}"
        print(f"  Ở bất cứ đâu, khi iPhone bật Tailscale: {url}", flush=True)
        print("  Mã vuông dưới đây dùng địa chỉ Tailscale." if sys.stdout.isatty() else "", flush=True)
    print(flush=True)
    if sys.stdout.isatty():
        subprocess.run(["qrencode", "-t", "ANSIUTF8", "-m", "2", url], check=False)


UNIT = "remote-ubuntu.service"
UNIT_TEXT = """[Unit]
Description=Điều khiển máy Ubuntu từ iPhone
After=graphical-session.target
PartOf=graphical-session.target

[Service]
ExecStart=/usr/bin/python3 -u "{script}" --port {port}
Restart=on-failure
RestartSec=5

[Install]
WantedBy=graphical-session.target
"""


def autostart(on, port):
    unit = Path.home() / ".config/systemd/user" / UNIT
    ctl = ["systemctl", "--user"]
    if on:
        unit.parent.mkdir(parents=True, exist_ok=True)
        unit.write_text(UNIT_TEXT.format(script=Path(__file__).resolve(), port=port))
        subprocess.run([*ctl, "daemon-reload"], check=True)
        subprocess.run([*ctl, "enable", UNIT], check=True, capture_output=True)
        with socket.socket() as s:
            busy = s.connect_ex(("127.0.0.1", port)) == 0
        if busy:
            print("\n  Đã bật tự chạy, có hiệu lực từ lần đăng nhập máy sau.")
            print("  Lúc này công cụ vẫn đang chạy ở cửa sổ khác.\n")
        else:
            subprocess.run([*ctl, "restart", UNIT], check=True)
            print("\n  Đã bật tự chạy, và công cụ đang chạy ngầm. Đóng cửa sổ này cũng được.")
    else:
        subprocess.run([*ctl, "disable", "--now", UNIT], capture_output=True)
        unit.unlink(missing_ok=True)
        subprocess.run([*ctl, "daemon-reload"], check=True)
        print("\n  Đã bỏ tự chạy và tắt bản đang chạy ngầm (nếu có).\n")


def ask_password(path):
    """Hỏi mật khẩu ngay tại cửa sổ lệnh; chữ gõ vào không hiện ra và không lưu lại ở đâu."""
    if not sys.stdin.isatty():
        sys.exit("Hãy chạy lệnh này trong cửa sổ lệnh.")
    print(f"\n  Đặt mật khẩu đăng nhập từ iPhone: ít nhất {auth.MIN_LENGTH} ký tự, có chữ.")
    print("  Đừng dùng lại mật khẩu Ubuntu. Khi gõ sẽ không hiện gì, đó là bình thường.\n")
    while True:
        try:
            password = getpass.getpass("  Mật khẩu mới: ")
            if why := auth.weakness(password):
                print(f"  {why}\n")
                continue
            if getpass.getpass("  Gõ lại lần nữa: ") != password:
                print("  Hai lần gõ không giống nhau, hãy thử lại.\n")
                continue
        except (EOFError, KeyboardInterrupt):
            sys.exit("\n  Chưa đổi gì.")
        auth.set_password(path, password)
        print("\n  Đã đổi mật khẩu, dùng được ngay. iPhone đang đăng nhập sẽ phải đăng nhập lại.\n")
        return


def ensure_cert(folder, *ips):
    """Chứng chỉ tự ký để mã hoá đường truyền; làm lại khi có địa chỉ mới hoặc sắp hết hạn."""
    ips = [ip for ip in ips if ip]
    cert, key, stamp = folder / "cert.pem", folder / "key.pem", folder / "cert-ip"
    fresh = (cert.exists() and key.exists() and stamp.exists()
             and set(ips) <= set(stamp.read_text().split())
             and subprocess.run(["openssl", "x509", "-checkend", "604800", "-noout", "-in", cert],
                                capture_output=True).returncode == 0)
    if not fresh:
        auth.write_private(key, "")
        subprocess.run(
            ["openssl", "req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:P-256",
             "-nodes", "-days", "397", "-subj", "/CN=remote-ubuntu", "-keyout", key, "-out", cert,
             "-addext", f"subjectAltName={','.join('IP:' + ip for ip in ips)},DNS:{socket.gethostname()}.local",
             "-addext", "extendedKeyUsage=serverAuth"], check=True, capture_output=True)
        stamp.write_text(" ".join(ips))
    return cert, key


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawTextHelpFormatter)
    p.add_argument("lenh", nargs="?")
    p.add_argument("--port", type=int, default=8765)
    p.add_argument("--config", type=Path, default=Path.home() / ".config/remote-ubuntu")
    p.add_argument("--verbose", action="store_true")
    a = p.parse_args()
    if a.lenh not in (None, "dat-mat-khau", "mat-khau-moi", "dia-chi", "tu-chay", "bo-tu-chay"):
        # Không nhắc lại chữ vừa gõ: có thể đó là mật khẩu.
        sys.exit("\n  Không có lệnh này. Muốn đặt mật khẩu, chạy đúng dòng sau rồi gõ mật khẩu khi được hỏi:"
                 "\n\n      ./server.py dat-mat-khau\n\n  Xem mọi lệnh: ./server.py --help\n")
    logging.basicConfig(level=logging.DEBUG if a.verbose else logging.INFO,
                        format="%(asctime)s %(message)s", datefmt="%H:%M:%S")
    logging.getLogger("PIL").setLevel(logging.INFO)

    a.config.mkdir(mode=0o700, parents=True, exist_ok=True)
    pw_file = a.config / "password.json"
    if a.lenh == "dia-chi":
        return show_address(lan_ip(), a.port)
    if a.lenh == "bo-tu-chay":
        return autostart(False, a.port)
    if a.lenh == "dat-mat-khau":
        return ask_password(pw_file)
    if a.lenh == "mat-khau-moi" or not pw_file.exists():
        print(f"\n  Mật khẩu đăng nhập: {auth.new_password(pw_file)}")
        print("  Hãy lưu lại ngay, mật khẩu chỉ hiện một lần này.")
        if a.lenh == "mat-khau-moi":
            print("  Dùng được ngay. iPhone đang đăng nhập sẽ phải đăng nhập lại.\n")
            return
        print("  Muốn tự đặt mật khẩu dễ nhớ hơn: ./server.py dat-mat-khau")
    if a.lenh == "tu-chay":
        autostart(True, a.port)
        return show_address(lan_ip(), a.port)

    ip = wait_for_network()
    cert, key = ensure_cert(a.config, ip, tailscale_ip())
    ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    ctx.minimum_version = ssl.TLSVersion.TLSv1_2
    ctx.load_cert_chain(cert, key)

    app = App(Desktop(), auth.Sessions(pw_file), Sound(), folder=a.config, claude_inbox=Path.home() / ".local/share/remote-ubuntu/tep-gui-claude")
    app.agents.inbox.mkdir(mode=0o700, parents=True, exist_ok=True)
    Handler.app = app
    try:
        srv = Server(("0.0.0.0", a.port), Handler)
    except OSError as e:
        sys.exit(f"Không mở được cổng {a.port}: {e.strerror}. Công cụ có đang chạy ở cửa sổ khác không?")
    srv.socket = ctx.wrap_socket(srv.socket, server_side=True, do_handshake_on_connect=False)
    threading.Thread(target=srv.serve_forever, daemon=True).start()

    show_address(ip, a.port)
    print("  Dừng công cụ: Ctrl+C\n", flush=True)

    app.agents.wake()
    loop = GLib.MainLoop()
    GLib.timeout_add_seconds(5, app.watch)
    for s in (signal.SIGINT, signal.SIGTERM):
        GLib.unix_signal_add(GLib.PRIORITY_HIGH, s, loop.quit)
    loop.run()
    app.agents.close()
    app.sound.stop()
    app.desktop.stop("idle")
    if app.relock:
        app.lock_now()


if __name__ == "__main__":
    main()
