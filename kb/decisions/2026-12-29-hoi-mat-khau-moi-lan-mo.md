# Mở trang hoặc máy vừa khóa thì phải nhập mật khẩu

**Người dùng chọn:** "Mỗi lần mở, và khi máy khóa". Thay cho phần "tắt sẵn, từng điện thoại tự bật" trong `2026-12-28-hoi-lai-mat-khau.md`,
và phần "iPhone đã ghép là dùng được khi máy khóa" trong `2026-12-28-gop-hai-ban.md`.

- **Mỗi lần mở trang có một tên riêng (`X-Page`), chỉ nằm trong bộ nhớ của trang.** Máy chủ chỉ nhận tên đã nhập đúng mật khẩu, nên tải lại
  trang hay mở link ở thẻ khác đều bị hỏi. Không dựa vào cookie, vì cookie còn mãi và thẻ nào cũng dùng chung.
- **Máy chuyển sang khóa thì mọi trang đang mở bị hỏi lại** (`lockAll` trong `server/auth.mjs`). Nhập xong thì dùng tiếp dù máy vẫn khóa.
- **Bật sẵn cho mọi điện thoại**, kể cả chiếc đã đăng nhập từ trước. Ai đã nhập mật khẩu rồi thì tắt được ở Ra lệnh.
- **Máy chưa có mật khẩu thì không hỏi**, vì không ai vào lại được.
- **Đánh đổi:** iPhone tự tải lại trang khi thiếu bộ nhớ cũng tính là mở trang. Khóa máy từ iPhone rồi mở khóa ngay thì nhập mật khẩu hai lần.
