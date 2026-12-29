// Vào bằng Face ID (passkey). iPhone giữ khóa bí mật và chỉ ký sau khi quét mặt. Máy chỉ giữ khóa công khai, lộ ra cũng không vào được.
// Trình duyệt chỉ cho dùng ở địa chỉ dạng tên, nên phần này chỉ chạy ở tên Tailscale của máy.
import { execFile } from 'node:child_process';
import { createHash, createPublicKey, randomBytes, timingSafeEqual, verify } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { OS } from './system.mjs';
import { readStore, writeStore } from './store.mjs';

const ASK_MS = 10 * 60_000;  // câu đố chờ trả lời chừng này
const MAX_ASKS = 200;        // người lạ cũng xin được câu đố, nên chỉ giữ chừng này
const MAX_KEYS = 20;
const SEEN = 0x01, FACE = 0x04; // có người chạm, và đã quét mặt hoặc nhập mã mở iPhone
const sha256 = (b) => createHash('sha256').update(b).digest();
const bytes = (s) => Buffer.from(typeof s === 'string' ? s.slice(0, 8000) : '', 'base64url');

/** Những chỗ có thể có lệnh tailscale. Mac và Windows thường không đưa nó vào đường dẫn lệnh. */
export const tailscalePrograms = (os = OS, env = process.env) => ['tailscale', ...{ ubuntu: [],
  mac: ['/Applications/Tailscale.app/Contents/MacOS/Tailscale', '/usr/local/bin/tailscale', '/opt/homebrew/bin/tailscale'],
  windows: [join(env.ProgramFiles ?? 'C:\\Program Files', 'Tailscale', 'tailscale.exe')] }[os]];

/** Tên của máy này trong Tailscale, hoặc null nếu chưa có hay đang tắt phần đặt tên. */
export function tailscaleName(programs = tailscalePrograms()) {
  const [program, ...rest] = [programs].flat();
  // TAILSCALE_BE_CLI: trên Mac lệnh này cũng chính là ứng dụng, không dặn thì có khi nó mở cửa sổ.
  return new Promise((resolve) => execFile(program, ['status', '--json', '--peers=false'], { timeout: 5000, windowsHide: true, env: { ...process.env, TAILSCALE_BE_CLI: '1' } }, (err, out) => {
    if (err?.code === 'ENOENT' && rest.length) return resolve(tailscaleName(rest));
    if (err) return resolve(null);
    try {
      const s = JSON.parse(out);
      const name = String(s.Self?.DNSName ?? '').replace(/\.$/, '').toLowerCase();
      resolve(s.CurrentTailnet?.MagicDNSEnabled && /^([a-z0-9-]+\.)+ts\.net$/.test(name) ? name : null);
    } catch { resolve(null); }
  }));
}

export class Faces {
  #file; #now; #saved;
  #broken = false;   // có file mà không đọc được: vẫn coi như đã có Face ID, đừng tự thôi hỏi lại
  #asks = new Map(); // câu đố -> { until, making }. Dùng một lần
  host = null;       // tên của máy, chưa có thì phần này tắt

  constructor(dataDir, now = Date.now) {
    this.#file = join(dataDir, 'faces.json');
    this.#now = now;
    const saved = readStore(this.#file, null);
    this.#broken = existsSync(this.#file) && !(typeof saved?.user === 'string' && Array.isArray(saved.keys)
      && saved.keys.every((k) => typeof k?.id === 'string' && typeof k.key === 'string' && Array.isArray(k.phones)));
    this.#saved = saved && !this.#broken ? saved : { user: randomBytes(16).toString('base64url'), keys: [] };
  }

