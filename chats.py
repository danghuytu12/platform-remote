"""Xem và nhắn tiếp các chat Claude Code trên máy này.

Chỉ đọc những gì Claude Code tự ghi ra: ~/.claude/sessions có chat đang mở và trạng thái, ~/.claude/projects có
nội dung. Không ghi gì vào đó. Muốn nhắn thì đưa đúng tab trong VS Code ra trước rồi gõ như người ngồi tại máy.
"""
import json
import logging
import os
import re
import subprocess
import threading
import time
from collections import OrderedDict
from datetime import datetime
from pathlib import Path

log = logging.getLogger("chats")
HOME = Path.home() / ".claude"
ID = re.compile(r"[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}")
CLOSED = 20                 # số chat đã đóng còn hiện trong danh sách
TAIL = 400_000              # đọc bấy nhiêu cuối nhật ký là đủ biết tên và câu trả lời cuối
MAX_TAIL = 24_000_000       # nhật ký dài mấy cũng chỉ đọc chừng này
WANT_ITEMS = 60             # mở một chat thì cố lấy ít nhất chừng này mục
MAX_TEXT = 20_000
STATES = {"busy": "run", "waiting": "wait"}
# Những đoạn máy tự chèn vào tin nhắn, người dùng không gõ.
INSERTED = re.compile(r"<(system-reminder|ide_[a-z_]+|local-command-[a-z]+|command-(?:message|args))\b[^>]*>.*?</\1>\s*", re.S)
COMMAND = re.compile(r"<command-name>(.*?)</command-name>\s*", re.S)


class ChatError(Exception):
    """Lỗi có thể đưa thẳng cho người dùng đọc."""


# --- Đọc nhật ký -----------------------------------------------------------------
def when(d):
    try:
        return datetime.fromisoformat(d["timestamp"].replace("Z", "+00:00")).timestamp()
    except (KeyError, ValueError, AttributeError):
        return 0


def clean(text):
    return COMMAND.sub(r"\1 ", INSERTED.sub("", text)).strip()[:MAX_TEXT]


def step(name, args):
    """Một việc Claude làm, viết thành một dòng ngắn."""
    args = args if isinstance(args, dict) else {}
    file = os.path.basename(str(args.get("file_path") or args.get("notebook_path") or ""))
    said = str(args.get("description") or args.get("query") or args.get("pattern") or "").split("\n")[0][:140]
    if name == "Bash":
        return said or "Chạy: " + str(args.get("command", ""))[:120]
    if name in ("Read", "Edit", "Write", "NotebookEdit") and file:
        return {"Read": "Đọc ", "Write": "Viết "}.get(name, "Sửa ") + file
    if name in ("Agent", "Task"):
        return "Giao việc phụ: " + said
    if name == "Skill":
        return "Dùng kỹ năng " + str(args.get("skill", ""))
    name = name.split("__")[-1].replace("_", " ")
    return f"{name}: {said}" if said else name


def first_folder(path):
    """Thư mục lúc bắt đầu chat, cũng là thư mục VS Code đang mở (về sau Claude có thể sang thư mục khác)."""
    with open(path, "rb") as f:
        for line in f.read(300_000).split(b"\n"):
            if b'"cwd"' in line:
                try:
                    return str(json.loads(line).get("cwd") or "")
                except ValueError:
                    continue
    return ""


