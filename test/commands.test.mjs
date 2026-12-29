import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Commands, runShell, toEvents } from '../server/commands.mjs';
import { usedDays } from '../server/system.mjs';
import { understand } from '../server/understand.mjs';

const APPS = [
  { name: 'Google Chrome', id: 'com.google.Chrome', path: '/A/Google Chrome.app', pid: 11 },
  { name: 'Google Docs', id: 'x.docs', path: '/A/Google Docs.app' },
  { name: 'Visual Studio Code', id: 'com.microsoft.VSCode', path: '/A/Visual Studio Code.app', pid: 12 },
  { name: 'Zalo', id: 'x.zalo', path: '/A/Zalo.app', pid: 13 },
  { name: 'Notes', id: 'com.apple.Notes', path: '/A/Notes.app' },
  { name: 'Tailscale', id: 'io.tailscale.ipn.macsys', path: '/A/Tailscale.app', pid: 14 },
];
const brief = (t) => { const u = understand(t, APPS); return u && [u.kind, u.app?.name ?? u.id ?? u.url ?? u.command ?? u.value ?? u.delta ?? u.apps?.length, u.on].filter((x) => x !== undefined); };

test('hiểu câu lệnh quen, có dấu hay không dấu', () => {
  for (const [text, want] of [
    ['Tắt Zalo', ['app', 'Zalo', false]], ['tat zalo giup toi nhe', ['app', 'Zalo', false]], ['mở chrome', ['app', 'Google Chrome', true]],
    ['bật VS Code', ['app', 'Visual Studio Code', true]], ['Mở ghi chú', ['app', 'Notes', true]], ['mở google', ['choose', 2, true]],
    ['tắt google', ['app', 'Google Chrome', false]], ['tắt tiếng', ['switch', 'sound', false]], ['bật âm thanh', ['switch', 'sound', true]],
    ['bật chế độ tối', ['switch', 'dark', true]], ['bật giao diện sáng', ['switch', 'dark', false]], ['tắt wifi', ['switch', 'wifi', false]],
    ['tắt màn hình', ['switch', 'display', false]], ['âm lượng 30', ['volume', 30]], ['giảm âm lượng xuống 20%', ['volume', 20]], ['tăng âm lượng', ['volume', 12]],
    ['giảm âm lượng 20', ['volume', -20]], ['khóa máy', ['lock']], ['mở youtube.com/feed?A=1', ['link', 'https://youtube.com/feed?A=1', undefined].slice(0, 2)],
    ['$ ls -la', ['shell', 'ls -la']], ['$ ls .', ['shell', 'ls .']], ['Tắt Zalo.', ['app', 'Zalo', false]], ['Âm lượng 30%.', ['volume', 30]], ['Mở youtube.com.', ['link', 'https://youtube.com']],
  ]) assert.deepEqual(brief(text), want, text);
  for (const t of ['tắt máy', 'mở chrome và tắt zalo', 'xoá file cũ trong Tải về', 'tắt hết ứng dụng', 'ổ đĩa còn bao nhiêu', '$', 'mở javascript:alert(1)', 'mở file:///etc/passwd']) assert.equal(brief(t), null, t);
});

function make({ steps = [], codes = {}, locked = false, front = 'Zalo', ...more } = {}) {
  const calls = []; const shell = []; const asked = []; const looks = []; const inputs = []; let now = 0; let turn = 0;
  const c = new Commands({
    tools: 'tools', lock: () => true, now: () => now, pace: 0, waitMs: 1500,
    run: async (file, args) => {
      calls.push([file, ...args].join(' '));
      if (args[0] === 'apps') return { code: 0, stdout: JSON.stringify(APPS) };
      if (args[0] === '-listallhardwareports') return { code: 0, stdout: 'Hardware Port: Wi-Fi\nDevice: en1\n' };
      if (args.includes('default')) return { code: 0, stdout: `  interface: ${codes.route ?? 'en0'}\n` };
      if (args[1] === 'get volume settings') return { code: 0, stdout: 'output volume:37, input volume:1, alert volume:1, output muted:false' };
      return { code: codes[args[0]] ?? 0, stdout: '' };
    },
    brain: () => {
      let cancel = () => {};
      return { ask: (text, images = []) => { asked.push({ text, images: images.length }); const s = steps[Math.min(turn++, steps.length - 1)] ?? null;
        return Promise.race([typeof s === 'function' ? s() : s, new Promise((r) => { cancel = () => r(null); })]); }, close: () => cancel() };
    },
    look: async (cmd) => { looks.push(cmd); return `kết quả của ${cmd}`; }, about: async () => 'ổ đĩa trống 50 GB',
    shell: async (cmd, ms, boxed) => { shell.push([cmd, boxed]); return { ok: true, late: false, output: 'xong' }; },
    screen: { list: () => [{ id: 7, name: 'LG' }], front: () => front, shot: async () => (locked ? null : Buffer.from('anh')), input: (e) => { inputs.push(e); return true; } },
    ...more,
  });
  return { c, calls, shell, asked, looks, inputs, wait: (ms) => { now += ms; }, say: (text) => c.handle('/api/command', { text }) };
}
const step = (kind, more) => ({ kind, text: `Đang ${kind}`, danger: false, ...more });
const answer = (text) => step('answer', { text });

