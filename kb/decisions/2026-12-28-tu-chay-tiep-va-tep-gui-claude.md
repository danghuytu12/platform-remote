# Tự chạy tiếp, đổi effort và tệp gửi cho Claude

Claude tự quyết ngày 2026-12-28 khi làm hai bảng mới trong chat.

- **Tự chạy tiếp mặc định tắt, bật riêng từng chat.** Việc này tốn lượt dùng và chạy khi không ai nhìn. Tối đa 6 lần thử. Người dùng bấm
  Dừng, tự nhắn tiếp, hoặc lỗi đăng nhập thì không chạy tiếp.
- **Tin chưa chắc tới Claude thì không tự chạy tiếp,** mà báo người dùng gửi lại, để không làm tiếp thiếu ý.
- **Tệp gửi cho Claude để ở thư mục riêng,** không để vào dự án (lẫn vào git) hay Downloads. Claude được đọc thư mục đó mà không hỏi.
  Tự xoá sau 30 ngày.
- **"Toàn quyền" vẫn theo cài đặt VS Code,** điện thoại chỉ cho thấy nó đang tắt và cách bật.
- **Qua cầu nối, điện thoại chỉ đổi được effort,** không đổi cài đặt nào khác của Claude.
- **Về VS Code thì quên model và effort đã chọn ở điện thoại,** vì từ đó VS Code quyết.

**Điều cần nhớ:** không gọi `get_settings` của Claude Code để lấy effort: nó trả về cả khoá bí mật trong cài đặt. Effort thật của
từng câu trả lời có sẵn trong nhật ký chat.
