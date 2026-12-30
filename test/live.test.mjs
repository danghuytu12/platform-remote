// Hình dạng video và thao tác gửi song song: điều tiết theo mạng, đúng thứ tự, và không cho người lạ xem.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { createServer, request } from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { createLead } from '../public/lead.js';
import { askWide, createAcks, createRuns, cutter } from '../public/live.js';
import { createApp } from '../server/app.mjs';
import { Auth } from '../server/auth.mjs';
import { machineStats } from '../server/machine.mjs';
import { Order } from '../server/order.mjs';
import { PasswordGate, savePassword } from '../server/password.mjs';
import { Certs } from '../server/tls.mjs';
import { Flow, Videos } from '../server/video.mjs';

const STATUS = { t: 'status', front: { name: 'Firefox', title: 'Tin', pid: 9 }, apps: [], idle: 0, locked: false, video: true,
  displays: [{ id: 1, name: 'A', w: 1920, h: 1080 }, { id: 2, name: 'B', w: 1024, h: 768 }], perms: { screen: true, control: true } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (ok, ms = 2000) => { for (const end = Date.now() + ms; !ok();) { if (Date.now() > end) assert.fail(`chờ mãi không thấy: ${ok}`); await sleep(5); } };

let auth, app, server, port, ca, sent = [];
const origin = () => ({ origin: `https://127.0.0.1:${port}` });
const phones = {};

/** Gọi máy chủ. Câu trả lời dài thì đọc dần qua .pieces, .ended. */
function open(path, { method = 'GET', body, headers = {}, port: at = port, ca: trust = ca } = {}) {
  return new Promise((ok, no) => {
    const req = request({ host: '127.0.0.1', port: at, path, method, ca: trust, headers }, (res) => {
      const got = { status: res.statusCode, headers: res.headers, pieces: [], ended: false, leave: () => req.destroy() };
      const cut = cutter((type, b) => got.pieces.push({ type, body: Buffer.from(b) }));
      const raw = [];
      const long = res.headers['x-video'] !== undefined;
      res.on('data', (c) => (long ? cut(new Uint8Array(c)) : raw.push(c)));
      res.on('error', () => {});
      res.on('close', () => { got.ended = true; if (!long) { try { got.json = JSON.parse(Buffer.concat(raw)); } catch { /* không phải JSON */ } ok(got); } });
      if (long) ok(got);
    });
    req.on('error', (err) => { if (err.code !== 'ECONNRESET') no(err); });
    req.end(body && JSON.stringify(body));
  });
}
const as = (who) => ({ ...origin(), cookie: phones[who], 'x-page': who });
const watch = (who, query = 'display=1') => open(`/api/video?${query}`, { headers: as(who) });
const idOf = (v) => Number(v.headers['x-video']);
const orders = (id) => sent.filter((m) => m.t === 'video' && m.id === id);
const frames = (v) => v.pieces.filter((p) => p.type === 1).map((p) => ({ seq: p.body.readUInt32BE(0), key: p.body[4], data: p.body.subarray(5).toString() }));
const ack = (who, id, seq) => open('/api/ack', { method: 'POST', body: { ack: [id, seq, 0] }, headers: as(who) });
const act = (who, body) => open('/api/input', { method: 'POST', body, headers: as(who) });

before(async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dkm-'));
  auth = new Auth(dir);
  const certs = new Certs(dir, 'may-thu.local');
  ca = readFileSync(certs.caPath);
  app = createApp({ auth, password: new PasswordGate(dir), typing: { touch() {}, end() {} }, send: (m) => sent.push(m), machineStats, publicDir: join(import.meta.dirname, '../public'), idleMs: 600, gapMs: 120, dragMs: 5000 });
  server = createServer(certs.current(), app.listener);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  port = server.address().port;
  app.onMac(STATUS);
  for (const who of ['an', 'binh']) phones[who] = `__Host-dkm=${auth.welcome(who, undefined, who)}`;
});
after(() => { app.close(); server.close(); server.closeAllConnections(); });

// --- Điều tiết theo mạng ---

