import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';

const page = (name) => readFileSync(join(import.meta.dirname, '../public', name), 'utf8');
const css = page('theme.css'), html = page('index.html');
const NAMES = ['mu', 'ha-long', 'ho-sen', 'hoi-an', 'mua-vang'];

/** Mở trang trong trình duyệt giả. saved là thứ iPhone đã nhớ, blocked là Safari chặn bộ nhớ. */
function open({ saved = null, blocked = false } = {}) {
  const store = new Map(saved === null ? [] : [['theme', saved]]);
  const guard = () => { if (blocked) throw new Error('chặn'); };
  const root = { dataset: { theme: 'mu' } }, bar = { content: '' };
  const choices = NAMES.map((value) => Object.assign(new EventTarget(), { value, checked: false }));
  const document = Object.assign(new EventTarget(), { documentElement: root, querySelector: () => bar, querySelectorAll: () => choices });
  let told = 0;
  document.addEventListener('theme', () => { told += 1; });
  runInNewContext(page('theme.js'), { document, Event, localStorage: { getItem: (k) => { guard(); return store.get(k) ?? null; }, setItem: (k, v) => { guard(); store.set(k, v); } },
    getComputedStyle: () => ({ getPropertyValue: (k) => ` ${values(root.dataset.theme)[k]}` }) });
  const before = root.dataset.theme;
  document.dispatchEvent(new Event('DOMContentLoaded'));
  return { root, bar, store, before, get told() { return told; }, checked: () => choices.filter((c) => c.checked).map((c) => c.value),
    pick: (name) => choices.find((c) => c.value === name).dispatchEvent(new Event('change')) };
}

/** Các biến của một giao diện, gộp theo thứ tự như trình duyệt làm. */
function values(name) {
  const got = {};
  for (const [, who, body] of css.matchAll(/^([^\n{}@]*\[data-theme="[\w-]+"\])\s*\{([^}]*)\}/gm)) {
    if (!/^(:root, )?(\[data-theme="[\w-]+"\](, )?)+$/.test(who) || !(who.includes(`"${name}"`) || who.startsWith(':root,'))) continue;
    for (const [, k, v] of body.matchAll(/(--[\w-]+):\s*([^;]+);/g)) got[k] = v.trim();
  }
  return got;
}

test('chưa chọn gì thì là giao diện Manchester United', () => {
  const p = open();
  assert.equal(p.before, 'mu');
  assert.deepEqual(p.checked(), ['mu']);
});

test('chọn rồi thì đổi ngay, nhớ lại, và báo cho phần còn lại của trang', () => {
  const p = open();
  p.pick('ha-long');
  assert.equal(p.root.dataset.theme, 'ha-long');
  assert.equal(p.bar.content, '#123f4b'); // màu sau giờ và pin đổi theo
  assert.equal(p.store.get('theme'), 'ha-long');
  assert.equal(p.told, 1);
});

test('mở lại trang thì đúng giao diện đã chọn trước khi trang kịp vẽ', () => {
  const p = open({ saved: 'hoi-an' });
  assert.equal(p.before, 'hoi-an');
  assert.deepEqual(p.checked(), ['hoi-an']);
});

test('nhớ tên lạ, hoặc Safari chặn bộ nhớ, thì vẫn dùng được', () => {
  assert.equal(open({ saved: 'khong-co' }).root.dataset.theme, 'mu');
  const p = open({ blocked: true });
  assert.equal(p.root.dataset.theme, 'mu');
  p.pick('ho-sen');
  assert.equal(p.root.dataset.theme, 'ho-sen');
});

test('hộp chọn có đủ các giao diện, mỗi giao diện có hình ô ứng dụng riêng', () => {
  assert.deepEqual([...html.matchAll(/name="theme" value="([\w-]+)"/g)].map((m) => m[1]), NAMES);
  for (const name of NAMES) assert.ok(html.includes(`id="tile-${name}"`), name);
});

/** Độ tương phản theo WCAG, từ 1 đến 21. */
function contrast(a, b) {
  const light = (hex) => {
    const full = hex.length === 4 ? hex.replace(/[0-9a-f]/gi, '$&$&') : hex;
    const [r, g, bl] = [1, 3, 5].map((i) => parseInt(full.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [x, y] = [light(a), light(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

test('chữ ở giao diện nào cũng đọc rõ', () => {
  assert.equal(Math.round(contrast('#000', '#ffffff')), 21);
  const pairs = [['--ink', '--ground'], ['--ink', '--surface'], ['--ink', '--soft'], ['--muted', '--ground'], ['--muted', '--surface'], ['--on-main', '--main'],
    ['--on-glow', '--glow'], ['--glow-ink', '--ground'], ['--glow-ink', '--surface'], ['--glow-ink', '--tint'], ['--on-cloth', '--cloth'], ['--bad', '--ground'], ['--bad', '--surface'], ['--bad', '--soft'],
    ['--link', '--ground'], ['--on-mine', '--mine'], ['--on-code', '--code'], ['--on-pop', '--pop'], ['--on-chip', '--chip'], ['--on-live', '--live'], ['--clock', '--ground']];
  const weak = [];
  for (const name of NAMES) {
    const v = { ...values(name), '--white': '#ffffff' };
    for (const [text, back, least = 4.5] of [...pairs, ['--white', '--bar'], ['--white', '--danger'], ['--on-main', '--main-hot', 3], ['--on-tile', '--tile', 3]]) { // chữ to và đậm thì từ 3 là đủ
      const k = contrast(v[text], v[back]);
      if (!(k >= least)) weak.push(`${name}: ${text} trên ${back} chỉ ${k.toFixed(2)}`);
    }
  }
  assert.deepEqual(weak, []);
});
