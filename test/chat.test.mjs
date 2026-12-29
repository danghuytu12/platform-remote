// Chat Claude Code từ điện thoại, thử với một Claude giả. Không đụng tới ~/.claude thật.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { after, test } from 'node:test';
import { Bridge, mayAsk } from '../server/bridge.mjs';
import { ChatError, Logs, detail, living, question, reason, step } from '../server/chatlog.mjs';
import { Chats, usesBridge } from '../server/chats.mjs';
import { Keeper } from '../server/keep.mjs';
import { eachLine } from '../server/wire.mjs';

const GIA = join(import.meta.dirname, 'gia/claude.mjs');
const PROJECT = mkdtempSync(join(homedir(), '.dkm-thu-')); // chat mới chỉ mở được trong thư mục nhà
const open = [];
after(async () => { await Promise.all(open.map((c) => c.close())); (await import('node:fs')).rmSync(PROJECT, { recursive: true, force: true }); });

function setup(more = {}) {
  const home = mkdtempSync(join(tmpdir(), 'dkm-claude-'));
  process.env.GIA_HOME = home;
  const dir = mkdtempSync(join(tmpdir(), 'dkm-data-'));
  const chats = new Chats({ dir, logs: new Logs(home), program: [process.execPath, GIA], bridged: () => false, ...more });
  open.push(chats);
  return { chats, home, dir };
}
/** Đọc chat tới khi thỏa điều kiện, đúng như điện thoại làm. */
async function until(chats, id, ok) {
  let items = [];
  let mark = '';
  for (const end = Date.now() + 8000; Date.now() < end;) {
    const c = await chats.read(id, items.length, mark, 500);
    items = [...items.slice(0, c.from), ...c.items];
    mark = c.mark;
    if (ok({ ...c, items })) return { ...c, items };
  }
  throw new Error('chờ quá lâu');
}
const texts = (c) => c.items.map((i) => `${i.k}: ${i.t}`);
const idle = (c) => c.state === 'done' && c.items.at(-1)?.k === 'ai' && !c.live?.mine.length;

test('chat mới: nhắn, nhận trả lời, rồi nhắn tiếp, không hiện hai lần', async () => {
  const { chats } = setup();
  const { id } = await chats.create({ folder: PROJECT, text: 'chào' });
  let c = await until(chats, id, idle);
  assert.deepEqual(texts(c), ['me: chào', 'ai: Đã nhận: chào']);
  assert.deepEqual(c.live.texts, []);
  assert.deepEqual([c.where, c.folder.startsWith('.dkm-thu')], ['phone', true]);
  assert.deepEqual(await chats.say({ id, text: 'nữa nhé' }), {});
  c = await until(chats, id, (x) => idle(x) && x.items.length === 4);
  assert.equal(c.items.at(-1).t, 'Đã nhận: nữa nhé');
  const { chats: rows } = await chats.list('', 0);
  assert.deepEqual([rows.length, rows[0].id, rows[0].name, rows[0].open], [1, id, 'chào', true]);
  assert.deepEqual((await chats.options(id)).commands, [{ name: 'compact', say: 'Tóm tắt' }]);
});

test('Claude xin phép: thấy đúng lệnh, cho phép hoặc từ chối kèm lời dặn, mỗi câu chỉ trả lời một lần', async () => {
  const { chats } = setup();
  const { id } = await chats.create({ folder: PROJECT, text: 'xin phép đi' });
  let c = await until(chats, id, (x) => x.live?.asks.length);
  const [ask] = c.live.asks;
  assert.deepEqual([c.state, ask.detail, ask.always], ['wait', 'ls -la', 'Luôn cho phép: ls:*']);
  chats.running(id).answer(ask.id, 'allow');
  assert.throws(() => chats.running(id).answer(ask.id, 'allow'), ChatError);
  c = await until(chats, id, idle);
  assert.equal(c.items.at(-1).t, 'Được phép, đã làm.');
  await chats.say({ id, text: 'xin phép lần nữa' });
  c = await until(chats, id, (x) => x.live?.asks.length);
  chats.running(id).answer(c.live.asks[0].id, 'deny', 'dùng cách khác');
  c = await until(chats, id, idle);
  assert.equal(c.items.at(-1).t, 'Bị từ chối: dùng cách khác');
});

test('khung xin phép đủ phần như VS Code: câu hỏi, lệnh, mô tả, lý do của hook', async () => {
  const { chats } = setup();
  const { id } = await chats.create({ folder: PROJECT, text: 'xin phép có hook' });
  const { live: { asks: [ask] } } = await until(chats, id, (x) => x.live?.asks.length);
  assert.deepEqual([ask.title, ask.detail, ask.say], ['Cho phép chạy lệnh này?', 'rm -rf .next', 'Xóa bản dựng cũ']);
  assert.deepEqual(ask.why, { hook: true, text: 'Detected a destructive delete command:\nrm -rf .next\nRun it?' });
});

test('VS Code không cho chọn "luôn cho phép" thì điện thoại cũng không, có gửi lên cũng chỉ cho lần này', async () => {
  const { chats } = setup();
  const { id } = await chats.create({ folder: PROJECT, text: 'xin phép có hook' });
  const { live: { asks: [ask] } } = await until(chats, id, (x) => x.live?.asks.length);
  assert.equal(ask.always, '');
  chats.running(id).answer(ask.id, 'always');
  assert.equal((await until(chats, id, idle)).items.at(-1).t, 'Được phép, đã làm.');
  await chats.say({ id, text: 'xin phép thường' });
  const { live: { asks: [plain] } } = await until(chats, id, (x) => x.live?.asks.length);
  assert.deepEqual([plain.why, plain.say], [null, '']);
  chats.running(id).answer(plain.id, 'always');
  assert.equal((await until(chats, id, (x) => idle(x) && x.items.length === 4)).items.at(-1).t, 'Được phép mãi, đã làm.');
});

