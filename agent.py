"""Chạy chat Claude Code ngay từ điện thoại, không qua màn hình.

Mỗi chat là một tiến trình `claude` nói chuyện bằng từng dòng JSON, đúng cách bộ công cụ chính thức của Claude Code dùng:
chữ tới dần, Claude hỏi quyền thì trả lời được, dừng và đổi chế độ được ngay. Nội dung vẫn nằm trong nhật ký chung ở
~/.claude/projects, nên VS Code mở lại chat là thấy đủ.

Một chat chỉ được một tiến trình `claude` giữ. Hai tiến trình cùng giữ thì mỗi bên nhớ một kiểu và chat bị tách làm hai nhánh.
Chat đang mở ở VS Code qua cầu nối (bridge.py) thì điện thoại nói chuyện với chính tiến trình đó, nên hai nơi thấy như nhau.
"""
import io
import json
import logging
import os
import re
import signal
import socket
import subprocess
import tempfile
import threading
import time
import uuid
from collections import OrderedDict
from pathlib import Path

import bridge
import files
import keep
from chats import ID, MAX_TEXT, SAID, ChatError, alive, clean, detail, step

log = logging.getLogger("agent")
IDLE = 600                  # giây rảnh thì thả tiến trình; nhắn tiếp thì mở lại
MAX_RUNNING = 10
MAX_PICTURES = 4
MAX_FILES = 10
MAX_FILE = 25 * 1024 * 1024
KEEP_FILES = 30 * 86400     # giây giữ tệp điện thoại gửi cho Claude
MODES = OrderedDict([
    ("default", ("Hỏi trước", "Claude hỏi trước khi chạy lệnh hay sửa tệp.")),
    ("acceptEdits", ("Tự sửa tệp", "Tự sửa tệp và tạo thư mục trong dự án. Lệnh khác vẫn hỏi.")),
    ("auto", ("Tự động", "Claude tự quyết việc nào chạy luôn, và chạy gần hết mà không hỏi.")),
    ("plan", ("Lập kế hoạch", "Chỉ đọc và viết kế hoạch, chưa sửa gì.")),
    ("bypassPermissions", ("Toàn quyền", "Chạy mọi thứ trên máy, không hỏi lần nào."))])
EFFORTS = OrderedDict([("low", "Thấp"), ("medium", "Vừa"), ("high", "Cao"), ("xhigh", "Rất cao"), ("max", "Tối đa")])
# Dùng tới khi Claude Code tự báo danh sách thật của tài khoản.
MODELS = [{"value": v, "name": n, "full": "", "levels": list(EFFORTS), "old": False}
          for v, n in (("default", ""), ("opus", "Opus"), ("fable", "Fable"), ("sonnet", "Sonnet"), ("haiku", "Haiku"))]
# Lỗi thử lại thì có thể qua. Các lỗi khác (đăng nhập, thanh toán, yêu cầu sai) thử lại cũng vô ích.
PASSING = ("", "server_error", "overloaded", "unknown")
REFUSED = "The user doesn't want to proceed with this tool use. The tool use was rejected."
VSCODE_SETTINGS = Path.home() / ".config/Code/User/settings.json"


def may_skip():
    """Chế độ không hỏi gì chỉ có khi người dùng đã tự bật nó trong VS Code."""
    try:
        return bool(re.search(r'^\s*"claudeCode\.allowDangerouslySkipPermissions"\s*:\s*true', VSCODE_SETTINGS.read_text(), re.M))
    except OSError:
        return False


def modes():
    return OrderedDict((k, v) for k, v in MODES.items() if k != "bypassPermissions" or may_skip())


def check_mode(mode):
    if mode and mode not in modes():
        raise ChatError("Không dùng được chế độ này.")
    return mode


def check_effort(effort):
    if effort and effort != "default" and effort not in EFFORTS:
        raise ChatError("Không có mức suy nghĩ này.")
    return effort


def project_files(root, q, limit=60):
    """Tệp trong dự án có tên khớp với chữ đang tìm. Bỏ mục ẩn và những gì git bỏ qua."""
    names = []
    try:
        r = subprocess.run(["git", "-C", root, "ls-files", "-co", "--exclude-standard", "-z"], capture_output=True, timeout=8)
        if not r.returncode:
            names = r.stdout.decode(errors="replace").split("\0")
    except (OSError, subprocess.SubprocessError):
        pass
    if not names:
        for at, folders, here in os.walk(root):
            folders[:] = [f for f in folders if not f.startswith(".") and f not in ("node_modules", "__pycache__", "venv")]
            names += [os.path.relpath(os.path.join(at, f), root) for f in here]
            if len(names) > 20_000:
                break
    words = q.lower().split()
    hit = {n for n in names if n and not any(p.startswith(".") for p in n.split("/")) and all(w in n.lower() for w in words)}
    first = lambda n: not (words and os.path.basename(n).lower().startswith(words[0]))
    return sorted(hit, key=lambda n: (first(n), n.count("/"), n.lower()))[:limit]


