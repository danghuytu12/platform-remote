// Mật khẩu cố định. Trên đĩa chỉ có bản băm scrypt kèm muối ngẫu nhiên.
import { spawn } from 'node:child_process';
import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';

const derive = (pw, salt) => promisify(scrypt)(pw, salt, 32, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
const fileIn = (dir) => join(dir, 'password.json');
const FREE_TRIES = 5;

/** Trả về lời nhắc nếu mật khẩu chưa đạt, hoặc null nếu dùng được. */
export function problemWith(pw) {
  if (pw.length < 8) return 'Mật khẩu cần ít nhất 8 ký tự.';
  if (pw.length > 200) return 'Mật khẩu dài quá 200 ký tự.';
  if (!/^[\x20-\x7e]+$/.test(pw)) return 'Dùng chữ không dấu, số và ký hiệu, để gõ trên iPhone không bị lệch.';
  if (/^[\d ]+$/.test(pw)) return 'Thêm ít nhất một chữ cái. Mật khẩu toàn số dễ bị đoán.';
  if (new Set(pw.toLowerCase()).size < 4) return 'Mật khẩu lặp quá ít ký tự, dễ bị đoán.';
  return null;
}

export async function savePassword(dir, pw) {
  const problem = problemWith(pw);
  if (problem) throw new Error(problem);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const salt = randomBytes(16);
  const hash = await derive(pw, salt);
  const tmp = `${fileIn(dir)}.tmp`;
  writeFileSync(tmp, JSON.stringify({ salt: salt.toString('hex'), hash: hash.toString('hex') }), { mode: 0o600 });
  renameSync(tmp, fileIn(dir));
}

export const clearPassword = (dir) => rmSync(fileIn(dir), { force: true });

export class PasswordGate {
  #dir; #now; #wrong = 0; #until = 0;
  constructor(dir, now = Date.now) { this.#dir = dir; this.#now = now; }

  #read() {
    try { return JSON.parse(readFileSync(fileIn(this.#dir), 'utf8')); } catch (err) {
      if (err.code === 'ENOENT') return null;
      throw err;
    }
  }

  change(pw) { return savePassword(this.#dir, pw); }

  get isSet() { return this.#read() !== null; }

  async matches(pw) {
    const saved = this.#read();
    return Boolean(saved) && timingSafeEqual(await derive(pw, Buffer.from(saved.salt, 'hex')), Buffer.from(saved.hash, 'hex'));
  }

  /** { ok } hoặc { ok: false, wait: số giây phải chờ }. Sai quá 5 lần: chờ 1 phút, rồi gấp đôi, tối đa 1 giờ. */
  async check(pw) {
    const now = this.#now();
    if (now < this.#until) return { ok: false, wait: Math.ceil((this.#until - now) / 1000) };
    if (!this.isSet || typeof pw !== 'string' || pw.length > 200) return { ok: false, wait: 0 };
    // Tính là sai trước khi kiểm, để gửi nhiều lần cùng lúc cũng không lách được.
    this.#wrong += 1;
    if (this.#wrong >= FREE_TRIES) this.#until = now + Math.min(3600, 60 * 2 ** (this.#wrong - FREE_TRIES)) * 1000;
    const ok = await this.matches(pw);
    if (ok) { this.#wrong = 0; this.#until = 0; return { ok }; }
    return { ok, wait: Math.max(0, Math.ceil((this.#until - this.#now()) / 1000)) };
  }
}

/** Dùng luôn mật khẩu đăng nhập máy, do hệ thống kiểm. Không lưu gì, và vẫn chặn dò như trên. */
export class MachineGate extends PasswordGate {
  #program; #args;
  constructor(program, now, args = []) { super('', now); this.#program = program; this.#args = args; }

  get machine() { return true; }
  get isSet() { return true; }
  async change() { throw new Error('Mật khẩu máy phải đổi tại máy.'); }

  /** Đưa mật khẩu qua stdin để không lộ trong danh sách tiến trình. Không kiểm được thì coi như sai. */
  matches(pw) {
    if (!pw) return Promise.resolve(false);
    return new Promise((resolve) => {
      const child = spawn(this.#program, this.#args, { stdio: ['pipe', 'ignore', 'inherit'], timeout: 20_000 });
      child.on('error', (err) => { console.error('Không kiểm được mật khẩu máy:', err.message); resolve(false); });
      child.on('close', (code) => resolve(code === 0));
      child.stdin.on('error', () => {}); // chương trình thoát sớm
      child.stdin.end(pw);
    });
  }
}
