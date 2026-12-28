// Cầu nối để điện thoại và VS Code dùng chung một chat Claude Code.
// VS Code chạy tệp này thay cho `claude` (cài đặt claudeCode.claudeProcessWrapper, qua tệp cau-noi, trên Windows là cau-noi.exe). Tệp này chạy `claude` thật với đúng
// tham số VS Code đưa, chuyển nguyên từng dòng qua lại, và mở thêm một cửa trên máy (chỉ người dùng này vào được) cho điện thoại.
// Cửa cho điện thoại có hỏng thì VS Code vẫn chạy như thường.
import { spawn } from 'node:child_process';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createConnection, createServer } from 'node:net';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { eachLine } from './wire.mjs';

const STATE = 'CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS';
const EFFORTS = [null, 'low', 'medium', 'high', 'xhigh', 'max'];
const MAX_WAITING = 32_000_000; // điện thoại nghe không kịp chừng này thì bỏ, không được làm VS Code chờ
const WINDOWS = process.platform === 'win32';
const PIPES = '\\\\.\\pipe\\';
const KNOCK_MS = 2000;
export const doors = () => process.env.DKM_DOORS ?? (WINDOWS ? join(process.env.LOCALAPPDATA ?? join(homedir(), 'AppData/Local'), 'DieuKhien/cua') : join(homedir(), '.local/state/dieu-khien'));
/**
 * Cửa của một chat. Trên Mac, Ubuntu là một socket chỉ người dùng này mở được. Windows không có thứ đó: ai trên máy cũng thấy tên cửa và
 * nghe được, nên tệp này ghi tên cửa kèm một mã bí mật, và cửa chỉ nói chuyện với bên đưa đúng mã. Tệp nằm trong thư mục riêng của người dùng.
 */
export const door = (pid, windows = WINDOWS) => join(doors(), `${pid}.${windows ? 'json' : 'sock'}`);
export const hasDoor = (pid, windows = WINDOWS) => existsSync(door(pid, windows));
/** Vào cửa của một chat. Trả về đường nối, đã đưa mã nếu cần. */
export function enter(pid, windows = WINDOWS) {
  if (!windows) return createConnection(door(pid, false));
  const { path, key } = JSON.parse(readFileSync(door(pid, true), 'utf8'));
  const conn = createConnection(path);
  conn.write(`${key}\n`);
  return conn;
}
const line = (o) => `${JSON.stringify(o)}\n`;
const parse = (s) => { try { return JSON.parse(s) ?? {}; } catch { return {}; } };

/** Điện thoại chỉ được dừng, đổi quyền, đổi model và đổi effort. Cài đặt khác của Claude thì không. */
export function mayAsk(q) {
  if (q?.subtype !== 'apply_flag_settings') return ['interrupt', 'set_permission_mode', 'set_model'].includes(q?.subtype);
  const keys = Object.keys(q.settings ?? {});
  return keys.length === 1 && keys[0] === 'effortLevel' && EFFORTS.includes(q.settings.effortLevel);
}