def mention(path):
    """Cách Claude Code nhận một tệp trong tin nhắn."""
    return f'@"{path}"' if re.search(r"[^A-Za-z0-9_./-]", str(path)) else f"@{path}"


def message(text, pictures):
    if len(pictures) > MAX_PICTURES:
        raise ChatError(f"Mỗi lần gửi tối đa {MAX_PICTURES} ảnh.")
    out = []
    for p in pictures:
        if not isinstance(p, str) or not re.fullmatch(r"[A-Za-z0-9+/]+=*", p):
            raise ChatError("Ảnh không đọc được.")
        out.append({"type": "image", "source": {"type": "base64", "media_type": "image/jpeg", "data": p}})
    if text:
        out.append({"type": "text", "text": text})
    if not out:
        raise ChatError("Chưa có chữ nào để gửi.")
    return out


class Gone(ChatError):
    """Tiến trình Claude của chat này đang thoát hoặc đã thoát."""


class Runner:
    """Một chat đang do điện thoại giữ."""
    shared = False              # dùng chung tiến trình với VS Code
    extra = {}                  # phần thêm vào mỗi tin nhắn

    def __init__(self, chat, cwd, resume=False, mode="", model="", effort="", program="claude", inbox=None, on_info=None, on_turn=None):
        self.chat, self.cwd, self.on_info = chat, cwd, on_info or (lambda r: None)
        self.on_turn, self.inbox = on_turn or (lambda r, what: None), inbox
        self.picked = {"model": model, "effort": effort or (None if self.shared else "")}   # None: VS Code chọn, ở đây không biết
        self.stopped, self.error, self.reset, self.broke = False, "", 0, ""    # lượt này dừng vì sao
        self.cond, self.rev, self.pipe = threading.Condition(), 0, threading.Lock()
        self.state, self.since, self.used = "done", round(time.time()), time.monotonic()
        self.mode, self.model, self.first = mode or "default", model, ""
        self.asks = OrderedDict()   # điều Claude đang chờ người dùng quyết
        self.texts = []             # chữ Claude đang viết, chưa chắc đã có trong nhật ký
        self.mine = []              # tin vừa gửi, chưa thấy trong nhật ký
        self.doing, self.notice, self.tasks, self.calls = "", "", [], {}
        self.ended, self.closing, self.spoke = False, False, False
        self.models, self.commands = [], []
        self._open(program, resume, model)
        threading.Thread(target=self._listen, daemon=True).start()
        self._hello()

    def _hello(self):
        self._control("initialize")

    def _open(self, program, resume, model):
        args = [program, "-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose",
                "--include-partial-messages", "--permission-prompt-tool", "stdio", "--permission-mode", self.mode,
                "--resume" if resume else "--session-id", self.chat]
        if may_skip():
            args.append("--allow-dangerously-skip-permissions")
        if model and model != "default":
            args += ["--model", model]
        if (effort := self.picked["effort"]) and effort != "default":
            args += ["--effort", effort]
        if self.inbox and self.inbox.is_dir():
            args += ["--add-dir", str(self.inbox)]      # tệp người dùng vừa gửi thì đọc được, khỏi hỏi
        env = {k: v for k, v in os.environ.items() if not k.startswith("CLAUDE")}
        env["CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS"] = "1"
        self.err = tempfile.TemporaryFile()
        try:
            self.p = subprocess.Popen(args, cwd=self.cwd, env=env, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=self.err,
                                      start_new_session=True)
        except OSError as e:
            raise ChatError("Không chạy được Claude Code trên máy.") from e

    # --- Gửi đi ---
    def _send(self, o):
        try:
            with self.pipe:
                self.p.stdin.write(json.dumps(o).encode() + b"\n")
                self.p.stdin.flush()
        except (OSError, ValueError) as e:
            raise Gone("Claude vừa thoát. Hãy gửi lại.") from e

    def _control(self, subtype, **more):
        i = uuid.uuid4().hex
        self.calls[i] = {"subtype": subtype, **more}
        self._send({"type": "control_request", "request_id": i, "request": {"subtype": subtype, **more}})
        return i

    def say(self, text, pictures=()):
        content = message(text, pictures)
        with self.cond:
            self.used, self.notice, self.spoke = time.monotonic(), "", False
            self.stopped, self.error, self.reset, self.broke = False, "", 0, ""
            self.first = self.first or text or "(hình)"
            self.mine.append({"t": clean(text) or "(hình)", "at": time.time(), "got": False, "queued": self.state != "done"})
            if self.state == "done":
                self._state("run")
            self._news()
        self.on_turn(self, "start")
        self._send({"type": "user", "message": {"role": "user", "content": content}, "parent_tool_use_id": None, "session_id": self.chat,
                    **self.extra, "uuid": str(uuid.uuid4())})

    def halt(self):
        self.stopped = True
        self._control("interrupt")

    def set(self, mode="", model="", effort="", seconds=4):
        check_effort(effort)
        sent = []
        if check_mode(mode):
            sent.append(self._control("set_permission_mode", mode=mode))
        if model:
            sent.append(self._control("set_model", model=model))
        if effort:
            sent.append(last := self._control("apply_flag_settings", settings={"effortLevel": None if effort == "default" else effort}))
        with self.cond:
            self.cond.wait_for(lambda: self.ended or not any(i in self.calls for i in sent), seconds)
            if effort and self.calls.pop(last, None):
                raise ChatError("Chat này mở ở VS Code từ trước khi công cụ có phần đổi effort. Đóng rồi mở lại chat ở đó là đổi được.")

    def answer(self, ask, do, text="", answers=None):
        with self.cond:
            a = self.asks.pop(ask, None)
            if not a:
                raise ChatError("Câu này đã được trả lời rồi.")
            if do == "deny":
                reply = {"behavior": "deny", "message": f"{REFUSED} {SAID}{text}" if text else
                         f"{REFUSED} STOP what you are doing and wait for the user to tell you how to proceed."}
                if not text:
                    reply["interrupt"] = self.stopped = True
            else:
                reply = {"behavior": "allow", "updatedInput": a["input"]}
                if a["kind"] == "ask":
                    known = {q["question"] for q in a["questions"]}
                    reply["updatedInput"] = {**a["input"], "answers": {str(k): str(v)[:2000] for k, v in (answers or {}).items() if k in known}}
                if do == "always" and a["rule"]:
                    reply["updatedPermissions"] = [a["rule"]]
            self.used = time.monotonic()
            self._state("wait" if self.asks else "run")
            self._news()
        self._send({"type": "control_response", "response": {"subtype": "success", "request_id": ask, "response": reply}})

    # --- Nhận về ---
    def _news(self):
        with self.cond:
            self.rev += 1
            self.cond.notify_all()

    def _state(self, state):
        if state != self.state:
            self.state = state
            if state != "wait":
                self.since = round(time.time())

    def _listen(self):
        for line in self.p.stdout:
            try:
                d = json.loads(line)
                with self.cond:
                    self._take(d)
            except (ValueError, KeyError, TypeError, AttributeError, IndexError):
                log.debug("dòng lạ từ Claude: %s", line[:200], exc_info=True)
            except ChatError:
                break
        code = self.p.wait()
        with self.cond:
            if self.state != "done" and not self.closing:
                self.err.seek(0, os.SEEK_END)
                self.err.seek(max(0, self.err.tell() - 500))
                why = self.err.read().decode(errors="replace").strip().split("\n")[-1]
                lost = "".join("\n\nTin này có thể chưa tới Claude, hãy gửi lại: " + m["t"] for m in self.mine if not m["got"] and m["t"] != keep.GO_ON)
                self.notice, self.mine = "Claude thoát giữa chừng. " + why + lost, []
                log.warning("claude thoát với mã %s", code)
                # Còn tin chưa chắc tới nơi thì để người dùng gửi lại. Chat ở VS Code tắt là do người ở bàn đóng.
                self.on_turn(self, "done" if self.shared or lost else "died")
            self.ended = True
            self.asks.clear()
            self._state("done")
            self._news()
        for f in (self.err, self.p.stdout, self.p.stdin):
            try:
                f.close()
            except OSError:
                pass                       # còn chữ chưa gửi được thì thôi

    def _take(self, d):
        kind, sub = d.get("type"), d.get("subtype")
        if d.get("parent_tool_use_id"):
            return                          # việc phụ: chat chính chỉ cần biết đã giao
        if kind == "stream_event":
            self._stream(d["event"])
        elif kind == "assistant":
            m = d["message"]
            self.error = d.get("error") or ""
            for i in self.mine:
                i["got"] = i["got"] or not i["queued"]      # Claude đã trả lời thì chắc chắn đã nhận tin mở đầu lượt
            for b in m["content"]:
                if b["type"] == "text" and m.get("model") == "<synthetic>":
                    self.spoke, self.notice = True, b["text"].strip()[:MAX_TEXT]    # không có trong nhật ký nên phải giữ lại đây
                elif b["type"] == "text" and b["text"].strip():
                    self.spoke = True
                    part = next((t for t in self.texts if t["id"] == m["id"] and not t["done"]), None)
                    if not part:
                        self.texts.append(part := {"id": m["id"]})
                    part.update(t=b["text"], done=time.monotonic())
                elif b["type"] == "tool_use":
                    self.doing = step(b["name"], b.get("input"))
        elif kind == "control_request":
            self._asked(d["request_id"], d["request"])
        elif kind == "control_cancel_request":
            self.asks.pop(d["request_id"], None)
            self._state("wait" if self.asks else "run")
        elif kind == "control_response":
            self._answered(d["response"])
        elif kind == "rate_limit_event":
            i = d["rate_limit_info"]
            self.reset = i.get("resetsAt") or 0 if i.get("status") == "rejected" else 0
        elif kind == "result":
            self.doing = ""
            self.broke = ("" if not d.get("is_error") or self.stopped else "limit" if self.error == "rate_limit"
                          else "net" if self.error in PASSING else "")
            said = str(d.get("result") or "").strip()
            if d.get("is_error") and sub != "error_during_execution" or said and not self.spoke:
                self.notice = (said or "Claude gặp lỗi và đã dừng.")[:MAX_TEXT]
        elif kind == "system":
            if m := d.get("permissionMode"):
                self.mode = m
            if sub == "init":
                self.model = d.get("model") or self.model
            elif sub == "background_tasks_changed":
                self.tasks = [str(t.get("description", ""))[:140] for t in d["tasks"]]
            elif sub == "session_state_changed":
                self.used, was = time.monotonic(), self.state
                self._state({"running": "run", "requires_action": "wait"}.get(d["state"], "done"))
                if self.state == "done":
                    self.doing = ""
                    self.asks.clear()
                    for i in self.mine:
                        i["got"] = True
                    if was != "done":
                        self.on_turn(self, self.broke or "done")
                elif was == "done":             # lượt do VS Code hoặc việc nền mở ra
                    self.stopped, self.error, self.broke = False, "", ""
                    self.on_turn(self, "start")
            elif sub not in ("status", "compact_boundary"):
                return
        else:
            return
        self._news()

    def _stream(self, e):
        kind = e["type"]
        if kind == "message_start":
            self.current = e["message"]["id"]
        elif kind == "content_block_start":
            b = e["content_block"]
            if b["type"] == "text":
                self.doing = "Đang viết"
                del self.texts[:-40]        # điện thoại không mở chat này thì không ai dọn
                self.texts.append({"id": self.current, "t": "", "done": 0})
            elif b["type"] == "tool_use":
                self.doing = "Đang soạn: " + b["name"].split("__")[-1].replace("_", " ")
            else:
                self.doing = "Đang suy nghĩ"
        elif kind == "content_block_delta" and e["delta"]["type"] == "text_delta":
            self.texts[-1]["t"] += e["delta"]["text"]

    def _asked(self, i, q):
        if q["subtype"] != "can_use_tool":
            return self._send({"type": "control_response", "response": {
                "subtype": "error", "request_id": i, "error": "not supported by this client"}})
        name, args = q["tool_name"], q["input"]
        a = {"id": i, "kind": "tool", "input": args, "name": step(name, args), "detail": detail(name, args), "rule": None, "always": ""}
        if name == "AskUserQuestion":
            a["kind"], a["questions"] = "ask", args["questions"]
        elif name == "ExitPlanMode":
            a["kind"], a["name"], a["detail"] = "plan", "Claude đã lên kế hoạch", str(args.get("plan", ""))[:MAX_TEXT]
            a["rule"], a["always"] = {"type": "setMode", "mode": "acceptEdits", "destination": "session"}, "Duyệt, để Claude tự sửa tệp"
        else:
            for s in q.get("permission_suggestions") or []:
                if s["type"] == "addRules" and s["behavior"] == "allow":
                    a["rule"] = s
                    a["always"] = "Luôn cho phép: " + ", ".join(str(r.get("ruleContent") or r["toolName"]) for r in s["rules"])[:120]
                elif s["type"] == "setMode" and s["mode"] == "acceptEdits":
                    a["rule"], a["always"] = s, "Cho phép mọi lần sửa tệp trong chat này"
                if a["rule"]:
                    break
        self.asks[i] = a
        self._state("wait")

    def _answered(self, r):
        call = self.calls.pop(r.get("request_id"), {})
        got = r.get("response") or {}
        if r["subtype"] != "success":
            log.warning("Claude không nhận %s: %s", call.get("subtype"), r.get("error"))
            if call.get("subtype") in ("set_permission_mode", "set_model", "apply_flag_settings"):
                self.notice = "Không đổi được: " + str(r.get("error", ""))[:300]
        elif call.get("subtype") == "initialize":
            self.models = [{"value": m["value"], "name": m["displayName"], "full": m.get("resolvedModel", ""), "old": bool(m.get("overflow")),
                            "levels": m.get("supportedEffortLevels") or []} for m in got.get("models", [])]
            self.commands = [{"name": c["name"], "say": str(c.get("description", ""))[:120], "own": bool(c.get("builtin"))}
                             for c in got.get("commands", []) if not c["name"].startswith("__")]
            self.on_info(self)
        elif call.get("subtype") == "set_permission_mode":
            self.mode = got.get("mode") or call["mode"]
        elif call.get("subtype") == "set_model":
            self.model, self.picked["model"] = got.get("model") or call["model"], call["model"]
        elif call.get("subtype") == "apply_flag_settings":
            self.picked["effort"] = call["settings"]["effortLevel"] or "default"

    # --- Cho điện thoại xem ---
    def settle(self, items):
        """Bỏ những gì nhật ký đã có, để điện thoại không hiện hai lần."""
        with self.cond:
            now, tail = time.monotonic(), items[-60:]
            said = {i["t"] for i in tail if i["k"] == "ai"}
            quiet = self.state == "done" and now - self.used > 3
            if self.notice in said:         # kết quả của lượt trước khi điện thoại kịp nối vào
                self.notice = ""
            self.texts = [t for t in self.texts if not (t["done"] and (quiet or t["t"].strip()[:MAX_TEXT] in said))]
            self.mine = [m for m in self.mine if not (quiet or any(i["k"] == "me" and i["t"] == m["t"] and i["at"] > m["at"] - 5 for i in tail))]

    def view(self):
        with self.cond:
            return {"texts": [t["t"] for t in self.texts if t["t"].strip()], "mine": [m["t"] for m in self.mine], "notice": self.notice,
                    "asks": [{k: a.get(k) for k in ("id", "kind", "name", "detail", "always", "questions")} for a in self.asks.values()],
                    "tasks": self.tasks, "ready": bool(self.commands), "mode": self.mode, "model": self.model}

    # --- Thả chat ra ---
    def refuse_all(self, seconds=10):
        """Từ chối mọi điều Claude đang chờ, rồi đợi Claude dừng hẳn."""
        for ask in list(self.asks):
            try:
                self.answer(ask, "deny")
            except Gone:
                break
            except ChatError:
                continue                   # câu này vừa được trả lời hoặc vừa bị Claude bỏ
        with self.cond:
            if not self.cond.wait_for(lambda: self.state == "done" or self.ended, seconds):
                raise ChatError("Claude chưa dừng hẳn. Hãy thử lại.")

    def wait_end(self, seconds=12):
        with self.cond:
            if not self.cond.wait_for(lambda: self.ended, seconds):
                raise ChatError("Claude đang bận thoát. Hãy thử lại.")

    def close(self, seconds=5):
        """Kết thúc êm để nhật ký ghi đủ; quá lâu thì mới buộc dừng."""
        self.closing = True
        try:
            with self.pipe:
                self.p.stdin.close()
        except OSError:
            pass
        for sig in (None, signal.SIGTERM, signal.SIGKILL):
            if sig:
                self.p.send_signal(sig)
            try:
                return self.p.wait(seconds)
            except subprocess.TimeoutExpired:
                continue


