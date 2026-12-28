// Phần Android: chạy đúng máy chủ Java của ứng dụng ngay trên máy tính, với một chiếc điện thoại giả, rồi gọi thật qua TLS.
// Cần JDK trong build/cong-cu (chạy npm run goi-android một lần là có) hoặc biến DKM_JDK. Không có thì bỏ qua.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { X509Certificate } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { after, before, describe, test } from 'node:test';

const root = join(import.meta.dirname, '..');
const jdk = [process.env.DKM_JDK, join(root, 'build/cong-cu/jdk/Contents/Home')].find((p) => p && existsSync(join(p, 'bin/javac')));
const sources = (dir) => readdirSync(join(root, dir), { recursive: true }).filter((f) => f.endsWith('.java')).map((f) => join(root, dir, f));

describe('ứng dụng Android', { skip: jdk ? false : 'chưa có JDK' }, () => {
  let dir, phone, port, ca, cookie;
  const lines = [];
  const waiting = [];
  const seen = []; // thao tác và trạng thái xem mà điện thoại giả nhận được

  const next = () => (lines.length ? Promise.resolve(lines.shift()) : new Promise((r) => waiting.push(r)));
  const tell = (msg) => { phone.stdin.write(`${JSON.stringify(msg)}\n`); return next(); };
  const call = (path, { method = 'GET', body, headers = {} } = {}) => new Promise((ok, no) => {
    const req = request({ host: '127.0.0.1', port, path, method, ca, headers }, (res) => {
      const parts = [];
      res.on('data', (c) => parts.push(c)).on('end', () => {
        const raw = Buffer.concat(parts);
        let json = null;
        try { json = JSON.parse(raw); } catch { /* không phải JSON */ }
        ok({ status: res.statusCode, headers: res.headers, raw, json });
      });
    });
    req.on('error', no);
    req.end(typeof body === 'string' ? body : body && JSON.stringify(body));
  });
  const post = (path, body, headers = {}) => call(path, { method: 'POST', body, headers: { origin: `https://127.0.0.1:${port}`, ...(cookie && { cookie }), ...headers } });
  const get = (path) => call(path, { headers: { cookie } });
  const until = async (check) => { for (let i = 0; i < 100; i++) { if (check()) return; await new Promise((r) => setTimeout(r, 20)); } assert.fail('chờ quá lâu'); };

  before(async () => {
    dir = mkdtempSync(join(tmpdir(), 'dkm-android-'));
    execFileSync(join(jdk, 'bin/javac'), ['-encoding', 'UTF-8', '--release', '17', '-d', join(dir, 'lop'), ...sources('android/core'), ...sources('android/thu')]);
    mkdirSync(join(dir, 'data'));
    phone = spawn(join(jdk, 'bin/java'), ['-Dfile.encoding=UTF-8', '-Dstdout.encoding=UTF-8', '-cp', join(dir, 'lop'), 'local.dieukhien.core.Thu', join(dir, 'data'), join(root, 'public')], { stdio: ['pipe', 'pipe', 'inherit'] });
    createInterface({ input: phone.stdout }).on('line', (l) => {
      const m = JSON.parse(l);
      if ('input' in m || 'viewing' in m) seen.push(m);
      else if (waiting.length) waiting.shift()(m); else lines.push(m);
    });
    ({ port, ca } = await next());
  });
  after(() => { phone?.stdin.end(); phone?.kill(); rmSync(dir, { recursive: true, force: true }); });

  test('chứng chỉ gốc chỉ dùng được cho mạng riêng', () => {
    const c = new X509Certificate(ca);
    assert.equal(c.ca, true);
    assert.ok(c.verify(c.publicKey));
    writeFileSync(join(dir, 'ca.crt'), ca);
    const text = execFileSync('/usr/bin/openssl', ['x509', '-in', join(dir, 'ca.crt'), '-noout', '-text'], { encoding: 'utf8' });
    assert.match(text, /Name Constraints: critical/);
    assert.match(text, /DNS:local/);
    for (const ip of ['10.0.0.0/255.0.0.0', '172.16.0.0/255.240.0.0', '192.168.0.0/255.255.0.0', '100.64.0.0/255.192.0.0']) assert.ok(text.includes(`IP:${ip}`), ip);
    assert.match(text, /CA:TRUE, pathlen:0/);
    assert.match(text, /Certificate Sign, CRL Sign/);
  });

  test('chưa ghép thì chỉ lấy được trang đăng nhập', async () => {
    const page = await call('/');
    assert.equal(page.status, 200);
    assert.match(page.headers['content-security-policy'], /default-src 'none'/);
    assert.equal(page.headers['x-content-type-options'], 'nosniff');
    assert.deepEqual(page.raw, readFileSync(join(root, 'public/index.html')));
    for (const p of ['/app.js', '/chat.js']) assert.match((await call(p)).headers['content-type'], /javascript/, p);
    assert.equal((await call('/fonts/saira-latin-600.woff2')).headers['content-type'], 'font/woff2');
    for (const p of ['/api/status', '/api/frame?display=1']) assert.equal((await call(p)).status, 401, p);
    for (const p of ['/../data/tls/ca.key', '/%2e%2e/data/devices.json', '/fonts/../../data/password.json', '/khong-co.js']) assert.equal((await call(p)).status, 404, p);
    assert.equal((await post('/api/input', { events: [{ t: 'up' }] })).status, 401);
  });

  test('ghép bằng mã một lần, chặn trang web khác', async () => {
    const { code } = await tell({ do: 'code' });
    assert.match(code, /^\d{8}$/);
    assert.equal((await post('/api/pair', { code }, { origin: 'https://trang-khac.example' })).status, 403);
    const ok = await post('/api/pair', { code, name: 'iPhone' });
    assert.equal(ok.status, 200);
    assert.match(ok.headers['set-cookie'][0], /^__Host-dkm=[\w-]{43}; Path=\/; Secure; HttpOnly; SameSite=Strict/);
    assert.equal((await post('/api/pair', { code })).status, 403, 'mã chỉ dùng một lần');
    cookie = ok.headers['set-cookie'][0].split(';')[0];
    assert.ok(!readFileSync(join(dir, 'data/devices.json'), 'utf8').includes(cookie.split('=')[1]), 'trên máy chỉ có bản băm');
    assert.equal((await get('/api/status')).status, 200);
  });

  test('trạng thái đúng dạng mà giao diện đang dùng', async () => {
    const { json } = await get('/api/status');
    assert.equal(json.os, 'android');
    assert.deepEqual(json.can, { pad: false, chat: false, command: false, files: false });
    assert.deepEqual(json.mac.apps, []);
    assert.deepEqual(json.mac.displays, [{ id: 1, name: 'Pixel', w: 1080, h: 2400 }]);
    assert.equal(json.history[0].name, 'Chrome');
    assert.ok(json.history[0].start <= json.now);
    assert.ok(Array.isArray(json.machine.heavy));
    await tell({ do: 'set', control: true, locked: true });
    const locked = (await get('/api/status')).json;
    assert.equal(locked.history[0].name, null, 'máy khóa thì không ghi tên ứng dụng');
    await tell({ do: 'set', control: true, locked: false });
  });

  test('hình: chờ tới khi có hình mới, không có thì trả lời trống', async () => {
    assert.equal((await get('/api/frame?display=2')).status, 404);
    assert.equal((await get('/api/frame?display=x')).status, 400);
    const waitingFrame = get('/api/frame?display=1&after=0');
    await until(() => seen.some((m) => m.viewing === true));
    await tell({ do: 'frame', body: Buffer.from('hình một').toString('base64') });
    const one = await waitingFrame;
    assert.equal(one.raw.toString(), 'hình một');
    assert.equal(one.headers['content-type'], 'image/jpeg');
    assert.equal((await get(`/api/frame?display=1&after=${one.headers['x-seq']}`)).status, 204);
    await until(() => seen.some((m) => m.viewing === false));
  });

  test('thao tác được kiểm tra rồi mới tới máy, mất mạng giữa lúc kéo thì tự nhả', async () => {
    seen.length = 0;
    const at = { display: 1, x: 0.5, y: 0.25 };
    assert.equal((await post('/api/input', { events: [{ t: 'tap', ...at, button: 'left', count: 1 }, { t: 'text', s: 'Tiếng Việt "đủ" dấu' }, { t: 'key', key: 'home', mods: [] }] })).status, 204);
    assert.deepEqual(seen.map((m) => m.input.t), ['tap', 'text', 'key']);
    assert.equal(seen[1].input.s, 'Tiếng Việt "đủ" dấu');
    for (const bad of [[{ t: 'tap', ...at, x: 2, button: 'left', count: 1 }], [{ t: 'key', key: 'f13', mods: [] }], [{ t: 'key', key: 'a', mods: [null] }], [{ t: 'lạ' }], [], 'x', [{ t: 'text', s: 'a'.repeat(5001) }]]) {
      assert.equal((await post('/api/input', { events: bad })).status, 400, JSON.stringify(bad).slice(0, 60));
    }
    assert.equal((await post('/api/input', 'a'.repeat(70_000))).status, 400);
    seen.length = 0;
    await post('/api/input', { events: [{ t: 'down', ...at }] });
    await until(() => seen.some((m) => m.input?.t === 'up'));
    await tell({ do: 'set', control: false, locked: false });
    assert.equal((await post('/api/input', { events: [{ t: 'up' }] })).status, 409);
    await tell({ do: 'set', control: true, locked: false });
  });

  test('mật khẩu: chỉ lưu bản băm, sai nhiều lần thì khóa dần', async () => {
    assert.equal((await tell({ do: 'password', pw: '12345678' })).saved, false);
    assert.equal((await tell({ do: 'password', pw: 'Man-United-99' })).saved, true);
    assert.ok(!readFileSync(join(dir, 'data/password.json'), 'utf8').includes('United'));
    assert.equal((await call('/api/login')).json.password, true);
    assert.equal((await post('/api/pair', { password: 'Man-United-99' })).status, 200);
    for (let i = 0; i < 4; i++) assert.equal((await post('/api/pair', { password: `sai-lan-${i}` })).status, 403);
    const fifth = await post('/api/pair', { password: 'sai-lan-cuoi' });
    assert.equal(fifth.status, 429);
    assert.ok(fifth.json.wait > 50 && fifth.json.wait <= 60);
    assert.equal((await post('/api/pair', { password: 'Man-United-99' })).status, 429, 'đang khóa thì đúng cũng phải chờ');
    const { code } = await tell({ do: 'code' });
    assert.equal((await post('/api/pair', { code })).status, 200, 'mã 8 số vẫn vào được');
  });

  test('chỉ nhận mạng riêng, không nhận qua mạng di động', async () => {
    const allowed = async (door, ip, peer) => (await tell({ do: 'peer', door, ip, peer })).allowed;
    assert.equal(await allowed('wlan0', '192.168.1.5', '192.168.1.20'), true);
    assert.equal(await allowed('tun0', '100.100.1.5', '100.88.1.2'), true);
    assert.equal(await allowed('wlan0', '192.168.1.5', '8.8.8.8'), false);
    assert.equal(await allowed('wlan0', '192.188.45.5', '192.188.45.9'), true);
    assert.equal(await allowed('rmnet_data0', '10.20.1.5', '10.20.1.9'), false);
    assert.equal(await allowed('ccmni1', '100.70.1.5', '100.70.1.9'), false);
  });

  test('trang chứng chỉ', async () => {
    const page = await tell({ do: 'certpage', path: '/' });
    assert.match(page.body, /https:\/\/100\.64\.0\.9:8443/);
    const crt = await tell({ do: 'certpage', path: '/chung-chi.crt' });
    assert.equal(crt.type, 'application/x-x509-ca-cert');
    assert.equal(crt.body, ca);
    assert.equal((await tell({ do: 'certpage', path: '/ca.key' })).status, 404);
  });

  test('gõ chữ có dấu, xóa lùi và chèn giữa', async () => {
    const edit = async (text, a, b, steps) => { const r = await tell({ do: 'edit', text, a, b, steps }); return [r.text, r.at]; };
    assert.deepEqual(await edit('', 0, 0, ['tieng', null, null, null, null, 'iếng']), ['tiếng', 5]);
    assert.deepEqual(await edit('Xin bạn', 4, 4, ['chào ']), ['Xin chào bạn', 9]);
    assert.deepEqual(await edit('Xin chào bạn', 8, 8, [null, 'o', '!']), ['Xin chào! bạn', 9]);
    assert.deepEqual(await edit('một hai', 0, 3, ['ba']), ['ba hai', 2]);
    assert.deepEqual(await edit('một hai', 7, 4, [null]), ['một ', 4]);
    assert.deepEqual(await edit('viê\u0323t', -1, -1, [null, null]), ['vi', 2]);
    assert.deepEqual(await edit('ok 👍', -1, -1, [null]), ['ok ', 3]);
    assert.deepEqual(await edit('', 0, 0, [null]), ['', 0]);
    assert.deepEqual(await edit('abc', 3, 3, ['<', '<', 'x', '>', 'y']), ['axbyc', 4]);
  });

  test('ngón tay: chạm rồi mới gõ, cuộn liền mạch, giữ rồi mới kéo', async () => {
    const run = async (acts) => (await tell({ do: 'hands', acts })).log;
    const at = { x: 0.5, y: 0.5 };
    assert.deepEqual(await run([{ t: 'tap', ...at }, { t: 'text', s: 'a' }, { t: 'text', s: 'b' }, { t: 'tap', ...at, button: 'right' }, { t: 'text', s: 'c' }]),
      [{ tap: [500, 1000], count: 1, ms: 50 }, { edit: ['a', 'b'] }, { tap: [500, 1000], count: 1, ms: 600 }, { edit: ['c'] }]);

    const checkChain = (log) => { // mỗi đoạn nối phải bắt đầu đúng chỗ đoạn trước dừng, và không bao giờ bỏ quên ngón trên màn hình
      let last = null;
      for (const s of log.filter((l) => l.go)) {
        assert.equal(s.more, last !== null);
        if (last) assert.deepEqual(s.go.slice(0, 2), last);
        last = s.hold ? s.go.slice(2) : null;
      }
      assert.equal(last, null);
    };
    const drag = await run([{ t: 'down', ...at }, { t: 'drag', x: 0.6, y: 0.5 }, { t: 'drag', x: 0.7, y: 0.5 }, { t: 'up' }]);
    checkChain(drag);
    assert.equal(drag[0].ms, 500);
    assert.deepEqual(drag.at(-1).go.slice(2), [700, 1000]);

    const scroll = await run([{ t: 'scroll', ...at, dy: 300 }, { t: 'scroll', ...at, dy: 2500 }]);
    checkChain(scroll);
    const moved = scroll.reduce((n, s) => n + s.go[3] - s.go[1], 0);
    assert.equal(moved, 2800);
    assert.ok(scroll.every((s) => s.go[1] >= 200 && s.go[3] <= 1800), 'không vuốt từ mép màn hình');
    checkChain(await run([{ t: 'scroll', ...at, dy: -100 }, { t: 'tap', ...at }]));
  });

  test('gỡ mọi iPhone thì khóa cũ hết dùng được', async () => {
    await tell({ do: 'revoke' });
    assert.equal((await get('/api/status')).status, 401);
    assert.equal((await call('/api/login')).json.password, false);
  });
});
