// Phần riêng của Windows mà kiểm được trên máy khác. Hình, chuột, bàn phím, bộ cài phải thử trên Windows thật.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { X509Certificate } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, get } from 'node:https';
import { createConnection } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { promptFor } from '../server/brain.mjs';
import { Bridge, door, enter, hasDoor, openDoor } from '../server/bridge.mjs';
import { Commands } from '../server/commands.mjs';
import { folders, routeOf, windows, windowsShell } from '../server/system.mjs';
import { Certs, ownCA, ownLeaf } from '../server/tls.mjs';
import { isPrivatePath, safeName } from '../server/transfer.mjs';

const APPS = [{ name: 'Google Chrome', path: 'shell:AppsFolder\\Chrome', id: 'chrome.exe', pid: 9 }, { name: 'Tailscale', path: 'shell:AppsFolder\\ts', id: 'tailscale-ipn.exe', pid: 5 }];

const CARDS = { wifi: { id: '{W}', wifi: true, real: true }, wire: { id: '{E}', wifi: false, real: true }, vpn: { id: '{V}', wifi: false, real: false } };

function setup(steps = [], net = { wifi: false }) {
  const calls = [];
  const ran = [];
  const commands = new Commands({ tools: 'T', system: windows, lock: () => true, pace: 0, waitMs: 1500,
    run: async (file, args) => {
      calls.push([file, ...args].join(' '));
      if (args[0] === 'apps') return { code: 0, stdout: JSON.stringify(APPS) };
      if (args[0] === 'wifi') return { code: 0, stdout: args[1] ? '' : typeof net === 'string' ? net : JSON.stringify(net) };
      return { code: 0, stdout: args[0] === 'volume' ? '{"volume":40,"muted":false}' : 'on\n' };
    },
    look: async (command) => { ran.push(command); return 'thấy rồi'; },
    shell: async (command, _t, boxed) => { ran.push([command, boxed]); return { ok: true, output: '' }; },
    brain: () => ({ ask: async () => steps.shift(), close: () => {} }) });
  return { commands, calls, ran, ask: (text) => commands.handle('/api/command', { text }), yes: (r) => commands.handle('/api/run', { id: r.proposal.id }) };
}

test('bảng bật tắt trên Windows: máy không có Wi-Fi thì ẩn, chưa có số liệu thì lấy ứng dụng đang mở', async () => {
  const { commands, ask, calls } = setup();
  const s = await commands.state();
  assert.deepEqual([s.volume, s.sound, s.dark, s.wifi], [40, true, true, null]);
  assert.equal(s.often.length, 2);
  assert.match((await ask('tắt wifi')).say, /không có Wi-Fi/);
  assert.match((await ask('tắt tailscale')).say, /mất kết nối/);
  await ask('mở chrome');
  assert.ok(calls.includes('T open shell:AppsFolder\\Chrome'));
});

test('Wi-Fi trên Windows: tắt được khi máy đi dây, từ chối khi đang dùng Wi-Fi hoặc không chắc', async () => {
  const net = (best, ...links) => ({ wifi: true, on: true, best, links });
  const wired = setup([], net('{E}', CARDS.wire, CARDS.wifi));
  assert.equal((await wired.commands.state()).wifi, true);
  assert.equal((await wired.ask('tắt wifi')).ok, true);
  assert.ok(wired.calls.includes('T wifi off'));
  for (const [why, n] of [['đang dùng Wi-Fi', net('{W}', CARDS.wire, CARDS.wifi)], ['VPN chạy trên Wi-Fi', net('{V}', CARDS.vpn, CARDS.wifi)], ['không thấy đường nào', net('')], ['chỉ thấy máy ảo', net('{V}', CARDS.vpn)]]) {
    const { ask, calls } = setup([], n);
    assert.equal((await ask('tắt wifi')).ok, false, why);
    assert.ok(!calls.includes('T wifi off'), why);
    assert.equal((await ask('bật wifi')).ok, true, why);
  }
  const broken = setup([], 'hỏng');
  assert.equal((await broken.commands.state()).wifi, null);
  assert.equal((await broken.ask('tắt wifi')).ok, false);
});