test('câu hỏi theo việc, và chỉ nêu lý do mà VS Code cũng nêu', () => {
  assert.equal(question('Edit', { file_path: '/a/b/c.txt' }), 'Cho phép sửa c.txt?');
  assert.equal(question('Read', { file_path: '/a/b/c.txt' }), 'Cho phép đọc c.txt?');
  assert.equal(question('Write', { file_path: '/a/b/c.txt' }), 'Cho phép viết c.txt?');
  assert.equal(question('mcp__google-gateway__gmail_search', { query: 'x' }), 'Cho phép dùng gmail search?');
  assert.equal(question('Edit', null), 'Cho phép dùng Edit?');
  assert.deepEqual(reason({ decision_reason_type: 'safetyCheck', decision_reason: 'Tệp nhạy cảm' }), { hook: false, text: 'Tệp nhạy cảm' });
  for (const q of [{}, { decision_reason_type: 'hook', decision_reason: '  ' }, { decision_reason_type: 'hook', decision_reason: { a: 1 } }, { decision_reason_type: 'mode', decision_reason: 'x' }]) assert.equal(reason(q), null);
  assert.equal(reason({ decision_reason_type: 'hook', decision_reason: 'x'.repeat(5000) }).text.length, 2000);
});

test('chat mới chọn sẵn Opus 5.6, Rất cao, Toàn quyền, tự chạy tiếp; máy chưa cho Toàn quyền thì hỏi trước', async () => {
  const { chats } = setup({ skip: () => true });
  assert.deepEqual((await chats.options()).first, { model: 'claude-opus-5-6', effort: 'xhigh', mode: 'bypassPermissions', auto: true });
  const { chats: strict } = setup({ skip: () => false });
  assert.equal((await strict.options()).first.mode, 'default');
  await assert.rejects(strict.create({ folder: PROJECT, text: 'a', mode: 'bypassPermissions' }), ChatError);
});

test('danh sách model luôn có đúng một Opus 5.6 với tên đầy đủ, vì tên tắt "opus" ở bản Claude Code cũ là 5.5', async () => {
  const { chats } = setup();
  const seen = async (models) => { chats.models = models.map((m) => ({ levels: ['low', 'xhigh'], old: false, ...m })); return (await chats.options()).models.map((m) => `${m.value}=${m.name}`); };
  const base = { value: 'default', name: 'Mặc định', real: 'claude-opus-5-6' };
  assert.deepEqual(await seen([base, { value: 'opus', name: 'Opus 5.6', real: 'claude-opus-5-6' }, { value: 'haiku', name: 'Haiku 5.5' }]),
    ['default=Mặc định', 'claude-opus-5-6=Opus 5.6', 'haiku=Haiku 5.5']);
  assert.deepEqual(await seen([base, { value: 'opus', name: 'Opus 5.6' }]), ['default=Mặc định', 'claude-opus-5-6=Opus 5.6']); // danh sách đã nhớ từ bản trước
  assert.deepEqual(await seen([base, { value: 'opus', name: 'Opus 5.5', real: 'claude-opus-5-5' }]), ['default=Mặc định', 'claude-opus-5-6=Opus 5.6', 'opus=Opus 5.5']);
});

test('chat nghỉ rồi nhắn tiếp thì giữ model, mức nghĩ và quyền đang hiện; Toàn quyền bị tắt ở máy thì hỏi trước', async () => {
  let skip = true;
  const { chats } = setup({ skip: () => skip });
  const { first } = await chats.options();
  const { id } = await chats.create({ folder: PROJECT, text: 'một', ...first });
  const rest = async () => { const r = chats.running(id); await r.close(); await r.waitEnd(); };
  const again = async (text, n) => { await chats.say({ id, text }); const c = await until(chats, id, (x) => idle(x) && x.items.length === n); return [c.mode, c.picked.model, c.picked.effort, c.auto.on]; };
  await until(chats, id, idle);
  await rest();
  assert.equal((await chats.read(id, 0, '', 0)).mode, 'bypassPermissions');
  assert.deepEqual(await again('hai', 4), ['bypassPermissions', 'claude-opus-5-6', 'xhigh', true]);
  await chats.set({ id, mode: 'plan' }); // đổi mà chưa nhắn gì thì nhật ký chưa có
  await rest();
  assert.equal((await chats.read(id, 0, '', 0)).mode, 'plan');
  assert.equal((await again('ba', 6))[0], 'plan');
  await chats.set({ id, mode: 'bypassPermissions' });
  await rest();
  skip = false;
  assert.equal((await again('bốn', 8))[0], 'default');
});

