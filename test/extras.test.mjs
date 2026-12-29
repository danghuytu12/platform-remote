import { getDefaultAutoSelectFamilyAttemptTimeout } from 'node:net';
import assert from 'node:assert/strict';
import { createDecipheriv, createECDH, createPublicKey, hkdfSync, randomBytes, verify } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable, Writable } from 'node:stream';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { Commands } from '../server/commands.mjs';
import { Push, encrypt } from '../server/push.mjs';
import { Shortcuts } from '../server/store.mjs';
import { Transfer, safeName } from '../server/transfer.mjs';

const tmp = () => realpathSync(mkdtempSync(join(tmpdir(), 'dkm-')));
const b = (s) => Buffer.from(s, 'base64url');

test('mã hóa thông báo khớp ví dụ trong chuẩn RFC 8291', () => {
  const out = encrypt('When I grow up, I want to be a watermelon',
    { p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', auth: 'BTBZMqHH6r4Tts7J_aSIgg' },
    { salt: b('DGv6ra1nlYgDCS1FRnbzlw'), privateKey: b('yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw') });
  assert.equal(out.toString('base64url'), 'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN');
});

test('gửi thông báo: điện thoại giải mã được, vé ký đúng, bỏ máy đã tắt, chỉ nhận địa chỉ Apple', async () => {
  const dir = tmp(); const phone = createECDH('prime256v1'); phone.generateKeys(); const auth = randomBytes(16);
  const keys = { p256dh: phone.getPublicKey('base64url'), auth: auth.toString('base64url') };
  const sent = []; let status = 201;
  const push = new Push(dir, { fetch: async (url, o) => { sent.push({ url, ...o }); return new Response(null, { status }); } });
  for (const endpoint of ['http://web.push.apple.com/a', 'https://evil.com/a', 'https://push.apple.com.evil.com/a', 'https://127.0.0.1/a', 'https://web.push.apple.com:99/a']) assert.equal(push.add({ endpoint, keys }), false, endpoint);
  assert.equal(push.add({ endpoint: 'https://web.push.apple.com/abc', keys: { ...keys, auth: 'x' } }), false);
  assert.ok(push.add({ endpoint: 'https://web.push.apple.com/abc', keys })); push.add({ endpoint: 'https://web.push.apple.com/abc', keys });
  assert.equal(push.count, 1); assert.equal(statSync(join(dir, 'push.json')).mode & 0o777, 0o600);
  assert.equal(await push.send('Xong', 'Đã làm xong', { chat: 'c1' }), 1);
  const body = sent[0].body; const salt = body.subarray(0, 16); const from = body.subarray(21, 86); const data = body.subarray(86);
  const h = (s, k, i, n) => Buffer.from(hkdfSync('sha256', k, s, i, n));
  const ikm = h(auth, phone.computeSecret(from), Buffer.concat([Buffer.from('WebPush: info\0'), phone.getPublicKey(), from]), 32);
  const d = createDecipheriv('aes-128-gcm', h(salt, ikm, 'Content-Encoding: aes128gcm\0', 16), h(salt, ikm, 'Content-Encoding: nonce\0', 12));
  d.setAuthTag(data.subarray(-16));
  assert.deepEqual(JSON.parse(Buffer.concat([d.update(data.subarray(0, -16)), d.final()]).subarray(0, -1)), { title: 'Xong', body: 'Đã làm xong', chat: 'c1' });
  const [, jwt, k] = /^vapid t=(\S+), k=(\S+)$/.exec(sent[0].headers.Authorization); const at = jwt.lastIndexOf('.');
  const pub = createPublicKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', x: b(k).subarray(1, 33).toString('base64url'), y: b(k).subarray(33).toString('base64url') } });
  assert.ok(verify('sha256', Buffer.from(jwt.slice(0, at)), { key: pub, dsaEncoding: 'ieee-p1363' }, b(jwt.slice(at + 1))));
  assert.equal(new Push(dir).publicKey, push.publicKey);
  status = 410; assert.equal(await push.send('a', 'b'), 0); assert.equal(push.count, 0);
});

test('mạng chập chờn lúc gửi thông báo: gửi lại tới khi được, điện thoại vừa bị gỡ thì thôi, và không gửi lại khi Apple từ chối', async () => {
  const phone = createECDH('prime256v1'); phone.generateKeys();
  const sub = { endpoint: 'https://web.push.apple.com/abc', keys: { p256dh: phone.getPublicKey('base64url'), auth: randomBytes(16).toString('base64url') } };
  const go = async (answers, { during = () => {}, ...how } = {}) => {
    let calls = 0;
    const push = new Push(tmp(), { retryMs: [20, 20], fetch: async () => { const a = answers[calls++]; during(push); if (a === 'mất mạng') throw new TypeError('fetch failed'); return new Response(null, { status: a }); } });
    push.add(sub, 'iphone');
    return [await push.send('a', 'b', how), calls];
  };
  assert.deepEqual(await go(['mất mạng', 503, 201]), [1, 3]);
  assert.deepEqual(await go(['mất mạng', 'mất mạng', 'mất mạng', 201]), [0, 3]);
  assert.deepEqual(await go([403, 201]), [0, 1]);
  assert.deepEqual(await go(['mất mạng', 201], { during: (push) => push.removeOf('iphone') }), [0, 1]);
  assert.deepEqual(await go(['mất mạng', 201], { once: true }), [0, 1]); // người dùng đang đứng chờ câu trả lời
});

test('đường mạng tới Apple chậm hơn 250 ms vẫn nối được: Node mặc định bỏ mỗi địa chỉ sau 250 ms', () => {
  assert.ok(getDefaultAutoSelectFamilyAttemptTimeout() >= 2000);
});

test('chỉ báo khi không ai đang xem', async () => {
  const go = async (seen, stopIt) => {
    const notes = [];
    const c = new Commands({ tools: 't', lock: () => true, run: async () => ({ code: 0, stdout: '[]' }), noticeMs: 60, waitMs: 20, notify: (t) => notes.push(t), lastSeen: seen,
      brain: () => { let n = 0; return { ask: async () => { await new Promise((r) => setTimeout(r, 80)); return n++ ? { kind: 'answer', text: 'ok' } : { kind: 'run', text: 'Xóa a', danger: true, command: 'rm a' }; }, close() {} }; },
      shell: async () => ({ ok: true, output: '' }) });
    const r = await c.handle('/api/command', { text: 'xóa a giúp' });
    await new Promise((s) => setTimeout(s, 200));
    const p = await c.handle('/api/answer', { id: r.job });
    await c.handle(stopIt ? '/api/stop' : '/api/run', { id: stopIt ? r.job : p.proposal.id });
    await new Promise((s) => setTimeout(s, 250));
    return notes;
  };
  const [away, here, stopped] = await Promise.all([go(() => 0), go(() => Date.now()), go(() => 0, true)]);
  assert.deepEqual(away, ['Cần bạn đồng ý', 'Máy Mac đã làm xong']); assert.deepEqual(here, []); assert.deepEqual(stopped, ['Cần bạn đồng ý']);
});

const incoming = (text) => Object.assign(Readable.from([Buffer.from(text)]), { headers: { 'content-length': String(Buffer.byteLength(text)) } });

test('nhận file từ iPhone: không ghi đè, không ra ngoài thư mục, ngắt giữa chừng thì dọn', async () => {
  const home = tmp(); const t = new Transfer({ home });
  assert.equal((await t.receive(incoming('một'), 'ảnh.jpg')).file.name, 'ảnh.jpg');
  assert.equal((await t.receive(incoming('hai'), 'ảnh.jpg')).file.name, 'ảnh 2.jpg');
  await t.receive(incoming('ba'), '../../.zshrc');
  const bad = new Readable({ read() { this.push('x'); this.destroy(new Error('mất mạng')); } }); bad.headers = { 'content-length': '9' };
  await assert.rejects(t.receive(bad, 'hong.txt'));
  assert.equal(readdirSync(home).length, 1);
  assert.deepEqual(readdirSync(join(home, 'Từ iPhone')).map((x) => x.normalize('NFC')).sort(), ['_.._.zshrc', 'ảnh 2.jpg', 'ảnh.jpg'].sort());
  assert.equal(readFileSync(join(home, 'Từ iPhone', 'ảnh.jpg'), 'utf8'), 'một');
  assert.equal(safeName('...'), 'file'); assert.equal(safeName('a/b:c\n.txt'), 'a_b_c_.txt');
});

test('lấy file từ Mac: file mới nhất đứng đầu, không lấy được file bí mật, tải đúng nội dung', async () => {
  const home = tmp(); const t = new Transfer({ home });
  for (const d of ['Desktop', 'Downloads', 'Library', '.ssh']) mkdirSync(join(home, d));
  for (const f of ['Desktop/a b.txt', 'Library/x.txt', '.ssh/id_rsa', 'Desktop/.env', 'Desktop/may.pem']) writeFileSync(join(home, f), 'nội dung');
  writeFileSync(join(home, 'Downloads/rong.txt'), '');
  symlinkSync(join(home, '.ssh/id_rsa'), join(home, 'Desktop/vo-hai'));
  for (const p of ['Library/x.txt', '.ssh/id_rsa', 'Desktop/.env', 'Desktop/may.pem', 'Desktop/vo-hai', 'Desktop']) assert.equal(await t.offer(join(home, p)), null, p);
  assert.equal(await t.offer('/etc/passwd'), null); assert.ok(await t.offer('~/Desktop/a b.txt'));
  const { files } = await t.recent();
  assert.deepEqual(files.map((f) => f.name).sort(), ['a b.txt', 'rong.txt']);
  for (const f of files) {
    const got = []; let head; const res = new Writable({ write(c, e, n) { got.push(c); n(); } }); res.writeHead = (s, h) => { head = h; };
    assert.ok(await t.download(f.id, res, {}));
    assert.equal(Buffer.concat(got).toString(), f.size ? 'nội dung' : ''); assert.equal(head['Content-Length'], f.size);
  }
  assert.equal(await t.download('bịa', null, {}), false);
});

test('nút lệnh: lưu, đọc lại, từ chối dữ liệu hỏng', () => {
  const s = new Shortcuts(tmp());
  assert.deepEqual(s.list, []); assert.ok(s.save([{ name: ' Làm việc ', text: 'mở Chrome', thua: 1 }]));
  assert.deepEqual(s.list, [{ name: 'Làm việc', text: 'mở Chrome' }]);
  for (const bad of [null, [{ name: '', text: 'x' }], Array(21).fill({ name: 'a', text: 'b' })]) assert.equal(s.save(bad), false);
});

test('duyệt thư mục: thấy đúng nội dung, không ra ngoài thư mục nhà, không lộ chỗ chứa bí mật', async () => {
  const home = tmp(); const t = new Transfer({ home });
  for (const d of ['Tài liệu/Báo cáo', 'Library', '.ssh']) mkdirSync(join(home, d), { recursive: true });
  for (const f of ['Tài liệu/a.txt', 'Tài liệu/khóa.pem', 'Tài liệu/.an', '.ssh/id']) writeFileSync(join(home, f), 'x');
  symlinkSync('/etc', join(home, 'Tài liệu/ngoai'));
  const top = await t.browse('');
  assert.deepEqual([top.path, top.folders, top.files], ['', ['Tài liệu'], []]);
  const docs = await t.browse('Tài liệu');
  assert.deepEqual([docs.path, docs.folders, docs.files.map((f) => f.name)], ['Tài liệu', ['Báo cáo'], ['a.txt']]);
  for (const bad of ['..', '/etc', '.ssh', 'Library', 'Tài liệu/ngoai', 'không có', '\0']) assert.equal(await t.browse(bad), null, bad);
});

test('nói "chụp màn hình" và "gõ ..."', async () => {
  const home = tmp(); mkdirSync(join(home, 'Pictures')); const t = new Transfer({ home });
  const typed = []; let locked = false;
  const c = new Commands({ tools: 't', lock: () => true, run: async () => ({ code: 0, stdout: '[]' }), keepShot: (j) => t.keepShot(j),
    screen: { list: () => [{ id: 1 }, { id: 2 }], shot: async (d) => (locked ? null : Buffer.from(`hình ${d}`)), input: (e) => !locked && typed.push(e) > 0 } });
  const say = (text) => c.handle('/api/command', { text });
  const r = await say('Chụp màn hình.');
  assert.equal(r.files.length, 2);
  assert.deepEqual(readdirSync(join(home, 'Pictures')).map((f) => readFileSync(join(home, 'Pictures', f), 'utf8')).sort(), ['hình 1', 'hình 2']);
  assert.equal((await say('gõ Chào bạn.')).ok, true);
  assert.deepEqual(typed, [[{ t: 'text', s: 'Chào bạn.' }]]);
  locked = true;
  assert.equal((await say('chụp màn hình')).ok, false);
  assert.equal((await say('gõ abc')).ok, false);
});

test('bấm thông báo của một chat thì tới đúng chat đó, trang đang mở hay đang đóng', async () => {
  const chat = '12345678-1234-4234-8234-123456789abc';
  const on = {}, shown = [], went = [];
  let pages = [];
  const self = { addEventListener: (k, f) => { on[k] = f; }, registration: { showNotification: async (title, o) => { shown.push({ title, ...o }); } },
    clients: { matchAll: async () => pages, openWindow: async (url) => { went.push(url); } } };
  runInNewContext(readFileSync(join(import.meta.dirname, '../public/sw.js'), 'utf8'), { self });
  const fire = async (k, e) => { let work; on[k]({ ...e, waitUntil: (p) => { work = p; } }); await work; };
  const click = (data) => fire('notificationclick', { notification: { data, close() {} } });
  await fire('push', { data: { json: () => ({ title: 'Claude cần bạn trả lời', body: 'x', chat }) } });
  await fire('push', { data: { json: () => ({ title: 'Máy đã làm xong', body: 'x' }) } });
  assert.deepEqual(shown.map((s) => [s.tag, s.data?.chat]), [[chat, chat], ['viec', undefined]]); // hai chat cùng hỏi thì không đè lên nhau
  await click(shown[0].data);
  await click(shown[1].data);
  assert.deepEqual(went, [`/#chat=${chat}`, '/']);
  const got = [];
  pages = [{ postMessage: (m) => got.push(JSON.stringify(m)), focus: async () => {} }];
  await click(shown[0].data);
  await click(shown[1].data);
  assert.deepEqual(got, [JSON.stringify({ chat }), '"open-command"']);
});