/** Chạy thử một đường truyền: tốc độ bit/giây, độ trễ đi về. Khung to theo mức nén đang đặt. */
function drive(flow, clock, { bps, rtt, ms, size = (f) => f.rate / 60 / 8 }) {
  const road = [];
  const trips = [];
  let free = clock.t, sentN = 0;
  for (const end = clock.t + ms; clock.t < end; clock.t++) {
    while (road.length && road[0].back <= clock.t) { const f = road.shift(); trips.push(clock.t - f.at); flow.got(f.seq); }
    if (clock.t % 16 === 0 && flow.room) {
      const bytes = Math.max(800, size(flow));
      free = Math.max(free, clock.t) + bytes * 8000 / bps;
      road.push({ seq: flow.sent(bytes), at: clock.t, back: free + rtt });
      sentN++;
    }
  }
  trips.sort((a, b) => a - b);
  return { fps: sentN * 1000 / ms, usual: trips[trips.length >> 1], slow: trips[Math.floor(trips.length * 0.95)] };
}

test('mạng thông: gửi đủ khung và nâng dần độ nét', () => {
  const clock = { t: 1000 }, flow = new Flow('auto', () => clock.t);
  const r = drive(flow, clock, { bps: 100e6, rtt: 20, ms: 5000 });
  assert.ok(r.fps > 55, `${r.fps} khung/giây`);
  assert.equal(flow.rate, 12_000_000);
});

test('mạng yếu: hạ độ nét chứ không để hình xếp hàng, trễ không tăng dần', () => {
  // Cứ giữ 4 Mbit/giây như lúc mở mà đẩy lên đường 3 Mbit/giây thì 30 giây sau trễ khoảng 10 giây.
  for (const [bps, rtt] of [[5e6, 100], [3e6, 100], [1.5e6, 150]]) {
    const clock = { t: 1000 }, flow = new Flow('auto', () => clock.t);
    drive(flow, clock, { bps, rtt, ms: 3000 });
    const [early, later] = [drive(flow, clock, { bps, rtt, ms: 10_000 }), drive(flow, clock, { bps, rtt, ms: 30_000 })];
    const about = `${bps / 1e6} Mbit/giây: ${JSON.stringify([early, later])}`;
    assert.ok(later.fps > 45, about);
    assert.ok(later.usual < rtt + 60, about);
    assert.ok(later.slow < rtt * 1.3 + 150 && later.slow < early.slow + 60, about);
  }
});

test('đổi sang đường truyền xa hơn: đo lại độ trễ gốc rồi chạy tiếp bình thường', () => {
  const clock = { t: 1000 }, flow = new Flow('auto', () => clock.t);
  drive(flow, clock, { bps: 50e6, rtt: 5, ms: 5000 });
  drive(flow, clock, { bps: 50e6, rtt: 200, ms: 15_000 });
  assert.ok(drive(flow, clock, { bps: 50e6, rtt: 200, ms: 5000 }).fps > 50);
});

test('mạng vẫn thông, chỉ xa hơn trước một chút: không bị kẹt ở mức mờ nhất', () => {
  for (const rtt of [25, 35, 54]) {
    const clock = { t: 1000 }, flow = new Flow('auto', () => clock.t);
    drive(flow, clock, { bps: 50e6, rtt: 5, ms: 5000 });
    drive(flow, clock, { bps: 50e6, rtt, ms: 15_000 });
    assert.equal(flow.rate, 12_000_000, `trễ ${rtt} ms`);
  }
});

test('gõ chữ hay để yên mà lác đác vài khung tới chậm: độ nét giữ nguyên', () => {
  const clock = { t: 1000 }, flow = new Flow('auto', () => clock.t);
  drive(flow, clock, { bps: 50e6, rtt: 10, ms: 5000 });
  for (let i = 0; i < 40; i++) { const seq = flow.sent(3000); clock.t += 45; flow.got(seq); clock.t += 205; }
  assert.equal(flow.rate, 12_000_000);
});

// --- Luồng video ---

test('lỡ mất một lần báo nhận trong lúc chuột đang chạy: vẫn có nhịp báo còn sống để điện thoại báo lại', () => {
  let now = 0, over = false;
  const types = [], res = { writeHead() {}, flushHeaders() {}, on() {}, write: (b) => types.push(b[0]), end: () => { over = true; }, destroy() {} };
  const videos = new Videos({ send() {}, now: () => now, everyMs: 1e6 });
  videos.open(res, { display: 1, mode: 'auto', owner: 'an', allowed: () => true });
  videos.frame(Number(videos.size), true, Buffer.from('x'));
  for (; now < 5000; now += 100) { videos.cursor(() => '0.5 0.5'); if (now % 1000 === 0) videos.tick(); }
  assert.ok(types.includes(3));
  assert.equal(over, false);
  for (; now < 20_000; now += 1000) videos.tick(); // im hẳn thì mới coi là đã đi
  assert.equal(over, true);
  videos.close();
});