test('tìm đường vào mạng: VPN đi trên dây thì không tính là Wi-Fi', () => {
  assert.equal(routeOf({ best: '{V}', links: [CARDS.vpn, CARDS.wire] }), '{E}');
  assert.equal(routeOf({ best: '{E}', links: [CARDS.wire, CARDS.wifi] }), '{E}');
  assert.equal(routeOf({}), undefined);
});

test('ứng dụng hay dùng: theo số lần mở, bỏ thứ ít mở hoặc lâu không dùng', async () => {
  const app = (path, runs, days) => ({ path, runs, days });
  const many = Array.from({ length: 15 }, (_, i) => app(`n${i}`, 3, 1));
  assert.deepEqual(await windows('T').often([app('ít', 2, 0), app('cũ', 90, 31), { path: 'chưa mở' }, app('vừa', 5, 2), app('nhiều', 40, 30)]), ['nhiều', 'vừa']);
  assert.equal((await windows('T').often(many)).length, 12);
});

test('Windows không có hộp khóa: xem hay chạy gì cũng phải được duyệt trước', async () => {
  for (const [kind, command] of [['look', 'Get-Process'], ['run', "New-Item 'a.txt'"], ['run', "may open 'C:\\Users\\a\\b.pdf'"]]) {
    const { ask, yes, ran, calls } = setup([{ kind, text: 'x', danger: false, command }, { kind: 'answer', text: 'xong', danger: false }]);
    const r = await ask('làm giúp việc này');
    assert.equal(r.proposal?.command, command);
    assert.equal(ran.length + calls.filter((c) => c.startsWith('T open')).length, 0, 'chưa duyệt thì chưa chạy');
    assert.equal((await yes(r)).say, 'xong');
    if (command.startsWith('may')) assert.ok(calls.includes('T open C:\\Users\\a\\b.pdf'));
    else assert.deepEqual(ran, [kind === 'look' ? command : [command, false]]);
  }
});

test('bấm Thôi thì lệnh xem cũng không chạy', async () => {
  const { ask, ran, commands } = setup([{ kind: 'look', text: 'x', danger: false, command: 'Get-Process' }, { kind: 'answer', text: 'xong', danger: false }]);
  const r = await ask('làm giúp việc này');
  assert.match((await commands.handle('/api/stop', { id: r.job })).say, /chưa chạy/);
  assert.deepEqual(ran, []);
});

test('lời dặn cho Claude nói thật là không có hộp khóa, và chỉ riêng Windows nói vậy', () => {
  const w = promptFor('windows', 'T');
  assert.match(w, /KHÔNG có hộp khóa/);
  assert.doesNotMatch(w, /lệnh chạy trong hộp khóa/);
  for (const os of ['mac', 'ubuntu']) assert.match(promptFor(os, 'T'), /lệnh chạy trong hộp khóa/);
  assert.ok(w.length < 20_000, 'Windows giới hạn độ dài dòng lệnh');
});

test('PowerShell nhận nguyên vẹn lệnh có dấu và ngoặc kép', () => {
  const [file, args] = windowsShell('Write-Output "Từ iPhone"');
  assert.match(file, /powershell\.exe$/);
  assert.match(Buffer.from(args.at(-1), 'base64').toString('utf16le'), /\nWrite-Output "Từ iPhone"$/);
});

test('thư mục do phần nền báo, tên file và đường dẫn kiểu Windows', () => {
  assert.deepEqual(folders('/x', false, '["C:\\\\Users\\\\a\\\\OneDrive\\\\Desktop"]'), ['C:\\Users\\a\\OneDrive\\Desktop']);
  assert.deepEqual(['a?b.txt', 'CON.txt', 'tên. ', 'ổn.pdf'].map((n) => safeName(n, true)), ['a_b.txt', '_CON.txt', 'tên', 'ổn.pdf']);
  for (const p of ['..\\b', 'D:\\a', 'AppData\\Local\\x', '.ssh\\id', 'a\\.env', 'a\\b.pem', 'a.txt:an']) assert.ok(isPrivatePath(p, true), p);
  assert.ok(!isPrivatePath('Documents\\báo cáo.docx', true));
});

