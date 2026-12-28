"""Hiểu câu ra lệnh bằng tiếng Việt và thực hiện trên máy Ubuntu.

Việc quen thuộc, vô hại thì làm ngay. Việc khác thì nhờ Claude Code soạn lệnh; Claude chỉ soạn
chứ không được tự chạy gì, và lệnh chỉ chạy sau khi người dùng đọc rồi bấm đồng ý trên iPhone.
"""
import io
import json
import logging
import os
import re
import secrets
import shutil
import signal
import subprocess
import tempfile
import threading
import time
import unicodedata
from collections import OrderedDict, deque
from pathlib import Path
from urllib.parse import quote_plus

from gi.repository import Gio

import files

log = logging.getLogger("commands")
MAX_OUTPUT = 60_000
MAX_SECONDS = 600
CLOSE_WINDOW = "Alt+F4"


class CommandError(Exception):
    """Lỗi có thể đưa thẳng cho người dùng đọc."""


# --- Hiểu câu nói --------------------------------------------------------------
def plain(text):
    """'Mở Trình duyệt!' -> 'mo trinh duyet'"""
    text = unicodedata.normalize("NFD", text.lower().replace("đ", "d"))
    text = "".join(c for c in text if unicodedata.category(c) != "Mn")
    return " ".join(re.sub(r"[^\w%.+-]", " ", text).split()).strip(". ")


BEFORE = re.compile(r"^(?:(?:hãy|bạn|máy ơi|ơi|giúp tôi|giúp mình|giúp|cho tôi|cho mình|làm ơn|vui lòng)[\s,]+)+", re.I)
AFTER = re.compile(r"(?:[\s,]+(?:nhé|nha|đi|với|giúp tôi|giúp mình|cho tôi|cho mình|hộ tôi|ạ))+$", re.I)


def tidy(text):
    text = unicodedata.normalize("NFC", " ".join(str(text).split())).strip(" .!?,")
    return AFTER.sub("", BEFORE.sub("", text)).strip(" .!?,")


SITES = {"youtube": "https://www.youtube.com", "google": "https://www.google.com", "gmail": "https://mail.google.com",
         "facebook": "https://www.facebook.com", "zalo": "https://chat.zalo.me", "github": "https://github.com",
         "google drive": "https://drive.google.com", "google dich": "https://translate.google.com"}
ALIASES = {"cua so lenh": "terminal", "terminal": "terminal", "thu muc": "files", "quan ly tep": "files", "tep": "files",
           "cai dat": "settings", "may tinh bo tui": "calculator", "may tinh": "calculator", "lich": "calendar",
           "vs code": "visual studio code", "vscode": "visual studio code", "chrome": "google chrome"}
BROWSER = {"trinh duyet", "trinh duyet web"}


def installed_apps():
    return {plain(a.get_display_name()): (a.get_id(), a.get_display_name())
            for a in Gio.AppInfo.get_all() if a.should_show() and a.get_id()}


def find_app(name, apps):
    name = ALIASES.get(name, name)
    if name in apps:
        return apps[name]
    words = set(name.split())
    fits = [n for n in apps if words and words <= set(n.split())]
    return apps[min(fits, key=len)] if fits else None


