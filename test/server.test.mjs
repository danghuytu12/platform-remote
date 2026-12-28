import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, statSync } from 'node:fs';
import { createServer, request } from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { createApp } from '../server/app.mjs';
import { Auth } from '../server/auth.mjs';
import { cleanEvents } from '../server/events.mjs';
import { machineStats, parsePs, parseVmStat } from '../server/machine.mjs';
import { isLocalPeer, isPrivateAddress } from '../server/net.mjs';
import { PasswordGate, clearPassword, problemWith, savePassword } from '../server/password.mjs';
import { Certs } from '../server/tls.mjs';
import { TypingSession } from '../server/typing.mjs';
import { FrameParser } from '../server/wire.mjs';

const tmp = () => mkdtempSync(join(tmpdir(), 'dkm-'));
const STATUS = { t: 'status', front: { name: 'Safari', title: 'Tin tức', pid: 9 }, apps: [], idle: 0, locked: false,
  displays: [{ id: 1, name: 'A', w: 1920, h: 1080 }], perms: { screen: true, control: true } };

const typed = [];
let dataDir, auth, app, server, port, ca, sent, cookie;
const call = (path, { method = 'GET', body, headers = {} } = {}) => new Promise((ok, no) => {
  const req = request({ host: '127.0.0.1', port, path, method, ca, headers: { ...headers } }, (res) => {
    const parts = [];
    res.on('data', (c) => parts.push(c)).on('end', () => {
      const raw = Buffer.concat(parts);
      let json = null;
      try { json = JSON.parse(raw); } catch { /* không phải JSON */ }
      ok({ status: res.statusCode, headers: res.headers, raw, json });
    });
  });
  req.on('error', no);
  req.end(body && JSON.stringify(body));
});
const origin = () => ({ origin: `https://127.0.0.1:${port}` });

before(async () => {
  const dir = tmp();
  dataDir = dir;
  auth = new Auth(dir);
  const certs = new Certs(dir, 'may-thu.local');
  ca = readFileSync(certs.caPath);
  sent = [];
  app = createApp({ auth, password: new PasswordGate(dir), typing: { touch: () => typed.push('gõ'), end: () => typed.push('xong') }, send: (m) => sent.push(m), machineStats, publicDir: join(import.meta.dirname, '../public'), frameWaitMs: 200, idleMs: 600, dragMs: 80 });
  server = createServer(certs.current(), app.listener);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  port = server.address().port; // call() ở trên kiểm chứng chỉ thật, không bỏ qua bước nào
  app.onMac(STATUS);
  const { code } = auth.startPairing();
  const res = await call('/api/pair', { method: 'POST', body: { code }, headers: origin() });
  assert.equal(res.status, 200);
  cookie = res.headers['set-cookie'][0];
  assert.match(cookie, /Secure; HttpOnly; SameSite=Strict/);
  cookie = cookie.split(';')[0];
});
after(() => { app.close(); server.close(); server.closeAllConnections(); });

test('chưa ghép thì không xem, không điều khiển được', async () => {
  for (const [path, method] of [['/api/status', 'GET'], ['/api/frame?display=1', 'GET'], ['/api/input', 'POST']]) {
    assert.equal((await call(path, { method, headers: origin() })).status, 401);
    assert.equal((await call(path, { method, headers: { ...origin(), cookie: '__Host-dkm=sai' } })).status, 401);
  }
});

test('giao diện và phông chữ tải được, file khác thì không', async () => {
  for (const path of ['/', '/app.js', '/style.css', '/mu.png', '/fonts/saira-vietnamese-800.woff2']) assert.equal((await call(path)).status, 200, path);
  for (const path of ['/fonts/LICENSE.txt', '/../server/app.mjs', '/server/app.mjs']) assert.equal((await call(path)).status, 404, path);
});

test('vào bằng mật khẩu cố định', async () => {
  const login = (password) => call('/api/pair', { method: 'POST', body: { password }, headers: origin() });
  assert.deepEqual((await call('/api/login')).json, { password: false });
  assert.equal((await login('')).status, 403);
  await savePassword(dataDir, 'OldTrafford 1910');
  assert.deepEqual((await call('/api/login')).json, { password: true });
  assert.equal((await login('oldtrafford 1910')).status, 403);
  const ok = await login('OldTrafford 1910');
  assert.equal(ok.status, 200);
  assert.equal((await call('/api/status', { headers: { cookie: ok.headers['set-cookie'][0].split(';')[0] } })).status, 200);
  assert.ok(!readFileSync(join(dataDir, 'password.json'), 'utf8').includes('Trafford'));
  assert.equal(statSync(join(dataDir, 'password.json')).mode & 0o777, 0o600);
  clearPassword(dataDir);
  assert.equal((await login('OldTrafford 1910')).status, 403);
});

