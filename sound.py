"""Lấy tiếng đang phát trên máy Ubuntu (không phải micro) để nghe trên iPhone."""
import logging
import threading
import time
from collections import deque

import gi

gi.require_version("Gst", "1.0")
from gi.repository import Gst  # noqa: E402

log = logging.getLogger("sound")
RATE, CHANNELS = 48000, 2
CHUNK_MS, KEEP = 40, 25          # mỗi mẩu 40 ms, giữ lại 1 giây gần nhất


class Sound:
    def __init__(self, device="@DEFAULT_MONITOR@"):
        self.device = device
        self.cond, self.lock = threading.Condition(), threading.Lock()
        self.chunks, self.seq = deque(maxlen=KEEP), 0
        self.pipeline, self.last_used = None, 0.0

    def start(self):
        with self.lock:
            if self.pipeline:
                return
            Gst.init(None)
            pipe = Gst.parse_launch(
                f"pulsesrc device={self.device} client-name=remote-ubuntu "
                f"buffer-time=200000 latency-time={CHUNK_MS * 1000} ! audioconvert ! audioresample ! "
                f"audio/x-raw,format=S16LE,rate={RATE},channels={CHANNELS},layout=interleaved ! "
                "appsink name=out sync=false emit-signals=true max-buffers=50 drop=true")
            pipe.get_by_name("out").connect("new-sample", self._on_sample)
            pipe.set_state(Gst.State.PLAYING)
            if pipe.get_state(3 * Gst.SECOND)[0] == Gst.StateChangeReturn.FAILURE:
                pipe.set_state(Gst.State.NULL)
                raise OSError("không mở được âm thanh")
            self.pipeline = pipe
            log.info("bắt đầu gửi âm thanh")

    def stop(self):
        with self.lock:
            if self.pipeline:
                self.pipeline.set_state(Gst.State.NULL)
                self.pipeline = None
                log.info("ngừng gửi âm thanh")
            with self.cond:
                self.chunks.clear()

    def _on_sample(self, sink):
        sample = sink.emit("pull-sample")
        if sample:
            buf = sample.get_buffer()
            with self.cond:
                self.seq += 1
                self.chunks.append((self.seq, buf.extract_dup(0, buf.get_size())))
                self.cond.notify_all()
        return Gst.FlowReturn.OK

    def read(self, after, timeout=5):
        """Trả (seq, pcm) các mẩu mới hơn `after`; after < 0 thì chỉ lấy từ lúc này trở đi."""
        self.last_used = time.monotonic()
        self.start()
        with self.cond:
            if after < 0 or after > self.seq:
                after = self.seq
            self.cond.wait_for(lambda: self.seq >= after + 2, timeout)
            return self.seq, b"".join(d for s, d in self.chunks if s > after)
