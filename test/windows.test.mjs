// Phần riêng của Windows mà kiểm được trên máy khác. Hình, chuột, bàn phím, bộ cài phải thử trên Windows thật.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { X509Certificate } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer, get } from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { promptFor } from '../server/brain.mjs';
import { Commands } from '../server/commands.mjs';
import { folders, windows, windowsShell } from '../server/system.mjs';
import { Certs, ownCA, ownLeaf } from '../server/tls.mjs';
import { isPrivatePath, safeName } from '../server/transfer.mjs';

const APPS = [{ name: 'Google Chrome', path: 'shell:AppsFolder\\Chrome', id: 'chrome.exe', pid: 9 }, { name: 'Tailscale', path: 'shell:AppsFolder\\ts', id: 'tailscale-ipn.exe', pid: 5 }];

function setup(steps = []) {
  const calls = [];
  const ran = [];
  const commands = new Commands({ tools: 'T', system: windows, lock: () => true, pace: 0, waitMs: 1500,
    run: async (file, args) => {
      calls.push([file, ...args].join(' '));
      if (args[0] === 'apps') return { code: 0, stdout: JSON.stringify(APPS) };
      return { code: 0, stdout: args[0] === 'volume' ? '{"volume":40,"muted":false}' : 'on\n' };
    },
    look: async (command) => { ran.push(command); return 'thấy rồi'; },
    shell: async (command, _t, boxed) => { ran.push([command, boxed]); return { ok: true, output: '' }; },
    brain: () => ({ ask: async () => steps.shift(), close: () => {} }) });
  return { commands, calls, ran, ask: (text) => commands.handle('/api/command', { text }), yes: (r) => commands.handle('/api/run', { id: r.proposal.id }) };
}

test('bảng bật tắt trên Windows: chưa có Wi-Fi, ứng dụng hay dùng là những cái đang mở', async () => {
  const { commands, ask, calls } = setup();
  const s = await commands.state();
  assert.deepEqual([s.volume, s.sound, s.dark, s.wifi], [40, true, true, null]);
  assert.equal(s.often.length, 2);
  assert.match((await ask('tắt wifi')).say, /Trên Windows chưa bật tắt được Wi-Fi/);
  assert.match((await ask('tắt tailscale')).say, /mất kết nối/);
  await ask('mở chrome');
  assert.ok(calls.includes('T open shell:AppsFolder\\Chrome'));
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
