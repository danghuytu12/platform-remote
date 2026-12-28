// Ghép đôi điện thoại: mã 8 số dùng một lần, đổi lấy khóa dài lưu trong cookie.
// Trên đĩa chỉ có bản băm của khóa, nên đọc được file cũng không đăng nhập được.
import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const CODE_TTL_MS = 5 * 60_000;
const MAX_WRONG = 5;
export const ASK_AFTER_MS = 5 * 60_000; // rời trang quá chừng này thì hỏi lại mật khẩu, với điện thoại đã bật
const SEEN_EVERY_MS = 10 * 60_000;           // ghi lần dùng cuối xuống đĩa thưa thôi
const hash = (s) => createHash('sha256').update(s).digest();
const shortId = (d) => hash(`ten ${d.hash}`).toString('hex').slice(0, 12);

export class Auth {
  #file; #devices = []; #pairing = null; #now;
  #used = new Map(); // bản băm -> lần dùng cuối. Chỉ nằm trong bộ nhớ: mở lại ứng dụng thì hỏi lại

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

  /** Trả về khóa để vào, hoặc null nếu mã sai, hết hạn hay đã dùng. */
  pair(code, name, token) {
    const p = this.#pairing;
    if (!p) return null;
    if (this.#now() > p.expires) { this.#pairing = null; return null; }
    if (!timingSafeEqual(hash(String(code)), p.hash)) {
      if (++p.wrong >= MAX_WRONG) this.#pairing = null;
      return null;
    }
    this.#pairing = null;
    return this.welcome(name, token);
  }

  /** Đã nhập đúng mật khẩu hoặc mã: điện thoại cũ thì mở lại cho nó, điện thoại lạ thì thêm mới. */
  welcome(name, token) {
    const d = this.#find(token);
    if (!d) return this.addDevice(name);
    this.#used.set(d.hash, this.#now());
    return token;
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

  #find(token) {
    if (!token) return undefined;
    const h = hash(token);
    return this.#devices.find((d) => timingSafeEqual(Buffer.from(d.hash, 'hex'), h));
  }

  verify(token) { return Boolean(this.#find(token)); }

  #isLocked(d) { return Boolean(d.ask) && !(this.#now() - this.#used.get(d.hash) <= ASK_AFTER_MS); }
  isLocked(token) { const d = this.#find(token); return Boolean(d) && this.#isLocked(d); }

  /** Mỗi yêu cầu đều qua đây: 'ok', 'locked' nếu phải nhập lại mật khẩu, null nếu là điện thoại lạ. */
  enter(token) {
    const d = this.#find(token);
    if (!d) return null;
    if (this.#isLocked(d)) return 'locked';
    const now = this.#now();
    this.#used.set(d.hash, now);
    if (!(now - Date.parse(d.seen) < SEEN_EVERY_MS)) {
      d.seen = new Date(now).toISOString();
      try { this.#save(); } catch (err) { console.error(new Date().toISOString(), 'Không ghi được lần dùng cuối:', err.message); }
    }
    return 'ok';
  }

  asks(token) { return Boolean(this.#find(token)?.ask); }
  setAsk(token, on) {
    const d = this.#find(token);
    d.ask = on;
    this.#used.set(d.hash, this.#now());
    this.#save();
  }

  /** Tên gọi ngắn của một điện thoại, đưa ra ngoài được vì không suy ngược lại được khóa. */
  idOf(token) { const d = this.#find(token); return d ? shortId(d) : null; }
  list(token) {
    const me = this.#find(token);
    return this.#devices.map((d) => ({ id: shortId(d), name: d.name, paired: d.paired, seen: d.seen ?? null, me: d === me }));
  }
  /** Gỡ một điện thoại khác. Không tự gỡ mình. */
  remove(id, token) {
    const d = this.#devices.find((x) => shortId(x) === id);
    if (!d || d === this.#find(token)) return false;
    this.#devices = this.#devices.filter((x) => x !== d);
    this.#used.delete(d.hash);
    this.#save();
    return true;
  }

  /** Đổi mật khẩu xong thì chỉ giữ chiếc điện thoại vừa đổi. */
  keepOnly(token) {
    const h = hash(token);
    this.#devices = this.#devices.filter((d) => timingSafeEqual(Buffer.from(d.hash, 'hex'), h));
    this.#save();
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
