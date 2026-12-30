// Phần riêng của Ubuntu mà kiểm được ngay trên Mac. Hộp khóa, chuột, gõ chữ phải thử trên Ubuntu thật.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { isTailscale } from '../server/certificate.mjs';
import { Commands } from '../server/commands.mjs';
import { parseMemInfo, parseStat } from '../server/machine.mjs';
import { MachineGate } from '../server/password.mjs';
import { folders, ubuntu, words } from '../server/system.mjs';
import { oldStyle } from '../scripts/tien-ich-cu.mjs';

const APPS = [{ name: 'Firefox', path: '/a/firefox.desktop', id: 'firefox.desktop', pid: 7, used: 1 }, { name: 'Text Editor', path: '/a/te.desktop', id: 'te.desktop', used: 0 }, { name: 'Clocks', path: '/a/c.desktop', id: 'c.desktop' }];

function setup(steps = []) {
  const calls = [];
  const shells = [];
  const commands = new Commands({ tools: 'T', system: ubuntu, lock: () => true, pace: 0, waitMs: 1500,
    run: async (file, args) => {
      calls.push([file, ...args].join(' '));
      if (args[0] === 'apps') return { code: 0, stdout: JSON.stringify(APPS) };
      if (args[0] === 'volume' && args.length === 1) return { code: 0, stdout: '{"volume":40,"muted":true}' };
      if (args[1] === '-f') return { code: 0, stdout: 'ethernet:eno1\nwifi:wlp2s0\nloopback:lo\n' };
      if (args[0] === 'route') return { code: 0, stdout: '1.1.1.1 via 192.168.1.1 dev wlp2s0 src 192.168.1.9' };
      return { code: 0, stdout: args[0] === 'radio' ? 'enabled\n' : 'on\n' };
    },
    shell: async (command, _t, boxed) => { shells.push([command, boxed]); return { ok: true, output: '' }; },
    brain: () => ({ ask: async () => steps.shift(), close: () => {} }) });
  return { commands, calls, shells, ask: (text) => commands.handle('/api/command', { text }) };
}

test('bảng bật tắt đọc đúng trạng thái của Ubuntu', async () => {
  const s = await setup().commands.state();
  assert.deepEqual([s.volume, s.sound, s.dark, s.wifi], [40, false, true, true]);
  assert.deepEqual(s.often, ['/a/te.desktop', '/a/firefox.desktop']);
});

test('câu quen gọi đúng công cụ, và không tắt Wi-Fi đang dùng', async () => {
  const { ask, calls } = setup();
  assert.match((await ask('mở firefox')).say, /Đã mở Firefox/);
  await ask('tăng âm lượng 10');
  await ask('tắt tiếng');
  await ask('mở youtube.com');
  for (const c of ['T open /a/firefox.desktop', 'T volume 50', 'T mute on', 'T open https://youtube.com']) assert.ok(calls.includes(c), c);
  assert.equal((await ask('tắt wifi')).ok, false);
  assert.ok(!calls.includes('/usr/bin/nmcli radio wifi off'));
});

test('lệnh "may" chạy thẳng, có ghép thêm thì phải vào hộp khóa', async () => {
  const { ask, calls, shells } = setup([{ kind: 'run', text: 'x', danger: false, command: 'may open "/a/b c.txt"' }, { kind: 'run', text: 'x', danger: false, command: 'may open x; id' }, { kind: 'answer', text: 'xong', danger: false }]);
  assert.equal((await ask('làm giúp việc này')).say, 'xong');
  assert.ok(calls.includes('T open /a/b c.txt'));
  assert.deepEqual(shells, [['may open x; id', true]]);
});

test('lệnh đổi hệ thống Ubuntu luôn phải hỏi', async () => {
  for (const command of ['pkexec apt install vlc', 'systemctl --user stop dieu-khien', 'gsettings set a b c', 'snap remove x', 'rm a', 'systemd-run --user id']) {
    const r = await setup([{ kind: 'run', text: 'x', danger: false, command }, { kind: 'answer', text: 'xong', danger: false }]).ask('làm giúp việc này');
    assert.ok(r.proposal, command);
  }
});

