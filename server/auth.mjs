// Ghép đôi điện thoại: mã 8 số dùng một lần, đổi lấy khóa dài lưu trong cookie.
// Trên đĩa chỉ có bản băm của khóa, nên đọc được file cũng không đăng nhập được.
import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const CODE_TTL_MS = 5 * 60_000;
const MAX_WRONG = 5;
const hash = (s) => createHash('sha256').update(s).digest();

export class Auth {
  #file; #devices = []; #pairing = null; #now;

  constructor(dataDir, now = Date.now) {
    this.#now = now;
    mkdirSync(dataDir, { recursive: true, mode: 0o700 });
    this.#file = join(dataDir, 'devices.json');
    try {
      this.#devices = JSON.parse(readFileSync(this.#file, 'utf8'));
    } catch (err) {
      if (err.code !== 'ENOENT') throw err;
    }
  }

  get deviceCount() { return this.#devices.length; }

  startPairing() {
    const code = String(randomInt(0, 1e8)).padStart(8, '0');
    this.#pairing = { hash: hash(code), expires: this.#now() + CODE_TTL_MS, wrong: 0 };
    return { code, expires: this.#pairing.expires };
  }

  /** Trả về khóa mới, hoặc null nếu mã sai, hết hạn hay đã dùng. */
  pair(code, name) {
    const p = this.#pairing;
    if (!p) return null;
    if (this.#now() > p.expires) { this.#pairing = null; return null; }
    if (!timingSafeEqual(hash(String(code)), p.hash)) {
      if (++p.wrong >= MAX_WRONG) this.#pairing = null;
      return null;
    }
    this.#pairing = null;
    return this.addDevice(name);
  }

  addDevice(name) {
    const token = randomBytes(32).toString('base64url');
    this.#devices.push({
      name: String(name || 'iPhone').slice(0, 60),
      hash: hash(token).toString('hex'),
      paired: new Date(this.#now()).toISOString(),
    });
    this.#save();
    return token;
  }

  verify(token) {
    if (!token) return false;
    const h = hash(token);
    return this.#devices.some((d) => timingSafeEqual(Buffer.from(d.hash, 'hex'), h));
  }

  revokeAll() {
    this.#devices = [];
    this.#pairing = null;
    this.#save();
  }

  #save() {
    const tmp = `${this.#file}.tmp`;
    writeFileSync(tmp, JSON.stringify(this.#devices, null, 2), { mode: 0o600 });
    renameSync(tmp, this.#file);
  }
}