test('dừng giữa chừng, đổi chế độ, và Claude thoát đột ngột thì báo rõ', async () => {
  const { chats } = setup();
  const { id } = await chats.create({ folder: PROJECT, text: 'chạy lâu' });
  await until(chats, id, (x) => x.state === 'run' && x.items.length);
  assert.equal((await chats.set({ id, mode: 'plan' })).mode, 'plan');
  chats.running(id).halt();
  let c = await until(chats, id, (x) => x.state === 'done');
  assert.ok(c.items.at(-1).stop);
  await chats.say({ id, text: 'chết đi' });
  c = await until(chats, id, (x) => x.live?.notice);
  assert.match(c.live.notice, /Claude thoát giữa chừng/);
  assert.deepEqual(await chats.say({ id, text: 'sống lại' }), {}); // mở lại đúng chat cũ
  c = await until(chats, id, idle);
  assert.equal(c.items.at(-1).t, 'Đã nhận: sống lại');
});

test('chỉ mở chat trong thư mục nhà, chặn lựa chọn lạ và tệp ngoài hộp thư', async () => {
  const { chats } = setup();
  for (const folder of ['/etc', '/', join(PROJECT, 'khong-co'), `${PROJECT}/../../..`]) await assert.rejects(chats.create({ folder, text: 'a' }), ChatError, folder);
  for (const how of [{ mode: 'constructor' }, { effort: 'toString' }, { model: '--dangerously-skip-permissions x' }, { text: '' }, { files: ['../devices.json'] }, { pictures: ['không phải ảnh!'] }]) {
    await assert.rejects(chats.create({ folder: PROJECT, text: 'a', ...how }), ChatError, JSON.stringify(how));
  }
  for (const id of ['../../x', '', 'a'.repeat(36)]) await assert.rejects(chats.read(id, 0, '', 0), ChatError);
  assert.equal(chats.all.size, 0);
});

test('tệp gửi cho Claude: lưu tên an toàn, không đè tệp cũ, quá lớn thì từ chối', async () => {
  const { chats, dir } = setup();
  const send = (name, body) => chats.receive(name, Object.assign(Readable.from([Buffer.from(body)]), { headers: { 'content-length': String(body.length) } }));
  assert.ok(!/[/\\]|^\./.test((await send('../../etc/x', 'x')).name));
  assert.equal((await send('bao cao.txt', 'một')).name, 'bao cao.txt');
  assert.equal((await send('bao cao.txt', 'hai')).name, 'bao cao 2.txt');
  assert.equal(readFileSync(join(dir, 'tep-gui-claude/bao cao.txt'), 'utf8'), 'một');
  await assert.rejects(chats.receive('to.bin', Object.assign(Readable.from([]), { headers: { 'content-length': '99999999' } })), ChatError);
  const { id } = await chats.create({ folder: PROJECT, text: 'đọc nhé', files: ['bao cao.txt'] });
  const c = await until(chats, id, idle);
  assert.match(c.items[0].t, /^đọc nhé\n\n@".*tep-gui-claude\/bao cao\.txt"$/);
});

test('hết lượt dùng: chỉ hẹn chạy tiếp khi người dùng đã bật, và nhớ qua lần khởi động lại', async () => {
  const { chats, dir } = setup();
  const { id } = await chats.create({ folder: PROJECT, text: 'hết lượt', auto: true });
  const c = await until(chats, id, (x) => x.auto.at);
  assert.equal(c.auto.why, 'limit');
  assert.ok(c.auto.at > Date.now() / 1000 + 3500);
  assert.equal(new Keeper(dir).get(id).at, c.auto.at);
  assert.deepEqual((await chats.set({ id, auto: false })).auto, { on: false, at: 0, why: '' });
  const other = await chats.create({ folder: PROJECT, text: 'hết lượt' });
  assert.equal((await until(chats, other.id, (x) => x.live?.notice)).auto.at, 0);
});

test('ứng dụng khởi động lại: chat vẫn chạy ở VS Code hoặc đã xong thì không nhắn chạy tiếp, chat dở thật và chat hết lượt thì có', async () => {
  const { home, dir } = setup();
  const keep = new Keeper(dir);
  mkdirSync(join(home, 'projects/-du-an'), { recursive: true });
  const [running, finished, limit, cut] = [1, 2, 3, 4].map((n) => {
    const id = `0000000${n}-0000-4000-8000-000000000000`;
    const line = (type, message) => `${JSON.stringify({ type, cwd: PROJECT, timestamp: new Date(Date.now() - 60_000).toISOString(), message })}\n`;
    const done = n === 2 || n === 3;
    writeFileSync(join(home, `projects/-du-an/${id}.jsonl`), line('user', { content: 'làm đi' })
      + line('assistant', { id: 'm', model: 'claude-gia', content: [{ type: 'text', text: 'dở' }], stop_reason: done ? 'end_turn' : 'tool_use' }));
    keep.put(id, { auto: true, at: 1, why: n === 3 ? 'limit' : 'off' });
    return id;
  });
  const logs = new Logs(home);
  logs.sessions = async () => [{ pid: 1, sessionId: running, cwd: PROJECT, status: 'busy', entrypoint: 'claude-vscode' }];
  const chats = new Chats({ dir, logs, program: [process.execPath, GIA], bridged: () => false });
  open.push(chats);
  chats.start();
  const told = async (id) => (await logs.log(id)).items.some((i) => i.t.startsWith('(Tự chạy tiếp)'));
  for (const end = Date.now() + 9000; !await told(cut) && Date.now() < end;) await new Promise((r) => setTimeout(r, 100));
  assert.deepEqual(await Promise.all([running, finished, limit, cut].map(told)), [false, false, true, true]);
  const left = new Keeper(dir);
  assert.deepEqual([left.get(running), left.get(finished)], [{ auto: true }, { auto: true }]); // không hẹn thử lại nữa
});

