// Mũi tên chuột chạy trước theo ngón tay, khỏi chờ máy báo về. Chỗ tính từ 0 đến 1 trên màn đang xem.
// Máy báo một chỗ mũi tên vừa đi qua thì mọi thứ khớp. Báo lệch ít thì chỉnh theo, báo chỗ khác hẳn (đụng mép, người ở máy di chuột) thì theo máy.

const SETTLE_MS = 700; // ngừng tay chừng này thì chỗ máy báo là đúng
const SAME = 0.012;
const FAR = 0.1;

export function createLead(moved, { settleMs = SETTLE_MS } = {}) {
  let trail = []; // những chỗ đã đi qua mà máy chưa báo tới
  let timer = 0;
  const inside = (n) => Math.min(1, Math.max(0, n));
  const lead = {
    at: null,
    go(x, y) {
      lead.at = { x: inside(x), y: inside(y) };
      trail.push({ ...lead.at });
      if (trail.length > 200) trail.shift();
      clearTimeout(timer);
      timer = setTimeout(() => { lead.drop(); moved(); }, settleMs);
      moved();
    },
    told(x, y) {
      if (!lead.at) return;
      const off = trail.map((p) => Math.hypot(p.x - x, p.y - y));
      const near = off.indexOf(Math.min(...off));
      if (!(off[near] <= FAR)) return lead.drop();
      trail = trail.slice(near);
      if (off[near] < SAME) return;
      const dx = x - trail[0].x, dy = y - trail[0].y;
      for (const p of [lead.at, ...trail]) { p.x = inside(p.x + dx); p.y = inside(p.y + dy); }
    },
    drop() { clearTimeout(timer); lead.at = null; trail = []; },
  };
  return lead;
}