def understand(text, apps):
    """Trả (tên việc, tham số), hoặc None nếu không phải việc quen thuộc."""
    raw = tidy(text)
    p = plain(raw)
    if m := re.match(r"(?:gõ|nhập)(?: dòng)?(?: chữ)?\s*:?\s+(.+)$", raw, re.I | re.S):
        return "type", m[1]
    if m := (re.match(r"(?:tìm kiếm|tìm|tra)\s+(.+?)\s+(?:trên|ở|bằng)\s+(google|youtube|mạng)$", raw, re.I)):
        return "search", ("youtube" if m[2].lower() == "youtube" else "google", m[1])
    if m := re.match(r"(?:mo|vao|bat)(?: trang| trang web| web)? (.+)$", p):
        what = re.sub(r"^(?:giup|cho) (?:toi|minh) ", "", m[1])
        what = re.sub(r"^(?:ung dung|phan mem|app|chuong trinh) ", "", what)
        if what in SITES:
            return "url", (SITES[what], what)
        if re.fullmatch(r"(?:[\w-]+\.)+[a-z]{2,}", what):
            return "url", ("https://" + what, what)
        if what in BROWSER:
            return "browser", None
        if not re.match(r"(?:am thanh|tieng)$", what) and (app := find_app(what, apps)):
            return "app", app
    if m := re.fullmatch(r"(?:(?:tang|giam|chinh|dat|de|cho) )?am luong(?: (?:len|xuong|con|la|o|muc|den|toi))* (\d{1,3}) ?(?:%|phan tram)?", p):
        return "volume", min(int(m[1]), 100)
    if re.fullmatch(r"(?:tang am luong|tang tieng|to len|cho to len|van to len)(?: len)?", p):
        return "louder", 10
    if re.fullmatch(r"(?:giam am luong|giam tieng|nho lai|nho di|van nho lai)(?: xuong)?", p):
        return "louder", -10
    if re.fullmatch(r"tat (?:tieng|am thanh|am)", p):
        return "mute", True
    if re.fullmatch(r"(?:bat|mo) (?:lai )?(?:tieng|am thanh)", p):
        return "mute", False
    if re.fullmatch(r"chup (?:lai )?(?:anh )?man hinh", p):
        return "shot", None
    if re.fullmatch(r"khoa han(?: (?:may|man hinh))?(?: tinh| ubuntu| lai)?|khoa (?:may|man hinh) han", p):
        return "lock_fully", None
    if re.fullmatch(r"khoa (?:may|man hinh)(?: tinh| ubuntu| lai)?", p):
        return "lock", None
    if re.fullmatch(r"(?:hien|ve) (?:desktop|man hinh chinh)|(?:thu nho|an) (?:het|tat ca)(?: cua so)?", p):
        return "keys", (["super"], "d", "Đã hiện màn hình chính")
    if re.fullmatch(r"phong to cua so(?: nay)?", p):
        return "keys", (["super"], "Up", "Đã phóng to cửa sổ")
    if re.fullmatch(r"(?:doi|chuyen) cua so", p):
        return "keys", (["alt"], "Tab", "Đã đổi cửa sổ")
    if re.fullmatch(r"(?:kiem tra |xem )?(?:may |o dia |o cung )?con (?:bao nhieu |may )?(?:dung luong|cho trong|cho)(?: trong)?(?: bao nhieu)?|"
                    r"(?:kiem tra |xem )?dung luong(?: o dia| o cung| may)?(?: con lai| con bao nhieu)?", p):
        return "disk", None
    if re.fullmatch(r"may gio(?: roi)?|bay gio la may gio", p):
        return "clock", None
    if re.fullmatch(r"dong cua so(?: nay)?", p):
        return "close", None
    if m := re.fullmatch(r"(tat may|khoi dong lai|restart|cho may ngu|ngu)(?: may)?(?: tinh)?", p):
        return "power", {"tat may": "poweroff", "khoi dong lai": "reboot", "restart": "reboot"}.get(m[1], "suspend")
    return None


# --- Nhờ Claude soạn lệnh -------------------------------------------------------
SCHEMA = {"type": "object", "required": ["possible", "say", "command", "danger"], "additionalProperties": False,
          "properties": {"possible": {"type": "boolean"}, "say": {"type": "string"}, "command": {"type": "string"},
                         "danger": {"type": "boolean"}}}
PROMPT = """Bạn đổi yêu cầu bằng tiếng Việt thành MỘT đoạn lệnh bash để chạy trên máy Ubuntu 22.04 (GNOME, Wayland) của người yêu cầu.
Bạn không tự chạy gì. Người dùng đang cầm điện thoại, sẽ đọc phần "say" rồi mới quyết định cho chạy. Họ không rành kỹ thuật.

Các trường:
- say: một hai câu tiếng Việt đơn giản, nói đúng những gì lệnh sẽ làm, nêu tên tệp hoặc thư mục cụ thể. Nếu không làm được thì nói vì sao.
- command: đoạn lệnh bash. Để trống nếu không làm được.
- danger: true nếu lệnh xoá, ghi đè, di chuyển, gửi dữ liệu ra ngoài, cài đặt, tắt chương trình, hoặc khó hoàn tác.
- possible: false nếu không làm được bằng lệnh, hoặc yêu cầu quá mơ hồ để làm an toàn.

Quy tắc:
- Yêu cầu có thể do máy nghe giọng nói nên có thể sai vài chữ. Nếu cách hiểu khác nhau dẫn tới việc khác hẳn thì possible=false và hỏi lại trong say.
- Không dùng sudo, pkexec hay su. Việc cần quyền quản trị thì possible=false.
- Không chờ nhập từ bàn phím. Không dùng xdotool, xprop hay wmctrl. Mở tệp, thư mục, trang web bằng gio open.
- Chương trình có cửa sổ thì chạy nền: setsid -f ten-lenh >/dev/null 2>&1
- Xoá thì dùng gio trash, không dùng rm. Không ghi đè tệp có sẵn.
- Lệnh tra cứu phải in ra kết quả ngắn gọn bằng tiếng Việt, dễ đọc trên điện thoại. Lệnh làm việc thì in một câu báo đã xong."""
ADMIN = re.compile(r"(?:^|[\s;&|(`])(?:sudo|pkexec|su|doas)(?:\s|$)")
RISKY = re.compile(r"(?:^|[\s;&|(`/])(?:rm|rmdir|mv|dd|tee|mkfs\S*|shred|truncate|kill|pkill|killall|trash|curl|wget|scp|rsync|ssh|"
                   r"chmod|chown|crontab|install|uninstall|push|reset|poweroff|reboot|shutdown|suspend|eval|-delete)(?:\s|$)"
                   r"|\|\s*(?:ba|z)?sh\b|\bsed\s+(?:-\S+\s+)*-\w*i")
