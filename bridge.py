#!/usr/bin/python3 -I
"""Cầu nối để điện thoại và VS Code dùng chung một chat Claude Code.

VS Code chạy tệp này thay cho `claude` (cài đặt claudeCode.claudeProcessWrapper). Tệp này chạy `claude` thật với đúng tham số VS Code
đưa, chuyển nguyên từng dòng qua lại, và mở thêm một cửa trên máy (chỉ người dùng này vào được) cho điện thoại nghe và nói cùng.
VS Code chỉ thấy thêm tin nhắn từ điện thoại. Cửa cho điện thoại có hỏng thì VS Code vẫn chạy như thường.
"""
import ctypes
import json
import os
import queue
import signal
import socket
import subprocess
import sys
import threading
from pathlib import Path

STATE = "CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS"
EFFORTS = (None, "low", "medium", "high", "xhigh", "max")
MAX_WAITING = 20_000        # điện thoại nghe không kịp chừng này dòng thì bỏ, không được làm VS Code chờ


def folder():
    return Path(os.environ.get("XDG_RUNTIME_DIR") or f"/run/user/{os.getuid()}") / "remote-ubuntu"


def door(pid):
    return folder() / f"{pid}.sock"


def parse(line):
    try:
        d = json.loads(line)
        return d if isinstance(d, dict) else {}
    except ValueError:
        return {}


def may_ask(q):
    """Điện thoại chỉ được dừng, đổi quyền, đổi model và đổi effort. Cài đặt khác của Claude thì không."""
    if q.get("subtype") == "apply_flag_settings":
        s = q.get("settings")
        return isinstance(s, dict) and list(s) == ["effortLevel"] and s["effortLevel"] in EFFORTS
    return q.get("subtype") in ("interrupt", "set_permission_mode", "set_model")


class Phone:
    def __init__(self, conn):
        self.conn, self.waiting = conn, queue.Queue(MAX_WAITING)
        threading.Thread(target=self._write, daemon=True).start()

    def give(self, line):
        try:
            self.waiting.put_nowait(line)
        except queue.Full:
            self.drop()

    def drop(self):
        try:
            self.conn.shutdown(socket.SHUT_RDWR)
        except OSError:
            pass

    def _write(self):
        try:
            while True:
                self.conn.sendall(self.waiting.get())
        except OSError:
            self.drop()


