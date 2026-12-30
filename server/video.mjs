// Hình dạng video, mỗi điện thoại đang xem một luồng riêng. Phần chạy trên máy chỉ được nén thêm khung khi ở đây cho phép,
// nên mạng chậm thì bớt khung và giảm nét, chứ hình không xếp hàng trên đường rồi trễ dần.
//
// Điện thoại nhận một câu trả lời dài gồm nhiều mẩu: [1 byte loại][4 byte độ dài][nội dung].
// Loại 1: khung hình [4 byte số thứ tự][1 byte khung đầy đủ hay không][VP8]. Loại 2: chỗ con trỏ. Loại 3: còn sống [4 byte số thứ tự].

const SLACK_MS = 50;       // hình được xếp hàng trên đường tối đa chừng này
const AHEAD = 2;           // cho nén trước mấy khung, để bộ nén khỏi ngồi chờ
const BEAT_MS = 2000;      // màn hình đứng yên thì chừng này báo một lần là còn nối
const DEAD_MS = 8000;      // điện thoại im lâu hơn thế thì coi như đã đi
const JUDGE_MS = 500;      // xem lại tốc độ mỗi chừng này
const PROBE_MS = 3000;     // đã giảm mà suốt chừng này vẫn chậm thì không phải do nghẽn: đường truyền đã đổi (Wi-Fi sang 4G), phải đo lại độ trễ gốc
/** Bit mỗi giây: ít nhất, lúc đầu, nhiều nhất. */
const RATES = { auto: [500_000, 4_000_000, 12_000_000], sharp: [1_500_000, 6_000_000, 16_000_000], light: [300_000, 1_000_000, 2_000_000] };
export const MODES = Object.keys(RATES);

/** Theo dõi các mẩu đã gửi mà điện thoại chưa báo nhận, từ đó biết có nên gửi thêm không và mạng chở nổi bao nhiêu. */
export class Flow {
  #now; #min; #max; #flying = []; #seq = 0; #alone = 3;
  #from; #bytes = 0; #low = Infinity; #shut = 0; #shutTo = 0; // nửa giây này: đã chở bao nhiêu, lượt đi về nhanh nhất, phải ngừng gửi bao lâu
  #busy = 0; #busyFrom = 0;                // và đường có hình đang đi trong bao lâu
  #probedAt; #lowest = Infinity;           // như trên, tính từ lần đo độ trễ gốc trước