OVERWRITE = re.compile(r"(?<![0-9&>])>(?!\s*/dev/null|&)")


def risky(command):
    """Lệnh có thể xoá, ghi đè hoặc gửi dữ liệu đi. Dấu > nằm trong nháy đơn chỉ là phép so sánh (awk), trừ khi gọi sh -c."""
    outside = command if re.search(r"\s-c\s", command) else re.sub(r"'[^']*'", "''", command)
    return bool(RISKY.search(command) or OVERWRITE.search(outside))


def claude_path():
    local = Path.home() / ".local/bin/claude"
    return shutil.which("claude") or (str(local) if local.exists() else None)


def ask_claude(text, history=()):
    exe = claude_path()
    if not exe:
        raise CommandError("Máy chưa có Claude Code nên chỉ làm được các việc có sẵn.")
    now = time.strftime("%H:%M ngày %d/%m/%Y")
    before = "".join(f"- Yêu cầu: {t}\n  Lệnh đã chạy: {c}\n" for t, c in history)
    ask = (f"Bây giờ là {now}. Thư mục cá nhân: {Path.home()}. Thư mục tải về: {files.download_dir()}.\n"
           + (f"Các việc vừa làm trước đó:\n{before}" if before else "") + f"Yêu cầu: {text}")
    try:
        with tempfile.TemporaryDirectory() as empty:     # đứng ở thư mục trống, không đọc tệp nào của máy
            r = subprocess.run(
                [exe, "-p", "--model", "sonnet", "--tools", "", "--strict-mcp-config", "--setting-sources", "",
                 "--disable-slash-commands", "--no-session-persistence", "--output-format", "json",
                 "--json-schema", json.dumps(SCHEMA), "--system-prompt", PROMPT],
                input=ask, capture_output=True, text=True, timeout=50, cwd=empty)
        out = json.loads(r.stdout)
        if out.get("is_error"):
            log.warning("Claude báo lỗi: %s", str(out.get("result"))[:200])
            raise CommandError("Claude chưa trả lời được. Kiểm tra đăng nhập Claude Code trên máy Ubuntu, hoặc thử lại sau.")
        plan = out.get("structured_output") or json.loads(out["result"])
        return {"possible": bool(plan["possible"]), "say": str(plan["say"]), "command": str(plan["command"]).strip(),
                "danger": bool(plan["danger"])}
    except subprocess.TimeoutExpired as e:
        raise CommandError("Claude trả lời quá lâu. Bạn thử lại nhé.") from e
    except (OSError, ValueError, KeyError, TypeError) as e:
        log.warning("không đọc được trả lời của Claude: %s", type(e).__name__)
        raise CommandError("Claude chưa trả lời được. Bạn thử lại nhé.") from e


# --- Chạy lệnh -----------------------------------------------------------------
_scope = None


def detached(argv):
    """Bọc lệnh để chương trình nó mở ra không bị tắt theo khi công cụ này dừng."""
    global _scope
    wrap = ["systemd-run", "--user", "--scope", "--quiet", "--collect"]
    if _scope is None:
        try:
            _scope = subprocess.run([*wrap, "true"], capture_output=True, timeout=5).returncode == 0
        except (OSError, subprocess.SubprocessError):
            _scope = False
    return [*wrap, *argv] if _scope else argv