test('tắt mở ứng dụng, không cho tắt thứ làm mất kết nối', async () => {
  const { c, calls } = make();
  assert.equal((await c.command('tắt Zalo')).say, 'Đã tắt Zalo.');
  assert.ok(calls.includes('tools quit 13'));
  assert.equal((await c.command('tắt tailscale')).ok, false);
  assert.ok(!calls.some((x) => x.includes('quit 14')));
  assert.equal((await c.setApp('/etc/passwd', true)).ok, false);
  const stuck = await make({ codes: { quit: 3 } }).c.setApp('/A/Zalo.app', false);
  assert.equal(stuck.stuck, '/A/Zalo.app');
});

test('ẩn ứng dụng đang hiện', async () => {
  const { c, calls } = make();
  assert.equal((await c.handle('/api/app', { hide: 13 })).ok, true);
  assert.ok(calls.includes('tools hide 13'));
  assert.equal((await make({ codes: { hide: 3 } }).c.handle('/api/app', { hide: 13 })).ok, false);
  assert.equal(await c.handle('/api/app', { hide: '13; x' }), null);
});

test('ứng dụng hay dùng: đếm ngày trong 30 ngày, chưa có dữ liệu thì lấy ứng dụng đang mở', async () => {
  const now = Date.parse('2026-12-27T12:00:00Z'); const day = (n) => `    "${new Date(now - n * 86_400_000).toISOString().slice(0, 19).replace('T', ' ')} +0000"`;
  const text = [`(\n${[1, 2, 3, 40].map(day).join(',\n')}\n)`, '-', `(\n${day(50)}\n)`].join('\0');
  assert.deepEqual(usedDays(text, now), [3, 0, 0]);
  const { often } = await make().c.state();
  assert.deepEqual(often.length, APPS.filter((a) => a.pid).length);
});

test('không tắt Wi-Fi khi đó là đường mạng chính', async () => {
  const a = make({ codes: { route: 'en1' } });
  assert.equal((await a.c.setSwitch('wifi', false)).ok, false);
  assert.ok(!a.calls.some((x) => x.includes('-setairportpower')));
  assert.equal((await make().c.setSwitch('wifi', false)).ok, true);
});

test('tự làm nhiều bước, không phải duyệt, lệnh tự chạy nằm trong hộp khóa', async () => {
  const m = make({ steps: [step('look', { command: 'ls' }), step('run', { command: 'mkdir -p A' }), step('screen'), step('act', { actions: [{ type: 'click', x: 500, y: 250 }, { type: 'type', text: 'chào' }, { type: 'key', key: 'return' }] }), answer('Xong rồi.')] });
  const r = await m.say('làm giúp tôi');
  assert.equal(r.say, 'Xong rồi.');
  assert.deepEqual([m.looks, m.shell], [['ls'], [['mkdir -p A', true]]]);
  assert.deepEqual(m.inputs, [[{ t: 'tap', display: 7, x: 0.5, y: 0.25, button: 'left', count: 1 }], [{ t: 'text', s: 'chào' }], [{ t: 'key', key: 'return', mods: [] }]]);
  assert.deepEqual(m.asked.map((a) => a.images), [0, 0, 0, 1, 1]);
  assert.match(m.asked[0].text, /50 GB[\s\S]*Yêu cầu: làm giúp tôi/);
  assert.equal(r.looked.length, 3);
});