const openssl = ['/opt/homebrew/bin/openssl', '/usr/bin/openssl'].find((p) => existsSync(p));
const dir = () => mkdtempSync(join(tmpdir(), 'dkm-tls-'));
/** openssl có nhận chứng chỉ này không. Trả về lời báo lỗi, hoặc null nếu nhận. */
function refused(d, ca, leaf) {
  writeFileSync(join(d, 'a.crt'), ca);
  writeFileSync(join(d, 'b.crt'), leaf);
  try { execFileSync(openssl, ['verify', '-x509_strict', '-purpose', 'sslserver', '-CAfile', join(d, 'a.crt'), join(d, 'b.crt')], { stdio: 'pipe' }); return null; }
  catch (err) { return `${err.stdout}${err.stderr}`; }
}

test('chứng chỉ tự viết: openssl nhận, đủ giới hạn, và không ký được cho trang web khác', { skip: !openssl }, () => {
  const d = dir();
  const ca = ownCA('Thử (may-tinh.local)');
  assert.equal(refused(d, ca.crt, ownLeaf(ca, 'Thử (may-tinh.local)', 'may-tinh.local', ['192.168.1.5', '100.88.1.2']).crt), null);
  const text = execFileSync(openssl, ['x509', '-in', join(d, 'a.crt'), '-noout', '-text'], { encoding: 'utf8' });
  for (const want of [/Name Constraints: critical/, /DNS:local/, /IP:100\.64\.0\.0\/255\.192\.0\.0/, /IP:172\.16\.0\.0\/255\.240\.0\.0/, /CA:TRUE, pathlen:0/, /Certificate Sign, CRL Sign/]) assert.match(text, want);
  assert.match(refused(d, ca.crt, ownLeaf(ca, 'Thử (may-tinh.local)', 'google.com', []).crt), /permitted subtree violation/);
  assert.match(refused(d, ca.crt, ownLeaf(ca, 'Thử (may-tinh.local)', 'a.local', ['8.8.8.8']).crt), /permitted subtree violation/);
});

test('chứng chỉ Face ID tự viết: đúng tên Tailscale thì nhận, tên khác và .local thì không', { skip: !openssl }, () => {
  const name = `${'a'.repeat(50)}.duoi-thu.ts.net`; // dài hơn 64 chữ
  const d = dir();
  const certs = new Certs(d, name, true, name);
  const { cert } = certs.current([]);
  const ca = readFileSync(certs.caPath, 'utf8');
  assert.equal(new X509Certificate(cert).checkHost(name), name);
  assert.equal(refused(d, ca, cert), null);
  const signer = { key: readFileSync(join(certs.dir, 'ca.key')) }, issuer = readFileSync(join(certs.dir, 'ca.name'), 'utf8');
  for (const other of ['may-tinh.local', 'may-khac.duoi-thu.ts.net', 'google.com']) assert.match(refused(d, ca, ownLeaf(signer, issuer, other, []).crt), /permitted subtree violation/, other);
  assert.match(issuer, /Face ID/);
});

