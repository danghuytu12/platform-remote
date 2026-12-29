import assert from 'node:assert/strict';
import { test } from 'node:test';
import { followKeyboard } from '../public/keyboard.js';

/** iPhone giả, màn hình cao 932. Bàn phím mở thì còn thấy 615. Tự chọn Safari có báo cho trang hay không. */
function phone() {
  const viewport = Object.assign(new EventTarget(), { height: 932, offsetTop: 0 });
  const style = new Map(), classes = new Set();
  const button = { matches: () => false, getClientRects: () => [{}] };
  const doc = Object.assign(new EventTarget(), {
    hidden: false, activeElement: button,
    documentElement: { style: { setProperty: (k, v) => style.set(k, v), removeProperty: (k) => style.delete(k) } },
    body: { classList: { toggle: (c, on) => (on ? classes.add(c) : classes.delete(c)) } },
  });
  const fire = (name) => doc.dispatchEvent(new Event(name));
  const field = { shown: true, matches: (s) => s.includes('textarea'), getClientRects() { return this.shown ? [{}] : []; }, blur() { doc.activeElement = button; fire('focusout'); } };
  let opened = 0;
  followKeyboard({ win: { visualViewport: viewport, innerHeight: 932, setTimeout: (f) => f() }, doc, onOpen: () => { opened += 1; } });
  return {
    field, doc, fire,
    /** Chiều cao trang tự đặt, hoặc 'hết màn hình' khi không đặt gì. */
    get frame() { return [style.get('--height') ?? 'hết màn hình', classes.has('typing')]; },
    get opened() { return opened; },
    keys(height, tell = true) { viewport.height = height; if (tell) viewport.dispatchEvent(new Event('resize')); },
    type() { doc.activeElement = field; fire('focusin'); this.keys(615); },
  };
}
const FULL = ['hết màn hình', false], TYPING = ['615px', true];

test('bàn phím mở thì khung nằm trên bàn phím, đóng thì cao hết màn hình', () => {
  const p = phone();
  p.type();
  assert.deepEqual([p.frame, p.opened], [TYPING, 1]);
  p.field.blur();
  p.keys(932);
  assert.deepEqual(p.frame, FULL);
  p.type();
  assert.deepEqual([p.frame, p.opened], [TYPING, 2]);
});

test('bàn phím đóng mà Safari không báo, hoặc báo chiều cao cũ, thì không để lại khoảng đen', () => {
  const p = phone();
  p.type();
  p.field.blur();
  assert.deepEqual(p.frame, FULL);
  p.keys(615);
  assert.deepEqual(p.frame, FULL);
});

test('sang ứng dụng khác lúc đang gõ rồi quay về thì khung cao hết màn hình', () => {
  const p = phone();
  p.type();
  p.doc.hidden = true;
  p.fire('visibilitychange');
  p.doc.hidden = false;
  p.fire('visibilitychange');
  assert.deepEqual(p.frame, FULL);
});

test('chạm Quay lại lúc đang gõ: ô nhập bị ẩn thì khung cao hết màn hình', () => {
  const p = phone();
  p.type();
  p.field.shown = false;
  p.fire('click');
  assert.deepEqual(p.frame, FULL);
});

test('chạm chỗ khác mà bàn phím còn mở thì khung vẫn nằm trên bàn phím', () => {
  const p = phone();
  p.type();
  p.fire('click');
  assert.deepEqual([p.frame, p.opened], [TYPING, 1]);
});