def launch(argv):
    subprocess.Popen(detached(argv), stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                     stderr=subprocess.DEVNULL, start_new_session=True, cwd=Path.home())


class Job:
    def __init__(self, command, limit=MAX_SECONDS):
        self.output, self.size, self.code, self.stopped = b"", 0, None, ""
        self.cond = threading.Condition()
        self.proc = subprocess.Popen(detached(["bash", "-lc", command]), stdin=subprocess.DEVNULL, cwd=Path.home(),
                                     stdout=subprocess.PIPE, stderr=subprocess.STDOUT, start_new_session=True)
        self.timer = threading.Timer(limit, self.stop, ["Lệnh chạy quá lâu nên đã bị dừng."])
        self.timer.daemon = True
        self.timer.start()
        reader = threading.Thread(target=self._read, daemon=True)
        reader.start()
        threading.Thread(target=self._wait, args=(reader,), daemon=True).start()

    def _read(self):
        while block := os.read(self.proc.stdout.fileno(), 4096):
            with self.cond:
                self.output = (self.output + block)[-MAX_OUTPUT:]
                self.size += len(block)
                self.cond.notify_all()
        self.proc.stdout.close()

    def _wait(self, reader):
        code = self.proc.wait()
        self.timer.cancel()
        reader.join(0.5)          # chương trình chạy nền có thể còn giữ đường ra, đừng chờ nó
        with self.cond:
            self.code = code
            self.cond.notify_all()

    def stop(self, why="Đã dừng theo yêu cầu."):
        if self.code is None:
            self.stopped = why
            try:
                os.killpg(self.proc.pid, signal.SIGTERM)
                self.proc.wait(3)
            except subprocess.TimeoutExpired:
                os.killpg(self.proc.pid, signal.SIGKILL)
            except ProcessLookupError:
                pass

    def report(self, wait=0, have=None):
        """Chờ tới khi lệnh xong. Có `have` (số byte đã thấy) thì trả ngay khi có thêm kết quả."""
        with self.cond:
            self.cond.wait_for(lambda: self.code is not None or have is not None and self.size > have, wait)
            text = re.sub(r"\x1b\[[0-9;?]*[A-Za-z]", "", self.output.decode(errors="replace")).strip()
            return {"done": self.code is not None, "ok": self.code == 0, "stopped": self.stopped, "output": text, "size": self.size}