test('chứng chỉ tự viết dùng được cho kết nối thật, và chỉ làm lại khi địa chỉ đổi', async () => {
  const certs = new Certs(dir(), 'may-tinh.local', true);
  const { key, cert, changed } = certs.current(['192.168.1.5']);
  assert.equal(changed, true);
  assert.equal(certs.current(['192.168.1.5']).changed, false);
  assert.equal(certs.current(['192.168.1.6']).changed, true);
  const days = (new Date(new X509Certificate(cert).validTo) - Date.now()) / 864e5;
  assert.ok(days > 390 && days <= 398, 'iPhone chỉ nhận chứng chỉ tối đa 398 ngày');
  const server = createServer({ key, cert, minVersion: 'TLSv1.2' }, (_q, r) => r.end('ok'));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const ask = (ca) => new Promise((ok, bad) => get({ host: '127.0.0.1', port: server.address().port, ca, agent: false }, (r) => { r.resume(); ok(r.statusCode); }).on('error', bad));
  assert.equal(await ask(readFileSync(certs.caPath)), 200);
  await assert.rejects(ask(ownCA('Kẻ khác').crt));
  server.close();
});

// --- Dùng chung chat với VS Code ---

const wait = async (ok) => { for (const end = Date.now() + 4000; !ok(); await new Promise((r) => setTimeout(r, 15))) assert.ok(Date.now() < end, 'chờ quá lâu'); };

/** Mở một cửa kiểu Windows. Trên máy khác thì đặt cửa trong thư mục tạm, còn lại y hệt. */
async function windowsDoor(t) {
  const home = mkdtempSync(process.platform === 'win32' ? join(tmpdir(), 'dkm-') : '/tmp/dkm-');
  const before = process.env.DKM_DOORS;
  process.env.DKM_DOORS = home;
  const down = [];
  const bridge = new Bridge((s) => down.push(JSON.parse(s)), () => {}, false);
  const server = openDoor(process.pid, bridge, true, ...(process.platform === 'win32' ? [] : [`${home}/`]));
  t.after(() => { server.close(); if (before === undefined) delete process.env.DKM_DOORS; else process.env.DKM_DOORS = before; rmSync(home, { recursive: true, force: true }); });
  await wait(() => hasDoor(process.pid, true));
  return { bridge, down, ...JSON.parse(readFileSync(door(process.pid, true), 'utf8')) };
}
const listen = (conn) => { const got = { text: '', closed: false }; conn.on('data', (d) => { got.text += d; }).on('close', () => { got.closed = true; }).on('error', () => {}); return got; };

test('cửa kiểu Windows: đưa đúng mã thì vào được và nhắn được', async (t) => {
  const { bridge, down } = await windowsDoor(t);
  bridge.fromClaude('{"type":"system","subtype":"init"}\n');
  const conn = enter(process.pid, true);
  t.after(() => conn.destroy());
  const got = listen(conn);
  await wait(() => got.text.includes('init'));
  conn.write('{"type":"user","message":"chào"}\n');
  await wait(() => down.length === 1);
  assert.equal(down[0].message, 'chào');
});

test('cửa kiểu Windows: sai mã hoặc không đưa mã thì không nghe được gì, không nhắn được gì', async (t) => {
  const { bridge, down, path, key } = await windowsDoor(t);
  assert.match(path, /dieu-khien-[0-9a-f]{32}$/);
  assert.ok(key.length >= 43);
  bridge.fromClaude('{"type":"system","subtype":"init","bi_mat":1}\n');
  const tries = [`${'x'.repeat(key.length)}\n`, `${'đ'.repeat(key.length)}\n`, '\n', '{"type":"user"}\n', `sai\n${key}\n{"type":"user"}\n`].map((s) => { const c = createConnection(path); const got = listen(c); c.write(s); return got; });
  const silent = listen(createConnection(path)); // chỉ ngồi nghe
  bridge.fromClaude('{"type":"assistant","bi_mat":2}\n');
  await wait(() => [...tries, silent].every((g) => g.closed));
  assert.deepEqual([...tries, silent].map((g) => g.text), Array(6).fill(''));
  assert.deepEqual(down, []);
});

test('phần nối đưa nguyên vẹn tham số khó và mã thoát', () => {
  const args = ['một hai', 'có "ngoặc"', 'C:\\thư mục\\', '\\\\"', '', '--x=a b\\'];
  const r = spawnSync(process.execPath, [join(import.meta.dirname, '../server/bridge.mjs'), process.execPath, '-e', 'console.log(JSON.stringify(process.argv.slice(1))); process.exit(7)', '--', ...args], { encoding: 'utf8' });
  assert.deepEqual(JSON.parse(r.stdout), args);
  assert.equal(r.status, 7);
});

