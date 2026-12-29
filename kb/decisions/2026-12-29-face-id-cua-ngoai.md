# Đã bật Face ID thì đó là cửa duy nhất vào trang

(Đã đổi một phần, xem `2026-12-29-face-id-hoac-mat-khau.md`: mật khẩu máy vào được, thay cho mã 8 số.)

**Người dùng chọn:** "Face ID là cửa ngoài", rồi duyệt spec `kb/specs/2026-12-29-face-id-cua-ngoai.md`. Thay cho phần "Face ID ngang với mật khẩu"
trong `2026-12-29-vao-bang-face-id.md`.

- **Tính cho cả máy, không theo từng điện thoại.** Tính theo điện thoại thì người lạ mở trình duyệt mới, gõ mật khẩu máy là vào được.
- **Mã 8 số lấy tại máy là đường dự phòng duy nhất.** Đánh đổi: đang ở xa mà mất Face ID thì phải chờ có người ngồi ở máy.
- **Vừa bật thì mọi trang khác bị hỏi lại,** và điện thoại đã tắt phần hỏi mật khẩu cũng bị hỏi.
- **Tailscale tắt, hoặc file Face ID hỏng, thì cửa vẫn đóng.** Không tự mở lại đường mật khẩu.
- **Địa chỉ dạng tên chỉ cho điện thoại đã đăng nhập biết,** điện thoại lạ chỉ thấy lời nhắc.
- **Tắt hoặc gỡ Face ID cuối cùng thì trở lại vào bằng mật khẩu,** nếu không thì không ai bật lại được.
