// Mức dùng Claude trong 5 giờ và trong tuần, thử với một Claude giả.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { Logs } from '../server/chatlog.mjs';
import { Chats } from '../server/chats.mjs';
import { Usage } from '../server/usage.mjs';

const GIA = [process.execPath, join(import.meta.dirname, 'gia/claude.mjs')];
const NOON = Date.parse('2026-12-30T05:00:00Z');
const at = (iso) => Date.parse(iso) / 1000;
/** Đúng khuôn Claude Code 2.1.347 trả về, bỏ bớt những mục không dùng. */
const real = (five, week) => ({ subscription_type: 'team', rate_limits_available: true, behaviors: null, rate_limits: { five_hour: five, seven_day: week, seven_day_opus: null } });
const five = (utilization, resets_at = '2026-12-30T07:20:00+00:00') => ({ utilization, resets_at, limit_dollars: null });
const week = { utilization: 40.6, resets_at: '2027-01-03T09:00:00+00:00' };

function setup(said) {
  const home = mkdtempSync(join(tmpdir(), 'dkm-muc-dung-'));
  process.env.GIA_HOME = home;
  const say = (o) => { process.env.GIA_USAGE = typeof o === 'string' ? o : JSON.stringify(o); };
  say(said);
  const clock = { now: NOON };
  const asked = () => { try { return readFileSync(join(home, 'hoi-muc-dung'), 'utf8').trim().split('\n'); } catch { return []; } };
  return { usage: new Usage({ program: GIA, now: () => clock.now, waitMs: 1500 }), say, clock, asked };
}

test('đọc được phần trăm và lúc đặt lại của 5 giờ và của tuần', async () => {
  const { usage } = setup(real(five(37), week));
  assert.deepEqual(await usage.read(), { state: 'ok', five: { used: 37, reset: at('2026-12-30T07:20:00Z') }, week: { used: 41, reset: at('2027-01-03T09:00:00Z') } });
});

test('hỏi bằng tiến trình nhẹ, không để lại chat và không nạp hook hay công cụ của người dùng', async () => {
  const { usage, asked } = setup(real(five(37), week));
  await usage.read();
  const args = JSON.parse(asked()[0]);
  assert.ok(args.includes('--no-session-persistence') && args.includes('--strict-mcp-config'));
  assert.equal(args[args.indexOf('--setting-sources') + 1], '');
});

test('chưa dùng gì trong 5 giờ thì là 0 và chưa có lúc đặt lại; gói chỉ có giới hạn tuần thì chỉ có tuần', async () => {
  assert.deepEqual((await setup(real(five(0, null), week)).usage.read()).five, { used: 0, reset: 0 });
  assert.deepEqual(await setup(real(null, week)).usage.read(), { state: 'ok', week: { used: 41, reset: at('2027-01-03T09:00:00Z') } });
});

test('dùng khóa API thì không có mức dùng để hiện', async () => {
  assert.deepEqual(await setup({ rate_limits_available: false, rate_limits: null }).usage.read(), { state: 'none' });
});

test('trong một phút chỉ hỏi Claude Code một lần, kể cả khi hai điện thoại hỏi cùng lúc', async () => {
  const { usage, say, clock, asked } = setup(real(five(37), week));
  await Promise.all([usage.read(), usage.read()]);
  say(real(five(50), week));
  clock.now += 59_000;
  assert.equal((await usage.read()).five.used, 37);
  assert.equal(asked().length, 1);
  clock.now += 1000;
  assert.equal((await usage.read()).five.used, 50);
  assert.equal(asked().length, 2);
});

test('vừa qua lúc đặt lại thì hỏi lại ngay, không hiện số của cửa sổ cũ', async () => {
  const { usage, say, clock } = setup(real(five(99, '2026-12-30T05:00:10+00:00'), week));
  assert.equal((await usage.read()).five.used, 99);
  say(real(five(1, '2026-12-30T10:00:00+00:00'), week));
  clock.now += 10_000;
  assert.equal((await usage.read()).five.used, 1);
});

test('hỏi hỏng một lần thì giữ số vừa có, hỏng lâu hoặc đã qua lúc đặt lại thì nói là chưa biết', async () => {
  const { usage, say, clock } = setup(real(five(37), week));
  await usage.read();
  say('cu');
  clock.now += 60_000;
  assert.equal((await usage.read()).five.used, 37);
  clock.now += 10 * 60_000;
  assert.deepEqual(await usage.read(), { state: 'lost' });

  const other = setup(real(five(99, '2026-12-30T05:01:30+00:00'), week));
  await other.usage.read();
  other.say('cu');
  other.clock.now += 90_000;
  assert.deepEqual(await other.usage.read(), { state: 'lost' });
});

test('Claude Code bản cũ, không trả lời, trả lời lạ, hoặc chưa cài: đều là chưa biết, không treo và không sập', async () => {
  for (const said of ['cu', 'im', {}, { rate_limits_available: true, rate_limits: { five_hour: { utilization: 'nhiều' } } }]) assert.deepEqual(await setup(said).usage.read(), { state: 'lost' }, JSON.stringify(said));
  assert.deepEqual(await new Usage({ program: '/khong/co/claude' }).read(), { state: 'lost' });
});

test('điện thoại hỏi qua đường của chat Claude', async () => {
  setup(real(five(37), week));
  const chats = new Chats({ dir: mkdtempSync(join(tmpdir(), 'dkm-data-')), logs: new Logs(process.env.GIA_HOME), program: GIA });
  assert.equal((await chats.handle('GET', '/api/chat/usage', new URLSearchParams())).week.used, 41);
});
