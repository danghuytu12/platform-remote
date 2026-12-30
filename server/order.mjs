// Điện thoại gửi nhiều gói thao tác cùng lúc cho khỏi chờ nhau, nên gói sau có thể tới trước. Ở đây xếp lại đúng thứ tự.
// Thiếu một gói thì bỏ hết phần sau của lượt đó: bấm muộn hay bấm sau khi mất một bước có thể trúng nhầm chỗ. Điện thoại sẽ mở lượt mới.

const MOST = 16;               // chờ nhiều nhất chừng này gói
const FORGET_MS = 10 * 60_000;

export class Order {
  #pages = new Map(); #waitMs; #onGap; #now;

  /** onGap(trang) chạy khi phải bỏ dở một lượt, để nhả chuột trang đó đang giữ. */
  constructor({ waitMs = 3000, onGap = () => {}, now = Date.now } = {}) { this.#waitMs = waitMs; this.#onGap = onGap; this.#now = now; }

  /** Gọi go() đúng lúc tới lượt. Trả về true nếu đã làm, false nếu gói này bị bỏ. */
  take(page, run, n, go) {
    const now = this.#now();
    for (const [k, p] of this.#pages) if (now - p.seen > FORGET_MS) this.#pages.delete(k);
    let p = this.#pages.get(page);
    if (!p || run > p.run) {
      if (p) this.#drop(p);
      p = { page, run, next: 1, held: new Map(), timer: null, broken: false };
      this.#pages.set(page, p);
    }
    p.seen = now;
    if (run < p.run || p.broken || n < p.next || p.held.has(n)) return Promise.resolve(false);
    return new Promise((done) => {
      p.held.set(n, { go, done });
      if (p.held.size > MOST) this.#drop(p); else this.#run(p);
    });
  }

  #run(p) {
    for (let h; (h = p.held.get(p.next)); p.next++) {
      p.held.delete(p.next);
      clearTimeout(p.timer);
      p.timer = null;
      h.go();
      h.done(true);
    }
    if (p.held.size) p.timer ??= setTimeout(() => this.#drop(p), this.#waitMs);
  }

  #drop(p) {
    clearTimeout(p.timer);
    p.broken = true;
    if (!p.held.size) return;
    for (const h of p.held.values()) h.done(false);
    p.held.clear();
    this.#onGap(p.page);
  }
}