test('trang đang bị hỏi lại mật khẩu: không mở được luồng, không báo nhận được', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dkm-'));
  await savePassword(dir, 'mat-khau-1');
  const own = new Auth(dir), out = [];
  const guarded = createApp({ auth: own, password: new PasswordGate(dir), typing: { touch() {}, end() {} }, send: (m) => out.push(m), machineStats, publicDir: join(import.meta.dirname, '../public') });
  const door = createServer(new Certs(dir, 'may-thu.local').current(), guarded.listener);
  await new Promise((r) => door.listen(0, '127.0.0.1', r));
  const to = { port: door.address().port, ca: readFileSync(new Certs(dir, 'may-thu.local').caPath) };
  guarded.onMac(STATUS);
  const cookie = `__Host-dkm=${own.welcome('an', undefined, 'an')}`;
  const ask = (path, page, body) => open(path, { ...to, method: body ? 'POST' : 'GET', body, headers: { origin: `https://127.0.0.1:${to.port}`, cookie, 'x-page': page } });
  try {
    assert.equal((await ask('/api/video?display=1', 'trang-khac')).status, 401);
    assert.equal((await ask('/api/ack', 'trang-khac', { ack: [1, 1, 0] })).status, 401);
    const v = await ask('/api/video?display=1', 'an');
    assert.equal(v.status, 200);
    own.lockAll();
    guarded.onVideo(idOf(v), true, Buffer.from('bi mat'));
    await until(() => v.ended);
    assert.deepEqual(frames(v), []);
  } finally { guarded.close(); door.close(); door.closeAllConnections(); }
});

test('chưa đăng nhập, máy khóa, màn lạ, máy không làm được video: không mở luồng nào', async () => {
  sent = [];
  assert.equal((await open('/api/video?display=1')).status, 401);
  assert.equal((await open('/api/video?display=1', { headers: { ...as('an'), cookie: '__Host-dkm=sai' } })).status, 401);
  assert.equal((await watch('an', 'display=9')).status, 404);
  assert.equal((await watch('an', 'display=1&mode=la')).status, 400);
  app.onMac({ ...STATUS, video: undefined });
  assert.equal((await watch('an')).status, 404);
  app.onMac({ ...STATUS, perms: { screen: false, control: true } });
  assert.equal((await watch('an')).status, 409);
  app.onMac(STATUS);
  assert.deepEqual(sent.filter((m) => m.t === 'video'), []);
});

test('xem: nhận đúng khung theo thứ tự, chỉ xin nén thêm khi điện thoại báo đã nhận, đóng trang thì ngừng nén', async () => {
  const v = await watch('an', 'display=2&mode=light');
  const id = idOf(v);
  assert.deepEqual(orders(id)[0], { t: 'video', id, display: 2, mode: 'light' });
  assert.equal(orders(id).at(-1).upto, 1);
  app.onVideo(id, true, Buffer.from('mot'));
  await until(() => frames(v).length === 1);
  assert.deepEqual(frames(v)[0], { seq: 1, key: 1, data: 'mot' });
  assert.equal(orders(id).at(-1).upto, 1); // chưa báo nhận thì chưa xin thêm
  await ack('an', id, 1);
  assert.equal(orders(id).at(-1).upto, 2);
  app.onVideo(id, false, Buffer.from('hai'));
  app.onMac({ t: 'cursor', display: 2, x: 0.25, y: 0.5 });
  app.onMac({ t: 'cursor', display: 1, x: 0.25, y: 0.5 });
  await until(() => v.pieces.filter((p) => p.type === 2).length >= 2);
  assert.deepEqual(v.pieces.filter((p) => p.type === 2).map((p) => p.body.toString()).slice(-2), ['0.2500 0.5000', 'away']);
  v.leave();
  await until(() => orders(id).at(-1).off);
});

