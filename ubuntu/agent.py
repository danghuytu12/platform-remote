#!/usr/bin/python3
"""Phần nền trên Ubuntu: quay màn hình, chuyển thao tác từ iPhone sang tiện ích GNOME, và mở kèm máy chủ.

Nói chuyện với máy chủ giống hệt phần trên Mac: gửi khung [loại][độ dài][nội dung] vào stdin, đọc từng dòng JSON ở stdout.
"""
import json
import os
import struct
import subprocess
import sys
import threading
import time

import gi
gi.require_version('Gst', '1.0')
gi.require_version('GstApp', '1.0')
from gi.repository import Gio, GLib, Gst, GstApp  # noqa: E402,F401

HERE = os.path.dirname(os.path.abspath(__file__))
NODE = os.environ.get('DKM_NODE', os.path.join(HERE, '../node/bin/node'))
SHELL = ('local.dieukhien.Shell', '/local/dieukhien/Shell', 'local.dieukhien.Shell')
CAST = 'org.gnome.Mutter.ScreenCast'
DISPLAY = 'org.gnome.Mutter.DisplayConfig'
NEED_LOGIN = 'Máy Ubuntu cần đăng xuất rồi đăng nhập lại một lần để bật phần xem màn hình.'
OFF_AFTER_ERROR = 'Ubuntu đã tắt các tiện ích sau một lần màn hình bị lỗi. Trên máy Ubuntu, mở Terminal và chạy: dieu-khien bat-lai'

Gst.init(None)
bus = Gio.bus_get_sync(Gio.BusType.SESSION)
settings = Gio.Settings.new('org.gnome.shell')


def log(*a):
    print(*a, file=sys.stderr, flush=True)


def call(name, path, iface, method, args=None, then=None, timeout=4000):
    """Gọi D-Bus không chờ. then(kết quả hoặc None) chạy khi có trả lời."""
    def done(b, res):
        try:
            out = b.call_finish(res).unpack()
        except GLib.Error as err:
            out = None
            if then is None:
                log(method, err.message)
        if then:
            then(out)
    bus.call(name, path, iface, method, args, None, Gio.DBusCallFlags.NO_AUTO_START, timeout, None, done)


def shell(method, args=None, then=None):
    call(*SHELL, method, args, then)


def number(s):
    """Số ổn định cho mỗi màn hình, theo tên cổng cắm."""
    h = 0x811c9dc5
    for c in s.encode():
        h = ((h ^ c) * 0x01000193) & 0xffffffff
    return h >> 1 or 1


class Server:
    def __init__(self, on_message):
        self.on_message = on_message
        self.lock = threading.Lock()
        self.proc = subprocess.Popen([NODE, os.path.join(HERE, 'server/main.mjs')], stdin=subprocess.PIPE, stdout=subprocess.PIPE)
        threading.Thread(target=self.read, daemon=True).start()

    def read(self):
        for line in self.proc.stdout:
            GLib.idle_add(self.on_message, json.loads(line))
        log('Máy chủ đã dừng', self.proc.wait())
        os._exit(1)  # systemd mở lại cả hai

    def send(self, kind, body):
        with self.lock:
            try:
                self.proc.stdin.write(struct.pack('>BI', kind, len(body)) + body)
                self.proc.stdin.flush()
            except OSError:
                pass

    def json(self, msg):
        self.send(2, json.dumps(msg).encode())


