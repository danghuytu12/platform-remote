# Chat Claude Code từ iPhone

Mang từ sổ của `platform-remote`, vẫn đúng với bản này.

- **Mỗi lúc một nơi giữ chat.** Hai Claude cùng giữ một chat thì chat tách làm hai nhánh. Chat đang chạy dở ở VS Code thì không lấy về.
- **Muốn dùng chung thì VS Code mở Claude qua tệp nối** (`claudeCode.claudeProcessWrapper`). Nơi nào trả lời câu xin phép trước thì tính.
  Đánh đổi: tệp nối bị xóa thì Claude ở VS Code không mở được, tới khi bỏ dòng cài đặt đó.
- **Bấm VS Code lúc Claude đang chờ thì điều đang chờ bị từ chối,** để không lệnh nào chạy mà người dùng chưa đồng ý.
- **Tự chạy tiếp mặc định tắt,** bật riêng từng chat, vì tốn lượt dùng và chạy khi không ai nhìn.
- **"Toàn quyền" chỉ chọn được khi người dùng đã tự bật trong VS Code.**
- **Tệp gửi cho Claude để ở thư mục riêng,** không để vào dự án.

**Đừng làm:**

- Gọi `get_settings` của Claude Code: nó trả về cả khóa bí mật trong cài đặt.
- Trên Ubuntu, tắt màn hình thật rồi chuyển sang màn hình ảo: GNOME trên máy thật từng bị sập, người dùng bị đăng xuất.