test('cầu nối: hai nơi cùng thấy câu hỏi, ai trả lời trước thì tính, điện thoại không đổi được cài đặt khác', () => {
  const down = [], up = [], phone = [];
  const b = new Bridge((s) => down.push(JSON.parse(s)), (s) => up.push(JSON.parse(s)), true);
  const ear = (s) => phone.push(JSON.parse(s));
  const l = (o) => `${JSON.stringify(o)}\n`;
  b.join(ear);
  b.fromClaude(l({ type: 'control_request', request_id: 'h1', request: { subtype: 'can_use_tool' } }));
  assert.deepEqual([up.length, phone.length], [1, 1]);
  const yes = { type: 'control_response', response: { request_id: 'h1' } };
  b.fromPhone(ear, l(yes));
  b.fromPhone(ear, l(yes)); // lần hai bị bỏ
  b.fromCode(l(yes));       // câu trả lời muộn của VS Code cũng bị bỏ
  assert.equal(down.length, 1);
  assert.equal(up.at(-1).type, 'control_cancel_request');
  b.fromClaude(l({ type: 'system', subtype: 'session_state_changed', state: 'idle' }));
  assert.equal(up.length, 2); // VS Code không xin loại dòng này nên không đưa sang
  const late = [];
  b.join((s) => late.push(JSON.parse(s)));
  assert.equal(late[0].subtype, 'session_state_changed');
  b.fromPhone(ear, l({ type: 'control_request', request_id: 'x', request: { subtype: 'mcp_set_servers' } }));
  assert.equal(down.length, 1);
  assert.ok(mayAsk({ subtype: 'apply_flag_settings', settings: { effortLevel: 'high' } }));
  assert.ok(!mayAsk({ subtype: 'apply_flag_settings', settings: { effortLevel: 'high', env: {} } }));
});

test('chat mở ở VS Code qua cầu nối: điện thoại nhắn vào đúng tiến trình đó, thả ra thì VS Code vẫn chạy', async (t) => {
  if (process.platform === 'win32') return t.skip('bài này dùng socket của Mac và Ubuntu, cửa kiểu Windows thử ở windows.test.mjs');
  const { chats, home } = setup();
  const doors = mkdtempSync('/tmp/dkm-');
  process.env.DKM_DOORS = doors;
  const id = '12345678-1234-4234-8234-123456789abc';
  const code = spawn(process.execPath, [join(import.meta.dirname, '../server/bridge.mjs'), process.execPath, GIA, '--input-format', 'stream-json', '--permission-mode', 'default', '--session-id', id],
    { cwd: PROJECT, stdio: 'pipe', env: { ...process.env, GIA_HOME: home, GIA_START: 'gia', GIA_ENTRY: 'claude-vscode' } });
  t.after(() => code.kill());
  const seen = [];
  eachLine(code.stdout, (l) => seen.push(JSON.parse(l)));
  code.stdin.write(`${JSON.stringify({ type: 'user', message: { content: [{ type: 'text', text: 'từ VS Code\u2028dòng lạ' }] } })}\n`);
  for (const end = Date.now() + 5000; !seen.some((d) => d.type === 'result') && Date.now() < end;) await new Promise((r) => setTimeout(r, 30));
  assert.equal(seen.find((d) => d.type === 'assistant').message.content[0].text, 'Đã nhận: từ VS Code\u2028dòng lạ');
  // Giờ bắt đầu của tiến trình phải đúng thật thì mới được coi là còn sống.
  const file = (await import('node:fs')).readdirSync(join(home, 'sessions')).find((n) => n.endsWith('.json'));
  const s = JSON.parse(readFileSync(join(home, 'sessions', file), 'utf8'));
  assert.ok(existsSync(join(doors, `${s.pid}.sock`)));
  assert.deepEqual(await living([s]), process.platform === 'win32' ? [s] : []);
  chats.close();
  const logs = new Logs(home);
  logs.sessions = async () => [s];
  const phone = new Chats({ dir: mkdtempSync(join(tmpdir(), 'dkm-')), logs, program: [process.execPath, GIA] });
  open.push(phone);
  let c = await until(phone, id, (x) => x.shared);
  assert.deepEqual(await phone.say({ id, text: 'từ điện thoại' }), {});
  c = await until(phone, id, (x) => idle(x) && x.items.length === 4);
  assert.equal(c.items.at(-1).t, 'Đã nhận: từ điện thoại');
  assert.ok(seen.some((d) => d.type === 'assistant' && d.message.content[0].text === 'Đã nhận: từ điện thoại'));
  await phone.close();
  assert.equal(code.exitCode, null);
});

