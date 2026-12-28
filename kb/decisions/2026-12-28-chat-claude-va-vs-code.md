# Chat Claude Code từ iPhone

Mang từ sổ của `platform-remote`, vẫn đúng với bản này.

- **Mỗi lúc một nơi giữ chat.** Hai Claude cùng giữ một chat thì chat tách làm hai nhánh. Chat đang chạy dở ở VS Code thì không lấy về.
- **Muốn dùng chung thì VS Code mở Claude qua tệp nối** (`claudeCode.claudeProcessWrapper`). Nơi nào trả lời câu xin phép trước thì tính.
  Đánh đổi: tệp nối bị xóa thì Claude ở VS Code không mở được, tới khi bỏ dòng cài đặt đó.
- **Bấm VS Code lúc Claude đang chờ thì điều đang chờ bị từ chối,** để không lệnh nào chạy mà người dùng chưa đồng ý.
- **Chat mới từ điện thoại mở bằng tab trống ở VS Code rồi gửi tin qua cầu nối,** không điền sẵn chữ qua liên kết: liên kết chỉ điền, người ở máy vẫn phải bấm gửi.
  VS Code dọn Claude của tab trống sau 30 giây (đo ở bản 2.1.358), nên thấy tab là gửi ngay. Tab sai thư mục thì không gửi vào.
- **Chat mới từ điện thoại chọn sẵn Opus 5.6, Rất cao, Toàn quyền, tự chạy tiếp.** Người dùng yêu cầu ngày 2026-12-28, thay cho quyết định cũ là tự chạy tiếp mặc định tắt.
  Đánh đổi: tốn lượt dùng hơn, và Claude chạy lệnh không hỏi cả khi không ai nhìn.
- **"Toàn quyền" vẫn chỉ dùng được khi người dùng đã tự bật trong VS Code.** Máy chưa bật thì chọn sẵn Hỏi trước.
- **Gọi model bằng tên đầy đủ `claude-opus-5-6`,** không dùng tên tắt `opus`: đo trên cùng một máy, `opus` là 5.6 ở VS Code (2.1.358) nhưng là 5.5 ở bản `claude` chạy riêng (2.1.337).
  Khi có model mới hơn thì phải tự sửa `FIRST` trong `server/chats.mjs`.
- **Trước khi tự nhắn chạy tiếp phải xem lại chat còn đang chạy hay đã xong.** Ứng dụng khởi động lại không có nghĩa là Claude ở VS Code bị gián đoạn: đã có lần nhắn nhầm vào chat vừa xong.
- **Nhắn tiếp chat đang nghỉ thì dùng đúng quyền đang hiện trên điện thoại.** Trước đây máy mở lại ở Hỏi trước dù điện thoại hiện quyền khác.
- **Tệp gửi cho Claude để ở thư mục riêng,** không để vào dự án.

**Đừng làm:**

- Dùng SIGTERM để lấy chat từ VS Code: Claude thoát với mã 143 và VS Code báo sập. Dùng SIGINT, nó thoát với mã 0.
- Gọi `get_settings` của Claude Code: nó trả về cả khóa bí mật trong cài đặt.
- Trên Ubuntu, tắt màn hình thật rồi chuyển sang màn hình ảo: GNOME trên máy thật từng bị sập, người dùng bị đăng xuất.
