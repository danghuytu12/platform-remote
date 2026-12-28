#!/usr/bin/python3
"""Điều khiển máy Ubuntu này từ iPhone bằng Safari.

  ./server.py               chạy (dừng bằng Ctrl+C)
  ./server.py mat-khau-moi  tạo mật khẩu mới
"""
import argparse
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
from http.cookies import SimpleCookie
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

from gi.repository import GLib

import auth
from desktop import Desktop, DesktopError

WEB = Path(__file__).resolve().parent / "web"
STATIC = {
    "/": ("index.html", "text/html; charset=utf-8"),
    "/app.js": ("app.js", "text/javascript; charset=utf-8"),
    "/style.css": ("style.css", "text/css; charset=utf-8"),
}
MAX_BODY = 256 * 1024
STOP_AFTER = 30     # giây không ai xem thì ngừng quay màn hình
RELOCK_AFTER = 120  # giây không ai xem thì khoá lại máy đã mở khoá từ xa
log = logging.getLogger("server")


class App:
    def __init__(self, desktop, sessions):
        self.desktop, self.sessions = desktop, sessions
        self.throttle = auth.Throttle()
        self.last_seen, self.relock = 0.0, False

    def watch(self):
        """Mỗi 5 giây: không còn ai xem thì ngừng quay, rồi khoá lại nếu cần."""
        away = time.monotonic() - self.last_seen
        try:
            if away > STOP_AFTER and self.desktop.running:
                self.desktop.stop("idle")
            if self.relock and self.desktop.locked():
                self.relock = False     # ai đó đã khoá tại máy rồi
            elif self.relock and away > RELOCK_AFTER:
                self.lock_now()
        except Exception:
            log.exception("lỗi khi dọn phiên")
        return True

    def lock_now(self):
        self.desktop.lock_screen()
        self.relock = False


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    timeout = 60
    app = None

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
                         "default-src 'self'; img-src 'self' data:; frame-ancestors 'none'")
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
        """Chỉ nhận máy trong mạng nội bộ."""
        ip = ipaddress.ip_address(self.client_address[0])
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
                return self.error(403, "Chỉ dùng được trong mạng nội bộ.")
            url = urlsplit(self.path)
            if method == "GET" and url.path in STATIC:
                name, ctype = STATIC[url.path]
                return self.reply(200, (WEB / name).read_bytes(), ctype)
            data = self.read_json() if method == "POST" else None
            if method == "POST" and url.path == "/api/login":
                return self.login(data)
            if not self.app.sessions.valid(self.token()):
                return self.error(401, "Bạn cần đăng nhập lại.")
            self.app.last_seen = time.monotonic()
            fn = getattr(self, f"{method.lower()}_{url.path.removeprefix('/api/')}", None)
            if not url.path.startswith("/api/") or fn is None:
                return self.error(404, "Không có mục này.")
            fn(parse_qs(url.query) if method == "GET" else data)
        except (BrokenPipeError, ConnectionResetError, TimeoutError, ssl.SSLError):
            self.close_connection = True
        except DesktopError as e:
            self.error(409, str(e), reason=self.app.desktop.reason)
        except (ValueError, KeyError, TypeError, IndexError) as e:
            log.warning("yêu cầu không hợp lệ: %s", e)
            self.error(400, "Yêu cầu không hợp lệ.")
        except Exception:
            log.exception("lỗi khi xử lý %s", self.path)
            self.error(500, "Máy Ubuntu gặp lỗi, xem chi tiết ở cửa sổ đang chạy công cụ.")

    def read_json(self):
        try:
            size = int(self.headers.get("Content-Length", 0))
        except ValueError:
            size = -1
        # Bắt buộc kiểu JSON: trang web khác không gửi lén được yêu cầu loại này.
        if not 0 <= size <= MAX_BODY or self.headers.get("Content-Type") != "application/json":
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
            cookie = (f"phien={self.app.sessions.create()}; Path=/; HttpOnly; Secure; "
                      f"SameSite=Strict; Max-Age={auth.SESSION_HOURS * 3600}")
            self.reply(200, {"ok": True}, headers=[("Set-Cookie", cookie)])

    def post_logout(self, _):
        self.app.sessions.drop(self.token())
        self.app.desktop.stop("idle")
        if self.app.relock:
            self.app.lock_now()
        self.reply(200, {"ok": True})

    def get_state(self, _):
        d = self.app.desktop
        self.reply(200, {"locked": d.locked(), "running": d.running, "reason": d.reason,
                         "monitors": d.monitors(), "monitor": d.monitor})

    def post_start(self, data):
        self.app.desktop.start(data.get("monitor"))
        self.get_state(None)

    def post_unlock(self, data):
        pw = str(data.get("password", ""))[:500]
        if self.guarded("unlock", lambda: auth.check_ubuntu_password(pw),
                        "Mật khẩu Ubuntu chưa đúng."):
            self.app.desktop.unlock_screen()
            self.app.relock = True
            log.info("%s đã mở khoá máy", self.client_address[0])
            self.reply(200, {"ok": True})

    def post_lock(self, _):
        self.app.lock_now()
        self.reply(200, {"ok": True})

    def post_input(self, data):
        self.app.desktop.input(data["events"])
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


