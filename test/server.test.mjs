import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createServer, request } from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { createApp } from '../server/app.mjs';
import { Auth } from '../server/auth.mjs';
import { cursorTool } from '../server/cursor.mjs';
import { cleanEvents } from '../server/events.mjs';
import { machineStats, parsePs, parseVmStat } from '../server/machine.mjs';
import { isLocalPeer, isPrivateAddress } from '../server/net.mjs';
import { PasswordGate, clearPassword, problemWith, savePassword } from '../server/password.mjs';
import { Certs } from '../server/tls.mjs';
import { TypingSession } from '../server/typing.mjs';
import { Push } from '../server/push.mjs';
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
  for (const path of ['/', '/app.js', '/style.css', '/mu.png', '/flag.js', '/keyboard.js', '/stadium.webp', '/stadium-back.webp', '/stadium-mask.webp', '/fonts/saira-vietnamese-800.woff2']) assert.equal((await call(path)).status, 200, path);
  // Mọi ảnh, phông chữ, file mà trang gọi tới đều phải tải được, kể cả của giao diện ít dùng.
  const text = ['index.html', 'style.css', 'theme.css'].map((f) => readFileSync(join(import.meta.dirname, '../public', f), 'utf8')).join('');
  const wanted = [...new Set([...text.matchAll(/url\((\/[^)]+)\)|(?:src|href)="(\/[^"]+)"/g)].map((m) => m[1] ?? m[2]))];
  assert.ok(wanted.includes('/ha-long-dong.webp') && wanted.includes('/theme.js'));
  for (const path of wanted) assert.equal((await call(path)).status, 200, path);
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

test('mạng yếu thì xin hình nhẹ, còn ai cần hình nét thì vẫn gửi hình nét', async () => {
  const see = (light, after = 1e9) => call(`/api/frame?display=1&after=${after}&light=${light}`, { headers: { cookie } });
  const watch = () => sent.findLast((m) => m.t === 'watch');
  await see(0);
  assert.equal(watch().light, undefined);
  await new Promise((r) => setTimeout(r, 1600));
  const first = see(1);
  await new Promise((r) => setTimeout(r, 50));
  assert.deepEqual(watch().light, [1]);
  await first;
  await Promise.all([see(1), see(0)]);
  assert.equal(watch().light, undefined);
});

test('hình kèm chỗ con trỏ, màn hình không có con trỏ thì báo là không có', async () => {
  app.onMac({ t: 'cursor', display: 1, x: 0.25, y: 0.5 });
  app.onFrame(1, Buffer.from('a'));
  assert.equal((await call('/api/frame?display=1&after=0', { headers: { cookie } })).headers['x-cursor'], '0.2500 0.5000');
  app.onMac({ t: 'cursor', display: 2, x: 0, y: 0 });
  assert.equal((await call('/api/frame?display=1&after=0', { headers: { cookie } })).headers['x-cursor'], 'away');
});

test('con trỏ dừng mà không có hình mới thì vẫn báo chỗ mới ngay, không bắt điện thoại chờ', async () => {
  app.onMac({ t: 'cursor', display: 1, x: 0.25, y: 0.5 });
  const see = async (at, during) => {
    const began = Date.now();
    const pending = call(`/api/frame?display=1&after=1e9${at === undefined ? '' : `&at=${encodeURIComponent(at)}`}`, { headers: { cookie } });
    await new Promise((r) => setTimeout(r, 20));
    during?.();
    const res = await pending;
    return [res.status, res.headers['x-cursor'], Date.now() - began < 170]; // khi không có gì mới thì máy chủ thử chờ đủ 200 mili giây
  };
  assert.deepEqual(await see('0.1000 0.1000'), [204, '0.2500 0.5000', true]);
  assert.deepEqual(await see('0.2500 0.5000'), [204, '0.2500 0.5000', false]);
  assert.deepEqual(await see('0.2500 0.5000', () => app.onMac({ t: 'cursor', display: 1, x: 0.3, y: 0.5 })), [204, '0.3000 0.5000', true]);
  assert.deepEqual(await see('0.3000 0.5000', () => app.onMac({ t: 'cursor', display: 2, x: 0, y: 0 })), [204, 'away', true]);
  assert.equal((await see('away', () => app.onMac({ t: 'cursor', display: 2, x: 0.7, y: 0 })))[2], false); // chuột chạy ở màn kia thì màn này không có gì mới
  assert.equal((await see(undefined))[2], false); // trang cũ còn mở trên điện thoại không gửi chỗ đã biết
});

test('công cụ báo con trỏ trên Mac: chạy khi có người xem, bỏ dòng lạ, thôi xem thì tự thoát', { skip: process.platform === 'win32' }, async () => {
  const tool = join(tmp(), 'tools');
  writeFileSync(tool, `#!/bin/sh\necho "bắt đầu $1" >> "${tool}.txt"\necho "2 0.5 0.25"\necho "hỏng"\necho "2 7 0"\ncat > /dev/null\necho "thoát" >> "${tool}.txt"\n`, { mode: 0o755 });
  const got = [];
  const watch = cursorTool(tool, (m) => got.push(m));
  const ran = () => { try { return readFileSync(`${tool}.txt`, 'utf8').trim().split('\n'); } catch { return []; } };
  const until = async (ok) => { for (const end = Date.now() + 4000; !ok() && Date.now() < end;) await new Promise((r) => setTimeout(r, 20)); };
  watch(true); watch(true);
  await until(() => got.length);
  assert.deepEqual(got, [{ t: 'cursor', display: 2, x: 0.5, y: 0.25 }]);
  watch(false);
  await until(() => ran().includes('thoát'));
  assert.deepEqual(ran(), ['bắt đầu cursor', 'thoát']);
  cursorTool(join(tmp(), 'khong-co'), () => {})(true); // thiếu công cụ thì máy chủ vẫn chạy
  await new Promise((r) => setTimeout(r, 50));
});

test('đưa chuột tới một chỗ mà không bấm: luôn tới nơi kể cả khi lần trước cũng ở đó, đang kéo thả thì kéo theo', async () => {
  const post = (events) => call('/api/input', { method: 'POST', body: { events }, headers: { cookie, ...origin() } });
  const point = { t: 'point', display: 2, x: 0.5, y: 0.5 };
  sent.length = 0;
  assert.equal((await post([point])).status, 204);
  const [near, there] = sent.filter((m) => m.t !== 'watch');
  assert.deepEqual(there, { t: 'scroll', display: 2, x: 0.5, y: 0.5, dx: 0, dy: 0 });
  assert.deepEqual([near.t, near.display, near.dx, near.dy], ['scroll', 2, 0, 0]);
  assert.ok(Math.abs(near.x - 0.5) * 1280 > 2); // phần Mac bỏ qua khi chỗ mới cách chỗ trước không quá 2 điểm
  sent.length = 0;
  await post([{ t: 'grab' }, point, { t: 'up' }]);
  assert.deepEqual(sent.filter((m) => m.t !== 'watch'), [{ t: 'grab' }, { t: 'drag', display: 2, x: 0.5, y: 0.5 }, { t: 'up' }]);
  assert.equal((await post([{ ...point, x: 2 }])).status, 400);
});

test('đổi mật khẩu trên điện thoại: phải biết mật khẩu cũ, và các điện thoại khác bị đăng xuất', async () => {
  const change = (old, next, as = cookie) => call('/api/password', { method: 'POST', body: { old, new: next }, headers: { cookie: as, ...origin() } });
  const other = `__Host-dkm=${auth.welcome('máy khác')}`;
  const inside = async (as) => (await call('/api/status', { headers: { cookie: as } })).status;
  assert.equal((await change('a', 'Sir Alex 1999')).json.ok, false); // chưa đặt lần nào
  await savePassword(dataDir, 'OldTrafford 1910');
  assert.equal((await change('sai roi nhe', 'Sir Alex 1999')).json.ok, false);
  assert.equal((await change('OldTrafford 1910', '12345678')).json.ok, false);
  assert.equal(await inside(other), 200);
  assert.equal((await change('OldTrafford 1910', 'Sir Alex 1999')).json.ok, true);
  assert.deepEqual([await inside(cookie), await inside(other)], [200, 401]);
  assert.equal((await change('OldTrafford 1910', 'Class of 92 x', '__Host-dkm=sai')).status, 401);
  assert.equal((await new PasswordGate(dataDir).check('Sir Alex 1999')).ok, true);
  clearPassword(dataDir);
});

/** Một máy riêng có đồng hồ chỉnh được, để thử việc hỏi lại mật khẩu. Mỗi `page` là một lần mở trang. */
async function guarded(run) {
  const clock = { now: Date.now() };
  const dir = tmp();
  const guard = new Auth(dir, () => clock.now);
  const mine = createApp({ auth: guard, password: new PasswordGate(dir), typing: { touch() {}, end() {} }, send() {}, machineStats, publicDir: join(import.meta.dirname, '../public') });
  const back = server.listeners('request')[0];
  server.removeAllListeners('request').on('request', mine.listener);
  try {
    mine.onMac(STATUS);
    const phone = `__Host-dkm=${guard.addDevice('iPhone')}`;
    const head = (page, as) => ({ cookie: as, ...(page && { 'x-page': page }) });
    const get = async (path, page = 'mot', as = phone) => (await call(path, { headers: head(page, as) })).status;
    const post = (path, body, page = 'mot', as = phone) => call(path, { method: 'POST', body, headers: { ...head(page, as), ...origin() } });
    await run({ dir, guard, mine, phone, get, post, clock, head, later: (min) => { clock.now += min * 60_000; } });
  } finally { mine.close(); server.removeAllListeners('request').on('request', back); }
}

test('mở trang là phải nhập mật khẩu, kể cả điện thoại đã đăng nhập từ trước', () => guarded(async ({ dir, guard, phone, get, post, head }) => {
  await savePassword(dir, 'OldTrafford 1910');
  assert.deepEqual([await get('/api/status'), await get('/api/frame?display=1'), await get('/api/files'), await get('/api/chats'),
    (await post('/api/command', { text: 'tắt máy' })).status, (await post('/api/input', { events: [{ t: 'unlock', s: 'x' }] })).status,
    (await post('/api/devices', { ask: false })).status], [401, 401, 401, 401, 401, 401, 401]);
  assert.deepEqual((await call('/api/login', { headers: head('mot', phone) })).json, { password: true, locked: true });
  assert.deepEqual((await call('/api/login')).json, { password: true }); // người lạ không biết gì thêm

  assert.equal((await post('/api/pair', { password: 'sai roi nhe' })).status, 403);
  assert.equal(await get('/api/status'), 401);
  const again = await post('/api/pair', { password: 'OldTrafford 1910' });
  assert.equal(again.status, 200);
  assert.equal(again.headers['set-cookie'][0].split(';')[0], phone);
  assert.equal(await get('/api/status'), 200);
  assert.equal(guard.deviceCount, 1); // không sinh thêm một điện thoại nữa

  assert.equal(await get('/api/status', 'hai'), 401); // mở link lần nữa thì hỏi lại ngay, không chờ 5 phút
  assert.equal(await get('/api/status', ''), 401);    // không nói mình là trang nào cũng vậy
  assert.equal(await get('/api/status'), 200);        // trang đang mở không bị ảnh hưởng
}));

test('máy vừa khóa thì trang đang mở cũng phải nhập lại, nhập xong dùng tiếp dù máy còn khóa', () => guarded(async ({ dir, mine, get, post }) => {
  await savePassword(dir, 'OldTrafford 1910');
  await post('/api/pair', { password: 'OldTrafford 1910' });
  assert.equal(await get('/api/status'), 200);
  mine.onMac({ ...STATUS, locked: true });
  assert.deepEqual([await get('/api/status'), (await post('/api/command', { text: 'tắt máy' })).status], [401, 401]);
  await post('/api/pair', { password: 'OldTrafford 1910' });
  mine.onMac({ ...STATUS, locked: true }); // máy báo đều đặn là vẫn khóa, không phải khóa lần nữa
  assert.equal(await get('/api/status'), 200);
  mine.onMac(STATUS);
  assert.equal(await get('/api/status'), 200); // mở khóa xong thì không hỏi thêm
  mine.onMac({ ...STATUS, locked: true });
  assert.equal(await get('/api/status'), 401);
}));

test('rời trang quá 5 phút thì hỏi lại, tắt được cho từng điện thoại, quên mật khẩu thì dùng mã', () => guarded(async ({ dir, guard, mine, phone, get, post, clock, head, later }) => {
  await savePassword(dir, 'OldTrafford 1910');
  const other = `__Host-dkm=${guard.addDevice('iPad')}`;
  await post('/api/pair', { password: 'OldTrafford 1910' });
  later(4);
  assert.equal(await get('/api/status'), 200);
  later(4);
  assert.equal(await get('/api/status'), 200); // đang dùng liên tục thì không hỏi
  later(6);
  assert.equal(await get('/api/status'), 401);

  const { code } = guard.startPairing();
  assert.equal((await post('/api/pair', { code: code === '00000000' ? '11111111' : '00000000' })).status, 403);
  assert.equal(await get('/api/status'), 401);
  assert.equal((await post('/api/pair', { code })).status, 200);
  assert.equal((await call('/api/status', { headers: head('mot', phone) })).json.ask, true);

  assert.equal((await post('/api/devices', { ask: false })).json.ok, true);
  later(600);
  mine.onMac({ ...STATUS, locked: true });
  assert.deepEqual([await get('/api/status'), await get('/api/status', 'hai')], [200, 200]);
  assert.equal(await get('/api/status', 'mot', other), 401); // chỉ chiếc đã tắt mới thôi hỏi
  const restarted = new Auth(dir, () => clock.now); // mở lại ứng dụng vẫn nhớ chiếc nào đã tắt
  assert.deepEqual([phone, other, 'x=sai'].map((c) => restarted.enter(c.split('=')[1], 'mot')), ['ok', 'locked', null]);
  assert.equal((await post('/api/devices', { ask: true })).json.ok, true);
  assert.deepEqual([await get('/api/status'), await get('/api/status', 'hai')], [200, 401]); // bật lại thì trang đang dùng không bị đuổi ra
}));

test('máy chưa đặt mật khẩu thì không hỏi, để khỏi tự nhốt mình ở ngoài', () => guarded(async ({ mine, phone, get, post, head }) => {
  mine.onMac({ ...STATUS, locked: true });
  assert.equal(await get('/api/status'), 200);
  assert.equal((await call('/api/status', { headers: head('mot', phone) })).json.ask, false);
  assert.deepEqual((await call('/api/login', { headers: head('mot', phone) })).json, { password: false });
  assert.equal((await post('/api/devices', { ask: true })).json.ok, false);
}));

test('danh sách điện thoại: gỡ được chiếc khác, chiếc bị gỡ ra ngay và thôi nhận thông báo, không tự gỡ mình', async () => {
  const dir = tmp();
  const guard = new Auth(dir);
  const push = new Push(dir, { allow: () => true });
  const mine = createApp({ auth: guard, password: new PasswordGate(dir), push, typing: { touch() {}, end() {} }, send() {}, machineStats, publicDir: join(import.meta.dirname, '../public') });
  const back = server.listeners('request')[0];
  server.removeAllListeners('request').on('request', mine.listener);
  try {
    mine.onMac(STATUS);
    const phone = `__Host-dkm=${guard.addDevice('iPhone')}`, other = `__Host-dkm=${guard.addDevice('iPad')}`;
    const post = (path, body, as = phone) => call(path, { method: 'POST', body, headers: { cookie: as, ...origin() } });
    const sub = (n) => ({ endpoint: `https://may.example/${n}`, keys: { p256dh: Buffer.alloc(65, 4).toString('base64url'), auth: Buffer.alloc(16, 1).toString('base64url') } });
    assert.equal((await post('/api/push', { sub: sub(1) })).status, 200);
    assert.equal((await post('/api/push', { sub: sub(2) }, other)).status, 200);
    assert.equal(push.count, 2);

    const { list } = (await call('/api/devices', { headers: { cookie: phone } })).json;
    assert.deepEqual(list.map((d) => [d.name, d.me]), [['iPhone', true], ['iPad', false]]);
    assert.ok(Date.now() - Date.parse(list[0].seen) < 60_000);
    assert.ok(!JSON.stringify(list).includes(JSON.parse(readFileSync(join(dir, 'devices.json'), 'utf8'))[1].hash)); // không đưa bản băm ra ngoài

    assert.equal((await post('/api/devices', { remove: list[0].id })).status, 400);
    assert.equal((await post('/api/devices', { remove: 'khong co' })).status, 400);
    assert.equal((await post('/api/devices', { remove: list[1].id })).json.list.length, 1);
    assert.equal((await call('/api/status', { headers: { cookie: other } })).status, 401);
    assert.equal((await call('/api/status', { headers: { cookie: phone } })).status, 200);
    assert.equal(push.count, 1);
    assert.equal(new Auth(dir).deviceCount, 1);
  } finally { mine.close(); server.removeAllListeners('request').on('request', back); }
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

/** Máy riêng để thử tự khóa lại: rời trang 200 ms là coi như đã đi. */
async function relocking(run, commands = { working: false }) {
  const guard = new Auth(tmp()), got = [];
  const mine = createApp({ auth: guard, commands, password: new PasswordGate(tmp()), typing: { touch() {}, end() {} }, send: (m) => got.push(m), machineStats, publicDir: '.', idleMs: 40, relockMs: 200 });
  const back = server.listeners('request')[0];
  server.removeAllListeners('request').on('request', mine.listener);
  const headers = { cookie: `__Host-dkm=${guard.addDevice('iPhone')}`, ...origin() };
  const post = (e) => call('/api/input', { method: 'POST', body: { events: [e] }, headers });
  try {
    await run({ mine, commands, post, look: () => call('/api/status', { headers }), locks: () => got.filter((m) => m.t === 'lock').length, rest: (ms) => new Promise((r) => setTimeout(r, ms)) });
  } finally { mine.close(); server.removeAllListeners('request').on('request', back); }
}
const LOCKED = { ...STATUS, locked: true };

test('mở khóa từ điện thoại thì rời đi là máy tự khóa lại, còn đang xem thì không', () => relocking(async ({ mine, post, look, locks, rest }) => {
  mine.onMac(LOCKED);
  assert.equal((await post({ t: 'unlock', s: 'mk' })).status, 204);
  mine.onMac(STATUS);
  for (let i = 0; i < 6; i++) { await look(); await rest(60); }
  assert.equal(locks(), 0);
  await rest(400);
  assert.equal(locks(), 1); // chưa thấy máy báo đã khóa thì chờ, không gửi dồn dập
  mine.onMac(LOCKED);
  mine.onMac(STATUS); // sau đó có người mở khóa tại bàn
  await rest(400);
  assert.equal(locks(), 1);
}));

test('mở khóa tại bàn thì không tự khóa, kể cả khi điện thoại có ghé xem rồi đi', () => relocking(async ({ mine, look, locks, rest }) => {
  mine.onMac(LOCKED);
  await look();
  mine.onMac(STATUS);
  await rest(450);
  assert.equal(locks(), 0);
}));

test('Ra lệnh đang làm dở thì chờ xong mới tự khóa', () => relocking(async ({ mine, commands, post, locks, rest }) => {
  mine.onMac(LOCKED);
  await post({ t: 'unlock', s: 'mk' });
  mine.onMac(STATUS);
  await rest(400);
  assert.equal(locks(), 0);
  commands.working = false;
  await rest(100);
  assert.equal(locks(), 1);
}, { working: true }));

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
  const tap = { t: 'tap', ...at, button: 'left', count: 1 };
  assert.deepEqual(cleanEvents([{ ...tap, mods: ['ctrl', 'ctrl', 'shift'] }]), [{ ...tap, mods: ['ctrl', 'shift'] }]);
  assert.deepEqual(cleanEvents([{ ...tap, mods: [] }, { t: 'grab' }]), [tap, { t: 'grab' }]);
  assert.deepEqual(cleanEvents([{ t: 'grab', mods: ['alt'] }, { t: 'carry', display: 2 }]), [{ t: 'grab', mods: ['alt'] }, { t: 'carry', display: 2 }]);
  assert.ok(cleanEvents(['b', '7', 'f12', 'home', 'end', 'forwarddelete'].map((key) => ({ t: 'key', key, mods: [] }))));
  for (const bad of [{ ...tap, mods: ['fn'] }, { ...tap, mods: 'ctrl' }, { t: 'grab', mods: [1] }, { t: 'carry' }, { t: 'carry', display: -1 }, { t: 'key', key: 'f13', mods: [] },
    { t: 'unlock', s: '' }, { t: 'unlock', s: 'a\nb' }, { t: 'unlock', s: 'a'.repeat(201) }]) assert.equal(cleanEvents([bad]), null, JSON.stringify(bad));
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

test('biết lần cuối có người chạm vào máy, không tính lúc điều khiển từ điện thoại', async () => {
  const dir = tmp();
  const mine = createApp({ auth: new Auth(dir), password: new PasswordGate(dir), typing: { touch() {}, end() {} }, send() {}, machineStats, publicDir: join(import.meta.dirname, '../public') });
  const ago = () => Math.round((Date.now() - mine.touchedAt()) / 1000);
  try {
    assert.equal(mine.touchedAt(), 0); // máy chưa báo gì
    mine.onMac({ ...STATUS, idle: 30 });
    assert.equal(ago(), 30);
    mine.onMac({ ...STATUS, idle: 3, locked: true });
    assert.equal(mine.touchedAt(), 0); // máy đang khóa thì không có ai ngồi
    mine.onMac({ ...STATUS, idle: 0, displays: [] });
    assert.equal(mine.touchedAt(), 0); // phần đọc máy chưa chạy, số 0 này không có nghĩa
  } finally { mine.close(); }
  assert.equal((await call('/api/status', { headers: { cookie } })).status, 200); // điện thoại vừa dùng
  app.onMac({ ...STATUS, idle: 1 });
  assert.equal(app.touchedAt(), 0);
  app.onMac(STATUS);
});
