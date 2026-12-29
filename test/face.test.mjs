import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { X509Certificate } from 'node:crypto';
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer, request } from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createApp } from '../server/app.mjs';
import { Auth } from '../server/auth.mjs';
import { Faces, tailscaleName, tailscalePrograms } from '../server/face.mjs';
import { PasswordGate, savePassword } from '../server/password.mjs';
import { Certs } from '../server/tls.mjs';

const tmp = () => mkdtempSync(join(tmpdir(), 'dkm-'));
const NAME = 'may-thu.duoi-thu.ts.net';
const HOST = `${NAME}:8443`;
const sha = (b) => createHash('sha256').update(b).digest();

/** iPhone giả: giữ khóa bí mật, ký như Face ID thật. Sửa được từng phần để thử câu trả lời gian. */
function phoneWithFace() {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const id = randomBytes(20).toString('base64url');
  const parts = (type, { challenge, rpId }, { origin = `https://${HOST}`, flags = 0x05, rp = rpId, kind = type } = {}) => ({
    data: Buffer.from(JSON.stringify({ type: kind, challenge, origin, crossOrigin: false })),
    auth: Buffer.concat([sha(rp), Buffer.from([flags, 0, 0, 0, 0])]),
  });
  return {
    id,
    make(ask, how) { const p = parts('webauthn.create', ask, how); return { id, key: publicKey.export({ type: 'spki', format: 'der' }).toString('base64url'), data: p.data.toString('base64url'), auth: p.auth.toString('base64url') }; },
    open(ask, how) { const p = parts('webauthn.get', ask, how); return { id, data: p.data.toString('base64url'), auth: p.auth.toString('base64url'), sig: sign('sha256', Buffer.concat([p.auth, sha(p.data)]), how?.key ?? privateKey).toString('base64url') }; },
  };
}
const ready = (now) => Object.assign(new Faces(tmp(), now), { host: NAME });

test('Face ID đúng thì vào, mỗi câu đố chỉ dùng một lần', () => {
  const f = ready(), p = phoneWithFace();
  assert.equal(f.add(p.make(f.ask(true)), 'dt1', HOST), true);
  const answer = p.open(f.ask());
  assert.equal(f.check(answer, HOST), p.id);
  assert.equal(f.check(answer, HOST), null); // nghe trộm được rồi gửi lại cũng không vào được
});

test('từ chối câu trả lời gian: trang khác, máy khác, chưa quét mặt, sai khóa, quá giờ, câu đố lạ', () => {
  let now = Date.now();
  const f = ready(() => now), p = phoneWithFace();
  f.add(p.make(f.ask(true)), 'dt1', HOST);
  const stranger = generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).privateKey;
  for (const how of [{ origin: 'https://xau.example' }, { origin: `http://${HOST}` }, { rp: 'xau.example' }, { flags: 0x01 }, { flags: 0x04 }, { kind: 'webauthn.create' }, { key: stranger }]) {
    assert.equal(f.check(p.open(f.ask(), how), HOST), null, JSON.stringify(Object.keys(how)));
  }
  assert.equal(f.check(p.open({ challenge: randomBytes(32).toString('base64url'), rpId: NAME }), HOST), null);
  assert.equal(f.check(p.open(f.ask(true)), HOST), null); // câu đố để bật thì không dùng để vào
  assert.equal(f.check(p.open(f.ask()), '100.64.0.9:8443'), null); // địa chỉ số thì không nhận
  assert.equal(f.check(phoneWithFace().open(f.ask()), HOST), null);
  const late = f.ask();
  now += 11 * 60_000;
  assert.equal(f.check(p.open(late), HOST), null);
  for (const junk of [null, undefined, {}, { id: p.id }, { id: p.id, data: 5, auth: [], sig: {} }]) assert.equal(f.check(junk, HOST), null);
  assert.equal(f.check(p.open(f.ask()), HOST), p.id); // đúng thì vẫn vào được
});