class Far:
    """Tiến trình `claude` do VS Code chạy, nhìn từ đầu này của cầu nối."""

    def __init__(self, pid):
        self.pid, self.sock = pid, socket.socket(socket.AF_UNIX)
        self.sock.settimeout(2)
        self.sock.connect(str(bridge.door(pid)))
        self.sock.settimeout(None)
        self.stdin, self.stdout = self.sock.makefile("wb"), self.sock.makefile("rb")

    def wait(self, *_):
        self.sock.close()
        return 0


class Shared(Runner):
    """Chat đang mở ở VS Code: cùng một tiến trình, tin và câu trả lời hiện ở cả hai nơi."""
    shared = True
    extra = {"origin": {"kind": "human"}}       # VS Code chỉ hiện những tin do người gõ

    def __init__(self, session, cwd, **how):
        self.session = session
        super().__init__(session["sessionId"], cwd, **how)
        self.spoke = True           # lượt đang dở thì phần đầu đã có trong nhật ký
        self.since = round(session.get("statusUpdatedAt", 0) / 1000) or self.since

    def _open(self, *_):
        self.err = io.BytesIO()
        self.calls["bridge"] = {"subtype": "initialize"}    # cầu nối kể lại câu trả lời VS Code đã nhận
        try:
            self.p = Far(self.session["pid"])
        except OSError as e:
            raise ChatError("Chưa nối được với chat này trong VS Code.") from e

    def _hello(self):
        pass

    def close(self, *_):
        """Chỉ thôi nghe. Claude vẫn chạy ở VS Code."""
        self.closing = True
        try:
            self.p.sock.shutdown(socket.SHUT_RDWR)
        except OSError:
            pass