class Bridge:
    def __init__(self, child, quiet_state):
        self.child, self.quiet_state = child, quiet_state
        self.lock, self.to_child, self.to_code = threading.RLock(), threading.Lock(), threading.Lock()
        self.phones = []
        self.pending = {}           # điều Claude đang hỏi, chưa ai trả lời
        self.taken = set()          # điều điện thoại đã trả lời: câu trả lời muộn của VS Code thì bỏ
        self.asked = {}             # yêu cầu của điện thoại: mã -> điện thoại nào
        self.init_id, self.recent = None, {}

    # --- Chuyển dòng ---
    def down(self, line):
        """Tới Claude."""
        with self.to_child:
            self.child.stdin.write(line)
            self.child.stdin.flush()

    def up(self, line):
        """Tới VS Code."""
        with self.to_code:
            sys.stdout.buffer.write(line)
            sys.stdout.buffer.flush()

    def tell(self, line):
        with self.lock:
            for p in self.phones:
                p.give(line)

    @staticmethod
    def line(**o):
        return json.dumps(o).encode() + b"\n"

    def from_code(self, line):
        d = parse(line) if b"control_re" in line[:400] else {}
        if d.get("type") == "control_request" and (d.get("request") or {}).get("subtype") == "initialize":
            self.init_id = d.get("request_id")
        elif d.get("type") == "control_response":
            i = (d.get("response") or {}).get("request_id")
            with self.lock:
                if i in self.taken:
                    return self.taken.discard(i)
                if self.pending.pop(i, None):
                    self.tell(self.line(type="control_cancel_request", request_id=i))
        self.down(line)

    def from_claude(self, line):
        d = parse(line)
        kind, sub = d.get("type"), d.get("subtype")
        if kind == "control_request":
            if (d.get("request") or {}).get("subtype") == "can_use_tool":
                with self.lock:
                    self.pending[d.get("request_id")] = line
                    self.tell(line)
            return self.up(line)            # các yêu cầu khác là việc riêng của VS Code
        if kind == "control_cancel_request":
            with self.lock:
                self.pending.pop(d.get("request_id"), None)
        elif kind == "control_response":
            r = d.get("response") or {}
            i = r.get("request_id")
            with self.lock:
                if i in self.asked:
                    return self.asked.pop(i).give(line)
                if i == self.init_id:
                    self.recent["init"] = self.line(type="control_response", response={**r, "request_id": "bridge"})
                    self.tell(self.recent["init"])
            return self.up(line)
        elif kind == "system" and sub in ("init", "session_state_changed"):
            with self.lock:
                self.recent[sub] = line
        self.tell(line)
        if not (sub == "session_state_changed" and self.quiet_state):
            self.up(line)

    def from_phone(self, phone, line):
        d = parse(line)
        kind = d.get("type")
        if kind == "user":
            self.down(line)
        elif kind == "control_request" and may_ask(d.get("request") or {}):
            with self.lock:
                self.asked[d["request_id"]] = phone
            self.down(line)
        elif kind == "control_response":
            i = (d.get("response") or {}).get("request_id")
            with self.lock:
                if not self.pending.pop(i, None):
                    return
                self.taken.add(i)
                self.tell(self.line(type="control_cancel_request", request_id=i))
            self.down(line)
            self.up(self.line(type="control_cancel_request", request_id=i))     # VS Code cất câu hỏi đi

    # --- Cửa cho điện thoại ---
    def open_door(self):
        folder().mkdir(mode=0o700, exist_ok=True)
        os.chmod(folder(), 0o700)
        for old in folder().glob("*.sock"):
            if not Path("/proc", old.stem).exists():
                old.unlink(missing_ok=True)
        self.door = door(self.child.pid)
        self.door.unlink(missing_ok=True)
        s = socket.socket(socket.AF_UNIX)
        s.bind(str(self.door))
        os.chmod(self.door, 0o600)
        s.listen()
        threading.Thread(target=self._welcome, args=(s,), daemon=True).start()

    def _welcome(self, s):
        while True:
            conn, _ = s.accept()
            threading.Thread(target=self._serve, args=(conn,), daemon=True).start()

    def _serve(self, conn):
        phone = Phone(conn)
        with self.lock:
            for line in [self.recent.get(k) for k in ("init", "session_state_changed")] + list(self.pending.values()):
                if line:
                    phone.give(line)
            self.phones.append(phone)
        try:
            with conn.makefile("rb") as f:
                for line in f:
                    self.from_phone(phone, line)
        except (OSError, ValueError, KeyError):
            pass
        finally:
            with self.lock:
                self.phones.remove(phone)
                self.asked = {i: p for i, p in self.asked.items() if p is not phone}
            phone.drop()

    # --- Chạy ---
    def read_code(self):
        try:
            for line in sys.stdin.buffer:
                self.from_code(line)
        except (OSError, ValueError):
            pass
        try:
            with self.to_child:
                self.child.stdin.close()
        except OSError:
            pass

    def read_claude(self):
        try:
            for line in self.child.stdout:
                self.from_claude(line)
        except (OSError, ValueError):
            self.child.terminate()          # VS Code không nghe nữa


def main():
    args = sys.argv[1:]
    if not args:
        sys.exit("Tệp này do VS Code tự gọi, không chạy tay.")
    if "stream-json" not in " ".join(args) or "--input-format" not in " ".join(args):
        os.execvp(args[0], args)            # lệnh phụ của VS Code: để nguyên
    quiet = not os.environ.get(STATE)
    libc = ctypes.CDLL(None)
    child = subprocess.Popen(args, stdin=subprocess.PIPE, stdout=subprocess.PIPE, env={**os.environ, STATE: "1"},
                             preexec_fn=lambda: libc.prctl(1, signal.SIGTERM))      # cầu nối chết thì Claude cũng thoát
    for s in (signal.SIGTERM, signal.SIGINT, signal.SIGHUP):
        signal.signal(s, lambda n, _: child.send_signal(n))
    b = Bridge(child, quiet)
    try:
        b.open_door()
    except OSError as e:
        print(f"remote-ubuntu: không mở được cửa cho điện thoại: {e}", file=sys.stderr)
    reader = threading.Thread(target=b.read_claude, daemon=True)
    reader.start()
    threading.Thread(target=b.read_code, daemon=True).start()
    code = child.wait()
    reader.join(3)
    if hasattr(b, "door"):
        b.door.unlink(missing_ok=True)
    if code < 0:
        signal.signal(-code, signal.SIG_DFL) if -code not in (signal.SIGKILL, signal.SIGSTOP) else None
        os.kill(os.getpid(), -code)
    os._exit(code)


if __name__ == "__main__":
    main()
