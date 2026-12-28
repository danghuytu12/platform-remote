// Chat Claude Code từ điện thoại, thử với một Claude giả. Không đụng tới ~/.claude thật.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { after, test } from 'node:test';
import { Bridge, mayAsk } from '../server/bridge.mjs';
import { ChatError, Logs, detail, living, step } from '../server/chatlog.mjs';
import { Chats } from '../server/chats.mjs';
import { Keeper } from '../server/keep.mjs';
import { eachLine } from '../server/wire.mjs';

const GIA = join(import.meta.dirname, 'gia/claude.mjs');
const PROJECT = mkdtempSync(join(homedir(), '.dkm-thu-')); // chat mới chỉ mở được trong thư mục nhà
const open = [];
after(async () => { await Promise.all(open.map((c) => c.close())); (await import('node:fs')).rmSync(PROJECT, { recursive: true, force: true }); });

function setup() {
  const home = mkdtempSync(join(tmpdir(), 'dkm-claude-'));
  process.env.GIA_HOME = home;
  const dir = mkdtempSync(join(tmpdir(), 'dkm-data-'));
  const chats = new Chats({ dir, logs: new Logs(home), program: [process.execPath, GIA] });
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
  if (process.platform === 'win32') return t.skip('chưa có cầu nối trên Windows');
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
