// Ghép đôi điện thoại: mã 8 số dùng một lần, đổi lấy khóa dài lưu trong cookie.
// Trên đĩa chỉ có bản băm của khóa, nên đọc được file cũng không đăng nhập được.
import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const CODE_TTL_MS = 5 * 60_000;
const MAX_WRONG = 5;
export const ASK_AFTER_MS = 5 * 60_000; // rời trang quá chừng này thì hỏi lại mật khẩu, trừ điện thoại đã tắt phần này
const SEEN_EVERY_MS = 10 * 60_000;           // ghi lần dùng cuối xuống đĩa thưa thôi
const hash = (s) => createHash('sha256').update(s).digest();
const shortId = (d) => hash(`ten ${d.hash}`).toString('hex').slice(0, 12);

export class Auth {
  #file; #devices = []; #pairing = null; #now;
  // Trang đang mở (điện thoại + tên trang) -> lần dùng cuối. Mỗi lần mở trang là một tên mới nên phải nhập mật khẩu.
  // Chỉ nằm trong bộ nhớ: mở lại ứng dụng thì hỏi lại.
  #used = new Map();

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
  pair(code, name, token, page) {
    const p = this.#pairing;
    if (!p) return null;
    if (this.#now() > p.expires) { this.#pairing = null; return null; }
    if (!timingSafeEqual(hash(String(code)), p.hash)) {
      if (++p.wrong >= MAX_WRONG) this.#pairing = null;
      return null;
    }
    this.#pairing = null;
    return this.welcome(name, token, page);
  }

  /** Đã nhập đúng mật khẩu hoặc mã: điện thoại cũ thì mở lại cho nó, điện thoại lạ thì thêm mới. */
  welcome(name, token, page) {
    const mine = this.#find(token) ? token : this.addDevice(name);
    for (const [k, t] of this.#used) if (this.#now() - t > ASK_AFTER_MS) this.#used.delete(k);
    this.#used.set(this.#key(this.#find(mine), page), this.#now());
    return mine;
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

  #key(d, page = '') { return `${d.hash} ${page}`; }
  #isLocked(d, page, door) { return (door || d.ask !== false) && !(this.#now() - this.#used.get(this.#key(d, page)) <= ASK_AFTER_MS); }
  isLocked(token, page, door = false) { const d = this.#find(token); return Boolean(d) && this.#isLocked(d, page, door); }

  /** Máy vừa khóa: trang nào đang mở cũng phải nhập lại mật khẩu. */
  lockAll() { this.#used.clear(); }
  /** Vừa bật Face ID: trang khác phải qua cửa mới, trang vừa bật thì dùng tiếp. */
  lockOthers(token, page) {
    const mine = this.#key(this.#find(token), page);
    for (const k of this.#used.keys()) if (k !== mine) this.#used.delete(k);
  }

  /**
   * Mỗi yêu cầu đều qua đây: 'ok', 'locked' nếu phải nhập lại mật khẩu, null nếu là điện thoại lạ.
   * canAsk cho biết máy có mật khẩu để hỏi không. Không có mà vẫn hỏi thì không ai vào lại được.
   * door: máy đã có Face ID, nên điện thoại nào cũng bị hỏi, kể cả chiếc đã tắt phần hỏi lại.
   */
  enter(token, page, canAsk = () => true, door = false) {
    const d = this.#find(token);
    if (!d) return null;
    if (this.#isLocked(d, page, door) && (door || canAsk())) return 'locked';
    const now = this.#now();
    const key = this.#key(d, page);
    if (this.#used.has(key)) this.#used.set(key, now);
    if (!(now - Date.parse(d.seen) < SEEN_EVERY_MS)) {
      d.seen = new Date(now).toISOString();
      try { this.#save(); } catch (err) { console.error(new Date().toISOString(), 'Không ghi được lần dùng cuối:', err.message); }
    }
    return 'ok';
  }

  asks(token) { const d = this.#find(token); return Boolean(d) && d.ask !== false; }
  setAsk(token, on, page) {
    const d = this.#find(token);
    d.ask = on;
    this.#used.set(this.#key(d, page), this.#now());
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
    for (const k of this.#used.keys()) if (k.startsWith(`${d.hash} `)) this.#used.delete(k);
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