test('bật Face ID: chỉ nhận khóa đúng loại và có quét mặt; bật lại thì thay khóa cũ', () => {
  const f = ready(), p = phoneWithFace(), again = phoneWithFace();
  assert.equal(f.add(p.make(f.ask(true), { flags: 0x01 }), 'dt1', HOST), false);
  assert.equal(f.add(p.make(f.ask()), 'dt1', HOST), false);
  assert.equal(f.add({ ...p.make(f.ask(true)), key: 'AAAA' }, 'dt1', HOST), false);
  assert.equal(f.add(p.make(f.ask(true)), null, HOST), false);
  assert.equal(f.any, false);
  assert.equal(f.add(p.make(f.ask(true)), 'dt1', HOST), true);
  assert.equal(f.add(again.make(f.ask(true)), 'dt1', HOST), true);
  assert.equal(f.check(p.open(f.ask()), HOST), null);
  assert.equal(f.check(again.open(f.ask()), HOST), again.id);
});

test('gỡ điện thoại nào đã vào bằng khóa đó thì khóa hết dùng được; khởi động lại vẫn nhớ', () => {
  const dir = tmp();
  const open = () => Object.assign(new Faces(dir), { host: NAME });
  const f = open(), p = phoneWithFace(), q = phoneWithFace();
  f.add(p.make(f.ask(true)), 'safari', HOST);
  f.add(q.make(f.ask(true)), 'ipad', HOST);
  f.usedBy(p.id, 'bieu-tuong'); // biểu tượng trên màn hình chính là một "điện thoại" riêng, dùng chung khóa
  const after = open();
  assert.deepEqual([after.has('safari'), after.has('bieu-tuong'), after.has('ipad')], [true, true, true]);
  after.removeOf('bieu-tuong');
  assert.equal(after.check(p.open(after.ask()), HOST), null);
  assert.equal(after.check(q.open(after.ask()), HOST), q.id);
  after.clear();
  assert.equal(open().any, false);
});

/** Máy thật qua HTTPS, có mật khẩu và tên Tailscale. call() gọi như một trang trên iPhone, as là địa chỉ đang gõ. */
async function machine(run, { named = true, commands } = {}) {
  const dir = tmp();
  await savePassword(dir, 'OldTrafford 1910');
  const auth = new Auth(dir), faces = new Faces(dir);
  if (named) faces.host = NAME;
  const certs = new Certs(dir, NAME, false, NAME);
  const app = createApp({ auth, faces, commands, faceGuide: () => 'http://100.64.0.9:8442', password: new PasswordGate(dir), typing: { touch() {}, end() {} }, send() {}, machineStats: async () => ({}), publicDir: join(import.meta.dirname, '../public') });
  const server = createServer(certs.current([]), app.listener);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  const host = `${NAME}:${port}`;
  // servername: chứng chỉ được kiểm thật theo tên Tailscale
  const call = (path, { body, page = 'mot', cookie, as = host, meanwhile } = {}) => new Promise((ok, no) => {
    const req = request({ host: '127.0.0.1', port, servername: NAME, path, method: body ? 'POST' : 'GET', ca: readFileSync(certs.caPath), headers: { host: as, 'x-page': page, ...(cookie && { cookie }), ...(body && { origin: `https://${as}` }) } }, (res) => {
      const got = [];
      res.on('data', (c) => got.push(c)).on('end', () => { let json = null; try { json = JSON.parse(Buffer.concat(got)); } catch { /* không phải JSON */ } ok({ status: res.statusCode, json, cookie: res.headers['set-cookie']?.[0].split(';')[0] }); });
    });
    req.on('error', no);
    if (!meanwhile) return req.end(body && JSON.stringify(body));
    req.write(' '); // máy đã nhận phần đầu, phần thân tới sau khi có chuyện khác xảy ra
    setTimeout(() => meanwhile().then(() => req.end(JSON.stringify(body)), no), 100);
  });
  const at = { origin: `https://${host}` };
  const byPassword = (how) => call('/api/pair', { body: { password: 'OldTrafford 1910' }, ...how });
  const byFace = async (p, how) => call('/api/face', { body: p.open((await call('/api/login', how)).json.face, at), ...how });
  const turnOn = async (p, how) => (await call('/api/face/set', { body: p.make((await call('/api/face/set', { body: { ask: true }, ...how })).json, at), ...how })).json;
  try { await run({ dir, auth, faces, app, port, host, call, at, byPassword, byFace, turnOn, numeric: `100.64.0.9:${port}` }); } finally { app.close(); server.close(); server.closeAllConnections(); }
}