  /** Trang đang mở ở đúng địa chỉ dùng được Face ID không. */
  at(hostHeader = '') { return Boolean(this.host) && hostHeader.toLowerCase().replace(/:\d+$/, '') === this.host; }
  get any() { return this.#saved.keys.length > 0; }
  /** Đã có Face ID thì mở trang nào cũng phải qua cửa: Face ID, mật khẩu máy hoặc mã 8 số. Tính cho cả máy, dù Tailscale đang tắt. */
  get door() { return this.any || this.#broken; }
  /** phone là tên ngắn của điện thoại, lấy từ Auth.idOf. */
  has(phone) { return this.#saved.keys.some((k) => k.phones.includes(phone)); }

  ask(making = false) {
    const now = this.#now();
    for (const [c, a] of this.#asks) if (now > a.until) this.#asks.delete(c);
    while (this.#asks.size >= MAX_ASKS) this.#asks.delete(this.#asks.keys().next().value);
    const challenge = randomBytes(32).toString('base64url');
    this.#asks.set(challenge, { until: now + ASK_MS, making });
    return { challenge, rpId: this.host, ...(making && { user: this.#saved.user }) };
  }

  /** Câu trả lời đúng câu đố, đúng trang, và iPhone đã quét mặt. */
  #answered(data, auth, making, hostHeader) {
    let said;
    try { said = JSON.parse(data.toString('utf8')); } catch { return false; }
    const asked = this.#asks.get(said?.challenge);
    if (!asked || asked.making !== making) return false;
    this.#asks.delete(said.challenge);
    return this.#now() <= asked.until && this.at(hostHeader)
      && said.type === (making ? 'webauthn.create' : 'webauthn.get') && said.origin === `https://${hostHeader.toLowerCase()}` && said.crossOrigin !== true
      && auth.length >= 37 && timingSafeEqual(auth.subarray(0, 32), sha256(this.host)) && (auth[32] & SEEN) !== 0 && (auth[32] & FACE) !== 0;
  }

  /** Nhớ Face ID của một điện thoại đã vào được. Mỗi điện thoại một khóa, bật lại thì thay khóa cũ. */
  add(body, phone, hostHeader) {
    if (!phone || !this.#answered(bytes(body?.data), bytes(body?.auth), true, hostHeader)) return false;
    if (typeof body.id !== 'string' || !/^[\w-]{16,1400}$/.test(body.id) || this.#saved.keys.some((k) => k.id === body.id)) return false;
    try {
      const key = createPublicKey({ key: bytes(body.key), format: 'der', type: 'spki' });
      if (key.asymmetricKeyType !== 'ec' || key.asymmetricKeyDetails.namedCurve !== 'prime256v1') return false;
    } catch { return false; }
    const others = this.#saved.keys.filter((k) => !k.phones.includes(phone));
    this.#save([...others, { id: body.id, key: body.key, phones: [phone], made: new Date(this.#now()).toISOString() }].slice(-MAX_KEYS));
    return true;
  }

  /** Trả về mã khóa nếu đúng, hoặc null. Không xem số lần dùng, vì khóa đồng bộ qua iCloud luôn báo 0. */
  check(body, hostHeader) {
    const data = bytes(body?.data), auth = bytes(body?.auth);
    if (!this.#answered(data, auth, false, hostHeader)) return null;
    const k = this.#saved.keys.find((x) => x.id === body.id);
    if (!k) return null;
    const key = createPublicKey({ key: bytes(k.key), format: 'der', type: 'spki' });
    try { return verify('sha256', Buffer.concat([auth, sha256(data)]), key, bytes(body.sig)) ? k.id : null; } catch { return null; }
  }

  /** Ghi lại điện thoại nào vào bằng khóa này, để gỡ điện thoại thì gỡ luôn khóa. */
  usedBy(id, phone) {
    const k = this.#saved.keys.find((x) => x.id === id);
    if (!k || k.phones.includes(phone)) return;
    k.phones.push(phone);
    this.#save(this.#saved.keys);
  }

  removeOf(phone) { if (this.has(phone)) this.#save(this.#saved.keys.filter((k) => !k.phones.includes(phone))); }
  keepOnly(phone) { if (this.any) this.#save(this.#saved.keys.filter((k) => k.phones.includes(phone))); }
  clear() { this.#save([]); }

  #save(keys) { this.#saved.keys = keys; writeStore(this.#file, this.#saved); this.#broken = false; }
}