test('báo nhận đi nhờ gói thao tác, và chỉ có tác dụng với đúng trang đang xem', async () => {
  const v = await watch('an');
  const id = idOf(v);
  app.onVideo(id, true, Buffer.from('x'));
  await ack('binh', id, 1);
  assert.equal(orders(id).at(-1).upto, 1);
  assert.equal((await act('an', { events: [{ t: 'move', dx: 1, dy: 1 }], ack: [id, 1, 0] })).status, 204);
  assert.equal(orders(id).at(-1).upto, 2);
  for (const bad of [null, 'x', [id], [id, -1, 0], [id, 'a', 0], [9999, 1, 0]]) assert.equal((await open('/api/ack', { method: 'POST', body: { ack: bad }, headers: as('an') })).status, 204);
  v.leave();
});

test('hai điện thoại cùng xem: chiếc chậm không giữ chiếc nhanh', async () => {
  const [a, b] = [await watch('an'), await watch('binh')];
  for (let n = 1; n <= 6; n++) {
    app.onVideo(idOf(a), n === 1, Buffer.from(`a${n}`));
    await ack('an', idOf(a), n);
  }
  app.onVideo(idOf(b), true, Buffer.from('b1'));
  await until(() => frames(a).length === 6 && frames(b).length === 1);
  assert.ok(orders(idOf(a)).at(-1).upto >= 7);
  assert.equal(orders(idOf(b)).at(-1).upto, 1);
  a.leave(); b.leave();
});

test('máy vừa khóa: luồng đóng ngay, khung tới sau đó không lọt ra', async () => {
  const v = await watch('an');
  app.onVideo(idOf(v), true, Buffer.from('truoc'));
  await until(() => frames(v).length === 1);
  app.onMac({ ...STATUS, locked: true });
  app.onVideo(idOf(v), false, Buffer.from('sau'));
  await until(() => v.ended);
  assert.deepEqual(frames(v).map((f) => f.data), ['truoc']);
  assert.equal(orders(idOf(v)).at(-1).off, true);
  assert.equal((await watch('an')).status, 409);
  app.onMac(STATUS);
  for (const who of ['an', 'binh']) auth.welcome(who, phones[who].split('=')[1], who);
});

test('điện thoại bị gỡ lúc đang xem: khung kế tiếp không được gửi', async () => {
  phones.cu = `__Host-dkm=${auth.welcome('cu', undefined, 'cu')}`;
  const v = await watch('cu');
  app.onVideo(idOf(v), true, Buffer.from('truoc'));
  await until(() => frames(v).length === 1);
  assert.ok(auth.remove(auth.idOf(phones.cu.split('=')[1]), phones.an.split('=')[1]));
  app.onVideo(idOf(v), false, Buffer.from('sau'));
  await until(() => v.ended);
  assert.deepEqual(frames(v).map((f) => f.data), ['truoc']);
});

test('máy không quay được nữa thì đóng luồng để điện thoại hỏi lại', async () => {
  const v = await watch('an');
  app.onMac({ t: 'video-end', id: idOf(v) });
  await until(() => v.ended);
});

// --- Thứ tự thao tác ---

test('gói tới lộn thứ tự vẫn được làm đúng thứ tự', async () => {
  sent = [];
  const pack = (n, x) => act('an', { run: 1, n, events: [{ t: 'drag', display: 1, x, y: 0.5 }] });
  const late = [pack(3, 0.3), pack(2, 0.2)];
  await sleep(30);
  assert.deepEqual(sent.filter((m) => m.t === 'drag'), []);
  assert.deepEqual((await Promise.all([...late, pack(1, 0.1)])).map((r) => r.status), [204, 204, 204]);
  assert.deepEqual(sent.filter((m) => m.t === 'drag').map((m) => m.x), [0.1, 0.2, 0.3]);
});

test('mất một gói: bỏ hết phần sau của lượt đó, nhả chuột đang giữ, lượt mới chạy bình thường', async () => {
  sent = [];
  assert.equal((await act('an', { run: 2, n: 1, events: [{ t: 'down', display: 1, x: 0.1, y: 0.1 }] })).status, 204);
  const lost = await act('an', { run: 2, n: 3, events: [{ t: 'tap', display: 1, x: 0.9, y: 0.9, button: 'left', count: 1 }] });
  assert.deepEqual([lost.status, lost.json], [409, { error: 'gap' }]);
  assert.deepEqual(sent.filter((m) => m.t !== 'watch').map((m) => m.t), ['down', 'up']);
  assert.equal((await act('an', { run: 2, n: 2, events: [{ t: 'up' }] })).status, 409); // tới muộn thì thôi
  assert.equal((await act('an', { run: 3, n: 1, events: [{ t: 'move', dx: 1, dy: 1 }] })).status, 204);
  assert.equal((await act('an', { run: 2, n: 4, events: [{ t: 'up' }] })).status, 409);
});