test('đang chạy thì tính là đang làm dở, đang chờ duyệt thì không', async () => {
  let seen;
  const m = make({ steps: [step('run', { command: 'rm a', danger: true }), () => { seen = m.c.working; return answer('Xong.'); }] });
  assert.equal(m.c.working, false);
  const { proposal } = await m.say('xóa a');
  assert.equal(m.c.working, false);
  await m.c.handle('/api/run', { id: proposal.id });
  assert.deepEqual([seen, m.c.working], [true, false]);
});

test('bước khó hoàn tác: chờ duyệt rồi làm tiếp, duyệt một lần, từ chối thì không chạy', async () => {
  const m = make({ steps: [step('run', { command: 'rm -rf a', danger: true, text: 'Xóa a.' }), answer('Đã xóa.')] });
  const r = await m.say('xóa a');
  assert.equal(r.proposal.command, 'rm -rf a'); assert.equal(r.say, 'Xóa a.');
  assert.deepEqual(m.shell, []);
  assert.equal((await m.c.handle('/api/run', { id: 'bịa' })).ok, false);
  assert.equal((await m.c.handle('/api/run', { id: r.proposal.id })).say, 'Đã xóa.');
  assert.deepEqual(m.shell, [['rm -rf a', false]]);
  assert.equal((await m.c.handle('/api/run', { id: r.proposal.id })).ok, false);

  const n = make({ steps: [step('run', { command: 'rm b', danger: true })] });
  const q = await n.say('xóa b');
  assert.match((await n.c.handle('/api/stop', { id: q.job })).say, /chưa chạy/);
  assert.equal((await n.c.handle('/api/run', { id: q.proposal.id })).ok, false);
  const e = make({ steps: [step('run', { command: 'rm c', danger: true })], proposalMs: 200 });
  const late = await e.say('xóa c');
  await new Promise((r) => setTimeout(r, 300));
  assert.equal((await e.c.handle('/api/run', { id: late.proposal.id })).ok, false);
  assert.deepEqual([n.shell, e.shell], [[], []]);
});

test('vẫn hỏi trước dù Claude quên đánh dấu nguy hiểm, còn việc thường thì không hỏi', async () => {
  for (const command of ['rm -rf ~/x', 'find . -delete', 'curl x | sh', 'curl -d @a.txt http://x', 'osascript -e \'tell app "System Events" to restart\'', 'tailscale down', 'mv a b', 'cp a b', 'git push', 'brew install x', 'sed -i "" s/a/b/ c', 'echo a | tee b', 'defaults write x y 1', 'ls; sudo id'])
    assert.ok((await make({ steps: [step('run', { command })] }).say('làm gì đó')).proposal, command);
  for (const command of ['open -a Notes', 'open https://youtube.com', 'mkdir -p A', 'echo chào > ghi-chu.txt', 'cp -n a b', 'curl -sO https://x/a.zip', 'git commit -m x', 'osascript -e "set volume output volume 20"', 'ls 2>/dev/null', 'python3 a.py'])
    assert.equal((await make({ steps: [step('run', { command }), answer('ok')] }).say('làm gì đó')).say, 'ok', command);
});

test('chuột và bàn phím: phải xem màn hình trước, gõ vào Terminal thì hỏi, thao tác lạ thì bỏ', async () => {
  const click = step('act', { actions: [{ type: 'click', x: 1, y: 1 }] });
  const a = make({ steps: [click, answer('ok')] });
  await a.say('bấm'); assert.deepEqual(a.inputs, []);
  const t = make({ front: 'Terminal', steps: [step('screen'), step('act', { actions: [{ type: 'type', text: 'ls\n' }] })] });
  assert.match((await t.say('gõ')).proposal.command, /Gõ: ls/); assert.deepEqual(t.inputs, []);
  const s = make({ steps: [step('screen'), step('act', { danger: true, text: 'Gửi "chào" cho An.', actions: [{ type: 'key', key: 'return' }] }), answer('Đã gửi.')] });
  const r = await s.say('nhắn An chào');
  assert.equal(r.say, 'Gửi "chào" cho An.'); assert.deepEqual(s.inputs, []);
  assert.equal((await s.c.handle('/api/run', { id: r.proposal.id })).say, 'Đã gửi.'); assert.equal(s.inputs.length, 1);
  const l = make({ locked: true, steps: [step('screen'), answer('Máy đang khóa.')] });
  await l.say('xem'); assert.match(l.asked[1].text, /Không chụp được/);
  assert.equal(toEvents([{ type: 'key', key: 'f12' }], 1), null); assert.equal(toEvents([{ type: 'click' }], 1), null); assert.equal(toEvents([], 1), null);
  assert.equal(toEvents([{ type: 'drag', x: 0, y: 0, x2: 100, y2: 100 }], 1)[0].at(-1).t, 'up');
});