test('qua mạng: vào bằng mật khẩu, bật Face ID, mở lại trang bằng Face ID, gỡ điện thoại thì thôi', () => machine(async ({ auth, faces, call, at, numeric, byPassword }) => {
  const p = phoneWithFace();
  const { cookie } = await byPassword();
  assert.equal((await call('/api/status', { cookie })).json.face, undefined); // chưa có tên Tailscale thì không nhắc tới
  faces.host = NAME;
  assert.deepEqual((await call('/api/status', { cookie })).json.face, { here: true, on: false, guide: 'http://100.64.0.9:8442' });
  assert.equal((await call('/api/status', { cookie, as: numeric })).json.face.here, false);
  assert.equal((await call('/api/login')).json.face, undefined); // chưa ai bật thì không mời

  assert.equal((await call('/api/face/set', { body: { ask: true }, page: 'hai', cookie })).status, 401); // chưa vào thì không bật được
  assert.equal((await call('/api/face/set', { body: { ask: true }, cookie, as: numeric })).status, 400);
  const ask = (await call('/api/face/set', { body: { ask: true }, cookie })).json;
  assert.equal((await call('/api/face/set', { body: p.make(ask, at), cookie })).json.ok, true);
  assert.equal((await call('/api/status', { cookie })).json.face.on, true);

  assert.equal((await call('/api/status', { page: 'hai', cookie })).status, 401);
  const { face } = (await call('/api/login', { page: 'hai', cookie })).json;
  const got = await call('/api/face', { body: p.open(face, at), page: 'hai', cookie });
  assert.deepEqual([got.status, got.cookie], [200, cookie]);
  assert.equal((await call('/api/status', { page: 'hai', cookie })).status, 200);
  assert.equal((await call('/api/status', { page: 'ba', cookie })).status, 401); // Face ID chỉ mở đúng trang vừa quét

  // Biểu tượng trên màn hình chính chưa có cookie, vào thẳng bằng Face ID rồi thành một điện thoại riêng.
  const icon = await call('/api/face', { body: { ...p.open((await call('/api/login')).json.face, at), name: 'iPhone' } });
  assert.equal(icon.status, 200);
  assert.equal(auth.deviceCount, 2);
  assert.equal((await call('/api/face', { body: phoneWithFace().open((await call('/api/login')).json.face, at) })).status, 403);

  const { list } = (await call('/api/devices', { cookie })).json;
  assert.equal((await call('/api/devices', { body: { remove: list.find((d) => !d.me).id }, cookie })).json.ok, true);
  assert.equal(faces.any, false);
  assert.equal((await call('/api/login')).json.face, undefined);
}, { named: false }));

test('máy đã có Face ID thì mật khẩu đúng vẫn vào được, mật khẩu sai thì không, thử nhiều lần thì phải chờ', () => machine(async ({ auth, call, byPassword, byFace, turnOn }) => {
  const p = phoneWithFace();
  const { cookie } = await byPassword();
  assert.equal((await turnOn(p, { cookie })).ok, true);
  const login = (await call('/api/login')).json;
  assert.equal(login.door, true);
  assert.ok(login.face.challenge);

  const before = auth.deviceCount;
  const wrong = await call('/api/pair', { body: { password: 'sai roi nhe' } });
  assert.deepEqual([wrong.status, wrong.json, wrong.cookie, auth.deviceCount], [403, { error: 'bad_password', wait: 0 }, undefined, before]);
  assert.equal((await call('/api/status', { cookie, page: 'hai' })).status, 401);
  assert.equal((await byPassword({ cookie, page: 'hai' })).status, 200); // điện thoại quen, mở lại trang
  assert.equal((await call('/api/status', { cookie, page: 'hai' })).status, 200);
  assert.equal((await byPassword()).status, 200); // điện thoại mới

  for (let i = 0; i < 5; i++) await call('/api/pair', { body: { password: 'sai roi nhe' } });
  const tired = await byPassword();
  assert.deepEqual([tired.status, tired.json.error, tired.cookie], [429, 'wait', undefined]);
  assert.equal((await byFace(p, { cookie, page: 'ba' })).status, 200); // Face ID thì không phải chờ

  assert.equal((await call('/api/face/set', { body: { off: true }, cookie, page: 'ba' })).json.ok, true);
  assert.equal((await call('/api/login')).json.door, undefined); // tắt Face ID cuối cùng thì thôi bắt hỏi lại
}));