test('tách lệnh đơn giản, từ chối mọi ký hiệu của shell', () => {
  assert.deepEqual(words(`may notify "xin chào" 'a b'`), ['may', 'notify', 'xin chào', 'a b']);
  for (const s of ['a; b', 'a && b', 'a $(b)', 'a `b`', 'a > b', 'a "$HOME"', 'a | b', 'a\\ b', "a 'b"]) assert.equal(words(s), null, s);
  assert.equal(ubuntu('T').own('may kill 5'), null);
  assert.equal(ubuntu('T').own('may quit'), null);
});

test('đọc bộ nhớ và chương trình đang chạy từ /proc', () => {
  assert.equal(parseMemInfo('MemTotal:       8000000 kB\nMemFree: 1 kB\nMemAvailable:   6000000 kB\n'), 2_000_000 * 1024);
  assert.deepEqual(parseStat('12 (Web (a) b) S 1 2 3 4 5 6 7 8 9 10 50 7 0 0 20'), { name: 'Web (a) b', ticks: 57 });
});

test('thư mục theo tên tiếng Việt của Ubuntu', () => {
  const home = mkdtempSync(join(tmpdir(), 'dkm-'));
  mkdirSync(join(home, '.config'));
  writeFileSync(join(home, '.config/user-dirs.dirs'), 'XDG_DESKTOP_DIR="$HOME/Màn hình nền"\nXDG_DOWNLOAD_DIR="$HOME/Tải về"\n');
  assert.deepEqual(folders(home, true), ['Màn hình nền', 'Tải về', 'Documents'].map((n) => join(home, n)));
});

test('trang chứng chỉ chỉ dành cho địa chỉ Tailscale', () => {
  assert.deepEqual(['100.64.0.1', '100.127.9.9', '100.128.0.1', '192.168.1.2', '10.0.0.1'].map(isTailscale), [true, true, false, false, false]);
});

test('tiện ích cho GNOME 42: nạp được kiểu cũ, và báo lỗi khi gặp dòng chưa biết đổi', () => {
  const source = readFileSync(join(import.meta.dirname, '../ubuntu/tien-ich/extension.js'), 'utf8');
  const seen = [];
  const any = (path) => new Proxy({}, { get: (_t, k) => { seen.push(`${path}.${String(k)}`); return any(`${path}.${String(k)}`); } });
  // Chạy như GNOME cũ: mã thường, có sẵn biến imports, rồi gọi init.
  const extension = new Function('imports', `${oldStyle(source)}\nreturn init({ uuid: 'thu@local' });`)(any('imports'));
  assert.equal(extension.uuid, 'thu@local');
  assert.deepEqual([typeof extension.enable, typeof extension.disable], ['function', 'function']);
  for (const p of ['imports.gi.Clutter', 'imports.ui.main', 'imports.ui.status.keyboard.getInputSourceManager']) assert.ok(seen.includes(p), p);
  assert.throws(() => oldStyle(`import x from './khac.js';\n${source}`), /khac\.js/);
  assert.throws(() => oldStyle('const a = 1;'), /lớp chính/);
});

test('quay lúc có cửa sổ toàn màn hình: xin GNOME vẽ như thường đúng một lần, trả lại đúng một lần', () => {
  const source = oldStyle(readFileSync(join(import.meta.dirname, '../ubuntu/tien-ich/extension.js'), 'utf8'));
  const any = new Proxy({}, { get: () => any });
  const run = (display, compositor) => {
    const asked = [];
    const note = (name) => (at) => asked.push([name, at]);
    const Meta = { disable_unredirect_for_display: note('cũ: thôi'), enable_unredirect_for_display: note('cũ: lại') };
    const gi = new Proxy({ Meta }, { get: (t, k) => t[k] ?? any });
    const global = { display, compositor: compositor && { disable_unredirect: note('mới: thôi'), enable_unredirect: note('mới: lại') } };
    const Bridge = new Function('imports', 'global', `${source}\nreturn Bridge;`)(new Proxy({ gi }, { get: (t, k) => t[k] ?? any }), global);
    const bridge = Object.create(Bridge.prototype);
    for (const on of [false, true, true, false, false, true]) bridge.record(on);
    return asked;
  };
  assert.deepEqual(run('màn', false), [['cũ: thôi', 'màn'], ['cũ: lại', 'màn'], ['cũ: thôi', 'màn']]);
  assert.deepEqual(run('màn', true).map(([name]) => name), ['mới: thôi', 'mới: lại', 'mới: thôi']);
});