test('dò mật khẩu bị khóa, kể cả gửi cùng lúc, và mở lại sau khi chờ', async () => {
  let now = 0;
  const dir = tmp();
  await savePassword(dir, 'OldTrafford 1910');
  const gate = new PasswordGate(dir, () => now);
  const tries = await Promise.all(Array.from({ length: 9 }, () => gate.check('sai mat khau')));
  assert.equal(tries.filter((t) => t.wait === 60).length >= 4, true);
  assert.deepEqual(await gate.check('OldTrafford 1910'), { ok: false, wait: 60 });
  now = 61_000;
  assert.equal((await gate.check('van sai nhe')).wait, 120);
  now += 121_000;
  assert.equal((await gate.check('OldTrafford 1910')).ok, true);
  assert.equal((await gate.check('sai')).wait, 0);
});

test('từ chối mật khẩu yếu', () => {
  for (const bad of ['', 'ngan1', '12345678', '1234 5678', 'aaaaaaaa', 'mật khẩu dài']) assert.ok(problemWith(bad), bad);
  assert.equal(problemWith('OldTrafford 1910'), null);
});

test('gõ trực tiếp: báo lượt gõ cho bộ gõ, không chuyển sang phần Mac', async () => {
  sent.length = 0;
  const events = [{ t: 'typing', on: true }, { t: 'text', s: 'a' }, { t: 'typing', on: false }];
  assert.equal((await call('/api/input', { method: 'POST', body: { events }, headers: { cookie, ...origin() } })).status, 204);
  assert.deepEqual(typed, ['gõ', 'gõ', 'xong']);
  assert.deepEqual(sent.filter((m) => m.t !== 'watch'), [{ t: 'text', s: 'a' }]);
});

test('bộ gõ: đổi một lần mỗi lượt, trả lại khi xong, khi ngừng gõ và khi tắt', async () => {
  const calls = [];
  const tool = { run: async (...a) => { calls.push(a.join(' ')); return a[0] === 'plain' ? 'Telex' : ''; }, runSync: (...a) => calls.push(`ngay ${a.join(' ')}`) };
  const s = new TypingSession(tool, 40);
  s.touch(); s.touch(); s.touch(); await s.settled();
  assert.deepEqual(calls, ['plain']);
  s.end(); s.end(); await s.settled();
  assert.deepEqual(calls.splice(0), ['plain', 'restore Telex']);
  s.touch(); await new Promise((r) => setTimeout(r, 80)); await s.settled();
  assert.deepEqual(calls.splice(0), ['plain', 'restore Telex']);
  s.touch(); await s.settled(); s.endNow(); s.end(); await s.settled();
  assert.deepEqual(calls, ['plain', 'ngay restore Telex']);
});

test('trang web khác không gửi lệnh thay được', async () => {
  const body = { events: [{ t: 'lock' }] };
  assert.equal((await call('/api/input', { method: 'POST', body, headers: { cookie } })).status, 403);
  assert.equal((await call('/api/input', { method: 'POST', body, headers: { cookie, origin: 'https://xau.example' } })).status, 403);
});

test('mã ghép dùng một lần, hết hạn, và khóa sau 5 lần sai', () => {
  let now = 1000;
  const a = new Auth(tmp(), () => now);
  assert.equal(a.pair('00000000'), null);
  const one = a.startPairing().code;
  assert.ok(a.verify(a.pair(one)));
  assert.equal(a.pair(one), null);
  const late = a.startPairing().code;
  now += 6 * 60_000;
  assert.equal(a.pair(late), null);
  const guarded = a.startPairing().code;
  for (let i = 0; i < 5; i++) assert.equal(a.pair('sai'), null);
  assert.equal(a.pair(guarded), null);
});

