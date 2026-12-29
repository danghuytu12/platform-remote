# Mac và Windows cũng vào bằng Face ID, chỉ Mac dùng mật khẩu máy

**Người dùng chọn:** "Mac mật khẩu máy, Windows riêng", và duyệt spec `kb/specs/2026-12-29-face-id-mac-windows.md`. Thay cho phần "Chỉ làm cho Ubuntu"
trong `2026-12-29-vao-bang-face-id.md` và phần "Mac và Windows giữ mật khẩu riêng" trong `2026-12-29-vao-bang-mat-khau-may.md`.

- **Mac hỏi hệ thống (OpenDirectory) qua `tools check`,** mật khẩu đi qua stdin, không lưu. Công cụ này là chương trình riêng nên cập nhật không mất quyền
  Ghi màn hình và Trợ năng. Không kiểm được thì coi như sai, khi đó còn Face ID và mã 8 số.
- **Windows giữ mật khẩu riêng,** vì nhiều máy đăng nhập bằng mã PIN mà ứng dụng thường không kiểm được, dễ nhốt chủ máy ở ngoài.
- **Trang cài chứng chỉ có ở cả ba máy,** vẫn chỉ mở ở địa chỉ Tailscale.
- **Tìm lệnh `tailscale` ở chỗ cài quen thuộc,** vì Mac và Windows thường không đưa nó vào đường dẫn lệnh.
