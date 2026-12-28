"""Xem và điều khiển màn hình GNOME (Wayland) qua các cổng D-Bus có sẵn của GNOME."""
import io
import logging
import subprocess
import threading
import time

import gi

gi.require_version("Gst", "1.0")
from gi.repository import Gio, GLib, Gst  # noqa: E402
from PIL import Image  # noqa: E402

import desk  # noqa: E402

log = logging.getLogger("desktop")

RD = "org.gnome.Mutter.RemoteDesktop"
RD_PATH = "/org/gnome/Mutter/RemoteDesktop"
SC = "org.gnome.Mutter.ScreenCast"
SC_PATH = "/org/gnome/Mutter/ScreenCast"

BUTTONS = {0: 0x110, 1: 0x111, 2: 0x112}  # trái, phải, giữa
AXIS_FINISH, AXIS_FINGER = 1, 4
MODS = {"ctrl": 0xFFE3, "alt": 0xFFE9, "shift": 0xFFE1, "super": 0xFFEB}
KEYS = {
    "Enter": 0xFF0D, "Backspace": 0xFF08, "Tab": 0xFF09, "Escape": 0xFF1B,
    "Delete": 0xFFFF, "Insert": 0xFF63, "Home": 0xFF50, "End": 0xFF57,
    "Left": 0xFF51, "Up": 0xFF52, "Right": 0xFF53, "Down": 0xFF54,
    "PageUp": 0xFF55, "PageDown": 0xFF56, "Print": 0xFF61, **MODS,
    **{f"F{i}": 0xFFBD + i for i in range(1, 13)},
}
DC = "org.gnome.Mutter.DisplayConfig"
DC_PATH = "/org/gnome/Mutter/DisplayConfig"
SAVER = ("org.gnome.ScreenSaver", "/org/gnome/ScreenSaver", "org.gnome.ScreenSaver")
LOCK_IF_KILLED = """trap "" TERM INT HUP
read -r x && [ "$x" = ok ] || loginctl lock-session "$1" """
MAX_COPIED = 200_000
MAX_TYPED = 60  # đoạn dài hơn thì dán thay vì gõ từng phím

VSCODE = "stud code"


class DesktopError(Exception):
    """Lỗi có thể đưa thẳng cho người dùng đọc."""

CLIP_SYNC = 0.02    # giây để GNOME nhận nội dung vừa sao chép
CLIP_READ = 0.09    # giây để ứng dụng kịp đọc chữ dán, trước phím kế tiếp hoặc lần dán kế tiếp


def keysym(name):
    if name in KEYS:
        return KEYS[name]
    if len(name) == 1 and 0x20 <= ord(name) <= 0x7E:
        return ord(name)
    raise ValueError(f"phím không hỗ trợ: {name!r}")