test('điện thoại đã ghép vẫn vào được sau khi khởi động lại, và bị chặn sau khi gỡ', () => {
  const dir = tmp();
  const a = new Auth(dir);
  const token = a.pair(a.startPairing().code);
  assert.ok(!readFileSync(join(dir, 'devices.json'), 'utf8').includes(token));
  assert.equal(statSync(join(dir, 'devices.json')).mode & 0o777, 0o600);
  const b = new Auth(dir);
  assert.ok(b.verify(token));
  b.revokeAll();
  assert.ok(!b.verify(token));
  assert.ok(!new Auth(dir).verify(token));
});

test('nghe tiếng: chỉ lấy khi có người nghe, nhận đủ các mẩu mới, tự tắt khi thôi nghe', async () => {
  assert.equal((await call('/api/sound', {})).status, 401);
  assert.equal((await call('/api/sound', { headers: { cookie } })).status, 409); // máy này không có tiếng
  app.onMac({ ...STATUS, sound: true });
  const pending = call('/api/sound?after=-1', { headers: { cookie } });
  await new Promise((r) => setTimeout(r, 50));
  assert.deepEqual(sent.findLast((m) => m.t === 'sound'), { t: 'sound', on: true });
  app.onSound(Buffer.from('ab'));
  const got = await pending;
  assert.equal(got.raw.toString(), 'ab');
  app.onSound(Buffer.from('cd')); app.onSound(Buffer.from('ef'));
  const next = await call(`/api/sound?after=${got.headers['x-seq']}`, { headers: { cookie } });
  assert.equal(next.raw.toString(), 'cdef');
  assert.equal((await call(`/api/sound?after=${next.headers['x-seq']}`, { headers: { cookie } })).status, 204);
  await new Promise((r) => setTimeout(r, 1300));
  assert.deepEqual(sent.findLast((m) => m.t === 'sound'), { t: 'sound', on: false });
  app.onMac(STATUS);
});

test('xem hình: nhận hình mới, chờ khi chưa đổi, dừng chụp khi không ai xem', async () => {
  const pending = call('/api/frame?display=1&after=0', { headers: { cookie } });
  await new Promise((r) => setTimeout(r, 50));
  assert.deepEqual(sent.findLast((m) => m.t === 'watch').displays, [1]);
  app.onFrame(1, Buffer.from('hinh'));
  const got = await pending;
  assert.equal(got.status, 200);
  assert.equal(got.raw.toString(), 'hinh');
  assert.equal((await call(`/api/frame?display=1&after=${got.headers['x-seq']}`, { headers: { cookie } })).status, 204);
  assert.equal((await call('/api/frame?display=7', { headers: { cookie } })).status, 404);
  await new Promise((r) => setTimeout(r, 1300));
  assert.deepEqual(sent.findLast((m) => m.t === 'watch').displays, []);
});

test('điều khiển: chuyển lệnh đúng, từ chối lệnh lạ, báo khi thiếu quyền', async () => {
  const post = (events) => call('/api/input', { method: 'POST', body: { events }, headers: { cookie, ...origin() } });
  assert.equal((await post([{ t: 'text', s: 'xin chào' }, { t: 'key', key: 'return', mods: [] }])).status, 204);
  assert.deepEqual(sent.slice(-2), [{ t: 'text', s: 'xin chào' }, { t: 'key', key: 'return', mods: [] }]);
  assert.equal((await post([{ t: 'watch', displays: [1] }])).status, 400);
  app.onMac({ ...STATUS, perms: { screen: true, control: false } });
  assert.equal((await post([{ t: 'lock' }])).status, 409);
  app.onMac(STATUS);
});

test('mất mạng giữa lúc kéo thả thì tự nhả chuột', async () => {
  await call('/api/input', { method: 'POST', body: { events: [{ t: 'down', display: 1, x: 0.1, y: 0.1 }] }, headers: { cookie, ...origin() } });
  assert.equal(sent.at(-1).t, 'down');
  await new Promise((r) => setTimeout(r, 150));
  assert.equal(sent.findLast((m) => m.t !== 'watch').t, 'up');
});

