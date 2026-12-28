"""Gửi hình liên tục, tự chỉnh độ nét theo tốc độ mạng, để ở xa vẫn mượt.

iPhone báo lại sau mỗi hình đã vẽ. Nhờ đó biết mạng đang dồn ứ hay thông, và không bao giờ
gửi dồn quá nhiều làm hình bị trễ. Màn hình đứng yên thì gửi lại một hình thật nét để đọc chữ.
"""
import json
import struct
import threading
import time

PING, FRAME, END = 0, 1, 2
HEAD = struct.Struct(">BIHHI")          # loại, số thứ tự, rộng, cao (thật), độ dài
LEVELS = [(960, 40), (1280, 48), (1920, 45), (1920, 70)]   # để nguyên cỡ thì nén nhanh gấp ba so với thu nhỏ
MODES = {"auto": (0, 3), "net": (3, 3), "nhe": (0, 0)}
SHARP = (1920, 82)
MIN_GAP, FAR_GAP = 1 / 60, 1 / 30       # tối đa 60 hình mỗi giây, mạng xa thì 30
FAR = 0.06                              # giây khứ hồi, từ mức này coi là mạng xa
MAX_FLYING = 6
SLOW, FAST = 0.08, 0.03                 # giây trễ thêm so với lúc mạng thông
BETTER_AFTER = 0.6                      # giây thông suốt thì làm nét thêm một bậc
GIVE_UP = 20


class Flow:
    """Quyết định lúc nào được gửi tiếp và gửi nét tới đâu."""

    def __init__(self, mode="auto", clock=time.monotonic):
        self.low, self.high = MODES.get(mode, MODES["auto"])
        self.level = min(max(2, self.low), self.high)
        self.clock, self.cond = clock, threading.Condition()
        self.flying, self.base, self.good_since, self.learned = {}, None, None, 0.0
        self.number = 0

    def sent(self):
        with self.cond:
            self.number += 1
            self.flying[self.number] = self.clock()
            return self.number

    def ack(self, number):
        with self.cond:
            now = self.clock()
            at = self.flying.get(number)
            for n in [n for n in self.flying if n <= number]:
                del self.flying[n]
            if at is not None:
                self._learn(now - at, now)
            self.cond.notify_all()

    def _learn(self, delay, now):
        # Mốc "mạng thông" nhích lên 5% mỗi giây, để theo kịp khi đổi từ Wi-Fi sang 4G.
        self.base = delay if self.base is None else min(delay, self.base * (1 + 0.05 * min(1, now - self.learned)))
        self.learned = now
        extra = delay - self.base
        if extra > SLOW:
            self.level, self.good_since = max(self.low, self.level - 1), None
        elif extra < FAST:
            self.good_since = self.good_since or now
            if now - self.good_since > BETTER_AFTER:
                self.level, self.good_since = min(self.high, self.level + 1), now
        else:
            self.good_since = None

    def oldest(self):
        return self.clock() - min(self.flying.values()) if self.flying else 0

    def ready(self):
        if not self.flying:
            return True
        return len(self.flying) < MAX_FLYING and self.oldest() < (self.base or 0) + SLOW

    def gap(self):
        return MIN_GAP if self.base is not None and self.base < FAR else FAR_GAP

    def wait_ready(self, timeout):
        with self.cond:
            return self.cond.wait_for(self.ready, timeout)


def run(desktop, flow, write, alive):
    """Gửi tới khi iPhone rời đi hoặc màn hình ngừng chia sẻ. `write` nhận bytes."""
    seen, shown, last_sent, began = -1, None, 0.0, 0.0

    def push(kind, payload=b"", size=None):
        nonlocal last_sent
        w, h = size or desktop.size
        write(HEAD.pack(kind, flow.sent(), w, h, len(payload)) + payload)
        last_sent = time.monotonic()

    while alive():
        if flow.oldest() > GIVE_UP:
            return
        if not flow.wait_ready(0.25):
            continue
        # Tính nhịp từ lúc bắt đầu hình trước, để thời gian nén hình không làm chậm thêm.
        time.sleep(max(0, flow.gap() - (time.monotonic() - began)))
        began = time.monotonic()
        level = LEVELS[flow.level]
        try:
            got = desktop.frame(seen, *level, timeout=0.15)
            if got:
                shown = level
            elif shown not in (None, SHARP) and flow.high > 0 and not flow.flying:
                got, shown = desktop.frame(-1, *SHARP, timeout=0.3), SHARP
        except Exception as e:
            if desktop.running:
                raise
            push(END, json.dumps({"reason": desktop.reason, "error": str(e)}).encode())
            return
        if got:
            seen = got[0]
            push(FRAME, got[1], got[2])
        elif time.monotonic() - last_sent > 5:
            push(PING)