class Desktop:
    def __init__(self):
        Gst.init(None)
        self.bus = Gio.bus_get_sync(Gio.BusType.SESSION)
        self.lock = threading.RLock()          # bật/tắt phiên
        self.input_lock = threading.Lock()     # giữ đúng thứ tự thao tác
        self.frame_cond = threading.Condition()
        self.sample, self.seq, self.size = None, 0, (0, 0)
        self.jpeg_key, self.jpeg = None, None
        self.running, self.reason = False, "idle"
        self.monitor = None
        self.rd_path = self.stream_path = None
        self.views, self.latest = {}, {}       # mỗi màn hình đang quay: (luồng, ống dẫn hình), và hình mới nhất
        self.hidden, self.layout = False, []   # đang tắt màn hình ở bàn, chỉ điện thoại thấy
        self.sent, self.sending, self.sentinel = 0.0, 0, None
        self.desk = desk.DeskTouch(self._guess_touched)
        self.bus.signal_subscribe(None, SAVER[2], "ActiveChanged", SAVER[1], None, 0, self._on_saver)
        self.on_locked = lambda: None          # gọi khi máy vừa khoá, để không ai khoá thêm lần nữa
        self.subs, self.pressed = [], []
        self.pasting_until, self.maybe_marked = 0.0, True
        self.inhibit_cookie = None
        try:
            self.input_settings = Gio.Settings.new("org.gnome.desktop.input-sources")
        except Exception:
            self.input_settings = None

    # --- D-Bus -----------------------------------------------------------
    def call(self, name, path, iface, method, args=None, timeout=5000):
        res = self.bus.call_sync(name, path, iface, method, args, None,
                                 Gio.DBusCallFlags.NONE, timeout, None)
        return res.unpack()

    def rd(self, method, args=None):
        self.sending += 1
        try:
            return self.call(RD, self.rd_path, RD + ".Session", method, args)
        finally:
            self.sent = time.monotonic()
            self.sending -= 1

    # --- Thông tin máy ---------------------------------------------------
    def displays(self):
        return self.call(DC, DC_PATH, DC, "GetCurrentState")

    def monitors(self):
        if self.hidden:
            return self.layout
        logical = sorted(self.displays()[2], key=lambda m: (m[0], m[1]))   # trái sang phải
        return [{"id": m[5][0][0], "primary": m[4]} for m in logical if m[5]]

    def locked(self):
        try:
            return self.call(*SAVER, "GetActive")[0]
        except GLib.Error as e:
            log.warning("không đọc được trạng thái khoá: %s", e.message)
            return False

    def _login_session(self):
        sid = subprocess.run(["loginctl", "show-user", str(GLib.get_user_name()), "-p", "Display", "--value"],
                             capture_output=True, text=True, timeout=5).stdout.strip()
        if not sid:
            raise DesktopError("Không tìm thấy phiên đăng nhập trên máy Ubuntu.")
        return sid

    def _wait_locked(self, want, seconds):
        end = time.monotonic() + seconds
        while self.locked() != want:
            if time.monotonic() > end:
                return False
            time.sleep(0.03)
        return True

    def lock_screen(self):
        """Khoá ngay qua loginctl.

        Không dùng lệnh Lock của GNOME: lệnh đó chạy hiệu ứng trượt trước, và hiệu ứng bị treo khi màn hình ảo
        biến mất giữa chừng, nên máy mãi không báo là đã khoá.
        """
        for attempt in range(4):
            try:
                subprocess.run(["loginctl", "lock-session", self._login_session()], check=True, timeout=5)
            except (OSError, subprocess.SubprocessError, DesktopError) as e:
                log.warning("chưa khoá được máy: %s", e)
            if self._wait_locked(True, 1.5):
                return
            # Một bảng chọn đang mở có thể giữ chuột và bàn phím, làm GNOME không khoá được: bấm Esc để đóng nó.
            if self.rd_path:
                try:
                    self._combo([], "Escape")
                except GLib.Error as e:
                    log.debug("không gửi được Esc: %s", e.message)
            log.warning("GNOME chưa khoá, thử lại lần %d", attempt + 2)
        log.error("KHÔNG KHOÁ ĐƯỢC MÁY, màn hình ở bàn có thể đang mở")
        raise DesktopError("Ubuntu không chịu khoá máy. Bạn nên tới khoá trực tiếp.")

    def unlock_screen(self):
        subprocess.run(["loginctl", "unlock-session", self._login_session()], check=True, timeout=5)
        if not self._wait_locked(False, 5):
            raise DesktopError("Máy Ubuntu không chịu mở khoá.")

    # --- Phiên chia sẻ màn hình ------------------------------------------
    def start(self, monitor=None):
        with self.lock:
            mons = self.monitors()
            if not mons:
                raise DesktopError("Không thấy màn hình nào đang bật trên máy Ubuntu.")
            ids = [m["id"] for m in mons]
            if monitor not in ids:
                monitor = self.monitor if self.monitor in ids else next(
                    (m["id"] for m in mons if m["primary"]), ids[0])
            if self.running and monitor == self.monitor:
                return
            if self.running and monitor in self.views:
                log.info("chuyển sang màn hình %s", monitor)
                return self._look_at(monitor)
            self.stop("idle")
            if self.locked():
                raise DesktopError("Máy Ubuntu đang khoá.")
            try:
                self._open(monitor, ids)
            except GLib.Error as e:
                self.stop("error")
                raise DesktopError(f"GNOME không cho chia sẻ màn hình: {e.message}") from e
            except DesktopError:
                self.stop("error")
                raise

    def _open(self, monitor, ids):
        """Mở sẵn luồng hình của mọi màn, để chuyển màn không phải mở lại từ đầu.

        Màn không xem vẫn quay: đã thử tạm dừng, nhưng lúc bật lại GNOME không gửi hình cho tới khi màn đó thay đổi.
        """
        with self.frame_cond:
            self.monitor, self.sample = monitor, None
        nodes = self._session([("RecordMonitor", GLib.Variant("(sa{sv})", (
            m, {"cursor-mode": GLib.Variant("u", 1)}))) for m in ids])
        for m, (path, number) in zip(ids, nodes.items()):
            self._pipe(m, path, number)
        self.stream_path = self.views[monitor][0]
        self.running, self.reason, self.maybe_marked = True, "", True
        self._inhibit_idle()
        log.info("bắt đầu chia sẻ màn hình %s", monitor)

    def _session(self, streams):
        """Mở một phiên điều khiển với các luồng hình đã cho. Trả {luồng: số của luồng hình}, đúng thứ tự."""
        self.rd_path = self.call(RD, RD_PATH, RD, "CreateSession")[0]
        sid = self.call(RD, self.rd_path, "org.freedesktop.DBus.Properties", "Get",
                        GLib.Variant("(ss)", (RD + ".Session", "SessionId")))[0]
        sc_path = self.call(SC, SC_PATH, SC, "CreateSession", GLib.Variant(
            "(a{sv})", ({"remote-desktop-session-id": GLib.Variant("s", sid)},)))[0]
        paths = [self.call(SC, sc_path, SC + ".Session", method, args)[0] for method, args in streams]
        ready, nodes = threading.Event(), {}

        def on_stream(_c, _s, path, _i, _n, params):
            nodes[path] = params.unpack()[0]
            if len(nodes) == len(paths):
                ready.set()

        self.subs = [self.bus.signal_subscribe(SC, SC + ".Stream", "PipeWireStreamAdded", p, None, 0, on_stream)
                     for p in paths]
        self.subs.append(self.bus.signal_subscribe(RD, RD + ".Session", "Closed",
                                                   self.rd_path, None, 0, self._on_closed, self.rd_path))
        self.rd("Start")
        if not ready.wait(5):
            raise DesktopError("GNOME không gửi hình ảnh màn hình.")
        return {p: nodes[p] for p in paths}

    def _pipe(self, monitor, path, number, size=None):
        want = f"video/x-raw,width={size[0]},height={size[1]} ! " if size else ""
        pipe = Gst.parse_launch(
            f"pipewiresrc path={number} always-copy=true do-timestamp=true ! {want}videoconvert ! "
            "video/x-raw,format=BGRx ! "
            "appsink name=out max-buffers=1 drop=true sync=false emit-signals=true")
        pipe.get_by_name("out").connect("new-sample", self._on_sample, monitor)
        self.views[monitor] = (path, pipe)
        pipe.set_state(Gst.State.PLAYING)

    def _on_sample(self, sink, monitor):
        sample = sink.emit("pull-sample")
        if sample:
            s = sample.get_caps().get_structure(0)
            w, h = s.get_value("width"), s.get_value("height")
            if sample.get_buffer().get_size() < w * h * 4:
                return Gst.FlowReturn.OK        # thỉnh thoảng GNOME gửi một khung hình rỗng
            with self.frame_cond:
                self.latest[monitor] = (sample, (w, h))
                if monitor == self.monitor:
                    self.sample, self.size = self.latest[monitor]
                    self.seq += 1
                    self.frame_cond.notify_all()
        return Gst.FlowReturn.OK

    # --- Tắt màn hình ở bàn, chỉ điện thoại thấy --------------------------
    def unlock_hidden(self):
        """Máy đang khoá: mở cho điện thoại dùng mà không bật màn hình ở bàn."""
        with self.lock:
            self._arm()
            try:
                self.unlock_screen()
            except BaseException:
                self._lock_for_sure()
                self._disarm()
                raise
            self.hide_screens(was_locked=True)

    def hide_screens(self, was_locked=False):
        """Dời màn hình làm việc sang màn hình ảo rồi tắt các màn hình thật.

        GNOME chặn điều khiển từ xa khi máy khoá, nên máy không khoá thật trong lúc này. Bù lại, máy khoá thật
        ngay khi có người chạm chuột hay bàn phím ở bàn, khi màn hình thật bật lại, hoặc khi công cụ này dừng.
        """
        with self.lock:
            if self.hidden:
                return
            if self.locked():
                raise DesktopError("Máy Ubuntu đang khoá.")
            self.stop("idle")
            try:
                self._open_hidden()
            except (GLib.Error, DesktopError) as e:
                if was_locked:
                    self._lock_for_sure()
                self.hidden = False
                self.stop("error")
                self._disarm()
                log.warning("không tắt được màn hình ở bàn: %s", e)
                raise DesktopError("Chưa tắt được màn hình ở bàn, nên chưa khoá kiểu này được.") from e

    def _open_hidden(self):
        _, mons, logical, _ = self.displays()
        logical = sorted((m for m in logical if m[5]), key=lambda m: (m[0], m[1]))
        modes = {m[0][0]: next((x for x in m[1] if x[6].get("is-current")), None) for m in mons}
        if not logical or any(not modes.get(m[5][0][0]) for m in logical):
            raise DesktopError("Không thấy màn hình nào đang bật trên máy Ubuntu.")
        layout = [{"id": m[5][0][0], "primary": m[4]} for m in logical]
        self._arm()
        nodes = self._session([("RecordVirtual", GLib.Variant(
            "(a{sv})", ({"cursor-mode": GLib.Variant("u", 1)},)))] * len(logical))
        known, config = set(modes), []
        for m, (path, number) in zip(logical, nodes.items()):
            w, h = modes[m[5][0][0]][1:3]
            self._pipe(m[5][0][0], path, number, (h, w) if m[3] % 2 else (w, h))   # màn xoay dọc
            new = self._wait_for_new(known)
            known.add(new[0][0])
            mode = next(x for x in new[1] if x[6].get("is-current"))
            scale = m[2] if any(abs(s - m[2]) < 0.01 for s in mode[5]) else 1.0
            config.append((m[0], m[1], scale, 0, m[4], [(new[0][0], mode[0], {})]))
        self.virtual = {c[5][0][0] for c in config}
        self._apply(config)
        ids = [m["id"] for m in layout]
        self.layout, self.hidden, self.sent = layout, True, time.monotonic() + 1.5
        self.running, self.reason = True, ""
        self._look_at(self.monitor if self.monitor in ids else next((m["id"] for m in layout if m["primary"]), ids[0]))
        self._inhibit_idle()
        threading.Thread(target=self._watch_desk, args=(self.rd_path,), daemon=True).start()
        log.info("đã tắt màn hình ở bàn, chỉ điện thoại thấy")

    def _apply(self, config):
        """Chỉ dùng các màn hình ảo. Màn hình vừa mở khoá còn đang đổi trạng thái, nên có thể phải thử vài lần."""
        for attempt in range(10):
            try:
                # Kiểu 1 là tạm thời: phiên này kết thúc thì GNOME tự trả lại cách bố trí cũ.
                self.call(DC, DC_PATH, DC, "ApplyMonitorsConfig", GLib.Variant(
                    "(uua(iiduba(ssa{sv}))a{sv})", (self.displays()[0], 1, config, {})), timeout=10000)
                if self._only_virtual():
                    return
            except GLib.Error as e:
                if "stale" not in e.message:
                    raise
            log.info("cách bố trí màn hình vừa đổi, thử lại lần %d", attempt + 2)
            time.sleep(0.2)
        raise DesktopError("Màn hình ở bàn vẫn sáng.")

    def _wait_for_new(self, known):
        for _ in range(60):
            for m in self.displays()[1]:
                if m[0][0] not in known and any(x[6].get("is-current") for x in m[1]):
                    return m
            time.sleep(0.05)
        raise DesktopError("GNOME không tạo được màn hình ảo.")

    def _only_virtual(self):
        used = {c[0] for m in self.displays()[2] for c in m[5]}
        return bool(used) and used <= self.virtual

    def _look_at(self, monitor):
        with self.frame_cond:
            self.monitor, self.stream_path = monitor, self.views[monitor][0]
            self.sample, self.size = self.latest.get(monitor, (None, self.size))
            self.seq += 1
            self.frame_cond.notify_all()

    def _guess_touched(self):
        """Đoán theo thời gian: có thao tác trên máy ngoài lúc điện thoại gửi tới. Kém chắc hơn bộ đếm USB."""
        if not self.hidden:
            return False
        idle = self.call("org.gnome.Mutter.IdleMonitor", "/org/gnome/Mutter/IdleMonitor/Core",
                         "org.gnome.Mutter.IdleMonitor", "GetIdletime")[0] / 1000
        at = time.monotonic() - idle
        return not self.sending and at > self.sent + 1

    def _watch_desk(self, path):
        time.sleep(0.75)          # bỏ qua cú bấm vừa dùng để khoá máy
        self.desk.forget()
        while True:
            time.sleep(0.25)
            if not self.hidden or self.rd_path != path:
                return
            try:
                why = "touched" if self.desk.touched() else "" if self._only_virtual() else "desk"
            except GLib.Error as e:
                log.warning("không theo dõi được màn hình ở bàn: %s", e.message)
                why = "desk"
            if why:
                with self.lock:
                    if self.hidden and self.rd_path == path:
                        self.stop(why)
                return

    def show_screens(self):
        """Bật lại màn hình ở bàn mà không khoá máy."""
        with self.lock:
            if self.hidden:
                self.hidden = False
                self.stop("idle")
                self._disarm()

    def _arm(self):
        """Chốt an toàn: một tiến trình riêng khoá máy nếu công cụ này chết đột ngột."""
        if self.sentinel and self.sentinel.poll() is None:
            return
        self.sentinel = subprocess.Popen(["bash", "-c", LOCK_IF_KILLED, "khoa", self._login_session()], stdin=subprocess.PIPE,
                                         stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)

    def _disarm(self):
        s, self.sentinel = self.sentinel, None
        if s:
            try:
                s.communicate(b"ok\n", timeout=3)
            except (OSError, subprocess.SubprocessError) as e:
                log.warning("chốt an toàn không dừng: %s", e)

    def _lock_for_sure(self):
        try:
            self.lock_screen()
            self.on_locked()
        except DesktopError:
            pass      # đã ghi nhật ký; vẫn phải dọn phiên cho xong

    def _on_saver(self, _c, _s, _p, _i, _n, params):
        """Máy vừa khoá trong lúc đang chia sẻ."""
        def work():
            with self.lock:
                if self.running and self.locked():
                    self.stop("closed")
                    self.on_locked()
        if params.unpack()[0]:
            threading.Thread(target=work, daemon=True).start()

    def _on_closed(self, _c, _s, _p, _i, _n, _params, path):
        # GNOME tự đóng: máy vừa khoá, hoặc ai đó bấm dừng chia sẻ tại máy.
        def work():
            with self.lock:
                if self.running and self.rd_path == path:
                    # Vừa cắm, rút hay tắt một màn hình thì GNOME cũng đóng phiên: điện thoại cứ tự nối lại.
                    changed = set(self.views) != {m["id"] for m in self.monitors()}
                    self.stop("idle" if changed and not self.locked() else "closed", tell_gnome=False)
                    if self._wait_locked(True, 1):
                        self.on_locked()
        threading.Thread(target=work, daemon=True).start()

    def stop(self, reason="idle", tell_gnome=True):
        with self.lock:
            was_running, self.running, self.reason = self.running, False, reason
            if self.hidden:            # phải khoá trước, rồi màn hình thật mới được bật lại
                self._lock_for_sure()
                self.hidden = False
                self._disarm()
            for s in self.subs:
                self.bus.signal_unsubscribe(s)
            self.subs = []
            for _, pipe in self.views.values():
                pipe.set_state(Gst.State.NULL)
            self.views = {}
            if self.rd_path and tell_gnome:
                try:
                    self.release_all()
                    self.rd("Stop")
                except GLib.Error as e:
                    log.debug("dừng phiên: %s", e.message)
            self.pressed, self.rd_path, self.stream_path = [], None, None
            self._uninhibit_idle()
            with self.frame_cond:
                self.sample = self.jpeg = self.jpeg_key = None
                self.latest = {}
                self.frame_cond.notify_all()
            if was_running:
                log.info("dừng chia sẻ màn hình (%s)", reason)

    def _inhibit_idle(self):
        """Đang xem từ iPhone thì đừng để máy tự khoá giữa chừng."""
        try:
            self.inhibit_cookie = self.call(
                "org.gnome.SessionManager", "/org/gnome/SessionManager",
                "org.gnome.SessionManager", "Inhibit",
                GLib.Variant("(susu)", ("remote-ubuntu", 0, "Đang điều khiển từ iPhone", 8)))[0]
        except GLib.Error as e:
            log.warning("không giữ được máy thức: %s", e.message)

    def _uninhibit_idle(self):
        if self.inhibit_cookie is None:
            return
        try:
            self.call("org.gnome.SessionManager", "/org/gnome/SessionManager",
                      "org.gnome.SessionManager", "Uninhibit",
                      GLib.Variant("(u)", (self.inhibit_cookie,)))
        except GLib.Error as e:
            log.warning("không bỏ được chế độ giữ thức: %s", e.message)
        self.inhibit_cookie = None

    # --- Hình ảnh --------------------------------------------------------
    def frame(self, after, width, quality, timeout=10):
        """Chờ hình mới hơn `after`. Trả (seq, jpeg, cỡ thật), hoặc None nếu màn hình không đổi."""
        with self.frame_cond:
            self.frame_cond.wait_for(
                lambda: not self.running or (self.sample and self.seq != after), timeout)
            if not self.running:
                raise DesktopError("Chưa chia sẻ màn hình.")
            if not self.sample or self.seq == after:
                return None
            sample, seq, (w, h) = self.sample, self.seq, self.size
            key = (seq, width, quality)
            if self.jpeg_key == key:
                return seq, self.jpeg, (w, h)
        buf = sample.get_buffer()
        ok, info = buf.map(Gst.MapFlags.READ)
        if not ok:
            raise DesktopError("Không đọc được hình màn hình.")
        try:
            img = Image.frombytes("RGB", (w, h), bytes(info.data), "raw", "BGRX", info.size // h)
        finally:
            buf.unmap(info)
        if width < w:
            img = img.reduce(w // width) if w % width == 0 and h % (w // width) == 0 else img.resize(
                (width, round(h * width / w)), Image.BOX)
        out = io.BytesIO()
        img.save(out, "JPEG", quality=quality)
        with self.frame_cond:
            self.jpeg_key, self.jpeg = key, out.getvalue()
        return seq, out.getvalue(), (w, h)

    # --- Chuột và bàn phím -----------------------------------------------
    def input(self, events):
        with self.input_lock:
            if not self.running:
                raise DesktopError("Chưa chia sẻ màn hình.")
            for ev in events:
                kind, args = ev[0], ev[1:]
                if kind == "m":
                    self._move(*args)
                elif kind == "b":
                    self._button(*args)
                elif kind == "s":
                    self._scroll(*args)
                elif kind == "k":
                    self._combo(*args)
                elif kind == "t":
                    self._text(*args)
                elif kind == "p":
                    self._paste(str(args[0]))
                elif kind == "h":
                    self._hold(*args)
                else:
                    raise ValueError(f"thao tác lạ: {kind!r}")

    def _move(self, x, y):
        w, h = self.size
        x, y = min(max(float(x), 0), 1) * (w - 1), min(max(float(y), 0), 1) * (h - 1)
        self.rd("NotifyPointerMotionAbsolute", GLib.Variant("(sdd)", (self.stream_path, x, y)))

    def _button(self, button, down):
        self.maybe_marked = True
        self._press("NotifyPointerButton", "(ib)", BUTTONS[button], bool(down))

    def _scroll(self, dx, dy, finish):
        flags = AXIS_FINGER | (AXIS_FINISH if finish else 0)
        self.rd("NotifyPointerAxis", GLib.Variant("(ddu)", (float(dx), float(dy), flags)))

    def _key(self, sym, down):
        self._press("NotifyKeyboardKeysym", "(ub)", sym, down)

    def _press(self, method, sig, code, down):
        item = (method, sig, code)
        # Ứng dụng đọc chữ dán chậm hơn đọc phím: phím kế tiếp phải chờ, kẻo chữ bị đảo thứ tự.
        time.sleep(max(0, self.pasting_until - time.monotonic()))
        if down:
            self.pressed.append(item)
        elif item in self.pressed:
            self.pressed.remove(item)
        self.rd(method, GLib.Variant(sig, (code, down)))

    def release_all(self):
        for method, sig, code in list(self.pressed):
            self.rd(method, GLib.Variant(sig, (code, False)))
        self.pressed = []

    def _hold(self, mods, down):
        """Giữ Ctrl/Shift/Alt trong lúc bấm hoặc kéo chuột."""
        self.maybe_marked = True
        for m in mods:
            self._key(MODS[m], bool(down))

    def _combo(self, mods, name):
        self.maybe_marked |= bool(mods)
        syms = [MODS[m] for m in mods] + [keysym(name)]
        for s in syms:
            self._key(s, True)
        for s in reversed(syms):
            self._key(s, False)

    def _text(self, text):
        text = str(text).replace("\r\n", "\n")
        if text == "\n":
            return self._combo([], "Enter")
        plain = all(c == "\n" or 0x20 <= ord(c) <= 0x7E for c in text)
        # Bộ gõ tiếng Việt trên máy đang bật sẽ biến "as" thành "á", nên khi đó cũng dán.
        if plain and len(text) <= MAX_TYPED and not self._ibus_active():
            for c in text:
                self._combo([], "Enter" if c == "\n" else c)
        elif text:
            self._paste(text)

    def bring_vscode(self):
        """Đưa VS Code ra trước mọi cửa sổ, bằng ô tìm kiếm của GNOME như người ngồi tại máy.

        GNOME không cho chương trình tự đẩy cửa sổ của mình lên. VSCODE là chữ mà bộ gõ tiếng Việt không biến thành
        chữ khác, và chỉ khớp với VS Code. Máy có thêm ứng dụng cũng khớp thì thôi, kẻo mở nhầm.
        """
        found = [i for group in Gio.DesktopAppInfo.search(VSCODE) for i in group
                 if (app := Gio.DesktopAppInfo.new(i)) and app.should_show()]
        if found != ["code.desktop"]:
            log.warning("tìm VS Code ra %s, nên không tự đưa cửa sổ ra trước", found)
            return
        self.input([["k", [], "super"]])
        time.sleep(0.45)
        with self.input_lock:
            for c in VSCODE:
                self._combo([], c)
        time.sleep(0.6)
        self.input([["k", [], "Enter"]])

    def copied_text(self):
        """Chữ đang được sao chép trên máy Ubuntu; chuỗi rỗng nếu không có chữ."""
        try:
            r = subprocess.run(["xclip", "-selection", "clipboard", "-o", "-t", "UTF8_STRING"],
                               capture_output=True, timeout=3)
        except (OSError, subprocess.SubprocessError) as e:
            raise DesktopError("Bộ nhớ tạm của máy Ubuntu không trả lời.") from e
        return r.stdout[:MAX_COPIED].decode(errors="ignore") if r.returncode == 0 else ""

    def _ibus_active(self):
        if not self.input_settings:
            return False
        recent = self.input_settings.get_value("mru-sources").unpack()
        return bool(recent) and recent[0][0] == "ibus"

    def _clear_selection(self):
        """Xoá phần đang bôi đen (nếu có) để chữ dán vào thay chỗ nó, như khi gõ bình thường.

        Giành vùng nhớ PRIMARY làm nhiều ứng dụng tự bỏ bôi đen, nên phải xoá trước:
        gõ một dấu cách để thay phần bôi đen, rồi xoá dấu cách đó.
        """
        try:
            r = subprocess.run(["xclip", "-selection", "primary", "-o", "-t", "TARGETS"],
                               capture_output=True, text=True, timeout=0.5)
        except (OSError, subprocess.SubprocessError):
            return
        # Chỉ có các kiểu này nghĩa là PRIMARY đang do lần dán trước của ta giữ, không phải bôi đen.
        if r.returncode == 0 and set(r.stdout.split()) - {"TARGETS", "UTF8_STRING", "STRING"}:
            self._combo([], " ")
            self._combo([], "Backspace")
            time.sleep(0.03)

    def _paste(self, text):
        time.sleep(max(0, self.pasting_until - time.monotonic()))
        # Vừa dán xong và chưa bấm gì khác thì chắc chắn không có gì đang bôi đen, khỏi mất công hỏi.
        if self.maybe_marked or time.monotonic() - self.pasting_until > 2:
            self._clear_selection()
        # Đặt cả hai vùng nhớ: ứng dụng thường đọc CLIPBOARD, cửa sổ lệnh đọc PRIMARY.
        try:
            clips = [subprocess.Popen(["xclip", "-selection", sel, "-i"], stdin=subprocess.PIPE,
                                      stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
                     for sel in ("clipboard", "primary")]
            for p in clips:
                p.communicate(text.encode(), timeout=3)
            if any(p.returncode for p in clips):
                raise OSError("xclip trả về lỗi")
        except (OSError, subprocess.SubprocessError) as e:
            log.warning("xclip lỗi: %s", e)
            raise DesktopError("Không gõ được chữ có dấu: bộ nhớ tạm của máy Ubuntu không trả lời.") from e
        time.sleep(CLIP_SYNC)
        self._combo(["shift"], "Insert")
        self.pasting_until, self.maybe_marked = time.monotonic() + CLIP_READ, False