const canCapture = process.platform === 'linux' && spawnSync('python3', ['-c', "import gi; gi.require_version('Gst', '1.0'); gi.require_version('GstApp', '1.0')"]).status === 0;
test('GNOME gửi khung rỗng thì bỏ, không nén thành hình xanh', { skip: !canCapture && 'máy này không có GStreamer' }, () => {
  const out = execFileSync('python3', ['-B', '-c', `
import sys
__file__ = sys.argv[1]
exec(open(sys.argv[1]).read().split('agent = Agent()')[0].replace('Gio.bus_get_sync(Gio.BusType.SESSION)', 'None').replace("Gio.Settings.new('org.gnome.shell')", 'None'))
seen = []
c = Capture.__new__(Capture)
c.stopped, c.display, c.sub, c.session = False, 1, None, None
c.on_frame = lambda _d, jpeg: seen.append(len(jpeg))
c.pipe = Gst.parse_launch('appsrc name=cast format=time caps=video/x-raw,format=BGRx,width=64,height=36,framerate=30/1 ! videoconvert ! jpegenc ! appsink name=out emit-signals=true sync=false')
c.pipe.get_by_name('out').connect('new-sample', c.sample)
c.begin()
source = c.pipe.get_by_name('cast')
for size in (0, 64 * 36 * 4, 0):
    source.emit('push-buffer', Gst.Buffer.new_wrapped(bytes([90]) * size) if size else Gst.Buffer.new())
source.emit('end-of-stream')
c.pipe.get_bus().timed_pop_filtered(5 * Gst.SECOND, Gst.MessageType.EOS | Gst.MessageType.ERROR)
c.pipe.set_state(Gst.State.NULL)
print(len(seen))
`, join(import.meta.dirname, '../ubuntu/agent.py')], { encoding: 'utf8', timeout: 20_000 });
  assert.equal(out.trim(), '1');
});

test('vào bằng mật khẩu máy: hệ thống nói đúng mới cho vào, chặn dò, không kiểm được thì không cho', async () => {
  const program = join(mkdtempSync(join(tmpdir(), 'dkm-')), 'kiem');
  writeFileSync(program, '#!/bin/sh\n[ $# = 0 ] && [ "$(cat)" = "Mật khẩu máy 1" ]\n');
  chmodSync(program, 0o755);
  let now = 0;
  const gate = new MachineGate(program, () => now);
  assert.equal(gate.isSet, true);
  assert.equal((await gate.check('Mật khẩu máy 1')).ok, true);
  for (const bad of ['', 'sai', undefined]) assert.equal((await gate.check(bad)).ok, false);
  for (let i = 0; i < 4; i++) await gate.check('sai');
  assert.deepEqual(await gate.check('Mật khẩu máy 1'), { ok: false, wait: 60 });
  now = 61_000;
  assert.equal((await gate.check('Mật khẩu máy 1')).ok, true);
  assert.equal((await new MachineGate('/khong-co').check('Mật khẩu máy 1')).ok, false);
  await assert.rejects(gate.change('moi'));
});

test('mở khóa: chỉ khi mật khẩu đúng, và chỉ mở phiên đang ngồi ở máy', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dkm-'));
  writeFileSync(join(dir, 'loginctl'), `#!/bin/sh\necho "$1 $2" >> '${dir}/goi'\n[ "$1" = show-user ] && echo 7\nexit 0\n`);
  chmodSync(join(dir, 'loginctl'), 0o755);
  writeFileSync(join(dir, 'goi'), '');
  const go = (args, secret) => execFileSync('python3', ['-B', '-c', `
import importlib.util, sys
s = importlib.util.spec_from_file_location('m', sys.argv[1]); m = importlib.util.module_from_spec(s); s.loader.exec_module(m)
m.check = lambda secret, user: secret == b'dung'
print(m.main(sys.argv[3:], sys.argv[2].encode()))`, join(import.meta.dirname, '../ubuntu/mat-khau.py'), secret, ...args], { env: { ...process.env, PATH: `${dir}:${process.env.PATH}` } }).toString().trim();
  assert.equal(go(['mo-khoa'], 'sai'), '1');
  assert.equal(go([], 'dung'), '0');
  assert.equal(readFileSync(join(dir, 'goi'), 'utf8'), '');
  assert.equal(go(['mo-khoa'], 'dung'), '0');
  assert.match(readFileSync(join(dir, 'goi'), 'utf8'), /unlock-session 7\n$/);
});