  constructor(mode = 'auto', now = Date.now) {
    this.#now = now;
    [this.#min, this.rate, this.#max] = RATES[mode];
    this.base = Infinity; // đi về nhanh nhất từng thấy
    this.heardAt = this.#from = this.#probedAt = now();
  }

  get flying() { return this.#flying.length; }
  get #slow() { return this.base * 1.15 + 15; }

  /** Khung đi lâu hơn chừng này là đang xếp hàng trên đường. */
  get #limit() { return this.base * 1.3 + SLACK_MS; }

  /** Còn được nén thêm mấy khung. Khung cũ nhất đi quá lâu mà chưa tới thì thôi, chờ. Vài khung đầu đi từng khung một, để biết độ trễ gốc. */
  get room() {
    const [oldest] = this.#flying;
    if (this.#alone) return oldest ? 0 : 1;
    return !oldest || this.#now() - oldest.at < this.#limit ? AHEAD : 0;
  }

  sent(bytes) {
    if (!this.#flying.length) this.#busyFrom = this.#now();
    this.#flying.push({ seq: ++this.#seq, bytes, at: this.#now(), clear: !this.#flying.length });
    return this.#seq;
  }

  /** Điện thoại đã nhận tới số này, và đã giữ lại waited ms trước khi báo. */
  got(seq, waited = 0) {
    const n = this.#flying.findIndex((f) => f.seq === seq) + 1;
    if (!n) return;
    const now = this.#now();
    if (!this.#alone) {
      this.#shut += Math.max(0, now - Math.max(this.#flying[0].at + this.#limit, this.#shutTo));
      this.#shutTo = now;
    }
    const done = this.#flying.splice(0, n);
    const { at, clear } = done.at(-1);
    const trip = Math.max(1, now - at - waited);
    this.heardAt = now;
    if (clear || !this.#alone) this.base = Math.min(this.base, trip); // đang đo lại thì chỉ tin khung đi lúc đường trống
    this.#low = Math.min(this.#low, trip);
    if (this.#alone && clear) this.#alone--;
    for (const f of done) this.#bytes += f.bytes;
    this.#busy += now - this.#busyFrom;
    this.#busyFrom = now;
    this.#judge(now);
  }

  #judge(now) {
    const took = now - this.#from;
    if (took < JUDGE_MS) return;
    const carried = this.#bytes * 8000 / took;
    // Hàng đợi không lúc nào cạn, hoặc cứ phải ngừng gửi: mạng chỉ chở được chừng đó, lùi xuống dưới một chút cho hàng tan.
    // Lác đác vài khung (gõ chữ, màn hình đứng yên) mà tới chậm thì không nói lên điều gì. Mỗi lần giảm nhiều nhất một nửa, lỡ đoán sai còn lên lại nhanh.
    if (this.#busy > took * 0.65 && (this.#low > this.#slow || this.#shut > took * 0.1)) this.rate = Math.max(this.#min, this.rate / 2, Math.min(this.rate, carried * 0.85));
    else if (carried > this.rate * 0.8) this.rate = Math.min(this.#max, this.rate * 1.25);
    this.#lowest = Math.min(this.#lowest, this.#low);
    if (now - this.#probedAt > PROBE_MS) {
      if (this.#lowest > this.#slow) { this.#alone = 3; this.base = Infinity; }
      this.#probedAt = now;
      this.#lowest = Infinity;
    }
    this.#from = now;
    this.#bytes = this.#shut = this.#busy = 0;
    this.#low = Infinity;
  }
}

function piece(type, ...parts) {
  const head = Buffer.alloc(5);
  head[0] = type;
  head.writeUInt32BE(parts.reduce((n, p) => n + p.length, 0), 1);
  return Buffer.concat([head, ...parts]);
}
const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b; };

export class Videos {
  #live = new Map(); #last = 0; #send; #now; #timer;

  constructor({ send, now = Date.now, everyMs = 1000 }) {
    this.#send = send;
    this.#now = now;
    this.#timer = setInterval(() => this.tick(), everyMs);
    this.#timer.unref();
  }

  get size() { return this.#live.size; }

  /** allowed() được hỏi trước mỗi mẩu: vừa khóa máy, vừa gỡ điện thoại là không gửi thêm gì nữa. */
  open(res, { display, mode, owner, allowed, headers, cursor }) {
    const id = this.#last = this.#last % 0xffffffff + 1;
    const v = { id, res, display, owner, allowed, flow: new Flow(mode, this.#now), frames: 0, upto: 0, rate: 0, spoke: this.#now() };
    this.#live.set(id, v);
    res.writeHead(200, { ...headers, 'Content-Type': 'application/octet-stream', 'X-Video': id });
    res.flushHeaders();
    res.on('close', () => this.#close(v));
    this.#send({ t: 'video', id, display, mode });
    if (cursor) this.#write(v, piece(2, Buffer.from(cursor)));
    this.#pump(v);
  }

  /** Một khung vừa nén xong. */
  frame(id, key, data) {
    const v = this.#live.get(id);
    if (!v) return;
    v.frames++;
    v.spoke = this.#now();
    const seq = v.flow.sent(data.length);
    if (this.#write(v, piece(1, u32(seq), Buffer.from([key ? 1 : 0]), data))) this.#pump(v);
  }

  /** at: chỗ con trỏ theo từng màn, để điện thoại vẽ mũi tên. */
  cursor(at) { for (const v of [...this.#live.values()]) this.#write(v, piece(2, Buffer.from(at(v.display)))); }

  /** ack: [luồng, số thứ tự đã nhận, đã giữ bao nhiêu ms]. Chỉ nhận từ đúng trang đang xem luồng đó. */
  ack(ack, owner) {
    if (!Array.isArray(ack) || !ack.every((n) => Number.isFinite(n) && n >= 0)) return;
    const [id, seq, waited] = ack;
    const v = this.#live.get(id);
    if (v?.owner !== owner) return;
    v.flow.got(seq, Math.min(waited ?? 0, 1000));
    this.#pump(v);
  }

  /** Máy không quay được nữa: đóng luồng, điện thoại tự hỏi lại. */
  ended(id) { const v = this.#live.get(id); if (v) this.#close(v); }

  /** Đóng những luồng không còn được xem. */
  sweep() { for (const v of [...this.#live.values()]) if (!v.allowed()) this.#close(v); }

  tick() {
    this.sweep();
    const now = this.#now();
    for (const v of [...this.#live.values()]) {
      if (v.flow.flying && now - v.flow.heardAt > DEAD_MS) { this.#close(v); v.res.destroy(); continue; } // không còn ai đọc, khỏi giữ phần chưa gửi
      if (!v.flow.flying) v.flow.heardAt = now;
      // Tin con trỏ không tính là đã nói: điện thoại lỡ mất một lần báo nhận thì nhờ nhịp này mà báo lại.
      if (now - v.spoke >= BEAT_MS) { v.spoke = now; this.#write(v, piece(3, u32(v.flow.sent(9)))); }
      this.#pump(v);
    }
  }

  close() { clearInterval(this.#timer); for (const v of [...this.#live.values()]) this.#close(v); }

  #write(v, buf) {
    if (!v.allowed()) { this.#close(v); return false; }
    v.res.write(buf);
    return true;
  }

  /** upto: được nén tới khung thứ mấy. Gửi số cộng dồn nên có lặp hay mất một tin cũng không lệch. */
  #pump(v) {
    if (!this.#live.has(v.id)) return;
    const upto = v.frames + v.flow.room;
    const rate = Math.round(v.flow.rate / 100_000) * 100_000;
    if (upto <= v.upto && rate === v.rate) return;
    v.upto = Math.max(v.upto, upto);
    v.rate = rate;
    this.#send({ t: 'video', id: v.id, upto: v.upto, rate });
  }

  #close(v) {
    if (!this.#live.delete(v.id)) return;
    this.#send({ t: 'video', id: v.id, off: true });
    v.res.end();
  }
}
