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
import { Faces, tailscaleName } from '../server/face.mjs';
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

test('qua mạng: vào bằng mật khẩu, bật Face ID, mở lại trang bằng Face ID, gỡ điện thoại thì thôi', async () => {
  const dir = tmp();
  await savePassword(dir, 'OldTrafford 1910');
  const auth = new Auth(dir), faces = new Faces(dir);
  const certs = new Certs(dir, NAME, false, NAME);
  const app = createApp({ auth, faces, faceGuide: () => 'http://100.64.0.9:8442', password: new PasswordGate(dir), typing: { touch() {}, end() {} }, send() {}, machineStats: async () => ({}), publicDir: join(import.meta.dirname, '../public') });
  const server = createServer(certs.current([]), app.listener);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  const host = `${NAME}:${port}`;
  // servername: chứng chỉ được kiểm thật theo tên Tailscale
  const call = (path, { body, page = 'mot', cookie, as = host } = {}) => new Promise((ok, no) => {
    const req = request({ host: '127.0.0.1', port, servername: NAME, path, method: body ? 'POST' : 'GET', ca: readFileSync(certs.caPath), headers: { host: as, 'x-page': page, ...(cookie && { cookie }), ...(body && { origin: `https://${as}` }) } }, (res) => {
      const got = [];
      res.on('data', (c) => got.push(c)).on('end', () => { let json = null; try { json = JSON.parse(Buffer.concat(got)); } catch { /* không phải JSON */ } ok({ status: res.statusCode, json, cookie: res.headers['set-cookie']?.[0].split(';')[0] }); });
    });
    req.on('error', no).end(body && JSON.stringify(body));
  });
  try {
    const p = phoneWithFace(), at = { origin: `https://${host}` };
    const { cookie } = await call('/api/pair', { body: { password: 'OldTrafford 1910' } });
    assert.equal((await call('/api/status', { cookie })).json.face, undefined); // chưa có tên Tailscale thì không nhắc tới
    faces.host = NAME;
    assert.deepEqual((await call('/api/status', { cookie })).json.face, { here: true, on: false, guide: 'http://100.64.0.9:8442' });
    assert.equal((await call('/api/status', { cookie, as: `100.64.0.9:${port}` })).json.face.here, false);
    assert.equal((await call('/api/login')).json.face, undefined); // chưa ai bật thì không mời

    assert.equal((await call('/api/face/set', { body: { ask: true }, page: 'hai', cookie })).status, 401); // chưa vào thì không bật được
    assert.equal((await call('/api/face/set', { body: { ask: true }, cookie, as: `100.64.0.9:${port}` })).status, 400);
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
  } finally { app.close(); server.close(); server.closeAllConnections(); }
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
});