test('nhật ký ứng dụng gộp lần dùng liên tiếp và ghi lúc khóa máy', async () => {
  app.onMac({ ...STATUS, front: { name: 'Mail', title: null, pid: 3 } });
  app.onMac({ ...STATUS, front: { name: 'Mail', title: 'Hộp thư', pid: 3 } });
  app.onMac({ ...STATUS, locked: true });
  const { json } = await call('/api/status', { headers: { cookie } });
  assert.deepEqual(json.history.map((h) => [h.name, h.title]), [[null, null], ['Mail', 'Hộp thư'], ['Safari', 'Tin tức']]);
  assert.ok(json.machine.mem.used > 0 && json.machine.disk.free > 0);
});

test('kiểm tra thao tác', () => {
  const at = { display: 1, x: 0.5, y: 0.5 };
  assert.ok(cleanEvents([{ t: 'tap', ...at, button: 'left', count: 2 }]));
  for (const bad of [null, [], [null], [{ t: 'constructor' }], [{ t: 'tap', ...at, x: 1.2, button: 'left', count: 1 }],
    [{ t: 'tap', ...at, button: 'left', count: 9 }], [{ t: 'text', s: '' }], [{ t: 'text', s: 'a'.repeat(5001) }],
    [{ t: 'key', key: 'return', mods: ['x'] }], [{ t: 'scroll', ...at, dx: Infinity, dy: 0 }]]) assert.equal(cleanEvents(bad), null);
  assert.deepEqual(cleanEvents([{ t: 'lock', them: 1 }]), [{ t: 'lock' }]);
});

test('chỉ nhận mạng riêng', () => {
  for (const ip of ['192.168.1.5', '10.0.0.2', '172.20.1.1', '100.101.1.1', '127.0.0.1', '::ffff:192.168.1.5']) assert.ok(isPrivateAddress(ip), ip);
  for (const ip of ['8.8.8.8', '172.32.0.1', '100.128.0.1', '', undefined, '2001:db8::1']) assert.ok(!isPrivateAddress(ip), ip);
});

test('nhận máy cùng mạng dù mạng dùng địa chỉ công cộng, vẫn chặn internet', () => {
  const net = { en0: [{ family: 'IPv4', internal: false, address: '192.188.45.100', cidr: '192.188.45.100/24' }],
    en9: [{ family: 'IPv4', internal: false, address: '20.1.1.1', cidr: '20.1.1.1/8' }] };
  for (const ip of ['192.188.45.7', '::ffff:192.188.45.7', '192.168.1.5']) assert.ok(isLocalPeer(ip, net), ip);
  for (const ip of ['192.188.46.7', '8.8.8.8', '20.9.9.9', '', undefined]) assert.ok(!isLocalPeer(ip, net), ip);
});

test('ghép khung dữ liệu bị cắt vụn', () => {
  const got = [];
  const p = new FrameParser((t, b) => got.push([t, b.toString()]));
  const pack = (t, s) => { const h = Buffer.alloc(5); h[0] = t; h.writeUInt32BE(Buffer.byteLength(s), 1); return Buffer.concat([h, Buffer.from(s)]); };
  const all = Buffer.concat([pack(1, 'abc'), pack(2, ''), pack(2, 'chào')]);
  for (const b of all) p.push(Buffer.from([b]));
  p.push(all);
  const one = [[1, 'abc'], [2, ''], [2, 'chào']];
  assert.deepEqual(got, [...one, ...one]);
});

test('chứng chỉ đổi khi địa chỉ mạng đổi và không dùng được cho trang khác', () => {
  const dir = tmp();
  const c = new Certs(dir, 'may-thu.local');
  assert.equal(c.current(['192.168.1.5']).changed, true);
  assert.equal(c.current(['192.168.1.5']).changed, false);
  assert.equal(c.current(['192.168.1.6']).changed, true);
  assert.equal(statSync(join(dir, 'tls/ca.key')).mode & 0o777, 0o600);
  const text = execFileSync('/usr/bin/openssl', ['x509', '-in', c.caPath, '-noout', '-text'], { encoding: 'utf8' });
  assert.match(text, /Name Constraints: critical[\s\S]*DNS:local/);
});

test('đọc số liệu máy', () => {
  assert.equal(parseVmStat('(page size of 16384 bytes)\nPages active:   10.\nPages wired down:  5.\nPages occupied by compressor: 1.\n'), 16 * 16384);
  assert.deepEqual(parsePs(' %CPU COMM\n 60,0 Google Chrome\n 3.0 x\n 20.0 Google Chrome Helper (Renderer)\n', 8), [{ name: 'Google Chrome', cpu: 10 }]);
});