test('bật Face ID thì mọi trang khác phải qua cửa lại, kể cả điện thoại đã tắt hỏi mật khẩu', () => machine(async ({ call, byPassword, byFace, turnOn }) => {
  const p = phoneWithFace();
  const { cookie: mine } = await byPassword();
  const { cookie: ipad } = await byPassword({ page: 'ipad' });
  assert.equal((await call('/api/devices', { body: { ask: false }, cookie: ipad, page: 'ipad' })).json.ok, true);
  assert.equal((await call('/api/status', { cookie: ipad, page: 'khac' })).status, 200); // đã tắt hỏi thì mở là vào

  await turnOn(p, { cookie: mine });
  assert.equal((await call('/api/status', { cookie: mine })).status, 200); // trang vừa bật thì dùng tiếp
  assert.deepEqual([(await call('/api/status', { cookie: ipad, page: 'ipad' })).status, (await call('/api/status', { cookie: ipad, page: 'khac' })).status], [401, 401]);
  assert.equal((await call('/api/status', { cookie: mine })).json.ask, true);
  assert.equal((await call('/api/devices', { body: { ask: false }, cookie: mine })).json.ok, false); // không tắt được cửa bằng nút cũ
  assert.equal((await call('/api/status', { cookie: mine, page: 'moi' })).status, 401);
  assert.equal((await byFace(p, { cookie: ipad, page: 'ipad' })).status, 200);
}));

test('yêu cầu tắt phần hỏi lại gửi dở lúc Face ID vừa được bật thì không có tác dụng', () => machine(async ({ call, byPassword, turnOn }) => {
  const { cookie } = await byPassword();
  const { cookie: ipad } = await byPassword({ page: 'ipad' });
  assert.equal((await call('/api/devices', { body: { ask: false }, cookie: ipad, page: 'ipad', meanwhile: () => turnOn(phoneWithFace(), { cookie }) })).json.ok, false);
}));

test('mã 8 số lấy tại máy vẫn vào được, kể cả ở địa chỉ số, rồi bật được Face ID cho điện thoại đó', () => machine(async ({ auth, faces, call, numeric, byPassword, turnOn }) => {
  await turnOn(phoneWithFace(), { cookie: (await byPassword()).cookie });
  assert.equal((await call('/api/pair', { body: { code: auth.startPairing().code }, as: numeric })).status, 200);
  const { cookie, status } = await call('/api/pair', { body: { code: auth.startPairing().code } });
  assert.equal(status, 200);
  assert.equal((await turnOn(phoneWithFace(), { cookie })).ok, true);
  assert.equal(faces.has(auth.idOf(cookie.split('=')[1])), true);
}));

test('ở địa chỉ số hay lúc Tailscale tắt thì vẫn bị hỏi lại và vào được bằng mật khẩu; chỉ điện thoại quen mới được chỉ sang địa chỉ dạng tên', () => machine(async ({ faces, call, port, host, numeric, byPassword, turnOn }) => {
  const { cookie } = await byPassword();
  await turnOn(phoneWithFace(), { cookie });
  assert.deepEqual((await call('/api/login', { cookie, page: 'hai', as: numeric })).json, { password: true, locked: true, door: true, go: `https://${host}` });
  assert.deepEqual((await call('/api/login', { as: numeric })).json, { password: true, door: true });
  assert.equal((await call('/api/login', { cookie, page: 'hai', as: `xau"x:${port}` })).json.go, `https://${host}`);
  assert.equal((await call('/api/status', { cookie, page: 'hai', as: numeric })).status, 401);
  assert.equal((await byPassword({ as: numeric })).status, 200);
  faces.host = null;
  assert.deepEqual((await call('/api/login', { cookie, page: 'hai' })).json, { password: true, locked: true, door: true });
  assert.equal((await byPassword()).status, 200);
}));

test('máy đang khóa: quét Face ID là ra lệnh được ngay, và gửi được mật khẩu mở khóa', () => machine(async ({ app, call, byPassword, byFace, turnOn }) => {
  const mac = { t: 'status', perms: { screen: true, control: true }, displays: [], apps: [], front: { name: 'Files' }, idle: 0, locked: false, unlock: true };
  const p = phoneWithFace();
  const { cookie } = await byPassword();
  await turnOn(p, { cookie });
  app.onMac(mac);
  app.onMac({ ...mac, locked: true });
  const order = () => call('/api/command', { body: { text: 'âm lượng 30' }, cookie });
  const unlock = () => call('/api/input', { body: { events: [{ t: 'unlock', s: 'mat khau may' }] }, cookie });
  assert.deepEqual([(await order()).status, (await unlock()).status], [401, 401]);
  assert.equal((await byFace(p, { cookie })).status, 200);
  assert.deepEqual((await order()).json, { ok: true, say: 'âm lượng 30' });
  assert.equal((await unlock()).status, 204);
}, { commands: { handle: async (_path, body) => ({ ok: true, say: body.text }) } }));

