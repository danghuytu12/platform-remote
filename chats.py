"""Xem các chat Claude Code trên máy này, và đưa đúng tab trong VS Code ra trước.

Chạy chat từ điện thoại nằm ở agent.py. Ở đây chỉ đọc những gì Claude Code tự ghi ra: ~/.claude/sessions có chat đang mở và trạng thái, ~/.claude/projects có
nội dung. Không ghi gì vào đó.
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
MAX_DETAIL = 6_000          # lệnh, chỗ sửa hoặc kết quả của một việc
SAID = "The user said: "     # đứng trước lời dặn của người dùng khi họ từ chối một việc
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


def detail(name, args):
    """Đúng những gì Claude sẽ chạy hoặc sửa, để người dùng đọc trước khi đồng ý."""
    args = args if isinstance(args, dict) else {}
    lines = lambda mark, text: "\n".join(mark + l for l in str(text).split("\n"))
    if name == "Bash":
        out = str(args.get("command", ""))
    elif name == "Edit" or name == "MultiEdit":
        edits = args.get("edits") or [args]
        out = "\n".join(lines("- ", e.get("old_string", "")) + "\n" + lines("+ ", e.get("new_string", "")) for e in edits)
        out = shorten(out) + f"\n\nTệp: {args.get('file_path', '')}"
    elif name == "Write":
        out = shorten(lines("+ ", args.get("content", ""))) + f"\n\nTệp: {args.get('file_path', '')}"
    else:
        out = "\n".join(f"{k}: {v if isinstance(v, str) else json.dumps(v, ensure_ascii=False)}" for k, v in args.items())
    return out if name in ("Edit", "MultiEdit", "Write") else shorten(out)


def shorten(text):
    return text if len(text) <= MAX_DETAIL else text[:MAX_DETAIL] + f"\n… còn {len(text) - MAX_DETAIL} ký tự nữa"


def result_text(content):
    if isinstance(content, list):
        content = "\n".join(b.get("text", "(hình)" if b.get("type") == "image" else "") for b in content if isinstance(b, dict))
    return shorten(str(content or "").strip())


def opening(path, limit=16_000_000):
    """Các dòng đầu của nhật ký. Đọc từng dòng vì một dòng có thể chứa cả tấm ảnh."""
    with open(path, "rb") as f:
        for line in f:
            yield line
            if f.tell() > limit:
                return


def first_folder(path):
    """Thư mục lúc bắt đầu chat, cũng là thư mục VS Code đang mở (về sau Claude có thể sang thư mục khác)."""
    for line in opening(path):
        if b'"cwd"' in line:
            try:
                if cwd := json.loads(line).get("cwd"):
                    return str(cwd)
            except (ValueError, AttributeError):
                continue
    return ""


def first_words(path):
    """Câu đầu tiên người dùng gõ. Dùng làm tên khi chat chưa được đặt tên."""
    for line in opening(path):
        if b'"type":"user"' in line or b'"type": "user"' in line:
            try:
                d = json.loads(line)
                if d.get("type") == "user" and not d.get("isMeta") and not d.get("isSidechain") and (said := spoken(d["message"]["content"])):
                    return said.split("\n")[0][:70]
            except (ValueError, KeyError, TypeError):
                continue
    return ""


def spoken(content):
    """Chữ người dùng gõ trong một tin; tin chỉ có hình thì ghi là (hình)."""
    if isinstance(content, list):
        text = "\n".join(b["text"] for b in content if b["type"] == "text" and clean(b["text"]))
        content = text or ("(hình)" if any(b["type"] == "image" for b in content) else "")
    return clean(content)


class Log:
    """Nhật ký một chat. Mỗi lần update() chỉ đọc phần mới ghi thêm."""

    def __init__(self, path, tail=TAIL):
        self.path, self.lock = path, threading.Lock()
        self.pos = max(0, path.stat().st_size - tail)
        self.cut = self.pos > 0          # phần đầu chat không được đọc
        self.skip = self.cut             # dòng đầu tiên có thể bị cắt ngang
        self.items, self.title, self.cwd, self.open = [], "", first_folder(path), OrderedDict()
        self.finished = False            # Claude đã trả lời trọn lượt gần nhất
        self.first = None
        self.steps = {}                  # chi tiết từng việc: [đã chạy gì, kết quả, có lỗi không]
        self.model = ""                  # mô hình đã trả lời gần nhất
        self.effort = ""                 # mức suy nghĩ của câu trả lời gần nhất
        self.mode = ""                   # chế độ hỏi quyền ở tin gần nhất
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
            if end and not self.cwd:             # chat vừa mở, lúc nãy chưa kịp ghi
                self.cwd = first_folder(self.path)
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
        self.mode = d.get("permissionMode") or self.mode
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
            if str(m.get("model", "")).startswith("claude-"):
                self.model, self.effort = m["model"], str(d.get("effort") or "")
            for b in m["content"]:
                if b["type"] == "text":
                    self._add("ai", b["text"].strip()[:MAX_TEXT], d)
                elif b["type"] == "tool_use":
                    self.open[b["id"]] = step(b["name"], b.get("input"))
                    if b["name"] == "AskUserQuestion":
                        for q in b["input"]["questions"]:
                            self._add("ask", str(q["question"]), d, options=[str(o["label"]) for o in q.get("options", [])])
                    else:
                        self._add("do", self.open[b["id"]], d, id=b["id"])
                        self.steps[b["id"]] = [detail(b["name"], b.get("input")), "", False]
            self.finished = m.get("stop_reason") in ("end_turn", "stop_sequence")
        elif kind == "user":
            content = d["message"]["content"]
            if isinstance(content, list):
                for b in content:
                    if b["type"] == "tool_result":
                        self.open.pop(b["tool_use_id"], None)
                        if got := self.steps.get(b["tool_use_id"]):
                            got[1:] = [result_text(b.get("content")), bool(b.get("is_error"))]
                        if b.get("is_error") and isinstance(b.get("content"), str) and SAID in b["content"]:
                            self._add("me", b["content"].split(SAID, 1)[1], d)
            answers = d["toolUseResult"].get("answers") if isinstance(d.get("toolUseResult"), dict) else None
            if isinstance(answers, dict) and answers:
                self._add("me", "\n".join(str(v) for v in answers.values()), d)
            if isinstance(content, str) and "<local-command-stdout>" in content:
                self.finished = True            # lệnh như /usage tự trả lời, không qua Claude
            if d.get("isCompactSummary"):
                self._add("note", "Phần trước đã được Claude tóm tắt lại cho gọn", d)
            elif not d.get("isMeta") and (d.get("origin") or {}).get("kind", "human") == "human":
                self._mine(content, d)

    def _mine(self, content, d):
        text = spoken(content)
        if text.startswith("[Request interrupted"):
            self.open.clear()
            self.finished = True
            return self._add("note", "Đã dừng giữa chừng", d, stop=True)
        if text and not text.startswith(("<task-notification", "<agent-message")):
            self._add("me", text, d)
            self.received += 1
            self.finished = False

    def name(self):
        """Tên chat; chat chưa được đặt tên thì lấy câu đầu tiên của người dùng."""
        if not self.title and self.first is None:
            self.first = first_words(self.path) or None
        return self.title or self.first or ""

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
        self.agents = None          # các chat đang chạy từ điện thoại (agent.Agents)

    def runner(self, chat):
        return self.agents.get(chat) if self.agents else None

    def sessions(self):
        """Mọi tiến trình Claude Code đang sống trên máy, theo thông tin chúng tự ghi."""
        found = []
        for f in (self.home / "sessions").glob("[0-9]*.json"):
            try:
                d = json.loads(f.read_text())
                if ID.fullmatch(d["sessionId"]) and alive(d["pid"], d["procStart"]):
                    found.append(d)
            except (OSError, ValueError, KeyError, TypeError):
                continue
        return found

    def live(self):
        """Các chat đang mở: {mã: thông tin Claude Code tự ghi}."""
        return {d["sessionId"]: d for d in self.sessions()}

    def holders(self, chat):
        """Ai khác đang giữ chat này, ngoài tiến trình của điện thoại."""
        r = self.runner(chat)
        return [d for d in self.sessions() if d["sessionId"] == chat and not (r and d["pid"] == r.p.pid)]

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
                "title": lg.name(), "cwd": lg.cwd, "finished": lg.finished,
                "say": " ".join(re.sub(r"[*`#|]+", "", ai["t"]).split())[:160] if ai else "",
                "doing": next(reversed(lg.open.values()), ""), "typed": any(i["k"] == "me" for i in lg.items) or lg.cut})
        return got[1]

    def listing(self):
        live, paths, rows = self.live(), self.paths(), []
        order = sorted(paths, key=lambda i: -paths[i][1])
        closed = 0
        for i in order:
            path, at, temp = paths[i]
            if i not in live and not self.runner(i) and (temp or closed >= CLOSED):
                continue
            try:
                b = self.brief(path, at)
            except OSError:
                continue
            s, r = live.get(i), self.runner(i)
            if not s and not r and not b["typed"]:
                continue
            closed += not s and not r
            state, since = self.state(s, b["finished"]), round((s or {}).get("statusUpdatedAt", 0) / 1000)
            if r:
                state, since = r.state, r.since
            # Đang chạy thì nhật ký đổi liên tục: lấy mốc lúc bắt đầu chạy để danh sách không nhảy từng giây.
            rows.append({"id": i, "open": bool(s or r), "phone": bool(r), "state": state, "at": since if state == "run" and since else round(at),
                         "name": self.name(s, b["title"]),
                         "folder": os.path.basename(b["cwd"]), "say": b["say"], "since": since, "doing": b["doing"]})
        for i, r in list(self.agents.all.items()) if self.agents else ():
            if i not in paths and not r.ended:      # chat mới, nhật ký chưa kịp có
                rows.append({"id": i, "open": True, "phone": True, "state": r.state, "at": r.since, "name": r.first.split("\n")[0][:70],
                             "folder": os.path.basename(r.cwd), "say": "", "since": r.since, "doing": ""})
        rank = {"wait": 0, "run": 1}
        rows.sort(key=lambda r: (not r["open"], rank.get(r["state"], 2) if r["open"] else 0, -r["at"]))
        return rows

    @staticmethod
    def name(session, title):
        s = session or {}
        given = s.get("name") if s.get("nameSource") != "derived" else ""      # tên máy tự đặt theo thư mục thì không nói lên gì
        return given or title or s.get("name") or "Chat chưa có tên"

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
            if self.agents and not self.runner(chat):
                self.agents.look(chat)
            r = self.runner(chat) or (self.agents and self.agents.all.get(chat))
            rev = r.rev if r else 0
            try:
                lg = self.log(chat)
            except ChatError:
                if not r:
                    raise
                lg = None                  # chat mới, nhật ký chưa kịp có
            items, held = lg.items if lg else [], bool(r and not r.ended)
            total = len(items)
            s = next(iter(self.holders(chat)), None)
            state = r.state if held else self.state(s, lg.finished if lg else True)
            opened = next(reversed(lg.open.values()), "") if lg and state != "done" else ""
            doing = opened or (r.doing if held else "")
            if r:
                r.settle(items[:total])
            live, chosen = r.view() if r else None, self.agents.chosen(chat) if self.agents else {}
            mark = (f"{lg.path.stat().st_ino if lg else 0}.{state}.{hash(doing) & 0xFFFF:x}.{bool(s):d}{held:d}."
                    f"{hash(json.dumps([live, chosen])) & 0xFFFFFFFF:x}")
            if have > total:             # nhật ký đã được đọc lại từ đầu
                have = 0
            if total > have or mark != seen or time.monotonic() > end:
                since = r.since if held else round((s or {}).get("statusUpdatedAt", 0) / 1000)
                return {"items": items[have:total], "size": total, "cut": bool(lg and lg.cut), "mark": mark, "state": state,
                        "open": bool(s) or held, "shared": held and r.shared, "where": "phone" if held else "" if not s else
                        "code" if s.get("entrypoint") == "claude-vscode" else "other",
                        "name": self.name(s, lg.name() if lg else r.first.split("\n")[0][:70]), "doing": doing, "live": live, **chosen,
                        "ran": {"model": lg.model, "effort": lg.effort} if lg else {"model": "", "effort": ""},
                        "mode": live["mode"] if held else lg.mode if lg else "",
                        "model": live["model"] if held else lg.model if lg else "", "folder": os.path.basename(lg.cwd if lg else r.cwd),
                        "since": since, "now": round(time.time())}
            if held:
                with r.cond:               # chữ mới tới thì dậy ngay, khỏi chờ hết nhịp
                    if r.rev == rev:
                        r.cond.wait(0.25)
                time.sleep(0.04)           # gom vài chữ thành một lần gửi
            else:
                time.sleep(0.25)

    def step(self, chat, step):
        got = self.log(chat).steps.get(step)
        if not got:
            raise ChatError("Không còn chi tiết của việc này.")
        return {"in": got[0], "out": got[1], "bad": got[2]}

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
        if self.agents:
            self.agents.release(chat)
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
            numbers, up = self.numbers(), parent(s["pid"])
            number = numbers.get(up) or numbers.get(parent(up))     # qua cầu nối thì xa thêm một bậc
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
