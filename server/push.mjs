// Thông báo về iPhone qua dịch vụ của Apple (Web Push). Nội dung được mã hóa cho riêng từng điện thoại (RFC 8291),
// Apple chỉ chuyển giúp chứ không đọc được.
import { createCipheriv, createECDH, createPrivateKey, generateKeyPairSync, hkdfSync, randomBytes, sign } from 'node:crypto';
import { setDefaultAutoSelectFamilyAttemptTimeout } from 'node:net';
import { join } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { readStore, writeStore } from './store.mjs';

// Node bỏ mỗi địa chỉ sau 250 ms. Từ Việt Nam tới Apple có lúc hơn chừng đó, nên mọi địa chỉ đều hỏng và thông báo không đi được.
setDefaultAutoSelectFamilyAttemptTimeout(3000);

const b64 = (b) => Buffer.from(b).toString('base64url');
const raw = (s) => Buffer.from(String(s), 'base64url');
const hkdf = (salt, key, info, n) => Buffer.from(hkdfSync('sha256', key, salt, info, n));

export function encrypt(text, { p256dh, auth }, { salt = randomBytes(16), privateKey } = {}) {
  const me = createECDH('prime256v1');
  if (privateKey) me.setPrivateKey(privateKey); else me.generateKeys();
  const mine = me.getPublicKey();
  const theirs = raw(p256dh);
  const ikm = hkdf(raw(auth), me.computeSecret(theirs), Buffer.concat([Buffer.from('WebPush: info\0'), theirs, mine]), 32);
  const cipher = createCipheriv('aes-128-gcm', hkdf(salt, ikm, 'Content-Encoding: aes128gcm\0', 16), hkdf(salt, ikm, 'Content-Encoding: nonce\0', 12));
  const head = Buffer.alloc(5);
  head.writeUInt32BE(4096);
  head[4] = mine.length;
  return Buffer.concat([salt, head, mine, cipher.update(text), cipher.update(Buffer.from([2])), cipher.final(), cipher.getAuthTag()]);
}

const isApple = (url) => { try { const u = new URL(url); return u.protocol === 'https:' && !u.port && /(^|\.)push\.apple\.com$/.test(u.hostname); } catch { return false; } };

export class Push {
  #file; #data; #allow; #fetch; #retryMs;
  constructor(dataDir, { allow = isApple, fetch: get = fetch, retryMs = [2_000, 10_000, 30_000] } = {}) {
    this.#file = join(dataDir, 'push.json');
    this.#allow = allow;
    this.#fetch = get;
    this.#retryMs = retryMs;
    this.#data = readStore(this.#file, null) ?? { key: generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ format: 'jwk' }), subs: [] };
  }

  get publicKey() { return b64(Buffer.concat([Buffer.from([4]), raw(this.#data.key.x), raw(this.#data.key.y)])); }
  get count() { return this.#data.subs.length; }

  /** who: điện thoại nào, để gỡ nó thì thôi gửi. */
  add(sub, who) {
    const { endpoint, keys } = sub ?? {};
    if (typeof endpoint !== 'string' || endpoint.length > 1000 || !this.#allow(endpoint) || raw(keys?.p256dh).length !== 65 || raw(keys?.auth).length !== 16) return false;
    this.#data.subs = [{ endpoint, p256dh: keys.p256dh, auth: keys.auth, who }, ...this.#data.subs.filter((s) => s.endpoint !== endpoint)].slice(0, 10);
    writeStore(this.#file, this.#data);
    return true;
  }

  remove(endpoint) {
    this.#data.subs = this.#data.subs.filter((s) => s.endpoint !== endpoint);
    writeStore(this.#file, this.#data);
  }

  removeOf(who) { this.#keep((s) => s.who !== who); }
  keepOnly(who) { this.#keep((s) => s.who === who); }
  #keep(test) {
    this.#data.subs = this.#data.subs.filter(test);
    writeStore(this.#file, this.#data);
  }

  clear() { this.#data.subs = []; writeStore(this.#file, this.#data); }

  #ticket(endpoint) {
    const part = (o) => b64(JSON.stringify(o));
    const body = `${part({ typ: 'JWT', alg: 'ES256' })}.${part({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: 'mailto:dieu-khien-mac@example.com' })}`;
    const key = createPrivateKey({ key: this.#data.key, format: 'jwk' });
    return `vapid t=${body}.${b64(sign('sha256', Buffer.from(body), { key, dsaEncoding: 'ieee-p1363' }))}, k=${this.publicKey}`;
  }

  /** Gửi tới mọi điện thoại đã bật. chat: bấm thông báo thì mở chat này. once: không gửi lại khi mạng hỏng. Trả về số máy nhận được. */
  async send(title, body, { subs = this.#data.subs, chat, once = false } = {}) {
    const text = JSON.stringify({ title, body: body.length > 180 ? `${body.slice(0, 179)}…` : body, chat });
    const sent = await Promise.all(subs.map(async (s) => {
      for (const wait of once ? [null] : [...this.#retryMs, null]) {
        const got = await this.#post(s, text);
        if (got !== null || wait === null) return got;
        await pause(wait);
        if (!this.#data.subs.some((x) => x.endpoint === s.endpoint)) return false; // vừa bị gỡ
      }
      return false;
    }));
    return sent.filter(Boolean).length;
  }

  /** Gửi một lần. null: mạng hoặc máy chủ của Apple đang trục trặc, gửi lại thì có thể được. */
  async #post(s, text) {
    try {
      const res = await this.#fetch(s.endpoint, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15_000), body: encrypt(text, s),
        headers: { TTL: '3600', Urgency: 'high', 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', Authorization: this.#ticket(s.endpoint) } });
      if (res.ok) return true;
      console.error(new Date().toISOString(), 'Apple không nhận thông báo:', res.status, (await res.text()).slice(0, 200));
      if (res.status === 404 || res.status === 410) this.remove(s.endpoint); // điện thoại đã tắt thông báo
      return res.status === 429 || res.status >= 500 ? null : false;
    } catch (err) {
      console.error(new Date().toISOString(), 'Không gửi được thông báo:', err.message, err.cause?.code ?? '');
      return null;
    }
  }
}