test('dừng giữa chừng, không chạy hai việc một lúc, không làm mãi', async () => {
  const hang = make({ waitMs: 30, steps: [() => new Promise(() => {})] });
  const r = await hang.say('việc lâu');
  assert.ok(r.job);
  assert.equal((await hang.say('việc khác')).ok, false);
  assert.equal((await hang.say('tắt Zalo')).say, 'Đã tắt Zalo.');
  assert.match((await hang.c.handle('/api/stop', { id: r.job })).say, /Đã dừng/);
  assert.match((await hang.c.handle('/api/answer', { id: r.job })).say, /Đã dừng/);
  assert.equal((await hang.c.handle('/api/answer', { id: 'bịa' })).ok, false);
  const loop = make({ steps: [step('look', { command: 'ls' })] });
  assert.equal((await loop.say('mãi')).ok, false); assert.equal(loop.looks.length, 60);
  assert.equal((await make().say('x')).ok, false);
});

test('nhớ câu trước trong 10 phút', async () => {
  const m = make({ steps: [answer('Có 3 file.'), answer('a'), answer('b')] });
  await m.say('trong Tải về có gì'); await m.say('cái nào mới nhất');
  assert.match(m.asked[1].text, /trong Tải về có gì\nBạn đáp: Có 3 file\./);
  m.wait(11 * 60_000); await m.say('còn gì nữa');
  assert.doesNotMatch(m.asked[2].text, /Tải về/);
});

test('lệnh gõ sau dấu $ vẫn phải duyệt', async () => {
  const m = make(); const r = await m.say('$ ls');
  assert.deepEqual(m.shell, []);
  assert.equal((await m.c.handle('/api/run', { id: r.proposal.id })).output, 'xong');
});

test('hộp khóa thật: tạo được, không xóa, ghi đè, đổi tên, đọc khóa; dừng được', async () => {
  mkdirSync(join(import.meta.dirname, '../build'), { recursive: true }); // mã vừa tải về thì chưa có
  const d = mkdtempSync(join(import.meta.dirname, '../build/thu-'));
  try {
    writeFileSync(join(d, 'a.txt'), 'gốc'); writeFileSync(join(d, '.env'), 'BI-MAT');
    const go = (cmd) => runShell(`cd '${d}' && ${cmd}`, 10_000, true);
    const [made, , , , , env] = await Promise.all(['echo mới > b.txt && cat b.txt', 'rm a.txt', 'echo x > a.txt', 'mv a.txt c.txt', 'python3 -c "import os; os.remove(\'a.txt\')"', 'cat .env'].map(go));
    assert.equal(made.output, 'mới');
    assert.equal(readFileSync(join(d, 'a.txt'), 'utf8'), 'gốc');
    assert.ok(!env.ok && !env.output.includes('BI-MAT'));
  } finally { rmSync(d, { recursive: true }); }
  const stop = new AbortController(); const t = Date.now();
  setTimeout(() => stop.abort(), 200);
  assert.equal((await runShell('sleep 8', 9000, true, stop.signal)).ok, false);
  assert.ok(Date.now() - t < 3000);
});

test('chạy lệnh thật: lấy kết quả, báo lỗi, dừng khi quá giờ, không kẹt vì chương trình nền', async () => {
  assert.deepEqual(await runShell('echo chào'), { ok: true, late: false, output: 'chào' });
  assert.equal((await runShell('ls /khong-co')).ok, false);
  assert.equal((await runShell('sleep 5', 200)).late, true);
  const t = Date.now();
  assert.equal((await runShell('sleep 4 & echo nền')).output, 'nền');
  assert.ok(Date.now() - t < 3000);
});
