#!/usr/bin/python3
"""Công cụ nhỏ cho mục Ra lệnh trên Ubuntu: ứng dụng, âm thanh, giao diện, màn hình, bộ nhớ tạm, mở file."""
import json
import os
import re
import subprocess
import sys
import time

import gi
gi.require_version('Gio', '2.0')
from gi.repository import Gio, GLib  # noqa: E402

bus = Gio.bus_get_sync(Gio.BusType.SESSION)
LOOK = Gio.Settings.new('org.gnome.desktop.interface')


def call(name, path, iface, method, args=None):
    return bus.call_sync(name, path, iface, method, args, None, Gio.DBusCallFlags.NONE, 5000, None).unpack()


def shell(method, args=None):
    out = call('local.dieukhien.Shell', '/local/dieukhien/Shell', 'local.dieukhien.Shell', method, args)
    return out[0] if out else None


def running():
    return json.loads(shell('Apps'))


def installed():
    return [i for i in Gio.AppInfo.get_all() if i.should_show()]


def where(app_id):
    """File của ứng dụng. Hàm get_filename có sẵn bị hỏng ở Ubuntu 24.04 nên tự tìm."""
    dirs = (GLib.get_user_data_dir(), *GLib.get_system_data_dirs())
    return next((p for p in (os.path.join(d, 'applications', app_id) for d in dirs) if os.path.exists(p)), app_id)


def apps():
    try:
        now = running()
    except GLib.Error:
        now = {'running': [], 'used': []}
    pids = {a['id']: a['pid'] for a in now['running']}
    out = []
    for info in installed():
        i = info.get_id()
        app = {'name': info.get_display_name(), 'path': where(i), 'id': i}
        if i in pids:
            app['pid'] = pids[i]
        if i in now['used']:
            app['used'] = now['used'].index(i)
        out.append(app)
    known = {a['id'] for a in out}
    out += [{'name': a['name'], 'path': a['id'], 'id': a['id'], 'pid': a['pid']} for a in now['running'] if a['id'] not in known]
    print(json.dumps(out))


def close(how, pid):
    shell('App', GLib.Variant('(ss)', (how, pid)))
    for _ in range(40):
        if not any(str(a['pid']) == pid for a in running()['running']):
            return 0
        time.sleep(0.1)
    return 3


def hide(pid):
    return 0 if shell('App', GLib.Variant('(ss)', ('hide', pid))) else 3


def start(uri):
    """Chờ ứng dụng nhận xong rồi mới thoát, không thì yêu cầu mở bị mất giữa đường."""
    try:
        shell('App', GLib.Variant('(ss)', ('expect', '')))
    except GLib.Error:
        pass  # tiện ích chưa bật thì vẫn mở, chỉ không tự đưa lên trước
    loop, ok = GLib.MainLoop(), []

    def done(_src, res):
        try:
            ok.append(Gio.AppInfo.launch_default_for_uri_finish(res))
        except GLib.Error as err:
            print(err.message, file=sys.stderr)
        loop.quit()
    Gio.AppInfo.launch_default_for_uri_async(uri, None, None, done)
    GLib.timeout_add(8000, loop.quit)
    loop.run()
    bus.flush_sync(None)
    return 0 if any(ok) else 1


def launch(target):
    """Ứng dụng, file, thư mục hoặc trang web. File chạy được thì không chạy, chỉ báo lỗi."""
    def app(match):
        hit = next((i.get_id() for i in installed() if match(i)), None)
        return 0 if hit and shell('App', GLib.Variant('(ss)', ('open', hit))) else 1
    if target.endswith('.desktop'):  # chỉ mở ứng dụng đã cài, không chạy file .desktop lạ
        return app(lambda i: target in (i.get_id(), where(i.get_id())))
    if re.match(r'^https?://', target):
        return start(target)
    path = os.path.expanduser(target)
    if not os.path.exists(path):
        name = target.lower()
        return app(lambda i: name in (i.get_display_name().lower(), i.get_id().lower().removesuffix('.desktop')))
    return start(Gio.File.new_for_path(path).get_uri())


def reveal(path):
    call('org.freedesktop.FileManager1', '/org/freedesktop/FileManager1', 'org.freedesktop.FileManager1', 'ShowItems',
         GLib.Variant('(ass)', ([Gio.File.new_for_path(path).get_uri()], '')))


def dark(want=None):
    if want:
        LOOK.set_string('color-scheme', 'prefer-dark' if want == 'on' else 'default')
        theme = LOOK.get_string('gtk-theme')
        if theme.startswith('Yaru'):
            LOOK.set_string('gtk-theme', re.sub('-dark$', '', theme) + ('-dark' if want == 'on' else ''))
        Gio.Settings.sync()
    print('on' if LOOK.get_string('color-scheme') == 'prefer-dark' else 'off')


def pactl(*args):
    return subprocess.run(['pactl', *args], capture_output=True, text=True, timeout=5, env={**os.environ, 'LC_ALL': 'C'})


def volume(value=None):
    if value is not None:
        r = pactl('set-sink-volume', '@DEFAULT_SINK@', f'{int(value)}%')
        pactl('set-sink-mute', '@DEFAULT_SINK@', '0')
        return r.returncode
    level = re.search(r'(\d+)%', pactl('get-sink-volume', '@DEFAULT_SINK@').stdout)
    name = pactl('get-default-sink').stdout.strip()
    muted = 'yes' in pactl('get-sink-mute', '@DEFAULT_SINK@').stdout
    print(json.dumps({'volume': int(level[1]) if level and name != 'auto_null' else None, 'muted': muted}))


def screen(want):
    call('org.gnome.Mutter.DisplayConfig', '/org/gnome/Mutter/DisplayConfig', 'org.freedesktop.DBus.Properties', 'Set',
         GLib.Variant('(ssv)', ('org.gnome.Mutter.DisplayConfig', 'PowerSaveMode', GLib.Variant('i', 0 if want == 'on' else 3))))
    if want == 'on':
        shell('Input', GLib.Variant('(s)', (json.dumps({'t': 'wake'}),)))


def clip(what):
    if what == 'set':
        shell('SetClip', GLib.Variant('(s)', (sys.stdin.buffer.read().decode(),)))
    else:
        sys.stdout.write(shell('GetClip'))


COMMANDS = {'apps': apps, 'quit': lambda p: close('quit', p), 'kill': lambda p: close('kill', p), 'hide': hide, 'open': launch, 'reveal': reveal, 'dark': dark,
            'volume': volume, 'mute': lambda on: pactl('set-sink-mute', '@DEFAULT_SINK@', '1' if on == 'on' else '0').returncode, 'screen': screen, 'clip': clip,
            'notify': lambda text: subprocess.run(['notify-send', '--', text]).returncode}
if len(sys.argv) < 2 or sys.argv[1] not in COMMANDS:
    sys.exit(2)
try:
    sys.exit(COMMANDS[sys.argv[1]](*sys.argv[2:]) or 0)
except GLib.Error as err:
    print(err.message, file=sys.stderr)
    sys.exit(1)
