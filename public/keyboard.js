// Khung bám theo phần màn hình còn thấy được khi bàn phím iPhone mở.
const FIELDS = 'textarea, [contenteditable], input:not([type=range], [type=checkbox], [type=radio], [type=file], [type=button], [type=submit])';

/**
 * Safari có khi không báo lúc bàn phím đóng, hoặc báo chiều cao cũ, nhất là khi vừa từ ứng dụng khác về. Tin nó thì nửa dưới màn hình đen.
 * Bàn phím chỉ mở được khi đang chọn một ô nhập, nên không chọn ô nào thì bỏ số của Safari, để khung cao hết màn hình như lúc mới mở trang.
 */
export function followKeyboard({ win = window, doc = document, onOpen = () => {} } = {}) {
  const v = win.visualViewport;
  const root = doc.documentElement.style;
  const writing = () => { const a = doc.activeElement; return Boolean(a?.matches(FIELDS)) && a.getClientRects().length > 0; }; // ô vừa bị ẩn đi thì không tính
  let open = false;
  function measure() {
    const on = writing();
    if (on) {
      root.setProperty('--height', `${v.height}px`);
      root.setProperty('--top', `${v.offsetTop}px`);
    } else {
      root.removeProperty('--height');
      root.removeProperty('--top');
    }
    const now = on && win.innerHeight - v.height > 120;
    if (now && !open) onOpen();
    open = now;
    doc.body.classList.toggle('typing', open);
  }
  v.addEventListener('resize', measure);
  v.addEventListener('scroll', measure);
  // Chờ một nhịp: chuyển từ ô này sang ô khác thì có lúc chưa ô nào được chọn, dù bàn phím vẫn mở.
  // Chạm nút Quay lại thì ô nhập bị ẩn mà không báo rời ô, nên chạm xong cũng đo lại.
  for (const e of ['focusin', 'focusout', 'click']) doc.addEventListener(e, () => win.setTimeout(measure));
  // Rời trang thì iPhone cất bàn phím nhưng ô vẫn được chọn, về lại không biết bàn phím còn hay không. Bỏ chọn luôn cho chắc.
  doc.addEventListener('visibilitychange', () => { if (doc.hidden && writing()) doc.activeElement.blur(); measure(); });
  return measure;
}