class Server(ThreadingHTTPServer):
    daemon_threads = True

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


def ensure_cert(folder, ip):
    """Chứng chỉ tự ký để mã hoá đường truyền; làm lại khi đổi địa chỉ hoặc sắp hết hạn."""
    cert, key, stamp = folder / "cert.pem", folder / "key.pem", folder / "cert-ip"
    fresh = (cert.exists() and key.exists() and stamp.exists() and stamp.read_text() == ip
             and subprocess.run(["openssl", "x509", "-checkend", "604800", "-noout", "-in", cert],
                                capture_output=True).returncode == 0)
    if not fresh:
        auth.write_private(key, "")
        subprocess.run(
            ["openssl", "req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:P-256",
             "-nodes", "-days", "397", "-subj", "/CN=remote-ubuntu", "-keyout", key, "-out", cert,
             "-addext", f"subjectAltName=IP:{ip},DNS:{socket.gethostname()}.local",
             "-addext", "extendedKeyUsage=serverAuth"], check=True, capture_output=True)
        stamp.write_text(ip)
    return cert, key


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawTextHelpFormatter)
    p.add_argument("lenh", nargs="?", choices=["mat-khau-moi"])
    p.add_argument("--port", type=int, default=8765)
    p.add_argument("--config", type=Path, default=Path.home() / ".config/remote-ubuntu")
    p.add_argument("--verbose", action="store_true")
    a = p.parse_args()
    logging.basicConfig(level=logging.DEBUG if a.verbose else logging.INFO,
                        format="%(asctime)s %(message)s", datefmt="%H:%M:%S")
    logging.getLogger("PIL").setLevel(logging.INFO)

    a.config.mkdir(mode=0o700, parents=True, exist_ok=True)
    pw_file = a.config / "password.json"
    if a.lenh or not pw_file.exists():
        print(f"\n  Mật khẩu đăng nhập: {auth.new_password(pw_file)}")
        print("  Hãy lưu lại ngay, mật khẩu chỉ hiện một lần này.")
        if a.lenh:
            print("  Nếu công cụ đang chạy, hãy tắt rồi chạy lại để dùng mật khẩu mới.\n")
            return

    ip = lan_ip()
    cert, key = ensure_cert(a.config, ip)
    ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    ctx.minimum_version = ssl.TLSVersion.TLSv1_2
    ctx.load_cert_chain(cert, key)

    app = App(Desktop(), auth.Sessions(pw_file))
    Handler.app = app
    try:
        srv = Server(("0.0.0.0", a.port), Handler)
    except OSError as e:
        sys.exit(f"Không mở được cổng {a.port}: {e.strerror}. Công cụ có đang chạy ở cửa sổ khác không?")
    srv.socket = ctx.wrap_socket(srv.socket, server_side=True, do_handshake_on_connect=False)
    threading.Thread(target=srv.serve_forever, daemon=True).start()

    url = f"https://{ip}:{a.port}"
    print(f"\n  Mở Safari trên iPhone (cùng mạng): {url}\n", flush=True)
    if sys.stdout.isatty():
        subprocess.run(["qrencode", "-t", "ANSIUTF8", "-m", "2", url], check=False)
    print("  Dừng công cụ: Ctrl+C\n", flush=True)

    loop = GLib.MainLoop()
    GLib.timeout_add_seconds(5, app.watch)
    for s in (signal.SIGINT, signal.SIGTERM):
        GLib.unix_signal_add(GLib.PRIORITY_HIGH, s, loop.quit)
    loop.run()
    app.desktop.stop("idle")
    if app.relock:
        app.lock_now()


if __name__ == "__main__":
    main()