/** Chuyển dòng giữa ba bên. down: gửi tới Claude, up: gửi tới VS Code. Mỗi điện thoại là một hàm nhận dòng. */
export class Bridge {
  #down; #up; #quiet; #phones = new Set(); #pending = new Map(); #taken = new Set(); #asked = new Map(); #init = null; #recent = {};
  constructor(down, up, quiet) { this.#down = down; this.#up = up; this.#quiet = quiet; }

  #tell(s) { for (const p of this.#phones) p(s); }

  join(phone) {
    for (const s of [this.#recent.init, this.#recent.started, this.#recent.session_state_changed, ...this.#pending.values()]) if (s) phone(s);
    this.#phones.add(phone);
  }
  leave(phone) {
    this.#phones.delete(phone);
    for (const [id, p] of this.#asked) if (p === phone) this.#asked.delete(id);
  }

  fromCode(s) {
    const d = s.slice(0, 400).includes('control_re') ? parse(s) : {};
    if (d.type === 'control_request' && d.request?.subtype === 'initialize') this.#init = d.request_id;
    else if (d.type === 'control_response') {
      const id = d.response?.request_id;
      if (this.#taken.delete(id)) return; // điện thoại đã trả lời rồi, câu trả lời muộn thì bỏ
      if (this.#pending.delete(id)) this.#tell(line({ type: 'control_cancel_request', request_id: id }));
    }
    this.#down(s);
  }

  fromClaude(s) {
    const d = parse(s);
    if (d.type === 'control_request') {
      if (d.request?.subtype === 'can_use_tool') { this.#pending.set(d.request_id, s); this.#tell(s); }
      return this.#up(s); // các yêu cầu khác là việc riêng của VS Code
    }
    if (d.type === 'control_cancel_request') this.#pending.delete(d.request_id);
    else if (d.type === 'control_response') {
      const id = d.response?.request_id;
      const phone = this.#asked.get(id);
      if (phone) { this.#asked.delete(id); return phone(s); }
      if (id === this.#init) this.#tell(this.#recent.init = line({ type: 'control_response', response: { ...d.response, request_id: 'bridge' } }));
      return this.#up(s);
    } else if (d.type === 'system' && ['init', 'session_state_changed'].includes(d.subtype)) this.#recent[d.subtype === 'init' ? 'started' : d.subtype] = s;
    this.#tell(s);
    if (!(d.subtype === 'session_state_changed' && this.#quiet)) this.#up(s);
  }

  fromPhone(phone, s) {
    const d = parse(s);
    if (d.type === 'user') this.#down(s);
    else if (d.type === 'control_request' && mayAsk(d.request)) { this.#asked.set(d.request_id, phone); this.#down(s); }
    else if (d.type === 'control_response') {
      const id = d.response?.request_id;
      if (!this.#pending.delete(id)) return;
      this.#taken.add(id);
      const cancel = line({ type: 'control_cancel_request', request_id: id });
      this.#tell(cancel);
      this.#down(s);
      this.#up(cancel); // VS Code cất câu hỏi đi
    }
  }
}

const lines = (stream, on) => eachLine(stream, (l) => on(`${l}\n`));

function same(a, b) {
  const [x, y] = [Buffer.from(a), Buffer.from(b)];
  return x.length === y.length && timingSafeEqual(x, y);
}

/** pipes: nơi đặt cửa kiểu Windows, đổi được để thử trên máy khác. */
export function openDoor(pid, bridge, windows = WINDOWS, pipes = PIPES) {
  mkdirSync(doors(), { recursive: true, mode: 0o700 });
  chmodSync(doors(), 0o700);
  for (const f of readdirSync(doors())) { // cửa của những chat đã tắt
    try { process.kill(Number(f.slice(0, -5)), 0); } catch (err) { if (err.code === 'ESRCH') rmSync(join(doors(), f), { force: true }); }
  }
  const file = door(pid, windows);
  rmSync(file, { force: true });
  const key = windows ? randomBytes(32).toString('base64url') : null;
  const path = windows ? `${pipes}dieu-khien-${randomBytes(16).toString('hex')}` : file;
  const server = createServer((conn) => {
    const phone = (s) => { if (conn.writableLength > MAX_WAITING) conn.destroy(); else conn.write(s); };
    let inside = !key;
    const late = inside ? null : setTimeout(() => conn.destroy(), KNOCK_MS);
    conn.on('error', () => {}).on('close', () => { clearTimeout(late); bridge.leave(phone); });
    lines(conn, (s) => {
      if (inside) return bridge.fromPhone(phone, s);
      if (conn.destroyed) return undefined;
      if (!same(s, `${key}\n`)) return conn.destroy();
      clearTimeout(late);
      inside = true;
      return bridge.join(phone);
    });
    if (inside) bridge.join(phone);
  });
  const failed = (err) => console.error('dieu-khien: không mở được cửa cho điện thoại:', err.message);
  server.on('error', failed);
  server.listen(path, () => {
    try { if (windows) writeFileSync(file, JSON.stringify({ path, key }), { mode: 0o600 }); else chmodSync(file, 0o600); } catch (err) { failed(err); server.close(); }
  });
  return server;
}

function main([program, ...args]) {
  if (!program) { console.error('Tệp này do VS Code tự gọi, không chạy tay.'); process.exit(2); }
  const chat = args.includes('--input-format') && args.includes('stream-json');
  const child = spawn(program, args, { stdio: chat ? ['pipe', 'pipe', 'inherit'] : 'inherit', env: chat ? { ...process.env, [STATE]: '1' } : process.env });
  for (const s of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(s, () => child.kill(s));
  child.on('error', (err) => { console.error(err.message); process.exit(127); });
  child.on('close', (code, signal) => {
    if (chat) rmSync(door(child.pid), { force: true });
    if (!signal) process.exit(code);
    process.removeAllListeners(signal);
    process.kill(process.pid, signal);
  });
  if (!chat || !child.pid) return;
  const bridge = new Bridge((s) => child.stdin.write(s), (s) => process.stdout.write(s), !process.env[STATE]);
  child.stdin.on('error', () => {});
  process.stdout.on('error', () => child.kill()); // VS Code không nghe nữa
  lines(process.stdin, (s) => bridge.fromCode(s)).on('end', () => child.stdin.end());
  lines(child.stdout, (s) => bridge.fromClaude(s));
  try { openDoor(child.pid, bridge); } catch (err) { console.error('dieu-khien: không mở được cửa cho điện thoại:', err.message); }
}

if (/[/\\]bridge\.mjs$/.test(process.argv[1] ?? '')) main(process.argv.slice(2));