test('hai điện thoại đánh số riêng, trang bản cũ không đánh số vẫn dùng được, số lạ thì từ chối', async () => {
  const move = [{ t: 'move', dx: 1, dy: 1 }];
  assert.equal((await act('binh', { run: 1, n: 1, events: move })).status, 204);
  assert.equal((await act('binh', { events: move })).status, 204);
  for (const [run, n] of [[1, 0], [0, 1], ['1', 1], [1, null], [1.5, 1]]) assert.equal((await act('binh', { run, n, events: move })).status, 400);
});

test('một điện thoại mất gói thì không làm điện thoại khác nhả chuột đang kéo', async () => {
  sent = [];
  assert.equal((await act('an', { run: 900, n: 1, events: [{ t: 'down', display: 1, x: 0.1, y: 0.1 }] })).status, 204);
  assert.equal((await act('binh', { run: 900, n: 2, events: [{ t: 'move', dx: 1, dy: 1 }] })).status, 409);
  assert.deepEqual(sent.filter((m) => m.t === 'up'), []);
  assert.equal((await act('an', { run: 900, n: 3, events: [{ t: 'drag', display: 1, x: 0.2, y: 0.1 }] })).status, 409); // chính nó mất gói thì nhả
  assert.equal(sent.filter((m) => m.t === 'up').length, 1);
});

test('để yên lâu tới mức máy quên trang này, hay máy vừa khởi động lại: gói đầu tiên vẫn được nhận', async () => {
  let now = 0;
  const runs = createRuns(), did = [];
  let order = new Order({ waitMs: 20, now: () => now });
  const send = (alone) => { const { run, n } = runs.next(alone); return order.take('an', run, n, () => did.push(`${run}.${n}`)); };
  assert.deepEqual(await Promise.all([send(true), send(false), send(false)]), [true, true, true]);
  now += 11 * 60_000;
  assert.equal(await send(true), true);
  order = new Order({ waitMs: 20, now: () => now });
  assert.equal(await send(true), true);
  assert.equal(did.length, 5);
});

test('dồn quá nhiều gói mà thiếu gói đầu thì bỏ, không giữ mãi trong bộ nhớ', async () => {
  let gaps = 0;
  const order = new Order({ waitMs: 60_000, onGap: () => gaps++ });
  const did = await Promise.all(Array.from({ length: 17 }, (_, i) => order.take('a', 1, i + 2, () => assert.fail('chưa tới lượt'))));
  assert.ok(did.every((ok) => ok === false));
  assert.equal(gaps, 1);
});

// --- Phần trên điện thoại ---

test('cắt luồng: mẩu bị xé nhỏ hay dính liền đều ra đúng', () => {
  const piece = (type, text) => { const b = Buffer.alloc(5 + text.length); b[0] = type; b.writeUInt32BE(text.length, 1); b.write(text, 5); return b; };
  const all = Buffer.concat([piece(1, 'xin chao'), piece(3, ''), piece(2, 'ab')]);
  for (const step of [1, 3, 7, all.length]) {
    const got = [];
    const cut = cutter((type, body) => got.push([type, Buffer.from(body).toString()]));
    for (let i = 0; i < all.length; i += step) cut(new Uint8Array(all.subarray(i, i + step)));
    assert.deepEqual(got, [[1, 'xin chao'], [3, ''], [2, 'ab']], `bước ${step}`);
  }
});

test('báo nhận: nhiều nhất hai gói cùng lúc, gói sau gộp mọi khung đã tới, luồng cũ bị bỏ qua', async () => {
  const out = [], free = [];
  const acks = createAcks((ack) => { out.push(ack.slice(0, 2)); return new Promise((r) => free.push(r)); });
  acks.start(7);
  for (let n = 1; n <= 5; n++) acks.got(7, n);
  assert.deepEqual(out, [[7, 1], [7, 2]]);
  free[0]();
  await sleep(1);
  assert.deepEqual(out.at(-1), [7, 5]);
  acks.got(7, 6);
  assert.deepEqual(acks.take().slice(0, 2), [7, 6]); // đi nhờ gói thao tác thì khỏi gửi riêng
  assert.equal(acks.take(), undefined);
  acks.start(8);
  acks.got(7, 9);
  assert.equal(acks.take(), undefined);
});