class Log:
    """Nhật ký một chat. Mỗi lần update() chỉ đọc phần mới ghi thêm."""

    def __init__(self, path, tail=TAIL):
        self.path, self.lock = path, threading.Lock()
        self.pos = max(0, path.stat().st_size - tail)
        self.cut = self.pos > 0          # phần đầu chat không được đọc
        self.skip = self.cut             # dòng đầu tiên có thể bị cắt ngang
        self.items, self.title, self.cwd, self.open = [], "", first_folder(path), OrderedDict()
        self.finished = False            # Claude đã trả lời trọn lượt gần nhất
        self.received = 0                # số tin người dùng mà chat đã nhận, kể cả tin đang xếp hàng
        self.update()

    def update(self):
        with self.lock:
            with open(self.path, "rb") as f:
                f.seek(self.pos)
                data = f.read()
            end = data.rfind(b"\n") + 1      # dòng cuối có thể đang ghi dở
            self.pos += end
            lines = data[:end].split(b"\n")
            if self.skip and end:
                lines, self.skip = lines[1:], False
            for line in lines:
                # Hơn nửa nhật ký là ghi chép nội bộ rất dài: nhìn loại trước, khỏi mất công giải mã.
                if line and b'"api-request' not in line[:400]:
                    try:
                        self._take(json.loads(line))
                    except (ValueError, KeyError, TypeError, AttributeError):
                        continue
        return self

    def _add(self, kind, text, d, **extra):
        if text:
            self.items.append({"k": kind, "t": text, "at": when(d), **extra})

    def _take(self, d):
        kind = d.get("type")
        if d.get("isSidechain"):
            return
        if kind == "ai-title" and not getattr(self, "named", False):
            self.title = d["aiTitle"]
        elif kind == "custom-title":
            self.title, self.named = d["customTitle"], True
        elif kind == "queue-operation" and d.get("operation") == "enqueue":
            self.received += 1
        elif kind == "attachment":
            a = d["attachment"]
            if a.get("type") == "queued_command" and not a.get("isMeta") and a.get("commandMode") == "prompt":
                self._mine(a["prompt"], d)
        elif kind == "assistant":
            m = d["message"]
            for b in m["content"]:
                if b["type"] == "text":
                    self._add("ai", b["text"].strip()[:MAX_TEXT], d)
                elif b["type"] == "tool_use":
                    self.open[b["id"]] = step(b["name"], b.get("input"))
                    if b["name"] == "AskUserQuestion":
                        for q in b["input"]["questions"]:
                            self._add("ask", str(q["question"]), d, options=[str(o["label"]) for o in q.get("options", [])])
                    else:
                        self._add("do", self.open[b["id"]], d)
            self.finished = m.get("stop_reason") in ("end_turn", "stop_sequence")
        elif kind == "user":
            content = d["message"]["content"]
            if isinstance(content, list):
                for b in content:
                    if b["type"] == "tool_result":
                        self.open.pop(b["tool_use_id"], None)
            if d.get("isCompactSummary"):
                self._add("note", "Phần trước đã được Claude tóm tắt lại cho gọn", d)
            elif not d.get("isMeta") and (d.get("origin") or {}).get("kind", "human") == "human":
                self._mine(content, d)

    def _mine(self, content, d):
        if isinstance(content, list):
            pictures = sum(b["type"] == "image" for b in content)
            text = "\n".join(b["text"] for b in content if b["type"] == "text" and clean(b["text"]))
            if not text and pictures:
                text = "(hình)"
        else:
            text = content
        text = clean(text)
        if text.startswith("[Request interrupted"):
            self.open.clear()
            self.finished = True
            return self._add("note", "Đã dừng giữa chừng", d)
        if text and not text.startswith(("<task-notification", "<agent-message")):
            self._add("me", text, d)
            self.received += 1
            self.finished = False

    def last(self, kind):
        return next((i for i in reversed(self.items) if i["k"] == kind), None)


# --- Danh sách chat ---------------------------------------------------------------
def alive(pid, started):
    """Đúng tiến trình đã ghi tệp này còn sống, không phải tiến trình khác dùng lại số cũ."""
    try:
        return Path(f"/proc/{pid}/stat").read_text().rsplit(")", 1)[1].split()[19] == str(started)
    except (OSError, IndexError):
        return False


def parent(pid):
    try:
        return int(Path(f"/proc/{pid}/stat").read_text().rsplit(")", 1)[1].split()[1])
    except (OSError, IndexError, ValueError):
        return None


def listens(pid, port):
    """Tiến trình này có phải là bên đang mở cổng đó trên máy không."""
    inodes = set()
    for table in ("tcp", "tcp6"):
        for line in Path("/proc/net", table).read_text().splitlines()[1:]:
            c = line.split()
            if c[3] == "0A" and int(c[1].rsplit(":", 1)[1], 16) == port:
                inodes.add(f"socket:[{c[9]}]")
    try:
        return any(os.readlink(f"/proc/{pid}/fd/{fd}") in inodes for fd in os.listdir(f"/proc/{pid}/fd"))
    except OSError:
        return False


