// Nhận hình dạng video từ máy: một câu trả lời dài gồm nhiều mẩu [1 byte loại][4 byte độ dài][nội dung], xem server/video.mjs.

// Ghi rõ chuẩn màu, vì VP8 không mang theo và mỗi trình duyệt đoán một kiểu. Phải khớp với ubuntu/agent.py.
const CODEC = { codec: 'vp8', optimizeForLatency: true, colorSpace: { primaries: 'bt709', transfer: 'bt709', matrix: 'bt709', fullRange: false } };

/** Trình duyệt này giải mã được không. Không được thì trang dùng ảnh rời. */
export async function canLive() {
  try { return (await VideoDecoder.isConfigSupported(CODEC)).supported === true; } catch { return false; }
}

/** Cắt luồng thành từng mẩu, gọi on(loại, nội dung). */
export function cutter(on) {
  let parts = [], size = 0;
  const merge = () => {
    if (parts.length < 2) return;
    const all = new Uint8Array(size);
    let at = 0;
    for (const p of parts) { all.set(p, at); at += p.length; }
    parts = [all];
  };
  return (chunk) => {
    parts.push(chunk);
    size += chunk.length;
    while (size >= 5) {
      if (parts[0].length < 5) merge();
      const [b] = parts;
      const need = 5 + new DataView(b.buffer, b.byteOffset).getUint32(1);
      if (size < need) return;
      merge();
      const [all] = parts;
      on(all[0], all.subarray(5, need));
      parts = size > need ? [all.subarray(need)] : [];
      size -= need;
    }
  };
}

/**
 * Báo cho máy đã nhận tới khung nào, để máy biết mạng chở nổi bao nhiêu. Đi nhờ gói thao tác nếu có, không thì tự gửi,
 * mỗi lúc nhiều nhất hai gói để còn đường cho thao tác.
 */
export function createAcks(post) {
  let stream = 0, seq = 0, at = 0, told = 0, flying = 0;
  const take = () => {
    if (seq <= told) return undefined;
    told = seq;
    return [stream, seq, Math.round(performance.now() - at)];
  };
  async function push() {
    while (flying < 2) {
      const ack = take();
      if (!ack) return;
      flying++;
      post(ack).catch(() => {}).finally(() => { flying--; push(); });
    }
  }
  return {
    take,
    start(id) { stream = id; seq = told = 0; },
    got(id, n) { if (id !== stream || n <= seq) return; seq = n; at = performance.now(); push(); },
  };
}

/**
 * Đánh số gói thao tác để máy xếp lại đúng thứ tự (server/order.mjs). Không còn gói nào trên đường thì mở lượt mới:
 * máy vừa khởi động lại, hay đã quên trang này vì để yên lâu, thì vẫn nhận ngay.
 */
export function createRuns() {
  let run = 1, n = 0;
  const drop = () => { run++; n = 0; };
  return {
    drop,
    get now() { return run; },
    next(alone) { if (alone) drop(); return { run, n: ++n }; },
  };
}

/**
 * Xem một luồng tới khi nó dừng. onPicture nhận VideoFrame và phải tự đóng. Trả về mã trả lời của máy.
 * onDue(true) là có khung sắp giải mã, onDue(false) là máy còn nối nhưng không có khung nào mới. Ném lỗi khi mất mạng hoặc không giải mã được (err.broken).
 */
export async function watchLive(res, { acks, onDue, onPicture, onMouse, onAlive }) {
  if (res.status !== 200) return res.status;
  const id = Number(res.headers.get('X-Video'));
  const reader = res.body.getReader();
  let broken = null;
  const fail = (err) => { broken ??= Object.assign(err, { broken: true }); reader.cancel().catch(() => {}); };
  const decoder = new VideoDecoder({ output: (picture) => { acks.got(id, picture.timestamp); onPicture(picture); }, error: fail });
  decoder.configure(CODEC);
  acks.start(id);
  const cut = cutter((type, body) => {
    const head = new DataView(body.buffer, body.byteOffset);
    if (type === 1) { onDue(true); decoder.decode(new EncodedVideoChunk({ type: body[4] ? 'key' : 'delta', timestamp: head.getUint32(0), data: body.subarray(5) })); }
    else if (type === 2) onMouse(new TextDecoder().decode(body));
    else if (type === 3) { onDue(false); acks.got(id, head.getUint32(0)); }
  });
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (broken) throw broken;
      if (done) return 200;
      onAlive();
      try { cut(value); } catch (err) { fail(err); throw broken; }
    }
  } finally {
    if (decoder.state !== 'closed') decoder.close();
    reader.cancel().catch(() => {});
  }
}
