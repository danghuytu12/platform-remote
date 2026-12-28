"""Biết có người dùng chuột hay bàn phím thật ở máy, tách khỏi thao tác do điện thoại gửi tới."""
import re
import threading
import time
from collections import deque
from pathlib import Path

USB = Path("/sys/bus/usb/devices")
INPUTS = Path("/proc/bus/input/devices")
WINDOW, ENOUGH = 1.5, 2     # một tín hiệu lẻ có thể chỉ là chuột rung nhẹ; bấm một phím hay một nút đã là hai


def _read(path):
    try:
        return path.read_text().strip()
    except OSError:
        return ""


def usb_counts():
    """{thiết bị: số gói tin đã trao đổi} của chuột và bàn phím USB. Không đọc được phím nào đã bấm."""
    found = {}
    for face in USB.glob("*:*"):
        if _read(face / "bInterfaceClass") == "03" and _read(face / "bInterfaceProtocol") in ("01", "02"):
            name = face.name.split(":")[0]
            count = _read(USB / name / "urbnum")
            if count.isdigit():
                found[name] = int(count)
    return found


def other_inputs():
    """Có chuột hay bàn phím không đi qua USB (Bluetooth, máy xách tay) hay không."""
    for block in _read(INPUTS).split("\n\n"):
        if re.search(r"Bus=(?:0005|0011|0018)", block) and re.search(r"Handlers=.*(?:mouse|kbd)", block):
            return True
    return False


class DeskTouch:
    def __init__(self, guess):
        self.guess = guess          # cách đoán theo thời gian, chỉ dùng khi bộ đếm USB không đủ
        self.counts, self.recent = usb_counts(), deque()
        self.last, self.guard = time.monotonic(), threading.Lock()

    def forget(self):
        with self.guard:
            self.counts = usb_counts()
            self.recent.clear()

    def touched(self):
        """Vừa có người chạm vào chuột hay bàn phím thật."""
        with self.guard:
            now, counts = time.monotonic(), usb_counts()
            moved = sum(max(0, n - self.counts.get(d, n)) for d, n in counts.items())
            self.counts = counts
            if moved:
                self.recent.append((now, moved))
            while self.recent and now - self.recent[0][0] > WINDOW:
                self.recent.popleft()
            hit = sum(n for _, n in self.recent) >= ENOUGH
            if not hit and (not counts or other_inputs()):
                hit = self.guess()
            if hit:
                self.last = now
            return hit

    def quiet(self):
        """Số giây kể từ lần cuối có người chạm."""
        self.touched()
        return time.monotonic() - self.last