test('file Face ID hỏng thì máy chủ vẫn chạy và vẫn hỏi lại mỗi lần mở trang, bật lại được sau khi vào trang', () => {
  for (const junk of ['hỏng', '{}', 'null', '{"user":"a","keys":5}', '{"user":"a","keys":[{"id":1}]}']) {
    const dir = tmp();
    writeFileSync(join(dir, 'faces.json'), junk);
    const f = Object.assign(new Faces(dir), { host: NAME });
    assert.deepEqual([f.any, f.door, f.has('dt1')], [false, true, false], junk);
    assert.equal(f.check(phoneWithFace().open(f.ask()), HOST), null);
    assert.equal(f.add(phoneWithFace().make(f.ask(true)), 'dt1', HOST), true);
    f.removeOf('dt1');
    assert.equal(f.door, false);
  }
  assert.equal(ready().door, false); // chưa có file thì chưa có cửa
});

test('chứng chỉ cho Face ID chỉ dùng được cho đúng tên máy, và không đụng chứng chỉ cũ', () => {
  const dir = tmp();
  const old = new Certs(dir, 'may-thu.local', false), named = new Certs(dir, NAME, false, NAME);
  assert.notEqual(old.caPath, named.caPath);
  const leaf = new X509Certificate(named.current([]).cert);
  assert.equal(leaf.checkHost(NAME), NAME);
  assert.ok(leaf.verify(new X509Certificate(readFileSync(named.caPath)).publicKey));
  const limits = readFileSync(join(named.dir, 'ca.cnf'), 'utf8').match(/permitted;DNS.*/g);
  assert.deepEqual(limits, [`permitted;DNS.0=${NAME}`]);
  assert.match(new X509Certificate(readFileSync(named.caPath)).subject, /Face ID \(may-thu\)/);
  new Certs(tmp(), `${'a'.repeat(63)}.duoi-thu.ts.net`, false, `${'a'.repeat(63)}.duoi-thu.ts.net`).current([]); // tên dài vẫn tạo được
});

test('đọc tên Tailscale: chỉ nhận tên ts.net khi phần đặt tên đang bật', async () => {
  const program = join(tmp(), 'tailscale');
  const says = async (out) => { writeFileSync(program, `#!/bin/sh\ncat <<'X'\n${typeof out === 'string' ? out : JSON.stringify(out)}\nX\n`); chmodSync(program, 0o755); return tailscaleName(program); };
  assert.equal(await says({ Self: { DNSName: 'May-Thu.duoi-thu.ts.net.' }, CurrentTailnet: { MagicDNSEnabled: true } }), NAME);
  assert.equal(await says({ Self: { DNSName: 'may-thu.duoi-thu.ts.net.' }, CurrentTailnet: { MagicDNSEnabled: false } }), null);
  assert.equal(await says({ Self: { DNSName: 'x\npermitted;DNS.1=com.ts.net' }, CurrentTailnet: { MagicDNSEnabled: true } }), null);
  assert.equal(await says('hỏng'), null);
  assert.equal(await tailscaleName('/khong/co'), null);

  // Mac và Windows: lệnh không nằm trong đường dẫn lệnh, phải tìm ở chỗ cài.
  await says({ Self: { DNSName: 'may-thu.duoi-thu.ts.net.' }, CurrentTailnet: { MagicDNSEnabled: true } });
  assert.equal(await tailscaleName(['/khong/co', program]), NAME);
  assert.equal(await tailscaleName(['/khong/co', '/cung/khong']), null);
  const off = join(tmp(), 'tailscale');
  writeFileSync(off, '#!/bin/sh\nexit 1\n'); chmodSync(off, 0o755);
  assert.equal(await tailscaleName([off, program]), null); // đã cài mà đang tắt thì không hỏi bản khác
  assert.ok(tailscalePrograms('mac').includes('/Applications/Tailscale.app/Contents/MacOS/Tailscale'));
  assert.ok(tailscalePrograms('windows', { ProgramFiles: 'D:\\PF' }).some((p) => p.startsWith('D:\\PF') && p.endsWith('tailscale.exe')));
});