/** Máy có VS Code giả: mở liên kết chat mới thì chạy Claude giả qua cầu nối, ở thư mục `at`. */
function withCode(t, { at = PROJECT, broken = false, tabWait = 8000, ...more } = {}) {
  const { home } = setup();
  const doors = mkdtempSync('/tmp/dkm-');
  process.env.DKM_DOORS = doors;
  const ran = [], tabs = [];
  const run = async (_program, args) => {
    const url = args.find((a) => a.startsWith('vscode:'));
    if (broken) throw new Error('không có VS Code');
    ran.push(url ?? args.at(-1));
    if (!url) return;
    const tab = spawn(process.execPath, [join(import.meta.dirname, '../server/bridge.mjs'), process.execPath, GIA, '--input-format', 'stream-json', '--permission-mode', 'acceptEdits', '--session-id', randomUUID()],
      { cwd: at, stdio: 'pipe', env: { ...process.env, GIA_HOME: home, GIA_START: 'gia', GIA_ENTRY: 'claude-vscode' } });
    const seen = [];
    eachLine(tab.stdout, (l) => seen.push(JSON.parse(l)));
    tabs.push({ tab, seen });
    t.after(() => tab.kill());
  };
  const logs = new Logs(home);
  logs.sessions = async () => readdirSync(join(home, 'sessions')).flatMap((n) => { try { return [JSON.parse(readFileSync(join(home, 'sessions', n), 'utf8'))]; } catch { return []; } });
  mkdirSync(join(home, 'sessions'), { recursive: true });
  const phone = new Chats({ dir: mkdtempSync(join(tmpdir(), 'dkm-')), logs, program: [process.execPath, GIA], run, bridged: () => true, tabWait, ...more });
  open.push(phone);
  return { phone, ran, tabs, logs, openTab: () => run('', ['vscode:']) };
}
const NO_WINDOWS = { skip: process.platform === 'win32' }; // VS Code giả dùng socket của Mac và Ubuntu

test('chat mới mở tab trong VS Code: tin vào đúng tab đó, đúng quyền đã chọn, hai tin cùng lúc vào hai tab', NO_WINDOWS, async (t) => {
  const { phone, ran, tabs } = withCode(t);
  const [a, b] = await Promise.all([phone.create({ folder: PROJECT, text: 'một' }), phone.create({ folder: PROJECT, text: 'hai', mode: 'plan', effort: 'high' })]);
  assert.notEqual(a.id, b.id);
  assert.deepEqual([a.note, b.note], [undefined, undefined]);
  for (const [id, text, mode, n] of [[a.id, 'một', 'default', 0], [b.id, 'hai', 'plan', 1]]) {
    const c = await until(phone, id, (x) => idle(x) && x.items.length === 2);
    assert.deepEqual([texts(c), c.shared, c.mode], [[`me: ${text}`, `ai: Đã nhận: ${text}`], true, mode]);
    assert.ok(tabs[n].seen.some((d) => d.type === 'assistant' && d.message.content[0].text === `Đã nhận: ${text}`));
  }
  assert.equal(ran.length, 4);
  assert.equal(ran[1], 'vscode://anthropic.claude-code/open');
  await phone.close();
  assert.deepEqual(tabs.map(({ tab }) => tab.exitCode), [null, null]); // điện thoại thôi nghe thì tab vẫn chạy
});

test('chat mới khi VS Code không mở được, hoặc mở nhầm thư mục: vẫn gửi, không gửi vào tab lạ, và báo rõ', NO_WINDOWS, async (t) => {
  const none = withCode(t, { broken: true });
  let { id, note } = await none.phone.create({ folder: PROJECT, text: 'chào' });
  assert.match(note, /Chưa mở được tab mới trong VS Code/);
  assert.equal((await until(none.phone, id, idle)).shared, false);
  const other = withCode(t, { at: tmpdir(), tabWait: 2500 });
  ({ id, note } = await other.phone.create({ folder: PROJECT, text: 'chào' }));
  assert.match(note, /Chưa mở được tab mới trong VS Code/);
  assert.equal((await until(other.phone, id, idle)).shared, false);
  assert.ok(!other.tabs[0].seen.some((d) => d.type === 'assistant'));
});

test('chưa bật dùng chung thì chat mới không đụng tới VS Code', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'dkm-')), 'settings.json');
  const has = (text) => { writeFileSync(file, text); return usesBridge(file); };
  assert.equal(has('{\n  "claudeCode.claudeProcessWrapper": "/Users/a/Điều Khiển Mac.app/server/cau-noi"\n}'), true);
  assert.equal(has('{\n  // "claudeCode.claudeProcessWrapper": "/a/cau-noi"\n}'), false);
  assert.equal(has('{\n  "claudeCode.claudeProcessWrapper": "/a/khac"\n}'), false);
  assert.equal(usesBridge(`${file}.khong-co`), false);
});

for (const [name, more, code] of [['thoát êm nên VS Code không báo lỗi', {}, 0], ['Claude lì không chịu nghỉ thì mới buộc dừng', { GIA_LI: '1' }, 143]]) {
  test(`lấy chat từ VS Code không qua cầu nối: ${name}`, { skip: process.platform === 'win32' }, async (t) => {
    const { home } = setup();
    const id = '12345678-1234-4234-8234-123456789abd';
    const vscode = spawn(process.execPath, [GIA, '--permission-mode', 'default', '--session-id', id], { cwd: PROJECT, stdio: 'pipe', env: { ...process.env, GIA_HOME: home, ...more } });
    t.after(() => vscode.kill('SIGKILL'));
    const ended = new Promise((r) => vscode.on('close', (...how) => r(how)));
    vscode.stdin.write(`${JSON.stringify({ type: 'user', message: { content: [{ type: 'text', text: 'từ VS Code' }] } })}\n`);
    await new Promise((r) => eachLine(vscode.stdout, (l) => { if (JSON.parse(l).type === 'result') r(); }));
    const logs = new Logs(home);
    logs.sessions = async () => (vscode.exitCode === null && vscode.signalCode === null ? [{ pid: vscode.pid, sessionId: id, cwd: PROJECT, status: 'idle', entrypoint: 'claude-vscode' }] : []);
    const phone = new Chats({ dir: mkdtempSync(join(tmpdir(), 'dkm-')), logs, program: [process.execPath, GIA] });
    open.push(phone);
    assert.deepEqual(await phone.say({ id, text: 'từ điện thoại' }), { need: 'take' }); // chưa đồng ý thì không đụng tới
    assert.equal(vscode.exitCode, null);
    assert.deepEqual(await phone.say({ id, text: 'từ điện thoại', take: true }), {});
    assert.deepEqual(await ended, [code, null]);
    const c = await until(phone, id, (x) => idle(x) && x.items.length === 4);
    assert.equal(c.items.at(-1).t, 'Đã nhận: từ điện thoại');
  });
}

