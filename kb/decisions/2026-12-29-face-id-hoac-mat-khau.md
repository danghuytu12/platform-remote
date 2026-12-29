# Đã bật Face ID thì vẫn vào được bằng mật khẩu máy

**Người dùng chọn:** "không phải nhập mã 8 chứ số mà là nhập mật khẩu để vào nhé". Thay cho phần "mã 8 số là đường dự phòng duy nhất"
trong `2026-12-29-face-id-cua-ngoai.md`.

- **Đánh đổi:** ai biết mật khẩu máy và vào được mạng Tailscale hoặc Wi-Fi ở nhà thì vào được trang mà không cần Face ID. Đổi lại, hỏng Face ID lúc ở xa vẫn vào được.
- **Vẫn chặn dò mật khẩu:** sai 5 lần thì phải chờ, càng sai càng lâu. Trong lúc chờ, Face ID vẫn vào được.
- **Vẫn giữ:** đã có Face ID thì điện thoại nào mở trang cũng bị hỏi lại, không tắt được; vừa bật thì mọi trang khác bị hỏi lại.
- **Mã 8 số** chỉ còn hiện ở trang không quét được Face ID (địa chỉ số, trình duyệt không có Face ID). Máy chủ vẫn nhận mã.