// --- Phép tính viết bằng C# ---
// Cần bộ .NET để chạy: DKM_DOTNET=/đường/dẫn/dotnet npm test. Không có thì bỏ qua.

const dotnet = process.env.DKM_DOTNET;
test('phép tính trong Pure.cs: tham số, chỗ cửa sổ, sổ ứng dụng, đổi tiếng', { skip: !dotnet && 'chưa chỉ chỗ bộ .NET bằng DKM_DOTNET' }, () => {
  const d = mkdtempSync(join(tmpdir(), 'dkm-cs-'));
  const root = join(dotnet, '..');
  const last = (p) => join(p, readdirSync(p).sort().at(-1));
  const lib = last(join(root, 'shared/Microsoft.NETCore.App'));
  const refs = readdirSync(lib).filter((f) => /^(System\..*|mscorlib|netstandard)\.dll$/.test(f) && !/Native/.test(f)).map((f) => `/r:${join(lib, f)}`);
  const env = { ...process.env, DOTNET_ROOT: root, DOTNET_CLI_TELEMETRY_OPTOUT: '1' };
  execFileSync(dotnet, [join(last(join(root, 'sdk')), 'Roslyn/bincore/csc.dll'), '/nologo', '/noconfig', '/nostdlib', '/langversion:5', `/out:${join(d, 'thu.dll')}`, ...refs, join(import.meta.dirname, '../windows/Pure.cs'), join(import.meta.dirname, '../windows/thu/Pure.thu.cs')], { env });
  writeFileSync(join(d, 'thu.runtimeconfig.json'), JSON.stringify({ runtimeOptions: { framework: { name: 'Microsoft.NETCore.App', version: lib.split('/').at(-1) } } }));
  const r = spawnSync(dotnet, [join(d, 'thu.dll')], { encoding: 'utf8', env });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /^đủ \d+ phép thử$/m);
});

// Dựng thử đúng những lệnh csc trong bộ cài, với bộ thư viện .NET Framework (gói Microsoft.NETFramework.ReferenceAssemblies trên NuGet).
const netfx = process.env.DKM_NETFX;
test('mọi chương trình Windows trong bộ cài đều dựng được bằng C# 5', { skip: !(dotnet && netfx) && 'cần DKM_DOTNET và DKM_NETFX' }, () => {
  const d = mkdtempSync(join(tmpdir(), 'dkm-exe-'));
  const root = join(import.meta.dirname, '../windows');
  const sdk = join(dotnet, '../sdk');
  const csc = join(sdk, readdirSync(sdk).sort().at(-1), 'Roslyn/bincore/csc.dll');
  const lines = [...readFileSync(join(root, 'cai-dat.ps1'), 'utf8').matchAll(/& '?\$csc'? (\/nologo .*?\.cs)(?= \||\n)/g)].map((m) => m[1].split(' '));
  assert.deepEqual(lines.map((l) => l.find((a) => a.startsWith('/out:'))), ['/out:DieuKhien.exe', '/out:cau-noi.exe', '/out:mo-khoa.exe']);
  for (const line of lines) {
    const args = line.map((a) => (a.startsWith('/out:') ? `/out:${join(d, a.slice(5))}` : a.startsWith('/r:') ? `/r:${join(netfx, a.slice(3))}` : a));
    const r = spawnSync(dotnet, [csc, '/noconfig', '/nostdlib', '/langversion:5', ...['mscorlib', 'System', 'System.Core'].map((n) => `/r:${join(netfx, `${n}.dll`)}`), ...args], { cwd: root, encoding: 'utf8', env: { ...process.env, DOTNET_ROOT: join(dotnet, '..') } });
    assert.equal(r.status, 0, r.stdout + r.stderr);
  }
});
