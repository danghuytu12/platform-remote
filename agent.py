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
from chats import ID, MAX_TEXT, SAID, ChatError, alive, clean, detail, step

log = logging.getLogger("agent")
IDLE = 600                  # giây rảnh thì thả tiến trình; nhắn tiếp thì mở lại
MAX_RUNNING = 10
MAX_PICTURES = 4
MODES = OrderedDict([("default", "Hỏi trước khi làm"), ("acceptEdits", "Tự sửa tệp"), ("plan", "Lên kế hoạch trước"),
                     ("auto", "Tự động"), ("bypassPermissions", "Không hỏi gì")])
# Dùng tới khi Claude Code tự báo danh sách thật của tài khoản.
MODELS = [{"value": "opus", "name": "Opus", "full": ""}, {"value": "sonnet", "name": "Sonnet", "full": ""},
          {"value": "haiku", "name": "Haiku", "full": ""}]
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

    def __init__(self, chat, cwd, resume=False, mode="", model="", program="claude", on_info=None):
        self.chat, self.cwd, self.on_info = chat, cwd, on_info or (lambda r: None)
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
        if model:
            args += ["--model", model]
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

    def say(self, text, pictures=()):
        content = message(text, pictures)
        with self.cond:
            self.used, self.notice, self.spoke = time.monotonic(), "", False
            self.first = self.first or text or "(hình)"
            self.mine.append({"t": clean(text) or "(hình)", "at": time.time()})
            if self.state == "done":
                self._state("run")
            self._news()
        self._send({"type": "user", "message": {"role": "user", "content": content}, "parent_tool_use_id": None, "session_id": self.chat,
                    **self.extra, "uuid": str(uuid.uuid4())})

    def halt(self):
        self._control("interrupt")

    def set(self, mode="", model=""):
        if check_mode(mode):
            self._control("set_permission_mode", mode=mode)
        if model:
            self._control("set_model", model=model)

    def answer(self, ask, do, text="", answers=None):
        with self.cond:
            a = self.asks.pop(ask, None)
            if not a:
                raise ChatError("Câu này đã được trả lời rồi.")
            if do == "deny":
                reply = {"behavior": "deny", "message": f"{REFUSED} {SAID}{text}" if text else
                         f"{REFUSED} STOP what you are doing and wait for the user to tell you how to proceed."}
                if not text:
                    reply["interrupt"] = True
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
                lost = "".join("\n\nTin này có thể chưa tới Claude, hãy gửi lại: " + m["t"] for m in self.mine)
                self.notice, self.mine = "Claude thoát giữa chừng. " + why + lost, []
                log.warning("claude thoát với mã %s", code)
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
        elif kind == "result":
            self.doing = ""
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
                self.used = time.monotonic()
                self._state({"running": "run", "requires_action": "wait"}.get(d["state"], "done"))
                if self.state == "done":
                    self.doing = ""
                    self.asks.clear()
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
            if call.get("subtype") in ("set_permission_mode", "set_model"):
                self.notice = "Không đổi được: " + str(r.get("error", ""))[:300]
        elif call.get("subtype") == "initialize":
            self.models = [{"value": m["value"], "name": m["displayName"], "full": m.get("resolvedModel", "")} for m in got.get("models", [])]
            self.commands = [{"name": c["name"], "say": str(c.get("description", ""))[:120]} for c in got.get("commands", [])]
            self.on_info(self)
        elif call.get("subtype") == "set_permission_mode":
            self.mode = got.get("mode") or call["mode"]
        elif call.get("subtype") == "set_model":
            self.model = call["model"]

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
    def __init__(self, chats, program="claude"):
        self.chats, self.program = chats, program
        self.lock, self.all = threading.Lock(), {}
        self.models, self.commands = [], {}
        chats.agents = self

    def get(self, chat):
        r = self.all.get(chat)
        return r if r and not r.ended else None

    def _info(self, r):
        self.models, self.commands[r.cwd] = r.models, r.commands

    def _start(self, chat, cwd, **how):
        if sum(not r.ended and not r.shared for r in self.all.values()) >= MAX_RUNNING:
            raise ChatError(f"Đang có {MAX_RUNNING} chat mở từ điện thoại. Đợi vài chat xong đã.")
        r = self.all[chat] = Runner(chat, cwd, program=self.program, on_info=self._info, **how)
        return r

    def link(self, chat, sessions):
        """Nối vào chat đang mở ở VS Code, nếu tab đó chạy qua cầu nối. Trả None nếu không nối được."""
        for s in sessions:
            if s.get("entrypoint") == "claude-vscode" and bridge.door(s["pid"]).exists():
                try:
                    r = self.all[chat] = Shared(s, s.get("cwd") or "", on_info=self._info)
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

    def new(self, folder, text, pictures=(), mode="", model=""):
        path = Path(folder).resolve()
        if not path.is_dir() or Path.home() not in (path, *path.parents):
            raise ChatError("Không có thư mục này trên máy.")
        message(text, pictures)
        with self.lock:
            chat = str(uuid.uuid4())
            self._start(chat, str(path), mode=check_mode(mode), model=model).say(text, pictures)
        return chat

    def say(self, chat, text, pictures=(), mode="", model="", take=False):
        """Trả None nếu đã gửi, "take" nếu cần người dùng đồng ý lấy chat từ VS Code, "screen" nếu phải nhắn qua màn hình."""
        if not ID.fullmatch(chat):
            raise ChatError("Không có chat này.")
        if text.split(" ")[0] in ("/clear", "/new", "/resume"):
            raise ChatError("Muốn bắt đầu lại từ đầu, hãy về danh sách và bấm Chat mới.")
        message(text, pictures)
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
                r = self._start(chat, lg.cwd, resume=True, mode=check_mode(mode), model=model)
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

    def running(self, chat):
        if r := self.get(chat):
            return r
        raise ChatError("Chat này không chạy từ điện thoại nữa. Hãy nhắn lại để tiếp tục.")

    def options(self, chat):
        r = self.get(chat)
        cwd = r.cwd if r else self.chats.log(chat).cwd if chat else ""
        return {"modes": [{"value": k, "name": v} for k, v in modes().items()], "models": self.models or MODELS,
                "commands": self.commands.get(cwd) or next(iter(self.commands.values()), []), "folders": [] if chat else self.folders()}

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
            if r.state == "done" and not r.tasks and (time.monotonic() - r.used > IDLE or self.chats.holders(chat)):
                r.closing = True
                threading.Thread(target=r.close, daemon=True).start()

    def close(self):
        busy = [r for r in self.all.values() if not r.ended]
        ts = [threading.Thread(target=r.close, args=(2,)) for r in busy]
        for t in ts:
            t.start()
        for t in ts:
            t.join(7)