# --- Ghép lại ------------------------------------------------------------------
class Commander:
    def __init__(self, desktop, hide, lock_now, ask=ask_claude):
        self.desktop, self.hide, self.lock_now, self.ask = desktop, hide, lock_now, ask
        self.pending, self.jobs, self.history = OrderedDict(), OrderedDict(), deque(maxlen=3)
        self.guard = threading.Lock()

    def handle(self, text):
        text = " ".join(str(text).split())[:1000]
        if not text:
            raise CommandError("Chưa có yêu cầu nào.")
        known = understand(text, installed_apps())
        if known:
            return getattr(self, "do_" + known[0])(known[1])
        plan = self.ask(text, list(self.history))
        if plan["command"] and ADMIN.search(plan["command"]):
            return {"kind": "no", "say": "Việc này cần quyền quản trị, bạn phải tự làm trong cửa sổ lệnh.", "command": plan["command"]}
        if not plan["possible"] or not plan["command"]:
            return {"kind": "no", "say": plan["say"] or "Mình chưa làm được việc này."}
        return self.confirm(text, plan["say"], plan["command"], plan["danger"] or risky(plan["command"]))

    def confirm(self, text, say, command, danger):
        key = secrets.token_urlsafe(9)
        with self.guard:
            self.pending[key] = (text, command, time.monotonic())
            while len(self.pending) > 5:
                self.pending.popitem(last=False)
        return {"kind": "confirm", "id": key, "say": say, "command": command, "danger": danger}

    def run(self, key):
        """Chỉ chạy đúng lệnh đã cho người dùng xem, mỗi lệnh một lần, trong vòng 10 phút."""
        with self.guard:
            text, command, at = self.pending.pop(key, ("", "", -1e9))
            if time.monotonic() - at > 600:
                raise CommandError("Lệnh này đã hết hạn, bạn ra lệnh lại nhé.")
            if command == CLOSE_WINDOW:
                self.desktop.input([["k", ["alt"], "F4"]])
                command = "echo Đã đóng cửa sổ."
            self.jobs[key] = Job(command)
            self.history.append((text, command))
            while len(self.jobs) > 5:
                self.jobs.popitem(last=False)
        log.info("đang chạy một lệnh từ iPhone")

    def job(self, key):
        if key not in self.jobs:
            raise CommandError("Không còn thông tin về lệnh này.")
        return self.jobs[key]

    # Việc quen thuộc: mỗi hàm trả câu báo kết quả.
    @staticmethod
    def done(say):
        return {"kind": "done", "say": say}

    def do_app(self, app):
        launch(["gtk-launch", app[0]])
        return self.done(f"Đang mở {app[1]}")

    def do_browser(self, _):
        app = Gio.AppInfo.get_default_for_uri_scheme("https")
        if not app:
            raise CommandError("Máy chưa chọn trình duyệt mặc định.")
        return self.do_app((app.get_id(), app.get_display_name()))

    def do_url(self, site):
        launch(["gio", "open", site[0]])
        return self.done(f"Đang mở {site[1]}")

    def do_search(self, what):
        base = {"google": "https://www.google.com/search?q=", "youtube": "https://www.youtube.com/results?search_query="}
        launch(["gio", "open", base[what[0]] + quote_plus(what[1])])
        return self.done(f"Đang tìm “{what[1]}” trên {what[0].capitalize()}")

    def do_type(self, text):
        self.desktop.input([["t", text]])
        return self.done("Đã gõ vào Ubuntu")

    def _pactl(self, *args):
        try:
            return subprocess.run(["pactl", *args], capture_output=True, text=True, timeout=5, check=True,
                                  env={**os.environ, "LC_ALL": "C"}).stdout
        except (OSError, subprocess.SubprocessError) as e:
            raise CommandError("Không chỉnh được âm lượng của máy Ubuntu.") from e

    def do_volume(self, percent):
        self._pactl("set-sink-volume", "@DEFAULT_SINK@", f"{percent}%")
        return self.done(f"Âm lượng: {percent}%")

    def do_louder(self, step):
        found = re.search(r"(\d+)%", self._pactl("get-sink-volume", "@DEFAULT_SINK@"))
        return self.do_volume(min(100, max(0, int(found[1]) + step)) if found else 50)

    def do_mute(self, on):
        self._pactl("set-sink-mute", "@DEFAULT_SINK@", "1" if on else "0")
        return self.done("Đã tắt tiếng" if on else "Đã bật tiếng")

    def do_shot(self, _):
        got = self.desktop.frame(-1, 7680, 92)
        if not got:
            raise CommandError("Chưa chụp được màn hình, bạn thử lại nhé.")
        folder = files.user_dir("PICTURES", "Pictures")
        path = files.save(folder, time.strftime("Ảnh màn hình %Y-%m-%d %H.%M.%S.jpg"), io.BytesIO(got[1]), len(got[1]))
        return self.done(f"Đã lưu {path.name} vào {folder.name}")

    def do_lock(self, _):
        if not self.hide:
            return self.do_lock_fully(None)
        self.hide()
        return {**self.done("Màn hình ở bàn đã tắt, chỉ điện thoại thấy"), "refresh": True}

    def do_lock_fully(self, _):
        self.lock_now()
        return self.done("Đã khoá máy")

    def do_keys(self, combo):
        self.desktop.input([["k", combo[0], combo[1]]])
        return self.done(combo[2])

    def do_disk(self, _):
        use = shutil.disk_usage(Path.home())
        return {"kind": "answer", "say": f"Còn trống {use.free / 1e9:.0f} GB trên tổng {use.total / 1e9:.0f} GB "
                                         f"(đã dùng {100 * use.used / use.total:.0f}%)."}

    def do_clock(self, _):
        return {"kind": "answer", "say": time.strftime("Trên máy Ubuntu là %H:%M, ngày %d/%m/%Y.")}

    def do_close(self, _):
        return self.confirm("đóng cửa sổ", "Đóng cửa sổ đang dùng. Nội dung chưa lưu có thể mất.", CLOSE_WINDOW, True)

    def do_power(self, how):
        say = {"poweroff": "Tắt máy Ubuntu. Sau đó bạn không bật lại được từ iPhone.",
               "reboot": "Khởi động lại máy Ubuntu. Bạn không vào được từ iPhone cho tới khi có người đăng nhập tại máy và chạy lại công cụ.",
               "suspend": "Cho máy Ubuntu ngủ. Bạn không đánh thức được từ iPhone."}[how]
        return self.confirm(say, say, f"systemctl {how}", True)
