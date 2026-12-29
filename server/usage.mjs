// Mức dùng Claude của tài khoản trên máy: cửa sổ 5 giờ và tuần. Hỏi chính Claude Code bằng get_usage, yêu cầu mà VS Code dùng cho mục mức dùng,
// nên không phải đọc khóa đăng nhập và không tốn lượt nào. Yêu cầu này còn có thể đổi theo bản Claude Code: trả lời lạ thì coi như chưa biết.
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { eachLine } from './wire.mjs';

const KEEP = 60_000;       // mili giây dùng lại lần hỏi trước, vì mỗi lần hỏi là mở một tiến trình `claude`
const OLD = 10 * 60_000;   // hỏi hỏng mãi thì số cũ hơn chừng này không đáng tin nữa
const ARGS = ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--tools', '', '--strict-mcp-config', '--setting-sources', '', '--disable-slash-commands', '--no-session-persistence'];

/** Môi trường cho một tiến trình `claude` riêng: bỏ các biến của phiên Claude Code đang bao ngoài, nếu có. */
export function claudeEnv(path) {
  return { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('CLAUDE'))), ...(path && { PATH: path }) };
}

function ask(program, path, waitMs) {
  return new Promise((resolve, reject) => {
    const [file, ...first] = [program].flat();
    const child = spawn(file, [...first, ...ARGS], { cwd: tmpdir(), env: claudeEnv(path), stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true, timeout: waitMs });
    child.on('error', reject);
    child.on('close', () => reject(new Error('Claude Code không trả lời')));
    child.stdin.on('error', () => {});
    eachLine(child.stdout, (line) => {
      let d;
      try { d = JSON.parse(line); } catch { return; }
      if (d.type !== 'control_response' || d.response?.request_id !== 'muc-dung') return;
      if (d.response.subtype === 'success') resolve(d.response.response); else reject(new Error(String(d.response.error).slice(0, 200)));
      child.stdin.end(); // hết việc thì tự thoát
    });
    for (const [id, request] of [['mo', { subtype: 'initialize' }], ['muc-dung', { subtype: 'get_usage', skip_behaviors: true }]]) child.stdin.write(`${JSON.stringify({ type: 'control_request', request_id: id, request })}\n`);
  });
}

/** used: phần trăm đã dùng. reset: giây, lúc bắt đầu tính lại từ đầu, 0 là chưa dùng gì nên chưa tính. */
function part(w) {
  if (!Number.isFinite(w.utilization)) throw new Error('Claude Code trả lời lạ');
  return { used: Math.min(100, Math.max(0, Math.round(w.utilization))), reset: Math.round(Date.parse(w.resets_at) / 1000) || 0 };
}

function understand(got) {
  if (got?.rate_limits_available === false) return { state: 'none' }; // dùng khóa API thì không có giới hạn này
  if (!got?.rate_limits) throw new Error('Claude Code chưa lấy được mức dùng');
  const { five_hour: five, seven_day: week } = got.rate_limits;
  return five || week ? { state: 'ok', ...(five && { five: part(five) }), ...(week && { week: part(week) }) } : { state: 'none' };
}

export class Usage {
  #program; #path; #now; #waitMs; #last = null; #at = 0; #tried = -Infinity; #asking = null;
  constructor({ program, path = async () => process.env.PATH, now = Date.now, waitMs = 20_000 }) {
    this.#program = program; this.#path = path; this.#now = now; this.#waitMs = waitMs;
  }

  /** Từ mốc `since` tới giờ đã có cửa sổ nào tính lại từ đầu chưa. */
  #turned(since) { return [this.#last?.five, this.#last?.week].some((w) => w?.reset && w.reset * 1000 > since && w.reset * 1000 <= this.#now()); }

  /** state: "ok" kèm five, week; "none" nếu tài khoản không có giới hạn này; "lost" nếu chưa biết. */
  async read() {
    if (this.#now() - this.#tried >= KEEP || this.#turned(this.#tried)) await (this.#asking ??= this.#refresh().finally(() => { this.#asking = null; }));
    return !this.#last || this.#now() - this.#at > OLD || this.#turned(this.#at) ? { state: 'lost' } : this.#last;
  }

  async #refresh() {
    this.#tried = this.#now();
    try {
      this.#last = understand(await ask(this.#program, await this.#path(), this.#waitMs));
      this.#at = this.#now();
    } catch (err) { console.error(new Date().toISOString(), 'Chưa hỏi được mức dùng Claude:', err.message); }
  }
}
