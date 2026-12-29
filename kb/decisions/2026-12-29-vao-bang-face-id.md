# Vào bằng Face ID qua tên Tailscale, với chứng chỉ riêng

**Người dùng chọn:** "Face ID thật, chứng chỉ riêng", sau khi được nêu ba cách.

- **Phải đổi sang địa chỉ dạng tên,** vì trình duyệt không cho dùng Face ID (passkey) ở địa chỉ số. Tên lấy từ Tailscale, phải bật MagicDNS.
- **Không dùng chứng chỉ của Tailscale,** vì tên máy sẽ nằm trong danh sách chứng chỉ công khai trên Internet, và phải bật thêm trong trang quản trị.
- **Thêm một chứng chỉ gốc nữa, chỉ dùng được cho đúng tên máy.** Chứng chỉ gốc cũ chỉ cho phép `.local` và địa chỉ mạng riêng, không nới ra được.
  Máy chọn chứng chỉ theo tên được gọi, nên iPhone đang vào bằng địa chỉ cũ không bị ảnh hưởng.
- (Đã đổi, xem `2026-12-29-face-id-cua-ngoai.md`) **Face ID ngang với mật khẩu:** vào được ngay cả khi điện thoại chưa đăng nhập, vì Safari và biểu tượng trên màn hình chính là hai "điện thoại" khác nhau.
- **Gỡ một điện thoại thì xóa mọi khóa nó từng dùng.** Đổi mật khẩu Ubuntu thì không xóa, vì ứng dụng không biết lúc nào mật khẩu máy đổi.
- **Không mở khóa màn hình Ubuntu bằng Face ID.** Việc đó cần mật khẩu máy, và ứng dụng không lưu mật khẩu.
- (Đã đổi, xem `2026-12-29-face-id-mac-windows.md`) **Chỉ làm cho Ubuntu.** Mac chưa có trang đưa chứng chỉ sang iPhone, Windows chưa thử trên máy thật, Android có máy chủ riêng.