test('mô tả việc Claude làm, và nhật ký hỏng vài dòng vẫn đọc được', async () => {
  assert.equal(step('Edit', { file_path: 'C:\\du-an\\a.txt' }), 'Sửa a.txt');
  assert.match(detail('Edit', { old_string: 'a', new_string: 'b', file_path: '/x' }), /^- a\n\+ b\n\nTệp: \/x$/);
  const home = mkdtempSync(join(tmpdir(), 'dkm-'));
  mkdirSync(join(home, 'projects/x'), { recursive: true });
  const id = '00000000-0000-4000-8000-000000000000';
  const u = (text) => JSON.stringify({ type: 'user', cwd: '/a/b', message: { content: text } });
  writeFileSync(join(home, `projects/x/${id}.jsonl`), `{hỏng\n${u('một')}\n${u('<system-reminder>máy chèn</system-reminder>')}\n${u('ghi dở').slice(0, -3)}`);
  const lg = await new Logs(home).log(id);
  assert.deepEqual([lg.items.map((i) => i.t), lg.cwd, lg.name], [['một'], '/a/b', 'một']);
});

test('tệp nối của VS Code: có node thì qua cầu nối, thiếu phần nối thì vẫn chạy được chương trình', { skip: process.platform === 'win32' }, async () => {
  const { execFileSync } = await import('node:child_process');
  const { cpSync } = await import('node:fs');
  const from = join(import.meta.dirname, '../server');
  const args = ['/bin/echo', 'một hai', '--x'];
  assert.equal(execFileSync(join(from, 'cau-noi'), args, { encoding: 'utf8' }), 'một hai --x\n');
  const lone = mkdtempSync(join(tmpdir(), 'dkm noi '));
  cpSync(join(from, 'cau-noi'), join(lone, 'cau-noi'));
  assert.equal(execFileSync(join(lone, 'cau-noi'), args, { encoding: 'utf8' }), 'một hai --x\n');
  assert.equal(execFileSync(join(lone, 'cau-noi'), args, { encoding: 'utf8', env: { PATH: '/usr/bin:/bin' } }), 'một hai --x\n');
});

/** Người ở máy nhắn vào tab VS Code. */
const typed = ({ tab }, text) => tab.stdin.write(`${JSON.stringify({ type: 'user', message: { content: [{ type: 'text', text }] } })}\n`);
/** Chờ tới khi tab VS Code ở đúng trạng thái, rồi trả về chat của nó. */
async function tabAt(logs, status) {
  for (const end = Date.now() + 5000; Date.now() < end; await new Promise((r) => setTimeout(r, 30))) { const [s] = await logs.sessions(); if (s?.status === status) return s.sessionId; }
  throw new Error(`tab không tới ${status}`);
}

test('Claude ở VS Code xin phép: báo về iPhone dù điện thoại chưa mở chat đó, trả lời được, và chỉ báo một lần', NO_WINDOWS, async (t) => {
  const told = [];
  const { phone, tabs, logs, openTab } = withCode(t, { notify: (...a) => told.push(a) });
  await openTab();
  const id = await tabAt(logs, 'idle');
  await phone.follow();
  assert.equal(phone.get(id), null); // chưa hỏi gì thì không nối vào
  typed(tabs[0], 'xin phép có hook');
  await tabAt(logs, 'waiting');
  await phone.follow();
  await phone.follow();
  await new Promise((r) => setTimeout(r, 6500));
  assert.deepEqual(told, [['Claude cần bạn trả lời', `Chat trong thư mục ${PROJECT.split('/').at(-1)}`, id]]);
  const c = await until(phone, id, (x) => x.live?.asks.length);
  assert.equal(c.shared, true);
  phone.running(id).answer(c.live.asks[0].id, 'allow');
  assert.equal((await until(phone, id, idle)).items.at(-1).t, 'Được phép, đã làm.');
  assert.ok(tabs[0].seen.some((d) => d.type === 'control_cancel_request')); // khung ở VS Code tự cất
});

test('chat ở VS Code chưa nối mà đang xin phép: cho điện thoại biết mở lại là được, hay phải bật dùng chung', NO_WINDOWS, async () => {
  for (const [bridged, want] of [[true, 'reopen'], [false, 'setup']]) {
    const { chats, home } = setup({ bridged: () => bridged });
    const id = randomUUID();
    mkdirSync(join(home, 'projects/-du-an'), { recursive: true });
    writeFileSync(join(home, 'projects/-du-an', `${id}.jsonl`), `${JSON.stringify({ type: 'user', cwd: PROJECT, timestamp: new Date().toISOString(), message: { content: 'chào' } })}\n`);
    const logs = new Logs(home);
    logs.sessions = async () => [{ pid: 999999999, sessionId: id, cwd: PROJECT, entrypoint: 'claude-vscode', status: 'waiting' }];
    const phone = new Chats({ dir: mkdtempSync(join(tmpdir(), 'dkm-')), logs, program: [process.execPath, GIA], bridged: () => bridged });
    open.push(phone);
    await phone.follow(); // không nối được thì thôi, không lỗi
    const c = await phone.read(id, 0, '', 0);
    assert.deepEqual([c.state, c.where, c.fix], ['wait', 'code', want]);
    assert.equal((await chats.read(id, 0, '', 0)).fix, '');
  }
});