class Agents:
    def __init__(self, chats, program="claude", folder=None, inbox=None):
        """`folder`: nơi nhớ lựa chọn của từng chat. `inbox`: nơi cất tệp điện thoại gửi cho Claude."""
        self.chats, self.program = chats, program
        self.lock, self.all = threading.Lock(), {}
        self.keep, self.inbox = keep.Keeper(folder), Path(inbox) if inbox else None
        self.models, self.commands = self.keep.info.get("models") or [], {}
        self.quitting, self.checking = False, threading.Lock()
        chats.agents = self

    def get(self, chat):
        r = self.all.get(chat)
        return r if r and not r.ended else None

    def _info(self, r):
        self.models, self.commands[r.cwd] = r.models, r.commands
        self.keep.learn(r.models, r.commands)

    def _turn(self, r, what):
        """Một lượt vừa bắt đầu hoặc vừa kết thúc. Công cụ đang tắt thì để nguyên dấu "đang dở" cho lần bật sau."""
        if what == "start":
            self.keep.put(r.chat, busy=True, mode=r.mode, at=0, seen=0, why="")
        elif not self.quitting:
            self.keep.put(r.chat, mode=r.mode)
            if what == "done":
                self.keep.fine(r.chat)
            else:
                self.keep.broke(r.chat, what, r.reset if what == "limit" else 0)

    def _start(self, chat, cwd, **how):
        if sum(not r.ended and not r.shared for r in self.all.values()) >= MAX_RUNNING:
            raise ChatError(f"Đang có {MAX_RUNNING} chat mở từ điện thoại. Đợi vài chat xong đã.")
        r = self.all[chat] = Runner(chat, cwd, program=self.program, inbox=self.inbox, on_info=self._info, on_turn=self._turn, **how)
        self.keep.put(chat, model=r.picked["model"], effort=r.picked["effort"])
        return r

    def link(self, chat, sessions):
        """Nối vào chat đang mở ở VS Code, nếu tab đó chạy qua cầu nối. Trả None nếu không nối được."""
        for s in sessions:
            if s.get("entrypoint") == "claude-vscode" and bridge.door(s["pid"]).exists():
                try:
                    r = self.all[chat] = Shared(s, s.get("cwd") or "", on_info=self._info, on_turn=self._turn)
                    return r
                except ChatError:
                    continue

    def look(self, chat):
        """Điện thoại vừa mở chat này ra xem: nối luôn để trả lời được câu Claude đang hỏi."""
        if self.lock.acquire(blocking=False):
            try:
                if not self.get(chat):
                    self.link(chat, self.chats.holders(chat))
            finally:
                self.lock.release()

    @staticmethod
    def _folder(folder):
        path = Path(folder).resolve()
        if not path.is_dir() or Path.home() not in (path, *path.parents):
            raise ChatError("Không có thư mục này trên máy.")
        return str(path)

    def _with_files(self, text, names):
        """Thêm vào tin đường dẫn các tệp điện thoại đã gửi lên trước đó."""
        if len(names) > MAX_FILES:
            raise ChatError(f"Mỗi lần gửi tối đa {MAX_FILES} tệp.")
        out = []
        for n in names:
            if not self.inbox or not isinstance(n, str) or os.path.basename(n) != n or not (self.inbox / n).is_file():
                raise ChatError("Có tệp không còn trên máy. Hãy bỏ ra rồi chọn lại.")
            out.append(mention(self.inbox / n))
        return "\n\n".join(p for p in (text, "\n".join(out)) if p)

    def receive(self, name, stream, size, alive=lambda: None):
        """Nhận một tệp cho Claude đọc. Trả tên đã lưu."""
        if not self.inbox:
            raise ChatError("Chưa có chỗ nhận tệp trên máy.")
        if not 0 <= size <= MAX_FILE:
            raise ChatError(f"Tệp quá lớn. Mỗi tệp tối đa {MAX_FILE >> 20} MB.")
        self.inbox.mkdir(mode=0o700, parents=True, exist_ok=True)
        return files.save(self.inbox, name, stream, size, alive).name

    def new(self, folder, text, pictures=(), names=(), mode="", model="", effort="", auto=False):
        path, text = self._folder(folder), self._with_files(text, names)
        message(text, pictures)
        with self.lock:
            chat = str(uuid.uuid4())
            r = self._start(chat, path, mode=check_mode(mode), model=model, effort=check_effort(effort))
            self.keep.put(chat, auto=auto)
            r.say(text, pictures)
        return chat

    def say(self, chat, text, pictures=(), names=(), mode="", model="", effort="", take=False, again=False):
        """Trả None nếu đã gửi, "take" nếu cần người dùng đồng ý lấy chat từ VS Code, "screen" nếu phải nhắn qua màn hình."""
        if not ID.fullmatch(chat):
            raise ChatError("Không có chat này.")
        if text.split(" ")[0] in ("/clear", "/new", "/resume"):
            raise ChatError("Muốn bắt đầu lại từ đầu, hãy về danh sách và bấm Chat mới.")
        text = self._with_files(text, names)
        message(text, pictures)
        if not again:
            self.keep.put(chat, tries=0)
        with self.lock:
            if r := self.get(chat):
                try:
                    if not r.closing:
                        return r.say(text, pictures)
                except Gone:
                    pass
                r.wait_end()                 # đang thoát dở: đợi xong rồi mở lại
            if not (r := self.get(chat)):
                holders = self.chats.holders(chat)
                if r := self.link(chat, holders):
                    return r.say(text, pictures)
                lg = self.chats.log(chat)
                if not os.path.isdir(lg.cwd):
                    raise ChatError("Thư mục của chat này không còn trên máy.")
                for s in holders:
                    if s.get("entrypoint") != "claude-vscode":
                        raise ChatError("Chat này đang mở trong cửa sổ lệnh trên máy. Hãy đóng nó ở đó rồi nhắn lại.")
                    if s.get("status") != "idle":
                        return "screen"
                    if not take:
                        return "take"
                    self._take_from_code(s)
                k = self.keep.get(chat)
                r = self._start(chat, lg.cwd, resume=True, mode=check_mode(mode), model=model or k.get("model", ""),
                                effort=check_effort(effort) or k.get("effort", ""))
            r.say(text, pictures)

    @staticmethod
    def _take_from_code(s):
        """Claude trong VS Code đang rảnh thì cho nó nghỉ. Nhắn ở VS Code là nó tự chạy lại và đọc đủ phần mới."""
        if not alive(s["pid"], s["procStart"]):
            return
        os.kill(s["pid"], signal.SIGTERM)
        end = time.monotonic() + 6
        while alive(s["pid"], s["procStart"]):
            if time.monotonic() > end:
                raise ChatError("VS Code chưa nhả chat này. Hãy thử lại.")
            time.sleep(0.1)

    def release(self, chat):
        """Trả chat về cho VS Code. Claude đang chờ trả lời thì coi như người dùng từ chối, chứ không giữ chat lại mãi."""
        with self.lock:
            if (r := self.get(chat)) and not r.shared:
                if r.state == "wait" and not r.tasks:
                    r.refuse_all()
                if r.state != "done" or r.tasks:
                    raise ChatError("Claude đang chạy chat này từ điện thoại. Chờ xong, hoặc dừng nó trước.")
                r.close()
                r.wait_end()
                self._forget(chat)

    def _forget(self, chat):
        """VS Code giữ chat rồi thì model và effort là do bên đó chọn."""
        self.keep.put(chat, model="", effort="")

    def running(self, chat):
        if r := self.get(chat):
            return r
        raise ChatError("Chat này không chạy từ điện thoại nữa. Hãy nhắn lại để tiếp tục.")

    def set(self, chat, mode="", model="", effort="", auto=None):
        """Đổi ngay ở chat đang chạy từ điện thoại hoặc dùng chung. Riêng `auto` thì chat nào cũng bật tắt được."""
        if auto is not None:
            if not self.get(chat):
                self.chats.path(chat)           # không có chat này thì báo lỗi
            self.keep.put(chat, auto=auto)
            if not auto:
                self.keep.cancel(chat)
        if mode or model or effort:
            r = self.running(chat)
            r.set(mode, model, effort)
            self.keep.put(chat, mode=r.mode, **{k: v for k, v in r.picked.items() if v})
            return {**self.chosen(chat), "mode": r.mode, "model": r.model}
        return self.chosen(chat)

    def chosen(self, chat):
        k, r = self.keep.get(chat), self.get(chat)
        return {"picked": dict(r.picked) if r else {"model": k.get("model", ""), "effort": k.get("effort", "")},
                "auto": {"on": bool(k.get("auto")), "at": k.get("at", 0), "why": k.get("why", "")}}

    def cwd(self, chat, folder=""):
        if not chat:
            return self._folder(folder)
        r = self.get(chat)
        return r.cwd if r and r.cwd else self.chats.log(chat).cwd

    def find(self, chat, folder, q):
        root = self.cwd(chat, folder)
        if not os.path.isdir(root):
            raise ChatError("Thư mục của chat này không còn trên máy.")
        return [{"path": p, "put": mention(p)} for p in project_files(root, q[:200])]

    def options(self, chat):
        cwd, can = self.cwd(chat) if chat else "", modes()
        return {"modes": [{"value": k, "name": n, "say": s, "off": k not in can} for k, (n, s) in MODES.items()],
                "models": self.models or MODELS, "efforts": [{"value": k, "name": v} for k, v in EFFORTS.items()],
                "commands": self.commands.get(cwd) or next(iter(self.commands.values()), []) or self.keep.info.get("commands") or [],
                "folders": [] if chat else self.folders()}

    def folders(self):
        """Nơi có thể mở chat mới: các thư mục từng có chat, rồi tới các thư mục trong Documents."""
        home, found = str(Path.home()), OrderedDict()
        paths = self.chats.paths()
        for i in sorted(paths, key=lambda i: -paths[i][1])[:60]:
            if not paths[i][2]:
                try:
                    found[self.chats.brief(*paths[i][:2])["cwd"]] = 1
                except OSError:
                    continue
        try:
            found.update((e.path, 1) for e in sorted(os.scandir(home + "/Documents"), key=lambda e: e.name.lower())
                         if e.is_dir() and not e.name.startswith("."))
        except OSError:
            pass
        return [{"path": p, "name": "~" + p[len(home):]} for p in found if (p + "/").startswith(home + "/") and os.path.isdir(p)]

    def tidy(self):
        """Chat rảnh mà VS Code đã mở, hoặc rảnh lâu, thì thả ra. Gọi đều đặn, không được chờ."""
        for chat, r in list(self.all.items()):
            if r.ended or r.closing:
                if r.ended and not r.notice and not r.texts and time.monotonic() - r.used > 60:
                    self.all.pop(chat, None)
                continue
            if r.state == "done" and not r.tasks and (time.monotonic() - r.used > IDLE or (held := self.chats.holders(chat))):
                r.closing = True
                if not r.shared and time.monotonic() - r.used <= IDLE and held:
                    self._forget(chat)
                threading.Thread(target=r.close, daemon=True).start()

    # --- Tự chạy tiếp ---
    def wake(self):
        """Công cụ vừa bật: chat nào đang chạy dở lúc máy tắt thì hẹn chạy tiếp. Tiện thể dọn tệp gửi đã lâu."""
        for chat, k in self.keep.all():
            if k.get("busy"):
                self.keep.put(chat, busy=False)
                if k.get("auto"):
                    try:
                        if not self.chats.log(chat).finished:
                            self.keep.put(chat, at=round(time.time() + keep.AFTER_START), seen=0, why="off")
                    except (ChatError, OSError):
                        continue
        for f in self.inbox.iterdir() if self.inbox and self.inbox.is_dir() else ():
            try:
                if f.is_file() and time.time() - f.stat().st_mtime > KEEP_FILES:
                    f.unlink()
            except OSError:
                continue

    def go_on(self):
        """Gọi đều đặn. Việc thật làm ở luồng khác, vì mở lại một chat mất vài giây."""
        if any(k.get("at") for _, k in self.keep.all()) and self.checking.acquire(blocking=False):
            threading.Thread(target=self._go_on, daemon=True).start()

    def _go_on(self):
        try:
            for chat, k in self.keep.all():
                if k.get("at"):
                    try:
                        self._go_on_one(chat, k)
                    except (ChatError, OSError) as e:
                        log.info("chưa tự chạy tiếp được: %s", e)
                        self.keep.broke(chat, k.get("why") or "net")
        finally:
            self.checking.release()

    def _go_on_one(self, chat, k):
        lg, r = self.chats.log(chat), self.get(chat)
        last, mine = lg.items[-1] if lg.items else {}, (lg.last("me") or {}).get("at") or 1
        if not k.get("seen"):
            self.keep.put(chat, seen=mine)
        elif mine > k["seen"]:
            return self.keep.cancel(chat)       # người dùng đã tự nhắn tiếp ở đâu đó
        if r and r.state != "done" or last.get("stop"):
            return self.keep.cancel(chat)       # đang chạy rồi, hoặc chính người dùng đã bấm dừng
        if time.time() < k["at"]:
            return
        mode = k.get("mode", "")
        self.keep.put(chat, at=0, seen=0)
        if self.say(chat, keep.GO_ON, mode=mode if mode in modes() else "", again=True):
            raise ChatError("chat đang do VS Code giữ")

    def close(self):
        self.quitting = True
        busy = [r for r in self.all.values() if not r.ended]
        ts = [threading.Thread(target=r.close, args=(2,)) for r in busy]
        for t in ts:
            t.start()
        for t in ts:
            t.join(7)