class Chats:
    def __init__(self, home=HOME, opener="code", code_logs=Path.home() / ".config/Code/logs"):
        self.home, self.opener, self.code_logs = Path(home), opener, Path(code_logs)
        self.logs, self.briefs = OrderedDict(), {}
        self.lock = threading.Lock()

    def live(self):
        """Các chat đang mở: {mã: thông tin Claude Code tự ghi}."""
        found = {}
        for f in (self.home / "sessions").glob("[0-9]*.json"):
            try:
                d = json.loads(f.read_text())
                if ID.fullmatch(d["sessionId"]) and alive(d["pid"], d["procStart"]):
                    found[d["sessionId"]] = d
            except (OSError, ValueError, KeyError, TypeError):
                continue
        return found

    def paths(self):
        """Nhật ký của mọi chat: {mã: (đường dẫn, lúc ghi cuối)}. Bỏ các chat do chương trình tự chạy ở thư mục tạm."""
        found = {}
        try:
            folders = [e for e in os.scandir(self.home / "projects") if e.is_dir()]
        except OSError:
            return found
        for folder in folders:
            for e in os.scandir(folder.path):
                name, ext = os.path.splitext(e.name)
                if ext == ".jsonl" and ID.fullmatch(name):
                    found[name] = (Path(e.path), e.stat().st_mtime, folder.name.startswith("-tmp-"))
        return found

    def brief(self, path, at):
        got = self.briefs.get(path)
        if not got or got[0] != at:
            lg = Log(path)
            ai = lg.last("ai")
            got = self.briefs[path] = (at, {
                "title": lg.title, "cwd": lg.cwd, "finished": lg.finished,
                "say": " ".join(re.sub(r"[*`#|]+", "", ai["t"]).split())[:160] if ai else "",
                "doing": next(reversed(lg.open.values()), ""), "typed": any(i["k"] == "me" for i in lg.items) or lg.cut})
        return got[1]

    def listing(self):
        live, paths, rows = self.live(), self.paths(), []
        order = sorted(paths, key=lambda i: -paths[i][1])
        closed = 0
        for i in order:
            path, at, temp = paths[i]
            if i not in live and (temp or closed >= CLOSED):
                continue
            try:
                b = self.brief(path, at)
            except OSError:
                continue
            s = live.get(i)
            if not s and not b["typed"]:
                continue
            closed += not s
            state, since = self.state(s, b["finished"]), round((s or {}).get("statusUpdatedAt", 0) / 1000)
            # Đang chạy thì nhật ký đổi liên tục: lấy mốc lúc bắt đầu chạy để danh sách không nhảy từng giây.
            rows.append({"id": i, "open": bool(s), "state": state, "at": since if state == "run" and since else round(at),
                         "name": (s or {}).get("name") or b["title"] or "Chat chưa có tên",
                         "folder": os.path.basename(b["cwd"]), "say": b["say"], "since": since, "doing": b["doing"]})
        rank = {"wait": 0, "run": 1}
        rows.sort(key=lambda r: (not r["open"], rank.get(r["state"], 2) if r["open"] else 0, -r["at"]))
        return rows

    @staticmethod
    def state(session, finished):
        if session:
            return STATES.get(session.get("status"), "done")
        return "done" if finished else "cut"

    def wait_listing(self, seen, seconds=20):
        """Trả danh sách ngay khi có gì khác với lần điện thoại đã xem."""
        end = time.monotonic() + seconds
        while True:
            rows = self.listing()
            mark = format(hash(json.dumps(rows)) & 0xFFFFFFFFFFFF, "x")
            if mark != seen or time.monotonic() > end:
                return {"chats": rows, "mark": mark, "now": round(time.time())}
            time.sleep(0.5)

    def path(self, chat):
        if not ID.fullmatch(chat):
            raise ChatError("Không có chat này.")
        for p in (self.home / "projects").glob(f"*/{chat}.jsonl"):
            return p
        raise ChatError("Chat này chưa có nội dung, hoặc đã bị xoá trên máy.")

    def log(self, chat):
        path = self.path(chat)
        with self.lock:
            lg = self.logs.get(chat)
            if not lg or path.stat().st_size < lg.pos:
                tail = 2_000_000
                lg = Log(path, tail)
                while lg.cut and len(lg.items) < WANT_ITEMS and tail < MAX_TAIL:
                    tail *= 4
                    lg = Log(path, min(tail, MAX_TAIL))
                self.logs[chat] = lg
            self.logs.move_to_end(chat)
            while len(self.logs) > 6:
                self.logs.popitem(last=False)
        return lg.update()

    def read(self, chat, have, seen, seconds=20):
        """Nội dung chat từ mục thứ `have`; chờ tới khi có gì mới."""
        end = time.monotonic() + seconds
        while True:
            lg = self.log(chat)
            s = self.live().get(chat)
            state = self.state(s, lg.finished)
            doing = next(reversed(lg.open.values()), "") if state != "done" else ""
            mark = f"{lg.path.stat().st_ino}.{state}.{hash(doing) & 0xFFFF:x}"
            total = len(lg.items)
            if have > total:             # nhật ký đã được đọc lại từ đầu
                have = 0
            if total > have or mark != seen or time.monotonic() > end:
                return {"items": lg.items[have:total], "size": total, "cut": lg.cut, "mark": mark, "state": state, "open": bool(s),
                        "name": (s or {}).get("name") or lg.title or "Chat chưa có tên", "doing": doing,
                        "folder": os.path.basename(lg.cwd),
                        "since": round((s or {}).get("statusUpdatedAt", 0) / 1000), "now": round(time.time())}
            time.sleep(0.25)

    # --- Đưa đúng tab ra trước -------------------------------------------------------
    def windows(self):
        """Các cửa sổ VS Code có Claude Code: [(thư mục đang mở, số cửa sổ hoặc None)]."""
        numbers, found = self.numbers(), []
        for f in (self.home / "ide").glob("*.lock"):
            try:
                d = json.loads(f.read_text())
                if Path(f"/proc/{int(d['pid'])}").exists() and "Code" in d.get("ideName", ""):
                    owner = next((p for p in numbers if listens(p, int(f.stem))), None)
                    found.append(([str(p) for p in d["workspaceFolders"]], numbers.get(owner)))
            except (OSError, ValueError, KeyError, TypeError):
                continue
        return found

    def numbers(self):
        """{tiến trình tiện ích: số cửa sổ}, theo nhật ký của VS Code. Mỗi cửa sổ có một tiến trình như vậy."""
        found = {}
        for f in self.code_logs.glob("*/window*/exthost/exthost.log"):
            try:
                with open(f, errors="replace") as h:
                    pids = re.findall(r"Extension host with pid (\d+) started", h.read(4_000_000))
                if pids and "code" in Path(f"/proc/{pids[-1]}/cmdline").read_text() + os.readlink(f"/proc/{pids[-1]}/exe"):
                    found[int(pids[-1])] = int(f.parts[-3].removeprefix("window"))
            except (OSError, ValueError):
                continue
        return found

    def _code(self, *args):
        try:
            r = subprocess.run([self.opener, *args], stdin=subprocess.DEVNULL, capture_output=True, text=True, timeout=25)
        except (OSError, subprocess.SubprocessError) as e:
            raise ChatError("Không gọi được VS Code trên máy.") from e
        if r.returncode:
            log.warning("VS Code trả về lỗi %s: %s", r.returncode, r.stderr[-300:])
            raise ChatError("VS Code không mở được chat này.")

    def bring(self, chat):
        """Mở đúng tab của chat trong VS Code. Chat đã đóng thì VS Code mở lại nó. Trả True nếu đang có nhiều cửa sổ."""
        s = self.live().get(chat)
        if s and s.get("entrypoint") != "claude-vscode":
            raise ChatError("Chat này đang chạy trong cửa sổ lệnh, không phải VS Code. Bạn mở cửa sổ lệnh đó trên màn hình để nhắn.")
        cwd = self.log(chat).cwd
        if not cwd or not os.path.isdir(cwd):
            raise ChatError("Thư mục của chat này không còn trên máy.")

        def holding():
            fits = [(len(f), n) for w, n in self.windows() for f in w if cwd == f or cwd.startswith(f.rstrip("/") + "/")]
            return max(fits, key=lambda x: x[0], default=None)

        if s:
            number = self.numbers().get(parent(s["pid"]))
        else:
            if not (at := holding()):
                self._code(cwd)              # thư mục chưa mở ở cửa sổ nào: mở cửa sổ mới
                end = time.monotonic() + 20
                while not (at := holding()):
                    if time.monotonic() > end:
                        raise ChatError("VS Code mở thư mục của chat này quá lâu. Hãy thử lại.")
                    time.sleep(0.3)
                time.sleep(2.5)
            number = at[1]
        many = len(self.windows()) > 1
        if many and number is None:          # đoán sai cửa sổ thì VS Code mở nhầm một chat mới
            raise ChatError("Đang mở nhiều cửa sổ VS Code nên không chắc chat này ở cửa sổ nào. Hãy mở chat trên màn hình rồi nhắn.")
        self._code("--open-url", f"vscode://anthropic.claude-code/open?session={chat}" + (f"&windowId={number}" if number else ""))
        return many

    def arrived(self, chat, before, seconds=12):
        """Chờ tới khi nhật ký của chat có thêm tin của người dùng."""
        end = time.monotonic() + seconds
        while time.monotonic() < end:
            if self.log(chat).received > before:
                return True
            time.sleep(0.15)
        return False

    def stopped(self, chat, seconds=6):
        end = time.monotonic() + seconds
        while time.monotonic() < end:
            if STATES.get((self.live().get(chat) or {}).get("status")) is None:
                return True
            time.sleep(0.15)
        return False
