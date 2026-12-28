"""Nhớ lựa chọn của từng chat Claude, và lượt nào đang dở để tự chạy tiếp.

Ghi ra đĩa vì phải nhớ được qua lúc máy tắt. Chỉ có mã chat, lựa chọn và mốc giờ, không có nội dung chat.
"""
import json
import logging
import os
import threading
import time
from collections import OrderedDict
from pathlib import Path

log = logging.getLogger("keep")
MAX_CHATS = 200
WAITS = [60, 120, 300, 600, 900, 1800]      # giây chờ trước mỗi lần thử lại; hết danh sách thì thôi
NO_CLOCK = 900              # hết lượt dùng mà Claude không báo giờ có lại
AFTER_START = 20            # máy vừa bật: chờ mạng lên đã
GO_ON = "(Tự chạy tiếp) Lượt trước bị gián đoạn. Hãy làm tiếp từ chỗ đang dở."


class Keeper:
    def __init__(self, folder=None):
        self.file = Path(folder) / "chats.json" if folder else None
        self.lock, self.chats, self.info = threading.RLock(), OrderedDict(), {}
        if self.file:
            self.chats = OrderedDict((k, v) for k, v in self._read(self.file).items() if isinstance(v, dict))
            self.info = self._read(self.file.with_name("claude.json"))

    @staticmethod
    def _read(path):
        try:
            got = json.loads(path.read_text())
            return got if isinstance(got, dict) else {}
        except FileNotFoundError:
            return {}
        except (OSError, ValueError):
            log.warning("không đọc được %s, bắt đầu lại từ đầu", path.name)
            return {}

    @staticmethod
    def _write(path, what):
        new = path.with_suffix(".tmp")
        try:
            with os.fdopen(os.open(new, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "w") as f:
                json.dump(what, f, ensure_ascii=False)
            new.replace(path)
        except OSError as e:
            log.warning("không ghi được %s: %s", path.name, e)

    def get(self, chat):
        with self.lock:
            return dict(self.chats.get(chat, {}))

    def put(self, chat, **more):
        """Giá trị rỗng thì bỏ hẳn, để tệp chỉ có những gì đang dùng."""
        with self.lock:
            old = self.chats.get(chat, {})
            new = {k: v for k, v in {**old, **more}.items() if v}
            if new == old:
                return
            self.chats.pop(chat, None)
            if new:
                self.chats[chat] = new
            while len(self.chats) > MAX_CHATS:
                self.chats.popitem(last=False)
            if self.file:
                self._write(self.file, self.chats)

    def learn(self, models, commands):
        """Danh sách Claude Code báo lần gần nhất, để có sẵn ngay sau khi khởi động lại."""
        with self.lock:
            new = {"models": models, "commands": commands}
            if new != self.info:
                self.info = new
                if self.file:
                    self._write(self.file.with_name("claude.json"), new)

    def all(self):
        with self.lock:
            return [(k, dict(v)) for k, v in self.chats.items()]

    # --- Lượt bị gián đoạn ---
    def broke(self, chat, why, reset=0):
        """Lượt vừa hỏng: hẹn giờ chạy tiếp nếu người dùng đã bật."""
        k = self.get(chat)
        if not k.get("auto"):
            return self.put(chat, busy=False)
        tries = k.get("tries", 0)
        if tries >= len(WAITS):
            return self.put(chat, busy=False, at=0, seen=0, why="gave")
        wait = max(60, reset - time.time() + 60) if reset else NO_CLOCK if why == "limit" else WAITS[tries]
        self.put(chat, busy=False, tries=tries + 1, at=round(time.time() + wait), seen=0, why=why)

    def fine(self, chat):
        self.put(chat, busy=False, tries=0, at=0, seen=0, why="")

    def cancel(self, chat):
        self.put(chat, at=0, seen=0, why="")
