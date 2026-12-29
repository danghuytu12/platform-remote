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
             GLib.Variant('(sa{sv})', (self.connector, {'cursor-mode': GLib.Variant('u', 1)})), self.recorded)

    def recorded(self, out):
        if not out:
            return self.fail('không quay được màn hình này')
        self.sub = bus.signal_subscribe(CAST, f'{CAST}.Stream', 'PipeWireStreamAdded', out[0], None, Gio.DBusSignalFlags.NONE,
                                        lambda *a: self.play(a[5].unpack()[0]))
        call(CAST, self.session, f'{CAST}.Session', 'Start', None, lambda r: r is None and self.fail('không bắt đầu quay được'))

    def play(self, node):
        if self.stopped:
            return
        w, h = self.size
        self.pipe = Gst.parse_launch(
            f'pipewiresrc path={node} always-copy=true do-timestamp=true ! video/x-raw,max-framerate=30/1 ! queue leaky=downstream max-size-buffers=2 '
            f'! videoconvert ! videoscale ! video/x-raw,width={w},height={h},format=I420 ! jpegenc quality={45 if self.light else 65} ! appsink name=out emit-signals=true sync=false max-buffers=2 drop=true')
        self.pipe.get_by_name('out').connect('new-sample', self.sample)
        b = self.pipe.get_bus()
        b.add_signal_watch()
        b.connect('message::error', lambda _b, m: self.fail(m.parse_error()[0].message))
        b.connect('message::eos', lambda *_: self.fail('luồng hình đã đóng'))
        self.pipe.set_state(Gst.State.PLAYING)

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
        self.sound = Sound(lambda pcm: self.server.send(3, pcm))
        self.can_hear = Gst.ElementFactory.find('pulsesrc') is not None
        self.displays = {}  # số -> {connector, index, w, h, name}
        self.url = ''
        self.viewing = False
        self.locked = False
        self.unlocking = threading.Lock()
        self.server = Server(self.receive)
        bus.signal_subscribe(None, SHELL[2], 'Chosen', SHELL[1], None, Gio.DBusSignalFlags.NONE, lambda *a: self.chosen(a[5].unpack()[0]))
        bus.signal_subscribe(None, SHELL[2], 'Pointer', SHELL[1], None, Gio.DBusSignalFlags.NONE, lambda *a: self.pointer(*a[5].unpack()))
        Gio.bus_watch_name(Gio.BusType.SESSION, SHELL[0], Gio.BusNameWatcherFlags.NONE, lambda *_: self.menu(), None)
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
                self.sound.set(False)
        self.server.json({'t': 'status', 'front': s['front'], 'apps': s['apps'], 'idle': s['idle'], 'locked': s['locked'],
                          'displays': [{'id': i, 'name': v['name'], 'w': v['w'], 'h': v['h']} for i, v in sorted(found.items(), key=lambda x: x[1]['index'])],
                          'perms': {'screen': True, 'control': True}, 'pad': True, 'sound': self.can_hear, 'unlock': True})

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

    def watch(self, wanted, light=frozenset()):
        for i in [i for i, c in self.captures.items() if i not in wanted or i not in self.displays or c.light != (i in light)]:
            self.captures.pop(i).stop()
        if self.locked:
            return  # GNOME chặn quay màn hình khi máy khóa
        for i in wanted:
            d = self.displays.get(i)
            if d and i not in self.captures:
                self.captures[i] = Capture(i, d['connector'], (d['w'], d['h']), self.frame, self.ended, i in light)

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