class Capture:
    """Quay một màn hình. GNOME chỉ gửi hình khi màn hình có thay đổi."""

    CURSOR = 1  # con trỏ nằm sẵn trong hình

    def __init__(self, display, connector, size, on_frame, on_stop, light=False):
        self.display, self.connector, self.on_frame, self.on_stop = display, connector, on_frame, on_stop
        self.light = light  # mạng yếu: hình nhỏ hơn, nén nhiều hơn
        scale = min(1, (1280 if light else 1920) / size[0])
        self.size = [int(v * scale) // 2 * 2 for v in size]
        self.session = self.pipe = self.sub = None
        self.stopped = False
        call(CAST, '/org/gnome/Mutter/ScreenCast', CAST, 'CreateSession', GLib.Variant('(a{sv})', ({},)), self.created)

    def created(self, out):
        if not out:
            return self.fail('không mở được phiên quay')
        self.session = out[0]
        if self.stopped:
            return self.stop()
        call(CAST, self.session, f'{CAST}.Session', 'RecordMonitor',
             GLib.Variant('(sa{sv})', (self.connector, {'cursor-mode': GLib.Variant('u', self.CURSOR)})), self.recorded)

    def recorded(self, out):
        if self.stopped:
            return
        if not out:
            return self.fail('không quay được màn hình này')
        self.sub = bus.signal_subscribe(CAST, f'{CAST}.Stream', 'PipeWireStreamAdded', out[0], None, Gio.DBusSignalFlags.NONE,
                                        lambda *a: self.play(a[5].unpack()[0]))
        call(CAST, self.session, f'{CAST}.Session', 'Start', None, lambda r: r is None and self.fail('không bắt đầu quay được'))

    def begin(self):
        # Quay hỏng một khung thì GNOME vẫn gửi khung rỗng. Nén nó sẽ thành hình xanh lá đặc, nên bỏ đi.
        self.pipe.get_by_name('cast').get_static_pad('src').add_probe(
            Gst.PadProbeType.BUFFER, lambda _p, i: Gst.PadProbeReturn.OK if i.get_buffer().get_size() else Gst.PadProbeReturn.DROP)
        b = self.pipe.get_bus()
        b.add_signal_watch()
        b.connect('message::error', lambda _b, m: self.fail(m.parse_error()[0].message))
        b.connect('message::eos', lambda *_: self.fail('luồng hình đã đóng'))
        self.pipe.set_state(Gst.State.PLAYING)

    def play(self, node):
        if self.stopped:
            return
        w, h = self.size
        self.pipe = Gst.parse_launch(
            f'pipewiresrc name=cast path={node} always-copy=true do-timestamp=true ! video/x-raw,max-framerate=30/1 ! queue leaky=downstream max-size-buffers=2 '
            f'! videoconvert ! videoscale ! video/x-raw,width={w},height={h},format=I420,colorimetry=1:4:7:1 ! jpegenc quality={45 if self.light else 65} ! appsink name=out emit-signals=true sync=false max-buffers=2 drop=true')
        self.pipe.get_by_name('out').connect('new-sample', self.sample)
        self.begin()

    def sample(self, sink):
        buf = sink.emit('pull-sample').get_buffer()
        self.on_frame(self.display, buf.extract_dup(0, buf.get_size()))
        return Gst.FlowReturn.OK

    def fail(self, why):
        if not self.stopped:
            log('Không quay được màn hình:', why)
            self.stop()
            self.on_stop(self)

    def stop(self):
        self.stopped = True
        if self.pipe:
            self.pipe.get_bus().remove_signal_watch()
            self.pipe.set_state(Gst.State.NULL)
            self.pipe = None
        if self.sub:
            bus.signal_unsubscribe(self.sub)
            self.sub = None
        if self.session:
            call(CAST, self.session, f'{CAST}.Session', 'Stop', None, lambda _: None)
            self.session = None


class Video(Capture):
    """Quay một màn hình thành video VP8 cho một điện thoại.

    Máy chủ cho phép nén tới khung thứ mấy thì nén tới đó. Lúc phải chờ thì chỉ giữ hình mới nhất, nên hình gửi đi luôn là hình lúc này.
    Màn hình vừa đứng yên thì nén lại hình cuối vài lần nữa cho chữ rõ dần.
    """
    CURSOR = 0  # điện thoại tự vẽ mũi tên, để nó chạy ngay theo ngón tay
    CLEARER = 10

    def __init__(self, number, display, connector, size, on_piece, on_stop, mode):
        self.number, self.on_piece, self.sharp = number, on_piece, mode == 'sharp'
        self.gate = threading.Lock()
        self.latest = self.source = self.encoder = None
        self.fresh, self.clearer = False, 0
        self.made, self.upto, self.rate = 0, 0, 1_000_000 if mode == 'light' else 4_000_000
        self.timer = GLib.timeout_add(60, self.clear)
        super().__init__(display, connector, size, None, on_stop, mode == 'light')

    def play(self, node):
        if self.stopped:
            return
        w, h = self.size
        self.pipe = Gst.parse_launch(
            f'pipewiresrc name=cast path={node} always-copy=true do-timestamp=true ! video/x-raw,max-framerate=60/1 ! appsink name=raw emit-signals=true sync=false async=false max-buffers=1 drop=true '
            f'appsrc name=in is-live=true format=time ! videoconvert n-threads=2 ! videoscale ! video/x-raw,width={w},height={h},format=I420,colorimetry=bt709 '
            f'! vp8enc name=enc deadline=1 cpu-used={self.effort()} threads=4 token-partitions=2 lag-in-frames=0 end-usage=cbr target-bitrate={self.rate} '
            f'min-quantizer=4 max-quantizer={40 if self.sharp else 60} buffer-size=600 buffer-initial-size=400 buffer-optimal-size=500 undershoot=95 '
            f'dropframe-threshold=0 keyframe-max-dist=1000000 ! appsink name=out emit-signals=true sync=false async=false max-buffers=8')
        self.source, self.encoder = self.pipe.get_by_name('in'), self.pipe.get_by_name('enc')
        self.pipe.get_by_name('raw').connect('new-sample', self.grab)
        self.pipe.get_by_name('out').connect('new-sample', self.piece)
        self.begin()

    def effort(self):
        """Mạng yếu thì nén kỹ hơn: tốn thêm khoảng 4 ms nhưng khung hình nhỏ đi một nửa. Số âm là giữ cố định, không tự đổi."""
        return -4 if self.rate < 3_000_000 else -5

    def grab(self, sink):
        sample = sink.emit('pull-sample')
        with self.gate:
            self.latest, self.fresh, self.clearer = sample, True, self.CLEARER
            self.feed()
        return Gst.FlowReturn.OK

    def allow(self, upto, rate):
        with self.gate:
            self.upto = upto
            if rate != self.rate:
                self.rate = rate
                if self.encoder:
                    self.encoder.set_property('target-bitrate', rate)
                    self.encoder.set_property('cpu-used', self.effort())
            self.feed()

    def clear(self):
        with self.gate:
            if self.latest and not self.fresh and self.clearer and self.made < self.upto:  # chưa được gửi thì để dành
                self.clearer -= 1
                self.feed(True)
        return not self.stopped

    def feed(self, again=False):
        if (self.fresh or again) and self.made < self.upto and self.source:
            self.fresh = False
            self.made += 1
            if not self.source.props.caps or not self.source.props.caps.is_equal(self.latest.get_caps()):
                self.source.props.caps = self.latest.get_caps()
            old = self.latest.get_buffer()
            buf = old.copy_region(Gst.BufferCopyFlags.MEMORY | Gst.BufferCopyFlags.META, 0, old.get_size())  # dùng chung vùng nhớ, chỉ đổi giờ
            buf.pts = time.monotonic_ns()
            self.source.emit('push-buffer', buf)

    def piece(self, sink):
        buf = sink.emit('pull-sample').get_buffer()
        self.on_piece(self.number, not buf.has_flags(Gst.BufferFlags.DELTA_UNIT), buf.extract_dup(0, buf.get_size()))
        return Gst.FlowReturn.OK

    def stop(self):
        super().stop()
        with self.gate:
            self.latest = self.source = self.encoder = None


class Sound:
    """Tiếng máy đang phát, không phải micro."""

    def __init__(self, on_piece):
        self.on_piece, self.pipe = on_piece, None

    def set(self, on):
        if on == bool(self.pipe):
            return
        if not on:
            return self.stop()
        self.pipe = Gst.parse_launch(
            'pulsesrc device=@DEFAULT_MONITOR@ client-name=dieu-khien buffer-time=200000 latency-time=20000 ! audioconvert ! audioresample '
            '! audio/x-raw,format=S16LE,rate=48000,channels=2,layout=interleaved ! appsink name=out emit-signals=true sync=false max-buffers=50 drop=true')
        self.pipe.get_by_name('out').connect('new-sample', self.sample)
        b = self.pipe.get_bus()
        b.add_signal_watch()
        b.connect('message::error', lambda _b, m: (log('Không lấy được tiếng:', m.parse_error()[0].message), self.stop()))
        self.pipe.set_state(Gst.State.PLAYING)

    def sample(self, sink):
        buf = sink.emit('pull-sample').get_buffer()
        self.on_piece(buf.extract_dup(0, buf.get_size()))
        return Gst.FlowReturn.OK

    def stop(self):
        if self.pipe:
            self.pipe.get_bus().remove_signal_watch()
            self.pipe.set_state(Gst.State.NULL)
            self.pipe = None


class Agent:
    def __init__(self):
        self.captures = {}
        self.videos = {}  # số của máy chủ -> Video
        self.can_video = Gst.ElementFactory.find('vp8enc') is not None
        self.sound = Sound(lambda pcm: self.server.send(3, pcm))
        self.can_hear = Gst.ElementFactory.find('pulsesrc') is not None
        self.displays = {}  # số -> {connector, index, w, h, name}
        self.url = ''
        self.viewing = False
        self.locked = False
        self.told_recording = False
        self.unlocking = threading.Lock()
        self.server = Server(self.receive)
        bus.signal_subscribe(None, SHELL[2], 'Chosen', SHELL[1], None, Gio.DBusSignalFlags.NONE, lambda *a: self.chosen(a[5].unpack()[0]))
        bus.signal_subscribe(None, SHELL[2], 'Pointer', SHELL[1], None, Gio.DBusSignalFlags.NONE, lambda *a: self.pointer(*a[5].unpack()))
        Gio.bus_watch_name(Gio.BusType.SESSION, SHELL[0], Gio.BusNameWatcherFlags.NONE, lambda *_: self.shell_back(), None)
        call('org.gnome.SessionManager', '/org/gnome/SessionManager', 'org.gnome.SessionManager', 'Inhibit',
             GLib.Variant('(susu)', ('dieu-khien', 0, 'Chờ iPhone kết nối', 4)), lambda r: r or log('Không giữ được máy thức'))
        self.status()
        GLib.timeout_add(2000, self.status)

    # --- Trạng thái ---

    def status(self):
        def with_shell(out):
            if not out:
                self.server.json({'t': 'status', 'front': {'name': '', 'pid': 0}, 'apps': [], 'displays': [], 'idle': 0, 'locked': False,
                                  'perms': {'screen': False, 'control': False}, 'help': OFF_AFTER_ERROR if settings.get_boolean('disable-user-extensions') else NEED_LOGIN})
                return
            s = json.loads(out[0])
            call(DISPLAY, '/org/gnome/Mutter/DisplayConfig', DISPLAY, 'GetCurrentState', None, lambda d: self.report(s, d))
        shell('Status', None, with_shell)
        self.recording()
        return True

    def report(self, s, d):
        names = {m[0][0]: str(m[2].get('display-name', m[0][0])) for m in d[1]} if d else {}
        found = {}
        for lm in (d[2] if d else []):
            index = next((i for i, m in enumerate(s['monitors']) if (m['x'], m['y']) == (lm[0], lm[1])), None)
            if index is None or not lm[5]:
                continue
            connector = lm[5][0][0]
            m = s['monitors'][index]
            found[number(connector)] = {'connector': connector, 'index': index, 'w': m['w'], 'h': m['h'], 'name': names.get(connector, connector)}
        self.displays = found
        if self.locked != s['locked']:
            self.locked = s['locked']
            if self.locked:
                self.watch(set())
                while self.videos:
                    self.videos.popitem()[1].stop()
                self.sound.set(False)
        self.server.json({'t': 'status', 'front': s['front'], 'apps': s['apps'], 'idle': s['idle'], 'locked': s['locked'],
                          'displays': [{'id': i, 'name': v['name'], 'w': v['w'], 'h': v['h']} for i, v in sorted(found.items(), key=lambda x: x[1]['index'])],
                          'perms': {'screen': True, 'control': True}, 'pad': True, 'video': self.can_video, 'sound': self.can_hear, 'unlock': True})

    # --- Lệnh từ máy chủ ---

    def receive(self, m):
        t = m.get('t')
        if t == 'ready':
            self.url = m['url']
            self.menu()
        elif t == 'viewing':
            self.viewing = m['on']
            if self.viewing:
                shell('Input', GLib.Variant('(s)', (json.dumps({'t': 'wake'}),)))
                call(DISPLAY, '/org/gnome/Mutter/DisplayConfig', 'org.freedesktop.DBus.Properties', 'Set',
                     GLib.Variant('(ssv)', (DISPLAY, 'PowerSaveMode', GLib.Variant('i', 0))), lambda _: None)
            self.menu()
        elif t == 'watch':
            self.watch(set(m['displays']), set(m.get('light', [])))
        elif t == 'video':
            self.video(m)
        elif t == 'sound':
            self.sound.set(m['on'] and not self.locked)
        elif t == 'unlock':
            self.unlock(m['s'])
        elif t == 'code':
            c = m['code']
            self.dialog('--info', f'Mã ghép: {c[:4]} {c[4:]}', f'Trên iPhone, mở {self.url} rồi nhập mã này. Mã dùng một lần và hết hạn sau 5 phút.')
        elif t == 'revoked':
            self.dialog('--info', 'Đã gỡ mọi iPhone', 'Muốn dùng lại thì nhập mật khẩu máy trên iPhone.')
        else:
            if 'display' in m:
                d = self.displays.get(m.pop('display'))
                if not d:
                    return False
                m['monitor'] = d['index']
            shell('Input', GLib.Variant('(s)', (json.dumps(m),)))
        return False

    def unlock(self, secret):
        """Kiểm mật khẩu mất vài giây khi sai, nên làm ở luồng riêng và mỗi lúc chỉ một lần."""
        if not self.locked or not self.unlocking.acquire(blocking=False):
            return

        def run():
            try:
                subprocess.run([os.path.join(HERE, 'mat-khau.py'), 'mo-khoa'], input=secret.encode(), timeout=30)
            except (OSError, subprocess.SubprocessError) as err:
                log('Không mở khóa được:', type(err).__name__)
            finally:
                self.unlocking.release()
        threading.Thread(target=run, daemon=True).start()

    def recording(self, on=False):
        """Báo tiện ích trước khi quay và sau khi thôi quay, xem record() trong tien-ich/extension.js."""
        on = bool(on or self.captures or self.videos)
        if on != self.told_recording:
            self.told_recording = on
            shell('Input', GLib.Variant('(s)', (json.dumps({'t': 'record', 'on': on}),)))

    def watch(self, wanted, light=frozenset()):
        for i in [i for i, c in self.captures.items() if i not in wanted or i not in self.displays or c.light != (i in light)]:
            self.captures.pop(i).stop()
        if self.locked:
            return  # GNOME chặn quay màn hình khi máy khóa
        for i in wanted:
            d = self.displays.get(i)
            if d and i not in self.captures:
                self.recording(True)
                self.captures[i] = Capture(i, d['connector'], (d['w'], d['h']), self.frame, self.ended, i in light)

    def video(self, m):
        number = m['id']
        now = self.videos.get(number)
        if m.get('off'):
            if now:
                self.videos.pop(number).stop()
        elif 'upto' in m:
            if now:
                now.allow(m['upto'], m['rate'])
        elif self.locked or m['display'] not in self.displays:
            self.server.json({'t': 'video-end', 'id': number})
        else:
            d = self.displays[m['display']]
            self.recording(True)
            self.videos[number] = Video(number, m['display'], d['connector'], (d['w'], d['h']), self.piece, self.video_ended, m['mode'])

    def piece(self, number, key, data):
        self.server.send(4, struct.pack('>IB', number, key) + data)

    def video_ended(self, video):
        if self.videos.pop(video.number, None):
            self.server.json({'t': 'video-end', 'id': video.number})

    def pointer(self, monitor, x, y):
        display = next((i for i, v in self.displays.items() if v['index'] == monitor), None)
        if display is not None:
            self.server.json({'t': 'cursor', 'display': display, 'x': x, 'y': y})

    def frame(self, display, jpeg):
        self.server.send(1, struct.pack('>I', display) + jpeg)

    def ended(self, capture):
        if self.captures.get(capture.display) is capture:
            del self.captures[capture.display]

    # --- Biểu tượng ở thanh trên cùng ---

    def shell_back(self):
        """Tiện ích vừa chạy (lại): nó chưa biết gì."""
        self.told_recording = False
        self.recording()
        self.menu()

    def menu(self):
        shell('Menu', GLib.Variant('(s)', (json.dumps({'url': self.url, 'viewing': self.viewing}),)), lambda _: None)

    def chosen(self, what):
        if what == 'pair':
            self.server.json({'t': 'pair'})
        elif what == 'revoke':
            self.dialog('--question', 'Gỡ mọi iPhone?', 'Các iPhone đã vào sẽ bị đăng xuất. Nếu mất điện thoại, hãy đổi luôn mật khẩu máy.', lambda: self.server.json({'t': 'revoke'}))
        elif what == 'restart':
            self.server.proc.terminate()

    def dialog(self, kind, title, text, yes=None):
        def run():
            r = subprocess.run(['zenity', kind, '--no-markup', f'--title={title}', f'--text={title}\n\n{text}', '--width=420', '--timeout=300'], stderr=subprocess.DEVNULL)
            if yes and r.returncode == 0:
                GLib.idle_add(yes)
        threading.Thread(target=run, daemon=True).start()


agent = Agent()
GLib.MainLoop().run()