/** Một chat ở VS Code chưa nối với điện thoại. `at` đổi trạng thái của nó rồi cho máy chủ xem lại; `wait` để máy chủ xem đều trong một lúc. */
function unlinked({ touched = () => 0, lastSeen = () => 0, entrypoint = 'claude-vscode', stamped = true } = {}) {
  const id = randomUUID();
  const told = [];
  const logs = new Logs(mkdtempSync(join(tmpdir(), 'dkm-claude-')));
  const s = { pid: 999999999, sessionId: id, cwd: '/nha/du-an-a', entrypoint, status: 'idle', statusUpdatedAt: Date.now() };
  logs.sessions = async () => [{ ...s }];
  const phone = new Chats({ dir: mkdtempSync(join(tmpdir(), 'dkm-')), logs, program: [process.execPath, GIA], bridged: () => true, notify: (...a) => told.push(a), touchedAt: touched, lastSeen, noticeMs: 100, quietMs: 400 });
  open.push(phone);
  return { told, done: ['Claude đã xong', 'Chat trong thư mục du-an-a', id], ask: ['Claude cần bạn trả lời', 'Chat trong thư mục du-an-a. Trả lời ở máy.', id],
    at: async (status) => { Object.assign(s, { status, statusUpdatedAt: stamped ? Date.now() : undefined }); await phone.follow(); },
    wait: async (ms) => { for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 20))) await phone.follow(); } };
}

test('Claude ở VS Code làm xong khi không ai ở máy: báo một lần, kể cả chat chưa nối với điện thoại', async () => {
  const { told, done, at, wait } = unlinked();
  await at('idle');
  await wait(200);
  assert.deepEqual(told, []); // chat vốn đang nghỉ thì không báo
  await at('busy');
  await at('idle');
  assert.deepEqual(told, []); // chờ một chút, biết đâu Claude chạy tiếp
  await wait(300);
  assert.deepEqual(told, [done]);
});

test('Claude xong mà chạy tiếp ngay thì chưa báo, xong hẳn mới báo', async () => {
  const { told, done, at, wait } = unlinked();
  await at('busy');
  await at('idle');
  await at('busy');
  await wait(300);
  assert.deepEqual(told, []);
  await at('idle');
  await wait(300);
  assert.deepEqual(told, [done]);
});

test('có người chạm vào máy sau khi Claude xong thì không báo', async () => {
  let touched = 0;
  const { told, at, wait } = unlinked({ touched: () => touched });
  await at('busy');
  await at('idle');
  touched = Date.now() + 2000;
  await wait(200);
  touched = 0; // người đó đi rồi cũng không báo lại chuyện cũ
  await wait(300);
  assert.deepEqual(told, []);
});

test('vừa chạm vào máy trước khi Claude xong: đợi máy yên một lúc rồi mới báo', async () => {
  const touched = Date.now();
  const { told, done, at, wait } = unlinked({ touched: () => touched });
  await at('busy');
  await at('idle');
  await wait(200);
  assert.deepEqual(told, []);
  await wait(400);
  assert.deepEqual(told, [done]);
});

test('mở trang trên điện thoại sau khi Claude xong thì không báo', async () => {
  let seen = 0;
  const { told, at, wait } = unlinked({ lastSeen: () => seen });
  await at('busy');
  await at('idle');
  seen = Date.now() + 2000;
  await wait(300);
  assert.deepEqual(told, []);
});

test('chat VS Code đã nối với điện thoại làm xong cũng theo luật đó, và không báo hai lần', NO_WINDOWS, async (t) => {
  const told = [];
  let touched = 0;
  const { phone, tabs, logs, openTab } = withCode(t, { notify: (...a) => told.push(a), touchedAt: () => touched, noticeMs: 100, quietMs: 400 });
  const watch = async (ms) => { for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 20))) await phone.follow(); };
  await openTab();
  const id = await tabAt(logs, 'idle');
  typed(tabs[0], 'chào');
  assert.equal((await until(phone, id, idle)).shared, true);
  await phone.say({ id, text: 'việc một' });
  await until(phone, id, (x) => idle(x) && x.items.length === 4);
  await watch(500);
  assert.deepEqual(told, [['Claude đã xong', `Chat trong thư mục ${PROJECT.split('/').at(-1)}`, id]]);
  touched = Date.now() + 60_000; // có người ngồi ở máy
  await phone.say({ id, text: 'việc hai' });
  await until(phone, id, (x) => idle(x) && x.items.length === 6);
  await watch(500);
  assert.equal(told.length, 1);
});

