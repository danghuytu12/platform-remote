// Chạy và xem chat Claude Code từ điện thoại. Mỗi chat là một tiến trình `claude` nói chuyện bằng từng dòng JSON, đúng cách bộ công cụ
// chính thức dùng. Nội dung vẫn nằm trong nhật ký chung ở ~/.claude/projects, nên VS Code mở lại chat là thấy đủ.
// Một chat chỉ được một tiến trình `claude` giữ: hai tiến trình cùng giữ thì chat bị tách làm hai nhánh. Chat mở ở VS Code qua cầu nối
// (bridge.mjs) thì điện thoại nói chuyện với chính tiến trình đó.
import { execFile, spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { createWriteStream, existsSync, readFileSync } from 'node:fs';
import { access, mkdir, readdir, realpath, rename, rm, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, delimiter, dirname, extname, join, relative, sep } from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';
import { enter, hasDoor } from './bridge.mjs';
import { ChatError, ID, Logs, MAX_TEXT, SAID, clean, detail, lastPart, question, reason, step } from './chatlog.mjs';
import { AFTER_START, GO_ON, Keeper } from './keep.mjs';
import { safeName } from './transfer.mjs';
import { Usage, claudeEnv } from './usage.mjs';
import { eachLine } from './wire.mjs';

const CLOSED = 20;               // số chat đã đóng còn hiện trong danh sách
const IDLE = 600;                // giây rảnh thì thả tiến trình; nhắn tiếp thì mở lại
const MAX_RUNNING = 10;
const TAB_WAIT = 20_000;          // mili giây chờ VS Code mở xong một tab chat mới
const NOTICE = 6000;              // mili giây chờ trước khi báo về iPhone, biết đâu có người vừa thấy
const QUIET = 60_000;             // mili giây không ai chạm vào máy thì coi như không ai ngồi đó
const MAX_PICTURES = 4;
const MAX_FILES = 10;
const MAX_FILE = 25 * 1024 * 1024;
const KEEP_FILES = 30 * 86400;   // giây giữ tệp điện thoại gửi cho Claude
const MODES = {
  default: ['Hỏi trước', 'Claude hỏi trước khi chạy lệnh hay sửa tệp.'],
  acceptEdits: ['Tự sửa tệp', 'Tự sửa tệp và tạo thư mục trong dự án. Lệnh khác vẫn hỏi.'],
  auto: ['Tự động', 'Claude tự quyết việc nào chạy luôn, và chạy gần hết mà không hỏi.'],
  plan: ['Lập kế hoạch', 'Chỉ đọc và viết kế hoạch, chưa sửa gì.'],
  bypassPermissions: ['Toàn quyền', 'Chạy mọi thứ trên máy, không hỏi lần nào.'],
};
const EFFORTS = { low: 'Thấp', medium: 'Vừa', high: 'Cao', xhigh: 'Rất cao', max: 'Tối đa' };
// Dùng tới khi Claude Code tự báo danh sách thật của tài khoản.
const MODELS = [['default', 'Mặc định'], ['opus', 'Opus'], ['fable', 'Fable'], ['sonnet', 'Sonnet'], ['haiku', 'Haiku']]
  .map(([value, name]) => ({ value, name, levels: Object.keys(EFFORTS), old: false }));
/**
 * Chat mới từ điện thoại chọn sẵn những thứ này (người dùng yêu cầu, xem kb/intent/2026-12-28-mac-dinh-chat-claude.md). Phải dùng tên model đầy đủ:
 * tên tắt "opus" là 5.6 ở bản Claude Code 2.1.358 nhưng là 5.5 ở bản 2.1.337, và VS Code với bản chạy riêng trên cùng một máy có thể khác nhau.
 */
const FIRST = { model: 'claude-opus-5-6', effort: 'xhigh', mode: 'bypassPermissions', auto: true };
const FIRST_NAME = 'Opus 5.6';
const PASSING = ['', 'server_error', 'overloaded', 'unknown']; // lỗi thử lại thì có thể qua
const REFUSED = "The user doesn't want to proceed with this tool use. The tool use was rejected.";
const secs = () => Date.now() / 1000;
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const isDir = (p) => stat(p).then((s) => s.isDirectory(), () => false);

const settingsFile = () => ({
  darwin: () => join(homedir(), 'Library/Application Support/Code/User/settings.json'),
  win32: () => join(process.env.APPDATA ?? homedir(), 'Code/User/settings.json'),
}[process.platform] ?? (() => join(homedir(), '.config/Code/User/settings.json')))();
/** Chế độ không hỏi gì chỉ có khi người dùng đã tự bật nó trong VS Code. */
export function maySkip(file = settingsFile()) {
  try { return /^\s*"claudeCode\.allowDangerouslySkipPermissions"\s*:\s*true/m.test(readFileSync(file, 'utf8')); } catch { return false; }
}

/** VS Code có chạy Claude qua cầu nối không. Không thì điện thoại không gửi được vào tab ở đó. */
export function usesBridge(file = settingsFile()) {
  try { return /^\s*"claudeCode\.claudeProcessWrapper"\s*:\s*"[^"\n]*cau-noi/m.test(readFileSync(file, 'utf8')); } catch { return false; }
}

export function claudePath() {
  const names = process.platform === 'win32'
    ? [join(homedir(), '.local/bin/claude.exe')]
    : [join(homedir(), '.local/bin/claude'), join(homedir(), '.npm-global/bin/claude'), '/opt/homebrew/bin/claude', '/usr/local/bin/claude', '/usr/bin/claude'];
  return names.find((p) => existsSync(p)) ?? 'claude';
}

/** Cách Claude Code nhận một tệp trong tin nhắn. */
const mention = (path) => (/[^A-Za-z0-9_./-]/.test(path) ? `@"${path}"` : `@${path}`);

function message(text, pictures) {
  if (pictures.length > MAX_PICTURES) throw new ChatError(`Mỗi lần gửi tối đa ${MAX_PICTURES} ảnh.`);
  const out = pictures.map((data) => {
    if (typeof data !== 'string' || !/^[A-Za-z0-9+/]+=*$/.test(data)) throw new ChatError('Ảnh không đọc được.');
    return { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data } };
  });
  if (text) out.push({ type: 'text', text });
  if (!out.length) throw new ChatError('Chưa có chữ nào để gửi.');
  return out;
}

/** Một chat đang do điện thoại giữ, hoặc đang dùng chung với VS Code. */
export class Runner {
  rev = 0; state = 'done'; since = Math.round(secs()); used = secs(); first = ''; ended = false; closing = false;
  asks = new Map();  // điều Claude đang chờ người dùng quyết
  texts = [];        // chữ Claude đang viết, chưa chắc đã có trong nhật ký
  mine = [];         // tin vừa gửi, chưa thấy trong nhật ký
  tasks = []; models = []; commands = []; doing = ''; notice = '';
  #calls = new Map(); #waiting = new Set(); #spoke = false; #stopped = false; #error = ''; #broke = ''; #err = ''; #current; #io;
  reset = 0;