test('hai gói báo nhận kẹt ở kết nối đã chết thì luồng mới vẫn báo nhận được ngay', async () => {
  const out = [], free = [];
  const acks = createAcks((ack) => { out.push(ack.slice(0, 2)); return new Promise((_, no) => free.push(no)); });
  acks.start(1);
  acks.got(1, 1);
  acks.got(1, 2);
  acks.start(2);
  acks.got(2, 1);
  assert.deepEqual(out.at(-1), [2, 1]);
  free[0](new Error('hết giờ')); // gói cũ báo hỏng muộn thì không được tính nhầm sang luồng mới
  free[1](new Error('hết giờ'));
  await sleep(1);
  acks.got(2, 2);
  acks.got(2, 3);
  assert.deepEqual(out.slice(2), [[2, 1], [2, 2]]);
});

/** Các lượt hỏi giả: dead lượt đầu rơi vào kết nối chết nên im mãi, lượt sau trả lời ngay. */
function pool(dead) {
  const seen = { asked: 0, dropped: 0 };
  return { seen, ask: (signal) => new Promise((ok, no) => {
    const n = ++seen.asked;
    signal.addEventListener('abort', () => { seen.dropped++; no(signal.reason); });
    if (n > dead) ok(n);
  }) };
}

test('hỏi nhiều đường cùng lúc: đường sống trả lời thì lấy, và bỏ hết các đường chết', async () => {
  const { seen, ask } = pool(3);
  assert.equal(await askWide(ask, { wide: 5, gaps: [] }), 4);
  assert.deepEqual(seen, { asked: 5, dropped: 4 });
});

test('mọi đường đang có đều chết thì hỏi thêm, bỏ đường cũ nhất để luôn còn chỗ mở đường mới', async () => {
  const { seen, ask } = pool(6);
  assert.equal(await askWide(ask, { wide: 5, gaps: [10, 10, 10] }), 7);
  assert.deepEqual(seen, { asked: 7, dropped: 6 });
});

test('đường thông thì chỉ hỏi một lượt, mất mạng thì báo lỗi ngay chứ không hỏi tiếp', async () => {
  const good = pool(0);
  assert.equal(await askWide(good.ask, { gaps: [5] }), 1);
  let asked = 0;
  await assert.rejects(askWide(async () => { asked++; throw new Error('mất mạng'); }, { gaps: [5, 5] }), /mất mạng/);
  await sleep(30);
  assert.deepEqual([good.seen.asked, asked], [1, 1]);
});

test('mũi tên: chạy ngay theo tay, máy báo chỗ đã đi qua thì không giật lùi', () => {
  let drawn = 0;
  const lead = createLead(() => drawn++);
  for (const x of [0.1, 0.2, 0.3, 0.4]) lead.go(x, 0.5);
  assert.equal(drawn, 4);
  lead.told(0.2, 0.5);
  assert.deepEqual(lead.at, { x: 0.4, y: 0.5 });
  lead.told(0.33, 0.5); // máy đi nhanh hơn chỗ 0,3 một chút: cả đoạn sau cũng chỉnh theo phần lệch
  assert.ok(Math.abs(lead.at.x - 0.43) < 1e-9, String(lead.at.x));
  lead.told(0.9, 0.1); // người ở máy vừa giật chuột đi chỗ khác
  assert.equal(lead.at, null);
  lead.go(1.4, -2);
  assert.deepEqual(lead.at, { x: 1, y: 0 });
  lead.drop();
});

test('mũi tên: ngừng tay thì về đúng chỗ máy báo', async () => {
  let drawn = 0;
  const lead = createLead(() => drawn++, { settleMs: 20 });
  lead.go(0.5, 0.5);
  await sleep(50);
  assert.equal(lead.at, null);
  assert.equal(drawn, 2);
});

test('điện thoại báo chờ bao lâu thì chỉ ghi nhật ký, không in ra đường gửi lệnh cho máy', async (t) => {
  const out = t.mock.method(console, 'log', () => {}), log = t.mock.method(console, 'error', () => {});
  const got = await open('/api/ack', { method: 'POST', body: { shown: 1234 }, headers: as('an') });
  assert.equal(got.status, 204);
  assert.equal(out.mock.callCount(), 0);
  assert.deepEqual(log.mock.calls.map((c) => c.arguments), [['Điện thoại chờ 1.2 giây thì có hình']]);
});