test('chat chưa nối với điện thoại đang chờ đồng ý: vẫn báo, nói rõ là trả lời ở máy, cả khi có người ở máy', async () => {
  for (const entrypoint of ['claude-vscode', 'cli']) {
    const { told, ask, at, wait } = unlinked({ entrypoint, touched: () => Date.now() });
    await at('busy');
    await at('waiting');
    assert.deepEqual(told, [], entrypoint); // chờ một chút, biết đâu người ở máy trả lời ngay
    await wait(300);
    assert.deepEqual(told, [ask], entrypoint);
  }
});

test('trả lời ở máy trước khi kịp báo thì thôi, hỏi lại lần nữa thì báo lần nữa', async () => {
  const { told, ask, at, wait } = unlinked({ touched: () => Date.now() });
  await at('waiting');
  await at('busy');
  await wait(200);
  assert.deepEqual(told, []);
  await at('waiting');
  await wait(200);
  await at('waiting'); // vừa trả lời xong đã hỏi câu mới, máy chủ không kịp thấy lúc chạy ở giữa
  await wait(200);
  assert.deepEqual(told, [ask, ask]);
});

test('đang chờ đồng ý mà trang trên điện thoại mở ở chỗ khác: vẫn báo, dù trang mở suốt hay vừa đóng', async () => {
  for (const still of [true, false]) {
    let seen = 0;
    const { told, ask, at, wait } = unlinked({ lastSeen: () => (still ? Date.now() + 2000 : seen) });
    await at('waiting');
    seen = Date.now() + 2000; // mở trang rồi đóng ngay, chưa vào chat
    await wait(300);
    assert.deepEqual(told, [ask], `trang mở suốt: ${still}`);
  }
});

test('chat VS Code đã nối đang chờ đồng ý: trang mở ở chỗ khác thì báo, đang mở đúng chat đó thì thôi', NO_WINDOWS, async (t) => {
  const told = [];
  const { phone, tabs, logs, openTab } = withCode(t, { notify: (...a) => told.push(a), lastSeen: () => Date.now() + 2000, noticeMs: 600 });
  const get = (id, { size: have = 0, mark = '' }) => phone.handle('GET', '/api/chat', new URLSearchParams({ id, have, mark })); // hỏi tiếp như điện thoại
  await openTab();
  const id = await tabAt(logs, 'idle');
  typed(tabs[0], 'xin phép có hook');
  await tabAt(logs, 'waiting');
  await phone.follow();
  await new Promise((r) => setTimeout(r, 900));
  assert.deepEqual(told, [['Claude cần bạn trả lời', `Chat trong thư mục ${PROJECT.split('/').at(-1)}`, id]]);
  phone.running(id).answer((await until(phone, id, (x) => x.live?.asks.length)).live.asks[0].id, 'allow');
  let c = await until(phone, id, idle);

  await phone.say({ id, text: 'xin phép có hook' });
  while (c.state !== 'wait') c = await get(id, c); // điện thoại đang mở chat này nên nhận được câu hỏi
  const next = get(id, c); // hiện lên màn hình rồi thì hỏi tiếp
  await new Promise((r) => setTimeout(r, 900));
  assert.equal(told.length, 1);
  phone.running(id).answer(c.live.asks[0].id, 'allow');
  await next;
});

test('điện thoại nhận được câu hỏi nhưng tắt màn hình trước khi hiện ra thì vẫn báo', NO_WINDOWS, async (t) => {
  const told = [];
  const { phone, tabs, logs, openTab } = withCode(t, { notify: (...a) => told.push(a), lastSeen: () => Date.now() + 2000, noticeMs: 600 });
  await openTab();
  const id = await tabAt(logs, 'idle');
  typed(tabs[0], 'xin phép có hook');
  await tabAt(logs, 'waiting');
  let c = { size: 0, mark: '' };
  while (c.state !== 'wait') c = await phone.handle('GET', '/api/chat', new URLSearchParams({ id, have: c.size, mark: c.mark })); // nhận rồi im luôn
  await new Promise((r) => setTimeout(r, 900));
  assert.equal(told.length, 1);
});

test('chat do chương trình khác tự chạy thì không báo', async () => {
  const { told, at, wait } = unlinked({ entrypoint: 'sdk-cli' });
  await at('busy');
  await at('waiting');
  await wait(200);
  await at('idle');
  await wait(200);
  assert.deepEqual(told, []);
});

test('phiên không ghi giờ đổi trạng thái: vẫn báo đúng một lần', async () => {
  const { told, ask, at, wait } = unlinked({ stamped: false });
  await at('waiting');
  await wait(400);
  assert.deepEqual(told, [ask]);
});

test('chưa nối được ngay nhưng lát sau nối được: chỉ báo một lần, không bảo về máy trả lời', NO_WINDOWS, async (t) => {
  const told = [];
  const { phone, tabs, logs, openTab } = withCode(t, { notify: (...a) => told.push(a), noticeMs: 300 });
  await openTab();
  const id = await tabAt(logs, 'idle');
  typed(tabs[0], 'xin phép có hook');
  await tabAt(logs, 'waiting');
  const doors = process.env.DKM_DOORS;
  process.env.DKM_DOORS = mkdtempSync(join(tmpdir(), 'dkm-'));
  await phone.follow();
  assert.equal(phone.get(id), null);
  process.env.DKM_DOORS = doors;
  for (let i = 0; i < 20; i++) { await phone.follow(); await new Promise((r) => setTimeout(r, 50)); }
  assert.deepEqual(told, [['Claude cần bạn trả lời', `Chat trong thư mục ${PROJECT.split('/').at(-1)}`, id]]);
});
