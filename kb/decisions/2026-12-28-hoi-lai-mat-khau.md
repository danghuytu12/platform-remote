# Khóa trang bằng cách hỏi lại mật khẩu, để iPhone tự điền bằng Face ID

- (Đã đổi cho Ubuntu, xem `2026-12-29-vao-bang-face-id.md`) **Không dùng Face ID trực tiếp (passkey).** Trình duyệt chỉ cho dùng khi trang có tên miền, còn iPhone vào máy bằng địa chỉ số của Tailscale nên bị từ chối ("This is an invalid domain").
  Muốn có thì phải đổi địa chỉ của từng máy, xin chứng chỉ của Tailscale và thêm lại biểu tượng trên iPhone.
- **Thay vào đó: rời trang quá 5 phút thì máy đòi lại mật khẩu.** iPhone đã lưu mật khẩu thì hỏi Face ID rồi tự điền. Máy chủ mới là nơi chặn (`enter` trong `server/auth.mjs`), không phải trang web.
- (Đã đổi, xem `2026-12-29-hoi-mat-khau-moi-lan-mo.md`) **Tắt sẵn, từng điện thoại tự bật** ở Ra lệnh. Chưa đặt mật khẩu thì không cho bật, vì sẽ không vào lại được.
- **Mở lại ứng dụng trên máy cũng tính là phải hỏi lại,** vì lần dùng cuối chỉ nằm trong bộ nhớ.
- **Gỡ một điện thoại, hoặc đổi mật khẩu, thì chiếc bị thoát cũng thôi nhận thông báo.** Trước đây nó vẫn nhận tên việc và tên chat.
- **Android chưa có,** vì dùng máy chủ riêng. Trang tự ẩn phần này khi máy không hỗ trợ (`can.guard`).
