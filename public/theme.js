// Giao diện của trang, nhớ riêng trên từng điện thoại. Chạy ngay ở đầu trang, trước khi vẽ gì, để không nháy qua giao diện khác.
// Vì vậy file này là script thường, không phải module. Màu của từng giao diện nằm ở theme.css.
(() => {
  const NAMES = ['mu', 'ha-long', 'ho-sen', 'hoi-an', 'mua-vang'];
  const root = document.documentElement;

  function wear(name) {
    root.dataset.theme = NAMES.includes(name) ? name : NAMES[0];
    document.querySelector('meta[name="theme-color"]').content = getComputedStyle(root).getPropertyValue('--bar').trim();
  }

  let saved = null;
  try { saved = localStorage.getItem('theme'); } catch { /* Safari chặn bộ nhớ thì dùng giao diện mặc định */ }
  wear(saved);

  document.addEventListener('DOMContentLoaded', () => {
    for (const choice of document.querySelectorAll('input[name="theme"]')) {
      choice.checked = choice.value === root.dataset.theme;
      choice.addEventListener('change', () => {
        wear(choice.value);
        try { localStorage.setItem('theme', choice.value); } catch { /* không nhớ được thì chỉ đổi cho lần mở này */ }
        document.dispatchEvent(new Event('theme')); // app.js vẽ lại ô ứng dụng, flag.js treo hoặc cất cờ
      });
    }
  });
})();
