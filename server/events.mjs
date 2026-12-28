// Kiểm tra từng thao tác gửi từ điện thoại trước khi chuyển cho phần điều khiển.
export const KEYS = new Set(['return', 'escape', 'tab', 'delete', 'space', 'left', 'right', 'up', 'down',
  'pageup', 'pagedown', 'back', 'home', 'recents', 'a', 'c', 'v', 'x', 'z', 's', 'w', 'q']);
const MODS = new Set(['cmd', 'shift', 'alt', 'ctrl']);

const unit = (n) => Number.isFinite(n) && n >= 0 && n <= 1;
const id = (n) => Number.isInteger(n) && n >= 0 && n <= 0xffffffff;
const delta = (n) => Number.isFinite(n) && Math.abs(n) <= 5000;
const at = (e) => id(e.display) && unit(e.x) && unit(e.y);

const RULES = {
  tap: (e) => at(e) && ['left', 'right'].includes(e.button) && [1, 2, 3].includes(e.count)
    && { display: e.display, x: e.x, y: e.y, button: e.button, count: e.count },
  down: (e) => at(e) && { display: e.display, x: e.x, y: e.y },
  drag: (e) => at(e) && { display: e.display, x: e.x, y: e.y },
  up: () => ({}),
  // Bàn di: mọi thứ tính từ chỗ con trỏ đang đứng.
  move: (e) => delta(e.dx) && delta(e.dy) && { dx: Math.round(e.dx * 10) / 10, dy: Math.round(e.dy * 10) / 10 },
  press: (e) => ['left', 'right'].includes(e.button) && [1, 2, 3].includes(e.count) && { button: e.button, count: e.count },
  grab: () => ({}),
  wheel: (e) => delta(e.dx) && delta(e.dy) && { dx: Math.round(e.dx), dy: Math.round(e.dy) },
  scroll: (e) => at(e) && delta(e.dx) && delta(e.dy)
    && { display: e.display, x: e.x, y: e.y, dx: Math.round(e.dx), dy: Math.round(e.dy) },
  text: (e) => typeof e.s === 'string' && e.s.length > 0 && e.s.length <= 5000 && { s: e.s },
  typing: (e) => typeof e.on === 'boolean' && { on: e.on },
  key: (e) => KEYS.has(e.key) && Array.isArray(e.mods) && e.mods.every((m) => MODS.has(m))
    && { key: e.key, mods: [...new Set(e.mods)] },
  app: (e) => id(e.pid) && { pid: e.pid },
  lock: () => ({}),
};

/** Trả về danh sách đã làm sạch, hoặc null nếu có thao tác không hợp lệ. */
export function cleanEvents(list) {
  if (!Array.isArray(list) || list.length === 0 || list.length > 200) return null;
  const out = [];
  for (const e of list) {
    if (!e || !Object.hasOwn(RULES, e.t)) return null;
    const clean = RULES[e.t](e);
    if (!clean) return null;
    out.push({ t: e.t, ...clean });
  }
  return out;
}
