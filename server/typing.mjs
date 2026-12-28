// Một lượt gõ từ điện thoại: chuyển Mac sang bàn phím thường lúc bắt đầu, trả lại bộ gõ cũ khi xong.
// Nếu không chuyển kịp, phần Mac vẫn tự xử lý từng đoạn chữ, chỉ chậm hơn.
import { execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';

export function keyboardTool(path) {
  return {
    run: async (...args) => (await promisify(execFile)(path, args, { timeout: 3000 })).stdout.trim(),
    runSync: (...args) => { execFileSync(path, args, { timeout: 3000, stdio: 'ignore' }); },
  };
}

/** Ubuntu và Windows không cần đổi bộ gõ: chữ được đưa thẳng vào ô, không qua bộ gõ. */
export const NO_KEYBOARD = { run: async () => '', runSync: () => {} };

export class TypingSession {
  #tool; #idleMs; #timer = null; #previous = null; #open = false; #work = Promise.resolve();
  constructor(tool, idleMs = 15_000) { this.#tool = tool; this.#idleMs = idleMs; }

  /** Có chữ mới, hoặc ô gõ vừa mở. */
  touch() {
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => this.end(), this.#idleMs);
    this.#timer.unref();
    if (this.#open) return;
    this.#open = true;
    this.#then(async () => { this.#previous = (await this.#tool.run('plain')) || null; });
  }

  end() {
    clearTimeout(this.#timer);
    if (!this.#open) return;
    this.#open = false;
    this.#then(async () => {
      const id = this.#previous;
      this.#previous = null;
      if (id) await this.#tool.run('restore', id);
    });
  }

  /** Máy chủ sắp tắt: trả bộ gõ ngay. */
  endNow() {
    const id = this.#previous;
    this.#previous = null;
    if (id) try { this.#tool.runSync('restore', id); } catch (err) { console.error('Không trả lại được bộ gõ:', err.message); }
  }

  settled() { return this.#work; }
  #then(step) { this.#work = this.#work.then(step).catch((err) => console.error('Không đổi được bộ gõ:', err.message)); }
}
