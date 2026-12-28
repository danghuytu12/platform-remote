// Khung dữ liệu từ phần Mac: [1 byte loại][4 byte độ dài][nội dung].
export class FrameParser {
  #chunks = []; #size = 0; #on;
  constructor(on) { this.#on = on; }

  push(chunk) {
    this.#chunks.push(chunk);
    this.#size += chunk.length;
    while (this.#size >= 5) {
      if (this.#chunks[0].length < 5) this.#merge();
      const type = this.#chunks[0][0];
      const len = this.#chunks[0].readUInt32BE(1);
      if (len > 50_000_000) throw new Error(`Khung dữ liệu quá lớn: ${len}`);
      if (this.#size < 5 + len) return;
      this.#merge();
      const buf = this.#chunks[0];
      const rest = buf.subarray(5 + len);
      this.#chunks = rest.length ? [rest] : [];
      this.#size = rest.length;
      this.#on(type, Buffer.from(buf.subarray(5, 5 + len)));
    }
  }

  #merge() { if (this.#chunks.length > 1) this.#chunks = [Buffer.concat(this.#chunks)]; }
}

/** Gọi on(dòng) cho từng dòng của một luồng, chỉ cắt ở dấu xuống dòng thật. readline có sẵn còn cắt cả ở U+2028 nên làm hỏng JSON. */
export function eachLine(stream, on) {
  let parts = [];
  stream.on('data', (chunk) => {
    let from = 0;
    for (let nl; (nl = chunk.indexOf(10, from)) >= 0; from = nl + 1) {
      parts.push(chunk.subarray(from, nl));
      const line = parts.length > 1 ? Buffer.concat(parts) : parts[0];
      parts = [];
      on(line.toString('utf8'));
    }
    if (from < chunk.length) parts.push(chunk.subarray(from));
  });
  return stream;
}
