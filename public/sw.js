// Nhận thông báo từ máy Mac khi trang đang đóng.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('push', (e) => {
  let m = {};
  try { m = e.data.json(); } catch { /* dùng câu chung ở dưới */ }
  e.waitUntil(self.registration.showNotification(m.title ?? 'Máy Mac', { body: m.body ?? 'Có việc cần bạn xem.', icon: '/mu.png', tag: m.chat ?? 'viec', data: { chat: m.chat } }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const chat = e.notification.data?.chat;
  e.waitUntil(self.clients.matchAll({ type: 'window' }).then(async ([page]) => {
    if (!page) return self.clients.openWindow(chat ? `/#chat=${chat}` : '/');
    page.postMessage(chat ? { chat } : 'open-command');
    return page.focus();
  }));
});