  constructor({ chat, cwd, mode, model, effort, shared = false, since, onInfo = () => {}, onTurn = () => {} }, io) {
    Object.assign(this, { chat, cwd, shared, onInfo, onTurn, mode: mode || 'default', model: model || '' });
    this.picked = { model: model || '', effort: effort || (shared ? null : '') }; // null: VS Code chọn, ở đây không biết
    this.pid = io.pid;
    this.#io = io;
    if (shared) {
      this.#spoke = true; // lượt đang dở thì phần đầu đã có trong nhật ký
      if (since) this.since = since;
      this.#calls.set('bridge', { subtype: 'initialize' }); // cầu nối kể lại câu trả lời VS Code đã nhận
    }
    io.err?.setEncoding('utf8').on('data', (c) => { this.#err = (this.#err + c).slice(-500); });
    io.in.on('error', () => {});
    eachLine(io.out, (l) => { try { this.#take(JSON.parse(l)); } catch { /* dòng lạ */ } });
    io.onEnd((code) => this.#end(code));
    if (!shared) this.#control('initialize');
  }

  // --- Gửi đi ---
  #send(o) {
    if (this.ended || !this.#io.in.writable) throw Object.assign(new ChatError('Claude vừa thoát. Hãy gửi lại.'), { gone: true });
    this.#io.in.write(`${JSON.stringify(o)}\n`);
  }
  #control(subtype, more = {}) {
    const id = randomUUID();
    this.#calls.set(id, { subtype, ...more });
    this.#send({ type: 'control_request', request_id: id, request: { subtype, ...more } });
    return id;
  }

  say(text, pictures = []) {
    const content = message(text, pictures);
    // VS Code chỉ hiện những tin do người gõ, nên phải ghi rõ nguồn.
    this.#send({ type: 'user', message: { role: 'user', content }, parent_tool_use_id: null, session_id: this.chat, ...(this.shared && { origin: { kind: 'human' } }), uuid: randomUUID() });
    this.used = secs();
    this.notice = '';
    this.#spoke = false;
    this.#fresh();
    this.first ||= text || '(hình)';
    this.mine.push({ t: clean(text) || '(hình)', at: secs(), got: false, queued: this.state !== 'done' });
    if (this.state === 'done') this.#to('run');
    this.#news();
    this.onTurn(this, 'start');
  }

  halt() { this.#stopped = true; this.#control('interrupt'); }

  /** Gửi lựa chọn đi mà không chờ trả lời. Claude vừa mở có khi hơn mười giây sau mới đọc, nhưng vẫn đọc theo đúng thứ tự gửi. */
  choose({ mode, model, effort }) {
    return { mode: mode && this.#control('set_permission_mode', { mode }), model: model && this.#control('set_model', { model }),
      effort: effort && this.#control('apply_flag_settings', { settings: { effortLevel: effort === 'default' ? null : effort } }) };
  }

  async set(how) {
    const asked = this.choose(how);
    const sent = Object.values(asked).filter(Boolean);
    const last = asked.effort;
    await this.until(() => this.ended || !sent.some((i) => this.#calls.has(i)), 4000);
    if (last && this.#calls.delete(last)) throw new ChatError('Chat này mở ở VS Code từ trước khi có phần đổi effort. Đóng rồi mở lại chat ở đó là đổi được.');
  }

  answer(id, act, text = '', answers = null) {
    const a = this.asks.get(id);
    if (!a) throw new ChatError('Câu này đã được trả lời rồi.');
    let response;
    if (act === 'deny') {
      response = { behavior: 'deny', message: text ? `${REFUSED} ${SAID}${text}` : `${REFUSED} STOP what you are doing and wait for the user to tell you how to proceed.` };
      if (!text) response.interrupt = this.#stopped = true;
    } else {
      response = { behavior: 'allow', updatedInput: a.input };
      if (a.kind === 'ask') {
        const known = new Set(a.questions.map((q) => q.question));
        response.updatedInput = { ...a.input, answers: Object.fromEntries(Object.entries(answers ?? {}).filter(([k]) => known.has(k)).map(([k, v]) => [k, String(v).slice(0, 2000)])) };
      }
      if (act === 'always' && a.rule) response.updatedPermissions = [a.rule];
    }
    this.#send({ type: 'control_response', response: { subtype: 'success', request_id: id, response } });
    this.asks.delete(id);
    this.used = secs();
    this.#to(this.asks.size ? 'wait' : 'run');
    this.#news();
  }

  // --- Chờ có gì mới ---
  #news() { this.rev++; for (const w of [...this.#waiting]) w(); }
  change(ms) {
    return new Promise((r) => {
      const done = () => { clearTimeout(timer); this.#waiting.delete(done); r(); };
      const timer = setTimeout(done, ms);
      this.#waiting.add(done);
    });
  }
  async until(ok, ms) {
    for (const end = Date.now() + ms; !ok() && Date.now() < end;) await this.change(end - Date.now());
    return ok();
  }

  // --- Nhận về ---
  #to(state) {
    if (state === this.state) return;
    this.state = state;
    if (state !== 'wait') this.since = Math.round(secs());
  }
  #fresh() { this.#stopped = false; this.#error = ''; this.#broke = ''; this.reset = 0; }

  #end(code) {
    if (this.ended) return;
    if (this.state !== 'done' && !this.closing) {
      const lost = this.mine.filter((m) => !m.got && m.t !== GO_ON).map((m) => `\n\nTin này có thể chưa tới Claude, hãy gửi lại: ${m.t}`).join('');
      this.notice = `Claude thoát giữa chừng. ${this.#err.trim().split('\n').at(-1)}${lost}`;
      this.mine = [];
      console.error(new Date().toISOString(), 'claude thoát với mã', code);
      // Còn tin chưa chắc tới nơi thì để người dùng gửi lại. Chat ở VS Code tắt là do người ở bàn đóng.
      this.onTurn(this, this.shared || lost ? 'done' : 'died');
    }
    this.ended = true;
    this.asks.clear();
    this.#to('done');
    this.#news();
  }

  #take(d) {
    if (d.parent_tool_use_id) return; // việc phụ: chat chính chỉ cần biết đã giao
    if (d.type === 'stream_event') this.#stream(d.event);
    else if (d.type === 'assistant') this.#said(d);
    else if (d.type === 'control_request') this.#asked(d.request_id, d.request);
    else if (d.type === 'control_cancel_request') { if (this.asks.delete(d.request_id)) this.#to(this.asks.size ? 'wait' : 'run'); }
    else if (d.type === 'control_response') this.#answered(d.response);
    else if (d.type === 'rate_limit_event') this.reset = d.rate_limit_info.status === 'rejected' ? d.rate_limit_info.resetsAt || 0 : 0;
    else if (d.type === 'result') {
      this.doing = '';
      this.#broke = !d.is_error || this.#stopped ? '' : this.#error === 'rate_limit' ? 'limit' : PASSING.includes(this.#error) ? 'net' : '';
      const said = String(d.result ?? '').trim();
      if ((d.is_error && d.subtype !== 'error_during_execution') || (said && !this.#spoke)) this.notice = (said || 'Claude gặp lỗi và đã dừng.').slice(0, MAX_TEXT);
    } else if (d.type === 'system') { if (this.#system(d) === false) return; } else return;
    this.#news();
  }

  #system(d) {
    if (d.permissionMode) this.mode = d.permissionMode;
    if (d.subtype === 'init') this.model = d.model || this.model;
    else if (d.subtype === 'background_tasks_changed') this.tasks = d.tasks.map((t) => String(t.description ?? '').slice(0, 140));
    else if (d.subtype === 'session_state_changed') {
      const was = this.state;
      this.used = secs();
      this.#to({ running: 'run', requires_action: 'wait' }[d.state] ?? 'done');
      if (this.state === 'done') {
        this.doing = '';
        this.asks.clear();
        for (const m of this.mine) m.got = true;
        if (was !== 'done') this.onTurn(this, this.#broke || 'done');
      } else if (was === 'done') { this.#fresh(); this.onTurn(this, 'start'); } // lượt do VS Code hoặc việc nền mở ra
    } else return ['status', 'compact_boundary'].includes(d.subtype);
    return true;
  }

  #said(d) {
    const m = d.message;
    this.#error = d.error ?? '';
    for (const x of this.mine) x.got ||= !x.queued; // Claude đã trả lời thì chắc chắn đã nhận tin mở đầu lượt
    for (const b of m.content) {
      if (b.type === 'text' && m.model === '<synthetic>') { this.#spoke = true; this.notice = b.text.trim().slice(0, MAX_TEXT); } // không có trong nhật ký
      else if (b.type === 'text' && b.text.trim()) {
        this.#spoke = true;
        let part = this.texts.find((t) => t.id === m.id && !t.done);
        if (!part) this.texts.push(part = { id: m.id });
        Object.assign(part, { t: b.text, done: secs() });
      } else if (b.type === 'tool_use') this.doing = step(b.name, b.input);
    }
  }

  #stream(e) {
    if (e.type === 'message_start') this.#current = e.message.id;
    else if (e.type === 'content_block_start') {
      const b = e.content_block;
      if (b.type === 'text') {
        this.doing = 'Đang viết';
        this.texts = this.texts.slice(-40); // điện thoại không mở chat này thì không ai dọn
        this.texts.push({ id: this.#current, t: '', done: 0 });
      } else this.doing = b.type === 'tool_use' ? `Đang soạn: ${b.name.split('__').at(-1).replaceAll('_', ' ')}` : 'Đang suy nghĩ';
    } else if (e.type === 'content_block_delta' && e.delta.type === 'text_delta') this.texts.at(-1).t += e.delta.text;
  }

  #asked(id, q) {
    if (q.subtype !== 'can_use_tool') return this.#send({ type: 'control_response', response: { subtype: 'error', request_id: id, error: 'not supported by this client' } });
    const command = ['Bash', 'PowerShell'].includes(q.tool_name); // việc khác thì mô tả đã nằm trong detail
    const a = { id, kind: 'tool', input: q.input, name: step(q.tool_name, q.input), title: question(q.tool_name, q.input), detail: detail(q.tool_name, q.input),
      say: command ? String(q.input?.description ?? '').slice(0, 1000) : '', why: reason(q), rule: null, always: '' };
    if (q.tool_name === 'AskUserQuestion') Object.assign(a, { kind: 'ask', questions: q.input.questions });
    else if (q.tool_name === 'ExitPlanMode') {
      Object.assign(a, { kind: 'plan', name: 'Claude đã lên kế hoạch', detail: String(q.input.plan ?? '').slice(0, MAX_TEXT),
        rule: { type: 'setMode', mode: 'acceptEdits', destination: 'session' }, always: 'Duyệt, để Claude tự sửa tệp' });
    } else if (q.suppress_always_allow_rule !== true) { // Claude Code cấm "luôn cho phép" ở lần này thì VS Code cũng không hiện
      for (const s of q.permission_suggestions ?? []) {
        if (s.type === 'addRules' && s.behavior === 'allow') Object.assign(a, { rule: s, always: `Luôn cho phép: ${s.rules.map((r) => r.ruleContent || r.toolName).join(', ').slice(0, 120)}` });
        else if (s.type === 'setMode' && s.mode === 'acceptEdits') Object.assign(a, { rule: s, always: 'Cho phép mọi lần sửa tệp trong chat này' });
        if (a.rule) break;
      }
    }
    this.asks.set(id, a);
    this.#to('wait');
    this.onTurn(this, 'ask');
  }

  #answered(r) {
    const call = this.#calls.get(r.request_id) ?? {};
    this.#calls.delete(r.request_id);
    const got = r.response ?? {};
    if (r.subtype !== 'success') {
      if (['set_permission_mode', 'set_model', 'apply_flag_settings'].includes(call.subtype)) this.notice = `Không đổi được: ${String(r.error ?? '').slice(0, 300)}`;
    } else if (call.subtype === 'initialize') {
      this.models = (got.models ?? []).map((m) => ({ value: m.value, name: m.displayName, real: m.resolvedModel ?? '', levels: m.supportedEffortLevels ?? [], old: Boolean(m.overflow) }));
      this.commands = (got.commands ?? []).filter((c) => !c.name.startsWith('__')).map((c) => ({ name: c.name, say: String(c.description ?? '').slice(0, 120) }));
      this.onInfo(this);
    } else if (call.subtype === 'set_permission_mode') this.mode = got.mode || call.mode;
    else if (call.subtype === 'set_model') { this.model = got.model || call.model; this.picked.model = call.model; }
    else if (call.subtype === 'apply_flag_settings') this.picked.effort = call.settings.effortLevel || 'default';
  }

  // --- Cho điện thoại xem ---
  /** Bỏ những gì nhật ký đã có, để điện thoại không hiện hai lần. */
  settle(items) {
    const tail = items.slice(-60);
    const said = new Set(tail.filter((i) => i.k === 'ai').map((i) => i.t));
    const quiet = this.state === 'done' && secs() - this.used > 3;
    if (said.has(this.notice)) this.notice = '';
    this.texts = this.texts.filter((t) => !(t.done && (quiet || said.has(t.t.trim().slice(0, MAX_TEXT)))));
    this.mine = this.mine.filter((m) => !quiet && !tail.some((i) => i.k === 'me' && i.t === m.t && i.at > m.at - 5));
  }
  view() {
    return { texts: this.texts.map((t) => t.t).filter((t) => t.trim()), mine: this.mine.map((m) => m.t), notice: this.notice, tasks: this.tasks, mode: this.mode, model: this.model,
      asks: [...this.asks.values()].map(({ id, kind, name, title, detail: more, say, why, always, questions }) => ({ id, kind, name, title, detail: more, say, why, always, questions })) };
  }

  // --- Thả chat ra ---
  /** Từ chối mọi điều Claude đang chờ, rồi đợi Claude dừng hẳn. */
  async refuseAll() {
    for (const id of [...this.asks.keys()]) this.answer(id, 'deny');
    if (!await this.until(() => this.state === 'done' || this.ended, 10_000)) throw new ChatError('Claude chưa dừng hẳn. Hãy thử lại.');
  }
  async waitEnd() { if (!await this.until(() => this.ended, 12_000)) throw new ChatError('Claude đang bận thoát. Hãy thử lại.'); }
  /** Kết thúc êm để nhật ký ghi đủ; quá lâu thì mới buộc dừng. Chat dùng chung thì chỉ thôi nghe, Claude vẫn chạy ở VS Code. */
  async close(ms = 5000) {
    this.closing = true;
    this.#io.in.end();
    if (this.shared) return this.#io.kill();
    for (const sig of ['SIGTERM', 'SIGKILL']) if (!await this.until(() => this.ended, ms)) this.#io.kill(sig);
  }
}

/** Mở một tiến trình `claude` cho điện thoại. */
function launch({ program, chat, cwd, resume, mode, model, effort, inbox, path, skip }) {
  const args = ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--include-partial-messages', '--permission-prompt-tool', 'stdio',
    '--permission-mode', mode || 'default', resume ? '--resume' : '--session-id', chat];
  if (skip) args.push('--allow-dangerously-skip-permissions');
  if (model && model !== 'default') args.push('--model', model);
  if (effort && effort !== 'default') args.push('--effort', effort);
  if (inbox && existsSync(inbox)) args.push('--add-dir', inbox); // tệp người dùng vừa gửi thì đọc được, khỏi hỏi
  const env = { ...claudeEnv(path), CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS: '1' };
  const [file, ...first] = [program].flat();
  const child = spawn(file, [...first, ...args], { cwd, env, stdio: 'pipe', windowsHide: true, detached: process.platform !== 'win32' });
  return { pid: child.pid, in: child.stdin, out: child.stdout, err: child.stderr, kill: (sig) => child.kill(sig),
    onEnd: (f) => { child.on('close', f); child.on('error', (err) => { console.error('Không chạy được claude:', err.message); f(-1); }); } };
}

/** Nối vào tiến trình `claude` do VS Code chạy, qua cầu nối. */
const far = (pid) => new Promise((resolve, reject) => {
  const s = enter(pid);
  s.setTimeout(2000, () => s.destroy(new Error('chờ lâu')));
  s.once('error', reject);
  s.once('connect', () => { s.setTimeout(0); s.off('error', reject); resolve({ pid, in: s, out: s, kill: () => s.destroy(), onEnd: (f) => s.on('close', () => f(0)) }); });
});

export class Chats {
  all = new Map(); models = []; commands = new Map(); #logs; #program; #keep; #inbox; #path; #lock = Promise.resolve(); #notify; #lastSeen; #timer; #quitting = false; #checking = false; #run; #bridged; #tabWait; #skip; #opening = Promise.resolve();
  #usage; #touchedAt; #noticeMs; #quietMs; #was = new Map(); #due = new Map(); // was: các chat mở trên máy ở lần xem trước. due: điều sắp báo về iPhone
  #shown = new Map(); // chat đang chờ đã gửi tới điện thoại: { mark, at }, seen: điện thoại đã hiện nó ra
  constructor({ dir, logs = new Logs(), program = claudePath(), path = async () => process.env.PATH, notify = () => {}, lastSeen = () => 0, run = promisify(execFile), bridged = usesBridge, tabWait = TAB_WAIT, skip = maySkip,
    touchedAt = () => 0, noticeMs = NOTICE, quietMs = QUIET }) {
    this.#touchedAt = touchedAt; this.#noticeMs = noticeMs; this.#quietMs = quietMs;
    this.#logs = logs; this.#program = program; this.#path = path; this.#notify = notify; this.#lastSeen = lastSeen; this.#run = run; this.#bridged = bridged; this.#tabWait = tabWait; this.#skip = skip;
    this.#usage = new Usage({ program, path });
    this.#keep = new Keeper(dir);
    this.#inbox = join(dir, 'tep-gui-claude');
    this.models = this.#keep.info.models ?? [];
  }

  /** Bắt đầu việc dọn dẹp đều đặn, và hẹn chạy tiếp những chat đang dở lúc máy tắt. */
  start() {
    this.#wake().catch((err) => console.error('Không xem lại được chat đang dở:', err.message));
    this.#timer = setInterval(() => { this.tidy().then(() => this.follow()).then(() => this.#goOn()).catch((err) => console.error('Lỗi khi dọn chat:', err.message)); }, 5000);
    this.#timer.unref();
    return this;
  }

  async close() {
    this.#quitting = true;
    clearInterval(this.#timer);
    await Promise.all([...this.all.values()].filter((r) => !r.ended).map((r) => r.close(2000)));
  }

  /** Mỗi lúc chỉ mở hoặc trả một chat, để không có hai tiến trình cùng giữ một chat. */
  #alone(work) {
    const mine = this.#lock.then(work);
    this.#lock = mine.catch(() => {});
    return mine;
  }

  get(chat) { const r = this.all.get(chat); return r && !r.ended ? r : null; }
  running(chat) { const r = this.get(chat); if (r) return r; throw new ChatError('Chat này không chạy từ điện thoại nữa. Hãy nhắn lại để tiếp tục.'); }

  #info = (r) => { this.models = r.models; this.commands.set(r.cwd, r.commands); this.#keep.learn(r.models, r.commands); };
  /** Một lượt vừa bắt đầu hoặc vừa kết thúc. Đang tắt thì để nguyên dấu "đang dở" cho lần bật sau. */
  #turn = (r, what) => {
    if (what === 'ask') {
      const at = Date.now();
      return this.#tell(r, 'Claude cần bạn trả lời', () => r.state === 'wait' && !this.#saw(r.chat, at), true);
    }
    if (what === 'start') return this.#keep.put(r.chat, { busy: true, mode: r.mode, at: 0, seen: 0, why: '' });
    if (this.#quitting) return undefined;
    this.#keep.put(r.chat, { mode: r.mode });
    if (what === 'done') this.#keep.fine(r.chat); else this.#keep.broke(r.chat, what, what === 'limit' ? r.reset : 0);
    const title = what === 'done' ? 'Claude đã xong' : 'Claude bị gián đoạn';
    const still = () => r.state === 'done';
    if (r.shared) return this.#due.set(r.chat, { cwd: r.cwd, title, at: Date.now(), still });
    return this.#tell(r, title, still);
  };
  /** Báo về điện thoại nếu vài giây sau vẫn không ai mở trang xem. Chỉ báo tên thư mục, không kèm nội dung chat. always: trang đang mở cũng báo. */
  #tell(r, title, still, always = false) {
    const at = Date.now();
    setTimeout(() => { if (still() && !this.#quitting && (always || this.#lastSeen() < at + 1500)) this.#notify(title, `Chat trong thư mục ${lastPart(r.cwd)}`, r.chat); }, this.#noticeMs).unref();
  }

  // --- Mở, nối, thả ---
  async #start(chat, cwd, how) {
    if ([...this.all.values()].filter((r) => !r.ended && !r.shared).length >= MAX_RUNNING) throw new ChatError(`Đang có ${MAX_RUNNING} chat mở từ điện thoại. Đợi vài chat xong đã.`);
    how = { ...how, model: how.model || FIRST.model, effort: how.effort || FIRST.effort };
    const io = launch({ program: this.#program, chat, cwd, inbox: this.#inbox, path: await this.#path(), skip: this.#skip(), ...how });
    if (!io.pid) { io.onEnd(() => {}); throw new ChatError('Không chạy được Claude Code trên máy.'); }
    const r = new Runner({ chat, cwd, ...how, onInfo: this.#info, onTurn: this.#turn }, io);
    this.all.set(chat, r);
    this.#keep.put(chat, { model: r.picked.model, effort: r.picked.effort });
    return r;
  }

  /** Nối vào chat đang mở ở VS Code, nếu tab đó chạy qua cầu nối. */
  async #link(chat, sessions) {
    for (const s of sessions) {
      if (s.entrypoint !== 'claude-vscode' || !hasDoor(s.pid)) continue;
      const io = await far(s.pid).catch(() => null);
      if (!io) continue;
      const r = new Runner({ chat, cwd: s.cwd ?? '', shared: true, since: Math.round((s.statusUpdatedAt ?? 0) / 1000), onInfo: this.#info, onTurn: this.#turn }, io);
      this.all.set(chat, r);
      return r;
    }
    return null;
  }

  /**
   * Xem các chat người dùng tự mở trên máy, ở VS Code và cửa sổ lệnh. Claude đang hỏi thì nối vào nếu được, để trả lời từ điện thoại;
   * không nối được thì vẫn báo để người dùng về máy trả lời. Chat ở VS Code vừa xong thì cũng ghi lại để báo, việc này không cần nối.
   */
  async follow() {
    const all = (await this.#logs.sessions()).filter((s) => ['claude-vscode', 'cli'].includes(s.entrypoint));
    const was = this.#was;
    this.#was = new Map(all.map((s) => [s.pid, s]));
    for (const s of all) {
      const { pid, sessionId: chat, status } = s;
      const before = was.get(pid);
      const code = s.entrypoint === 'claude-vscode';
      // Nối được rồi thì thôi: chat đã nối tự báo, và trả lời được từ điện thoại.
      const later = (title, more) => this.#due.set(chat, { cwd: s.cwd ?? '', title, at: s.statusUpdatedAt ?? Date.now(), still: () => this.#was.get(pid)?.status === status && !this.get(chat), ...more });
      if (status === 'waiting') {
        if (code && hasDoor(pid)) await this.#alone(async () => { if (!this.get(chat)) await this.#link(chat, [s]); });
        if (!this.get(chat) && (before?.status !== 'waiting' || before.statusUpdatedAt !== s.statusUpdatedAt)) later('Claude cần bạn trả lời', { more: '. Trả lời ở máy.', always: true });
      } else if (code && status === 'idle' && ['busy', 'waiting'].includes(before?.status) && !this.get(chat)) later('Claude đã xong');
    }
    this.#tellDue();
  }
  /**
   * Báo những gì đã ghi lại. Claude xong thì bỏ nếu từ lúc đó có người mở trang hay chạm vào máy, và còn đợi máy yên một lúc.
   * always: Claude đứng chờ thì báo cả khi có người ở máy hay trang đang mở, trừ khi điện thoại đã hiện đúng câu hỏi đó.
   */
  #tellDue() {
    const now = Date.now();
    const touched = this.#touchedAt();
    for (const [chat, { cwd, title, at, still, more = '', always = false }] of this.#due) {
      if (!still() || (always ? this.#saw(chat, at) : Math.max(this.#lastSeen(), touched) >= at + 1500)) this.#due.delete(chat);
      else if (now - at >= this.#noticeMs && (always || now - touched >= this.#quietMs)) {
        this.#due.delete(chat);
        this.#notify(title, `Chat trong thư mục ${lastPart(cwd)}${more}`, chat);
      }
    }
  }

  /** Điện thoại đã hiện ra điều chat này đang chờ, kể từ lúc `at`. */
  #saw(chat, at) { const s = this.#shown.get(chat); return Boolean(s?.seen && s.at >= at); }
  /**
   * Điện thoại đang mở một chat. Nó chỉ hỏi tiếp, kèm dấu của lần trước, sau khi đã hiện lần đó ra, và ngừng hỏi khi trang bị che.
   * Nên dấu cũ quay lại nghĩa là người dùng đã thấy câu hỏi. Trang mở ở chỗ khác thì không tính là thấy.
   */
  async #watch(id, have, mark) {
    const before = this.#shown.get(id);
    if (before && before.mark === mark) before.seen = true;
    const c = await this.read(id, have, mark);
    if (c.state !== 'wait') this.#shown.delete(id);
    else if (this.#shown.get(id)?.mark !== c.mark) this.#shown.set(id, { mark: c.mark, at: Date.now(), seen: false });
    return c;
  }

  /** Ai khác đang giữ chat này, ngoài tiến trình của điện thoại. */
  async #holders(chat, fresh = false) {
    const r = this.get(chat);
    return (await this.#logs.sessions(fresh)).filter((d) => d.sessionId === chat && d.pid !== r?.pid);
  }

  /**
   * Claude trong VS Code đang rảnh thì cho nó nghỉ. Nhắn ở VS Code là nó tự chạy lại và đọc đủ phần mới.
   * SIGINT thì Claude thoát êm với mã 0. SIGTERM thì thoát với mã 143, VS Code tưởng nó sập và báo lỗi đỏ, nên chỉ dùng khi nó không chịu nghỉ.
   * Windows không có hai tín hiệu này: gửi gì cũng là buộc dừng.
   */
  async #takeFromCode(chat, s) {
    const holding = async () => (await this.#logs.sessions(true)).some((d) => d.pid === s.pid && d.sessionId === chat);
    for (const sig of ['SIGINT', 'SIGTERM']) {
      try { process.kill(s.pid, sig); } catch (err) { if (err.code !== 'ESRCH') throw err; } // vừa tự thoát rồi
      for (const end = Date.now() + 6000; Date.now() < end; await pause(150)) if (!await holding()) return;
    }
    throw new ChatError('VS Code chưa nhả chat này. Hãy thử lại.');
  }

  /** Đưa đúng cửa sổ của thư mục ra trước rồi mới mở liên kết, vì liên kết luôn mở ở cửa sổ dùng gần nhất. ready: cửa sổ đó đang mở sẵn. */
  async #inCode(cwd, query, ready) {
    const url = `vscode://anthropic.claude-code/open${query}`;
    const code = join(process.env.LOCALAPPDATA ?? '', 'Programs/Microsoft VS Code/Code.exe');
    const [first, then] = { darwin: [['/usr/bin/open', ['-a', 'Visual Studio Code', cwd]], ['/usr/bin/open', [url]]], win32: [[code, [cwd]], [code, ['--open-url', '--', url]]] }[process.platform]
      ?? [['code', [cwd]], ['code', ['--open-url', url]]];
    try {
      await this.#run(...first, { timeout: 25_000 });
      await pause(ready ? 1200 : 3000);
      await this.#run(...then, { timeout: 25_000 });
    } catch { throw new ChatError('Không gọi được VS Code trên máy.'); }
  }

  /**
   * Mở một tab Claude mới ở VS Code và trả về phiên của nó, hoặc null nếu không được. Claude ở tab trống chạy ngay khi tab mở, nhưng VS Code
   * dọn nó sau 30 giây nếu chưa có tin nào (đo ở bản 2.1.358), nên phải gửi tin ngay.
   */
  async #newTab(cwd) {
    const plain = (p) => (process.platform === 'win32' ? p.toLowerCase() : p);
    const here = async (s) => s.entrypoint === 'claude-vscode' && plain(await realpath(s.cwd ?? '').catch(() => '')) === plain(cwd);
    const before = await this.#logs.sessions(true);
    const old = new Set(before.map((s) => s.pid));
    const ready = (await Promise.all(before.map(here))).includes(true);
    try { await this.#inCode(cwd, '', ready); } catch { return null; }
    for (const end = Date.now() + this.#tabWait; Date.now() < end; await pause(200)) {
      const paths = await this.#logs.paths();
      for (const s of await this.#logs.sessions(true)) { // chat cũ vừa được mở lại thì đã có nhật ký, không phải tab mới
        if (!old.has(s.pid) && !paths.has(s.sessionId) && s.status !== 'busy' && hasDoor(s.pid) && await here(s)) return s;
      }
    }
    return null;
  }
  /** Mỗi lúc chỉ mở một tab, để hai tin gửi cùng lúc không vào chung một chat. */
  async #startInCode(cwd, chosen) {
    const mine = this.#opening.then(async () => {
      const s = await this.#newTab(cwd);
      return s && this.#alone(async () => this.get(s.sessionId) ?? this.#link(s.sessionId, [s]));
    });
    this.#opening = mine.catch(() => {});
    const r = await mine;
    r?.choose({ model: chosen.model || FIRST.model, effort: chosen.effort || FIRST.effort, mode: chosen.mode || 'default' }); // VS Code có thể mở sẵn ở quyền khác với quyền điện thoại đang hiện
    return r;
  }

  // --- Kiểm tra lựa chọn ---
  #how({ mode = '', model = '', effort = '' }) {
    if (mode && (!Object.hasOwn(MODES, mode) || (mode === 'bypassPermissions' && !this.#skip()))) throw new ChatError('Không dùng được chế độ này.');
    if (effort && effort !== 'default' && !Object.hasOwn(EFFORTS, effort)) throw new ChatError('Không có mức suy nghĩ này.');
    if (model && !/^[\w.[\]:/-]{1,80}$/.test(model)) throw new ChatError('Không có model này.');
    return { mode, model, effort };
  }
  /** Quyền của một chat không do điện thoại giữ: cái đang hiện trên điện thoại cũng là cái sẽ dùng khi nhắn tiếp. VS Code đang giữ thì theo nhật ký. */
  #modeOf(id, log, held) {
    const mode = (!held && this.#keep.get(id).mode) || log?.mode || '';
    return Object.hasOwn(MODES, mode) && (mode !== 'bypassPermissions' || this.#skip()) ? mode : '';
  }
  async #folder(folder) {
    const real = await realpath(String(folder)).catch(() => null);
    const inside = real && relative(await realpath(homedir()), real);
    if (real === null || inside.split(sep)[0] === '..' || /^[A-Za-z]:/.test(inside) || !await isDir(real)) throw new ChatError('Không có thư mục này trên máy.');
    return real;
  }
  async #withFiles(text, names) {
    if (names.length > MAX_FILES) throw new ChatError(`Mỗi lần gửi tối đa ${MAX_FILES} tệp.`);
    const out = [];
    for (const n of names) {
      if (typeof n !== 'string' || !n || n.startsWith('.') || basename(n) !== n || !existsSync(join(this.#inbox, n))) throw new ChatError('Có tệp không còn trên máy. Hãy bỏ ra rồi chọn lại.');
      out.push(mention(join(this.#inbox, n)));
    }
    return [text, out.join('\n')].filter(Boolean).join('\n\n');
  }

  // --- Việc điện thoại nhờ ---
  async create({ folder, text = '', pictures = [], files = [], auto = false, ...how }) {
    const cwd = await this.#folder(folder);
    const said = await this.#withFiles(text.trim(), files);
    message(said, pictures);
    const chosen = this.#how(how);
    const bridged = this.#bridged();
    const tab = bridged && await this.#startInCode(cwd, chosen);
    if (tab) {
      this.#keep.put(tab.chat, { auto });
      tab.say(said, pictures);
      return { id: tab.chat };
    }
    return this.#alone(async () => {
      const chat = randomUUID();
      const r = await this.#start(chat, cwd, chosen);
      this.#keep.put(chat, { auto });
      r.say(said, pictures);
      return { id: chat, note: bridged ? 'Chưa mở được tab mới trong VS Code, nên Claude chạy riêng. Khi xong, bấm VS Code ở trên để mở ở máy.'
        : 'Claude chạy riêng, không mở trong VS Code, vì máy này chưa bật dùng chung chat. Cách bật ở mục Chat Claude Code trong hướng dẫn.' };
    });
  }

  /** need: "take" nếu cần người dùng đồng ý lấy chat từ VS Code, "busy" nếu chat đang chạy dở ở VS Code. */
  async say({ id, text = '', pictures = [], files = [], take = false, ...how }, again = false) {
    if (!ID.test(id)) throw new ChatError('Không có chat này.');
    if (['/clear', '/new', '/resume'].includes(text.trim().split(/\s/)[0])) throw new ChatError('Muốn bắt đầu lại từ đầu, hãy về danh sách và bấm Chat mới.');
    const said = await this.#withFiles(text.trim(), files);
    message(said, pictures);
    const chosen = this.#how(how);
    if (!again) this.#keep.put(id, { tries: 0 });
    return this.#alone(async () => {
      let r = this.get(id);
      if (r) {
        try { if (!r.closing) { r.say(said, pictures); return {}; } } catch (err) { if (!err.gone) throw err; }
        await r.waitEnd(); // đang thoát dở: đợi xong rồi mở lại
      }
      const holders = await this.#holders(id, true);
      r = await this.#link(id, holders);
      if (!r) {
        const lg = await this.#logs.log(id);
        const { cwd } = lg;
        if (!await isDir(cwd)) throw new ChatError('Thư mục của chat này không còn trên máy.');
        const mode = chosen.mode || this.#modeOf(id, lg, holders.length > 0);
        for (const s of holders) {
          if (s.entrypoint !== 'claude-vscode') throw new ChatError('Chat này đang mở trong cửa sổ lệnh trên máy. Hãy đóng nó ở đó rồi nhắn lại.');
          if (s.status !== 'idle') return { need: 'busy' };
          if (!take) return { need: 'take' };
          await this.#takeFromCode(id, s);
        }
        const k = this.#keep.get(id);
        r = await this.#start(id, cwd, { resume: true, mode, model: chosen.model || k.model, effort: chosen.effort || k.effort });
      }
      r.say(said, pictures);
      return {};
    });
  }

  /** Đổi ngay ở chat đang chạy từ điện thoại hoặc dùng chung. Riêng auto thì chat nào cũng bật tắt được. */
  async set({ id, auto, ...how }) {
    const chosen = this.#how(how);
    if (typeof auto === 'boolean') {
      if (!this.get(id)) await this.#logs.log(id); // không có chat này thì báo lỗi
      this.#keep.put(id, { auto });
      if (!auto) this.#keep.cancel(id);
    }
    if (chosen.mode || chosen.model || chosen.effort) {
      const r = this.running(id);
      await r.set(chosen);
      this.#keep.put(id, { mode: r.mode, ...Object.fromEntries(Object.entries(r.picked).filter(([, v]) => v)) });
      return { ...this.#chosen(id), mode: r.mode, model: r.model };
    }
    return this.#chosen(id);
  }
  #chosen(id) {
    const k = this.#keep.get(id);
    return { picked: { ...(this.get(id)?.picked ?? { model: k.model ?? '', effort: k.effort ?? '' }) }, auto: { on: Boolean(k.auto), at: k.at ?? 0, why: k.why ?? '' } };
  }

  async options(id) {
    const cwd = id ? await this.#cwd(id) : '';
    const skip = this.#skip();
    return { first: { ...FIRST, mode: skip ? FIRST.mode : 'default' }, modes: Object.entries(MODES).map(([value, [name, say]]) => ({ value, name, say, off: value === 'bypassPermissions' && !skip })),
      models: this.#listed(), efforts: Object.entries(EFFORTS).map(([value, name]) => ({ value, name })),
      commands: this.commands.get(cwd) ?? this.commands.values().next().value ?? this.#keep.info.commands ?? [], folders: id ? [] : await this.#folders() };
  }

  /** Danh sách model, trong đó model chọn sẵn luôn có mặt đúng một lần và mang tên đầy đủ. */
  #listed() {
    const all = this.models.length ? this.models : MODELS;
    const [base, rest] = [all.filter((m) => m.value === 'default'), all.filter((m) => m.value !== 'default')];
    const same = (m) => m.value === FIRST.model || m.real === FIRST.model || m.name === FIRST_NAME;
    const levels = rest.find(same)?.levels ?? Object.keys(EFFORTS);
    return [...base, { value: FIRST.model, name: FIRST_NAME, levels, old: false }, ...rest.filter((m) => !same(m))];
  }

  /** Nơi có thể mở chat mới: các thư mục từng có chat, rồi tới các thư mục nằm cạnh chúng. */
  async #folders() {
    const home = homedir();
    const found = new Set();
    for (const { path, at, temp } of [...(await this.#logs.paths()).values()].sort((a, b) => b.at - a.at).slice(0, 60)) {
      if (!temp) try { found.add(this.#logs.brief(path, at).cwd); } catch { /* vừa bị xóa */ }
    }
    const inside = (p) => p === home || p.startsWith(home + sep);
    const used = [...found].filter((p) => p && inside(p));
    for (const parent of new Set(used.map((p) => dirname(p)).filter((p) => p !== home && inside(p) && !/[/\\]\./.test(p)))) {
      for (const e of await readdir(parent, { withFileTypes: true }).catch(() => [])) if (e.isDirectory() && !e.name.startsWith('.') && found.size < 150) found.add(join(parent, e.name));
    }
    const list = [...found].filter((p) => p && inside(p));
    const ok = await Promise.all(list.map(isDir));
    return list.filter((_, i) => ok[i]).map((path) => ({ path, name: `~${path.slice(home.length)}` }));
  }

  async #cwd(id) { return this.get(id)?.cwd || (await this.#logs.log(id)).cwd; }

  /** Tệp trong dự án có tên khớp với chữ đang tìm. Bỏ mục ẩn và những gì git bỏ qua. */
  async find(id, folder, q) {
    const root = id ? await this.#cwd(id) : await this.#folder(folder);
    let names = await this.#run('git', ['-C', root, 'ls-files', '-co', '--exclude-standard', '-z'], { timeout: 8000, maxBuffer: 32e6 }).then((r) => r.stdout.split('\0'), () => []);
    if (!names.length) {
      const walk = async (at, deep) => {
        for (const e of await readdir(join(root, at), { withFileTypes: true }).catch(() => [])) {
          if (e.name.startsWith('.') || names.length > 20_000) continue;
          const p = at ? `${at}/${e.name}` : e.name;
          if (e.isDirectory()) { if (deep < 8 && !['node_modules', '__pycache__', 'venv'].includes(e.name)) await walk(p, deep + 1); } else names.push(p);
        }
      };
      await walk('', 0);
    }
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    const rank = (n) => [words.length && lastPart(n).toLowerCase().startsWith(words[0]) ? 0 : 1, n.split('/').length];
    names = [...new Set(names)].filter((n) => n && !/(^|\/)\./.test(n) && words.every((w) => n.toLowerCase().includes(w)));
    return names.map((n) => [rank(n), n]).sort(([a, x], [b, y]) => a[0] - b[0] || a[1] - b[1] || x.localeCompare(y)).slice(0, 60).map(([, path]) => ({ path, put: mention(path) }));
  }

  /** Nhận một tệp để kèm vào tin sắp gửi cho Claude. Trả tên đã lưu. */
  async receive(name, req) {
    const size = Number(req.headers['content-length']);
    if (!(size >= 0 && size <= MAX_FILE)) { req.resume(); throw new ChatError(`Tệp quá lớn. Mỗi tệp tối đa ${MAX_FILE >> 20} MB.`); }
    await mkdir(this.#inbox, { recursive: true, mode: 0o700 });
    const nice = safeName(name);
    const ext = extname(nice);
    const part = join(this.#inbox, `.dang-nhan-${randomUUID()}`);
    let got = 0;
    const count = new Transform({ transform: (c, _e, done) => done((got += c.length) > MAX_FILE ? new Error('quá lớn') : null, c) });
    try {
      await pipeline(req, count, createWriteStream(part, { flags: 'wx', mode: 0o600 }));
      let saved = nice;
      for (let n = 2; await access(join(this.#inbox, saved)).then(() => true, () => false); n++) saved = `${nice.slice(0, nice.length - ext.length)} ${n}${ext}`;
      await rename(part, join(this.#inbox, saved));
      return { name: saved };
    } catch (err) { await rm(part, { force: true }); throw err; }
  }

  /** Trả chat về cho VS Code rồi mở đúng tab ở đó. Claude đang chờ trả lời thì coi như người dùng từ chối. */
  async open(id) {
    await this.#alone(async () => {
      const r = this.get(id);
      if (!r || r.shared) return;
      if (r.state === 'wait' && !r.tasks.length) await r.refuseAll();
      if (r.state !== 'done' || r.tasks.length) throw new ChatError('Claude đang chạy chat này từ điện thoại. Chờ xong, hoặc dừng nó trước.');
      await r.close();
      await r.waitEnd();
      this.#keep.put(id, { model: '', effort: '', mode: '' }); // VS Code giữ chat rồi thì model, effort và quyền là do bên đó chọn
    });
    const [s] = await this.#holders(id, true);
    if (s && s.entrypoint !== 'claude-vscode') throw new ChatError('Chat này đang chạy trong cửa sổ lệnh, không phải VS Code.');
    const { cwd } = await this.#logs.log(id);
    if (!await isDir(cwd)) throw new ChatError('Thư mục của chat này không còn trên máy.');
    await this.#inCode(cwd, `?session=${id}`, Boolean(s));
    return {};
  }

  // --- Danh sách và nội dung ---
  static #name(s, title) { return (s && s.nameSource !== 'derived' && s.name) || title || s?.name || 'Chat chưa có tên'; } // tên máy tự đặt theo thư mục thì không nói lên gì
  static #state(s, finished) { return s ? { busy: 'run', waiting: 'wait' }[s.status] ?? 'done' : finished ? 'done' : 'cut'; }

  async #listing() {
    const [sessions, paths] = await Promise.all([this.#logs.sessions(), this.#logs.paths()]);
    const live = new Map(sessions.map((d) => [d.sessionId, d]));
    const rows = [];
    let closed = 0;
    for (const [id, { path, at, temp }] of [...paths].sort((a, b) => b[1].at - a[1].at)) {
      const s = live.get(id);
      const r = this.get(id);
      if (!s && !r && (temp || closed >= CLOSED)) continue;
      let b;
      try { b = this.#logs.brief(path, at); } catch { continue; }
      if (!s && !r && !b.typed) continue;
      if (!s && !r) closed++;
      const state = r ? r.state : Chats.#state(s, b.finished);
      const since = r ? r.since : Math.round((s?.statusUpdatedAt ?? 0) / 1000);
      // Đang chạy thì nhật ký đổi liên tục: lấy mốc lúc bắt đầu chạy để danh sách không nhảy từng giây.
      rows.push({ id, open: Boolean(s || r), state, at: state === 'run' && since ? since : Math.round(at), since, name: Chats.#name(s, b.title), folder: lastPart(b.cwd), say: b.say, doing: b.doing });
    }
    for (const [id, r] of this.all) { // chat mới, nhật ký chưa kịp có
      if (!paths.has(id) && !r.ended) rows.push({ id, open: true, state: r.state, at: r.since, since: r.since, name: r.first.split('\n')[0].slice(0, 70), folder: lastPart(r.cwd), say: '', doing: '' });
    }
    const rank = (c) => (c.open ? { wait: 0, run: 1 }[c.state] ?? 2 : 3);
    return rows.sort((a, b) => rank(a) - rank(b) || b.at - a.at);
  }

  static #mark(o) { return createHash('sha1').update(JSON.stringify(o)).digest('hex').slice(0, 16); }

  /** Trả danh sách ngay khi có gì khác với lần điện thoại đã xem. */
  async list(seen, waitMs) {
    for (const end = Date.now() + waitMs; ; await pause(1000)) {
      const chats = await this.#listing();
      const mark = Chats.#mark(chats);
      if (mark !== seen || Date.now() >= end) return { chats, mark, now: Math.round(secs()) };
    }
  }

  /** Nội dung chat từ mục thứ have; chờ tới khi có gì mới. */
  async read(id, have, seen, waitMs = 20_000) {
    for (const end = Date.now() + waitMs; ;) {
      if (!this.get(id)) await this.#alone(async () => { if (!this.get(id)) await this.#link(id, await this.#holders(id)); });
      const r = this.get(id) ?? this.all.get(id);
      const rev = r?.rev;
      const lg = await this.#logs.log(id).catch((err) => { if (r) return null; throw err; });
      const items = lg?.items ?? [];
      const held = Boolean(r && !r.ended);
      const [s] = await this.#holders(id);
      const state = held ? r.state : Chats.#state(s, lg?.finished ?? true);
      const doing = state === 'done' ? '' : lg?.doing || (held ? r.doing : '');
      r?.settle(items);
      const live = r?.view() ?? null;
      const chosen = this.#chosen(id);
      const mark = Chats.#mark([lg?.path, state, doing, Boolean(s), held, live, chosen]);
      const from = have > items.length ? 0 : have; // nhật ký đã được đọc lại từ đầu
      if (items.length > from || mark !== seen || Date.now() >= end) {
        const where = held ? 'phone' : !s ? '' : s.entrypoint === 'claude-vscode' ? 'code' : 'other';
        return { from, items: items.slice(from), size: items.length, cut: Boolean(lg?.cut), mark, state, doing, live, ...chosen, shared: held && r.shared,
          where, fix: state !== 'wait' || where !== 'code' ? '' : this.#bridged() ? 'reopen' : 'setup', name: Chats.#name(s, lg?.name || r?.first.split('\n')[0].slice(0, 70)),
          ran: { model: lg?.model ?? '', effort: lg?.effort ?? '' }, mode: held ? r.mode : this.#modeOf(id, lg, Boolean(s)), model: held ? r.model : lg?.model ?? '',
          folder: lastPart(lg?.cwd || r?.cwd), since: held ? r.since : Math.round((s?.statusUpdatedAt ?? 0) / 1000), now: Math.round(secs()) };
      }
      if (held) { if (r.rev === rev) await r.change(300); await pause(40); } else await pause(500); // gom vài chữ thành một lần gửi
    }
  }

  async step(id, which) {
    const got = (await this.#logs.log(id)).steps.get(which);
    if (!got) throw new ChatError('Không còn chi tiết của việc này.');
    return got;
  }

  // --- Dọn dẹp và tự chạy tiếp ---
  /** Chat rảnh mà VS Code đã mở, hoặc rảnh lâu, thì thả ra. */
  async tidy() {
    for (const [id, r] of [...this.all]) {
      const quiet = secs() - r.used;
      if (r.ended) { if (!r.notice && !r.texts.length && quiet > 60) this.all.delete(id); continue; }
      if (r.closing || r.state !== 'done' || r.tasks.length) continue;
      const held = !r.shared && (await this.#holders(id)).length > 0;
      if (r.state !== 'done' || (quiet <= IDLE && !held)) continue; // vừa có tin mới trong lúc xem
      if (held || r.shared) this.#keep.put(id, { model: '', effort: '', mode: '' });
      r.close().catch(() => {});
    }
  }

  async #wake() {
    for (const [id, k] of this.#keep.all()) {
      if (!k.busy) continue;
      this.#keep.put(id, { busy: false });
      if (k.auto && await this.#logs.log(id).then((lg) => !lg.finished, () => false)) this.#keep.put(id, { at: Math.round(secs() + AFTER_START), seen: 0, why: 'off' });
    }
    for (const n of await readdir(this.#inbox).catch(() => [])) {
      const s = await stat(join(this.#inbox, n)).catch(() => null);
      if (s?.isFile() && secs() - s.mtimeMs / 1000 > KEEP_FILES) await rm(join(this.#inbox, n), { force: true });
    }
  }

  async #goOn() {
    if (this.#checking) return;
    this.#checking = true;
    try {
      for (const [id, k] of this.#keep.all()) {
        if (!k.at) continue;
        try { await this.#goOnOne(id, k); } catch (err) {
          console.error(new Date().toISOString(), 'Chưa tự chạy tiếp được:', err.message);
          this.#keep.broke(id, k.why || 'net');
        }
      }
    } finally { this.#checking = false; }
  }

  async #goOnOne(id, k) {
    const lg = await this.#logs.log(id);
    const r = this.get(id);
    const mine = lg.last('me')?.at || 1;
    if (!k.seen) this.#keep.put(id, { seen: mine });
    else if (mine > k.seen) return this.#keep.cancel(id); // người dùng đã tự nhắn tiếp ở đâu đó
    if ((r && r.state !== 'done') || lg.items.at(-1)?.stop) return this.#keep.cancel(id); // đang chạy rồi, hoặc chính người dùng đã bấm dừng
    if (secs() < k.at) return undefined;
    // Chỉ ứng dụng này khởi động lại, còn Claude ở VS Code vẫn chạy, hoặc đã làm xong trong lúc chờ: không có gì bị gián đoạn.
    const busy = (await this.#holders(id, true)).some((s) => ['busy', 'waiting'].includes(s.status));
    if (busy || (k.why === 'off' && lg.finished)) return this.#keep.cancel(id);
    this.#keep.put(id, { at: 0, seen: 0 });
    if ((await this.say({ id, text: GO_ON }, true)).need) throw new ChatError('chat đang do VS Code giữ');
    return undefined;
  }

  // --- Đường dẫn ---
  async handle(method, path, q, body) {
    const id = String(body?.id ?? q.get('id') ?? '');
    const said = () => ({ ...body, text: String(body.text ?? ''), pictures: [body.pictures ?? []].flat(), files: [body.files ?? []].flat(), take: body.take === true, auto: body.auto === true });
    const have = Number(q.get('have') ?? 0);
    switch (`${method} ${path}`) {
      case 'GET /api/chats': return this.list(q.get('mark') ?? '', q.has('wait') ? 20_000 : 0);
      case 'GET /api/chat': return this.#watch(id, Number.isInteger(have) && have > 0 ? have : 0, q.get('mark') ?? '');
      case 'GET /api/chat/step': return this.step(id, q.get('step'));
      case 'GET /api/chat/options': return this.options(id);
      case 'GET /api/chat/usage': return this.#usage.read();
      case 'GET /api/chat/find': return { files: await this.find(id, q.get('folder') ?? '', (q.get('q') ?? '').slice(0, 200)) };
      case 'POST /api/chat/new': return this.create(said());
      case 'POST /api/chat/say': return this.say({ ...said(), id });
      case 'POST /api/chat/answer':
        if (!['allow', 'always', 'deny'].includes(body.do)) return null;
        this.running(id).answer(String(body.ask), body.do, String(body.text ?? '').trim().slice(0, 4000), body.answers);
        return {};
      case 'POST /api/chat/halt': this.running(id).halt(); return {};
      case 'POST /api/chat/set': return this.set({ id, auto: body.auto, mode: String(body.mode ?? ''), model: String(body.model ?? ''), effort: String(body.effort ?? '') });
      case 'POST /api/chat/open': return this.open(id);
      default: return null;
    }
  }
}
