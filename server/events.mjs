// Kiểm tra từng thao tác gửi từ điện thoại trước khi chuyển cho phần điều khiển.
/** Những phím Claude được tự bấm. Các phím còn lại chỉ dành cho người dùng. */
export const PLAIN_KEYS = new Set(['return', 'escape', 'tab', 'delete', 'space', 'left', 'right', 'up', 'down',
  'pageup', 'pagedown', 'a', 'c', 'v', 'x', 'z', 's', 'w', 'q']);
export const KEYS = new Set([...PLAIN_KEYS, 'back', 'home', 'recents', 'end', 'forwarddelete', ...'abcdefghijklmnopqrstuvwxyz0123456789',
  ...Array.from({ length: 12 }, (_, i) => `f${i + 1}`)]);
const MODS = new Set(['cmd', 'shift', 'alt', 'ctrl']);

const unit = (n) => Number.isFinite(n) && n >= 0 && n <= 1;
const id = (n) => Number.isInteger(n) && n >= 0 && n <= 0xffffffff;
const delta = (n) => Number.isFinite(n) && Math.abs(n) <= 5000;
const at = (e) => id(e.display) && unit(e.x) && unit(e.y);
const modsOk = (e) => Array.isArray(e.mods) && e.mods.every((m) => MODS.has(m));
/** Phím giữ kèm lúc bấm chuột, như Ctrl để chọn nhiều file. Không giữ phím nào thì không gửi gì thêm. */
const holding = (e) => (e.mods?.length ? { mods: [...new Set(e.mods)] } : {});
const maybeMods = (e) => e.mods === undefined || modsOk(e);

const RULES = {
  tap: (e) => at(e) && ['left', 'right'].includes(e.button) && [1, 2, 3].includes(e.count) && maybeMods(e)
    && { display: e.display, x: e.x, y: e.y, button: e.button, count: e.count, ...holding(e) },
  down: (e) => at(e) && maybeMods(e) && { display: e.display, x: e.x, y: e.y, ...holding(e) },
  drag: (e) => at(e) && { display: e.display, x: e.x, y: e.y },
  up: () => ({}),
  // Đưa chuột tới đây mà không bấm.
  point: (e) => at(e) && { display: e.display, x: e.x, y: e.y },
  // Bàn di: mọi thứ tính từ chỗ con trỏ đang đứng.
  move: (e) => delta(e.dx) && delta(e.dy) && { dx: Math.round(e.dx * 10) / 10, dy: Math.round(e.dy * 10) / 10 },
  press: (e) => ['left', 'right'].includes(e.button) && [1, 2, 3].includes(e.count) && maybeMods(e) && { button: e.button, count: e.count, ...holding(e) },
  grab: (e) => maybeMods(e) && holding(e),
  wheel: (e) => delta(e.dx) && delta(e.dy) && { dx: Math.round(e.dx), dy: Math.round(e.dy) },
  scroll: (e) => at(e) && delta(e.dx) && delta(e.dy)
    && { display: e.display, x: e.x, y: e.y, dx: Math.round(e.dx), dy: Math.round(e.dy) },
  text: (e) => typeof e.s === 'string' && e.s.length > 0 && e.s.length <= 5000 && { s: e.s },
  typing: (e) => typeof e.on === 'boolean' && { on: e.on },
  key: (e) => KEYS.has(e.key) && modsOk(e)
    && { key: e.key, mods: [...new Set(e.mods)] },
  app: (e) => id(e.pid) && { pid: e.pid },
  // Đưa cửa sổ đang dùng sang màn hình này.
  carry: (e) => id(e.display) && { display: e.display },
  lock: () => ({}),
  // Mật khẩu máy, chỉ gõ vào khi máy đang khóa.
  unlock: (e) => typeof e.s === 'string' && e.s.length > 0 && e.s.length <= 200 && !/\p{Cc}/u.test(e.s) && { s: e.s },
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
