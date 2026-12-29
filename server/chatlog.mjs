// Đọc những gì Claude Code tự ghi trên máy: ~/.claude/sessions có chat đang mở, ~/.claude/projects có nội dung. Chỉ đọc, không ghi.
import { execFile } from 'node:child_process';
import { closeSync, fstatSync, openSync, readSync, statSync } from 'node:fs';
import { readFile, readdir, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

export const ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
export const MAX_TEXT = 20_000;
export const SAID = 'The user said: '; // đứng trước lời dặn của người dùng khi họ từ chối một việc
const MAX_DETAIL = 6_000;
const TAIL = 400_000;       // đọc bấy nhiêu cuối nhật ký là đủ biết tên và câu trả lời cuối
const MAX_TAIL = 24_000_000;
const WANT_ITEMS = 60;      // mở một chat thì cố lấy ít nhất chừng này mục
const INSERTED = /<(system-reminder|ide_[a-z_]+|local-command-[a-z]+|command-(?:message|args))\b[^>]*>[\s\S]*?<\/\1>\s*/g; // máy tự chèn, người dùng không gõ
const COMMAND = /<command-name>([\s\S]*?)<\/command-name>\s*/g;

/** Lỗi có thể đưa thẳng cho người dùng đọc. */
export class ChatError extends Error {}

export const lastPart = (p) => String(p ?? '').split(/[/\\]/).filter(Boolean).at(-1) ?? '';
const when = (d) => (Date.parse(d.timestamp) || 0) / 1000;
export const clean = (text) => String(text).replace(INSERTED, '').replace(COMMAND, '$1 ').trim().slice(0, MAX_TEXT);
const shorten = (text) => (text.length <= MAX_DETAIL ? text : `${text.slice(0, MAX_DETAIL)}\n… còn ${text.length - MAX_DETAIL} ký tự nữa`);

/** Một việc Claude làm, viết thành một dòng ngắn. */
export function step(name, args) {
  const a = args && typeof args === 'object' ? args : {};
  const file = lastPart(a.file_path ?? a.notebook_path);
  const said = String(a.description ?? a.query ?? a.pattern ?? '').split('\n')[0].slice(0, 140);
  if (name === 'Bash' || name === 'PowerShell') return said || `Chạy: ${String(a.command ?? '').slice(0, 120)}`;
  if (['Read', 'Edit', 'MultiEdit', 'Write', 'NotebookEdit'].includes(name) && file) return `${{ Read: 'Đọc', Write: 'Viết' }[name] ?? 'Sửa'} ${file}`;
  if (name === 'Agent' || name === 'Task') return `Giao việc phụ: ${said}`;
  if (name === 'Skill') return `Dùng kỹ năng ${a.skill ?? ''}`;
  const short = toolName(name);
  return said ? `${short}: ${said}` : short;
}

const toolName = (name) => String(name).split('__').at(-1).replaceAll('_', ' ');

/** Câu hỏi ở đầu khung xin phép. */
export function question(name, args) {
  const file = lastPart(args?.file_path ?? args?.notebook_path);
  if (name === 'Bash' || name === 'PowerShell') return 'Cho phép chạy lệnh này?';
  if (['Read', 'Edit', 'MultiEdit', 'Write', 'NotebookEdit'].includes(name) && file) return `Cho phép ${{ Read: 'đọc', Write: 'viết' }[name] ?? 'sửa'} ${file}?`;
  return `Cho phép dùng ${toolName(name)}?`;
}

/** Vì sao Claude Code phải hỏi. Chỉ nêu những loại lý do mà khung của VS Code cũng nêu. */
export function reason({ decision_reason_type: type, decision_reason: said }) {
  const text = typeof said === 'string' ? said.replaceAll('\r\n', '\n').trim().slice(0, 2000) : '';
  return text && ['hook', 'safetyCheck', 'subcommandResults'].includes(type) ? { hook: type === 'hook', text } : null;
}

/** Đúng những gì Claude sẽ chạy hoặc sửa, để người dùng đọc trước khi đồng ý. */
export function detail(name, args) {
  const a = args && typeof args === 'object' ? args : {};
  const lines = (mark, text) => String(text ?? '').split('\n').map((l) => mark + l).join('\n');
  if (name === 'Bash' || name === 'PowerShell') return shorten(String(a.command ?? ''));
  if (name === 'Edit' || name === 'MultiEdit') {
    return `${shorten((a.edits ?? [a]).map((e) => `${lines('- ', e.old_string)}\n${lines('+ ', e.new_string)}`).join('\n'))}\n\nTệp: ${a.file_path ?? ''}`;
  }
  if (name === 'Write') return `${shorten(lines('+ ', a.content))}\n\nTệp: ${a.file_path ?? ''}`;
  return shorten(Object.entries(a).map(([k, v]) => `${k}: ${typeof v === 'string' ? v : JSON.stringify(v)}`).join('\n'));
}

function resultText(content) {
  const text = Array.isArray(content) ? content.map((b) => b?.text ?? (b?.type === 'image' ? '(hình)' : '')).join('\n') : String(content ?? '');
  return shorten(text.trim());
}

/** Chữ người dùng gõ trong một tin; tin chỉ có hình thì ghi là (hình). */
function spoken(content) {
  if (!Array.isArray(content)) return clean(content ?? '');
  const text = content.filter((b) => b.type === 'text' && clean(b.text)).map((b) => b.text).join('\n');
  return clean(text || (content.some((b) => b.type === 'image') ? '(hình)' : ''));
}

/** Các dòng đầu của nhật ký. Một dòng có thể chứa cả tấm ảnh nên phải đọc từng khúc. */
function* opening(path, limit = 16_000_000) {
  const fd = openSync(path, 'r');
  try {
    const buf = Buffer.allocUnsafe(262_144);
    let rest = Buffer.alloc(0);
    for (let pos = 0; pos < limit;) {
      const n = readSync(fd, buf, 0, buf.length, pos);
      if (!n) break;
      pos += n;
      const data = Buffer.concat([rest, buf.subarray(0, n)]);
      let from = 0;
      for (let nl; (nl = data.indexOf(10, from)) >= 0; from = nl + 1) yield data.toString('utf8', from, nl);
      rest = data.subarray(from);
    }
  } finally { closeSync(fd); }
}

function findLine(path, mark, pick) {
  for (const line of opening(path)) {
    if (!mark.test(line)) continue;
    try { const got = pick(JSON.parse(line)); if (got) return got; } catch { /* dòng lạ */ }
  }
  return '';
}
/** Thư mục lúc bắt đầu chat, cũng là thư mục VS Code đang mở. */
const firstFolder = (path) => findLine(path, /"cwd"/, (d) => d.cwd && String(d.cwd));
const firstWords = (path) => findLine(path, /"type":\s?"user"/, (d) => d.type === 'user' && !d.isMeta && !d.isSidechain && spoken(d.message.content).split('\n')[0].slice(0, 70));

/** Nhật ký một chat. Mỗi lần update() chỉ đọc phần mới ghi thêm. */
export class Log {
  items = []; title = ''; open = new Map(); steps = new Map(); finished = false; model = ''; effort = ''; mode = ''; #named = false; #first = null;
  constructor(path, tail = TAIL) {
    this.path = path;
    this.pos = Math.max(0, statSync(path).size - tail);
    this.cut = this.pos > 0;  // phần đầu chat không được đọc
    this.skip = this.cut;     // dòng đầu tiên có thể bị cắt ngang
    this.cwd = firstFolder(path);
    this.update();
  }

  update() {
    const fd = openSync(this.path, 'r');
    let data;
    try {
      data = Buffer.alloc(Math.max(0, fstatSync(fd).size - this.pos));
      data = data.subarray(0, data.length ? readSync(fd, data, 0, data.length, this.pos) : 0);
    } finally { closeSync(fd); }
    const end = data.lastIndexOf(10) + 1; // dòng cuối có thể đang ghi dở
    if (!end) return this;
    this.pos += end;
    let lines = data.toString('utf8', 0, end).split('\n');
    if (this.skip) { lines = lines.slice(1); this.skip = false; }
    if (!this.cwd) this.cwd = firstFolder(this.path); // chat vừa mở, lúc nãy chưa kịp ghi
    for (const line of lines) {
      if (!line || line.slice(0, 400).includes('"api-request')) continue; // ghi chép nội bộ rất dài
      try { this.#take(JSON.parse(line)); } catch { /* dòng lạ */ }
    }
    return this;
  }

  #add(k, t, d, extra) { if (t) this.items.push({ k, t, at: when(d), ...extra }); }

  #take(d) {
    if (d.isSidechain) return;
    this.mode = d.permissionMode || this.mode;
    if (d.type === 'ai-title') { if (!this.#named) this.title = d.aiTitle; }
    else if (d.type === 'custom-title') { this.title = d.customTitle; this.#named = true; }
    else if (d.type === 'attachment') {
      const a = d.attachment;
      if (a.type === 'queued_command' && !a.isMeta && a.commandMode === 'prompt') this.#mine(a.prompt, d);
    } else if (d.type === 'assistant') this.#claude(d);
    else if (d.type === 'user') this.#user(d);
  }

  #claude(d) {
    const m = d.message;
    if (String(m.model ?? '').startsWith('claude-')) { this.model = m.model; this.effort = String(d.effort ?? ''); }
    for (const b of m.content) {
      if (b.type === 'text') this.#add('ai', b.text.trim().slice(0, MAX_TEXT), d);
      else if (b.type === 'tool_use') {
        this.open.set(b.id, step(b.name, b.input));
        if (b.name === 'AskUserQuestion') for (const q of b.input.questions) this.#add('ask', String(q.question), d, { options: (q.options ?? []).map((o) => String(o.label)) });
        else {
          this.#add('do', this.open.get(b.id), d, { id: b.id });
          this.steps.set(b.id, { in: detail(b.name, b.input), out: '', bad: false });
        }
      }
    }
    this.finished = ['end_turn', 'stop_sequence'].includes(m.stop_reason);
  }

  #user(d) {
    const { content } = d.message;
    if (Array.isArray(content)) {
      for (const b of content) {
        if (b.type !== 'tool_result') continue;
        this.open.delete(b.tool_use_id);
        const got = this.steps.get(b.tool_use_id);
        if (got) Object.assign(got, { out: resultText(b.content), bad: Boolean(b.is_error) });
        if (b.is_error && typeof b.content === 'string' && b.content.includes(SAID)) this.#add('me', b.content.slice(b.content.indexOf(SAID) + SAID.length), d);
      }
    }
    const answers = d.toolUseResult?.answers;
    if (answers && typeof answers === 'object') this.#add('me', Object.values(answers).map(String).join('\n'), d);
    if (typeof content === 'string' && content.includes('<local-command-stdout>')) this.finished = true; // lệnh như /usage tự trả lời
    if (d.isCompactSummary) this.#add('note', 'Phần trước đã được Claude tóm tắt lại cho gọn', d);
    else if (!d.isMeta && (d.origin?.kind ?? 'human') === 'human') this.#mine(content, d);
  }

  #mine(content, d) {
    const text = spoken(content);
    if (text.startsWith('[Request interrupted')) {
      this.open.clear();
      this.finished = true;
      this.#add('note', 'Đã dừng giữa chừng', d, { stop: true });
    } else if (text && !/^<(task-notification|agent-message)/.test(text)) {
      this.#add('me', text, d);
      this.finished = false;
    }
  }

  get name() {
    if (!this.title && this.#first === null) this.#first = firstWords(this.path) || null;
    return this.title || this.#first || '';
  }
  last(kind) { return this.items.findLast((i) => i.k === kind); }
  get doing() { return [...this.open.values()].at(-1) ?? ''; }
}

/** Số của tiến trình có thể được dùng lại, nên so cả lúc nó bắt đầu chạy. Trả về các phiên còn sống. */
export async function living(list, platform = process.platform) {
  if (!list.length) return [];
  if (platform === 'darwin') {
    const args = ['-o', 'pid=,lstart=', '-p', list.map((d) => d.pid).join(',')];
    const { stdout } = await promisify(execFile)('/bin/ps', args, { env: { TZ: 'UTC', LC_ALL: 'C' } }).catch((err) => ({ stdout: err.stdout ?? '' }));
    const started = new Map(stdout.split('\n').map((l) => /^\s*(\d+)\s+(.+?)\s*$/.exec(l)).filter(Boolean).map((m) => [Number(m[1]), m[2].replace(/\s+/g, ' ')]));
    return list.filter((d) => started.get(d.pid) === String(d.procStart).replace(/\s+/g, ' '));
  }
  if (platform === 'linux') {
    const ok = await Promise.all(list.map((d) => readFile(`/proc/${d.pid}/stat`, 'utf8').then((t) => t.slice(t.lastIndexOf(')') + 2).split(' ')[19] === String(d.procStart), () => false)));
    return list.filter((_, i) => ok[i]);
  }
  return list.filter((d) => { try { process.kill(d.pid, 0); return true; } catch (err) { return err.code === 'EPERM'; } });
}

export class Logs {
  #home; #logs = new Map(); #briefs = new Map(); #cache = new Map();
  constructor(home = join(homedir(), '.claude')) { this.#home = home; }

  /** Nhiều điện thoại cùng hỏi thì chỉ quét đĩa một lần. */
  #once(key, ms, make) {
    const had = this.#cache.get(key);
    if (had && Date.now() - had.at < ms) return had.value;
    const value = make();
    this.#cache.set(key, { at: Date.now(), value });
    return value;
  }

  /** Mọi tiến trình Claude Code đang sống trên máy, theo thông tin chúng tự ghi. */
  sessions(fresh = false) {
    return this.#once('sessions', fresh ? 0 : 400, async () => {
      const dir = join(this.#home, 'sessions');
      const names = (await readdir(dir).catch(() => [])).filter((n) => /^\d+\.json$/.test(n));
      const all = await Promise.all(names.map((n) => readFile(join(dir, n), 'utf8').then(JSON.parse).catch(() => null)));
      return living(all.filter((d) => d && ID.test(d.sessionId) && Number.isInteger(d.pid)));
    });
  }

  /** Nhật ký của mọi chat: mã -> { path, at, temp }. temp: chat do chương trình tự chạy ở thư mục tạm. */
  paths() {
    return this.#once('paths', 900, async () => {
      const found = new Map();
      const root = join(this.#home, 'projects');
      const dirs = (await readdir(root, { withFileTypes: true }).catch(() => [])).filter((e) => e.isDirectory());
      await Promise.all(dirs.map(async ({ name: dir }) => {
        for (const n of await readdir(join(root, dir)).catch(() => [])) {
          const id = n.slice(0, -6);
          if (!n.endsWith('.jsonl') || !ID.test(id)) continue;
          const path = join(root, dir, n);
          const s = await stat(path).catch(() => null);
          if (s) found.set(id, { path, at: s.mtimeMs / 1000, temp: /^-(private-)?(tmp|var-folders)-|-AppData-Local-Temp/.test(dir) });
        }
      }));
      return found;
    });
  }

  brief(path, at) {
    let got = this.#briefs.get(path);
    if (got?.at === at) return got;
    const lg = new Log(path);
    got = { at, title: lg.name, cwd: lg.cwd, finished: lg.finished, doing: lg.doing, typed: lg.cut || Boolean(lg.last('me')),
      say: (lg.last('ai')?.t ?? '').replace(/[*`#|]+/g, '').split(/\s+/).join(' ').trim().slice(0, 160) };
    this.#briefs.set(path, got);
    return got;
  }

  async log(chat) {
    if (!ID.test(chat)) throw new ChatError('Không có chat này.');
    let lg = this.#logs.get(chat);
    try {
      if (!lg || statSync(lg.path).size < lg.pos) {
        const path = (await this.paths()).get(chat)?.path;
        if (!path) throw new ChatError('Chat này chưa có nội dung, hoặc đã bị xóa trên máy.');
        let tail = 2_000_000;
        lg = new Log(path, tail);
        while (lg.cut && lg.items.length < WANT_ITEMS && tail < MAX_TAIL) lg = new Log(path, tail = Math.min(tail * 4, MAX_TAIL));
      }
      lg.update();
    } catch (err) {
      this.#logs.delete(chat);
      if (err.code === 'ENOENT') throw new ChatError('Chat này đã bị xóa trên máy.');
      throw err;
    }
    this.#logs.delete(chat); // đưa về cuối, để dọn chat lâu không xem
    this.#logs.set(chat, lg);
    if (this.#logs.size > 6) this.#logs.delete(this.#logs.keys().next().value);
    return lg;
  }
}
