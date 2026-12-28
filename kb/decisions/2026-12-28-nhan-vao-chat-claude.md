# Nhắn vào chat Claude Code bằng cách nào

**Chọn:** mở đúng tab VS Code bằng liên kết chính thức, cho người dùng nhìn màn hình, họ bấm Gửi thì công cụ mới gõ vào.

**Vì sao không gõ luôn:** GNOME không cho biết cửa sổ nào đang nhận phím. Khi thử, chữ đã rơi vào cửa sổ khác đang đè lên VS Code.

**Vì sao không dùng cách khác:**

- Chạy `claude --resume` ở ngoài: tab đang mở trong VS Code không biết có tin mới, chat bị tách làm hai nhánh.
- Gửi qua kênh nhắn giữa các phiên Claude: bên nhận coi là tin của một Claude khác, không phải của người dùng, nên lời đồng ý không có giá trị.
- Remote Control có sẵn của Claude Code (gõ `/remote-control`, xem trong app Claude): dùng được cho VS Code, nhưng nội dung chat được
  lưu trên máy chủ Anthropic trong lúc nối. Đây là lựa chọn để người dùng tự quyết.

**Điều cần nhớ:**

- Liên kết phải kèm `windowId` khi mở nhiều cửa sổ VS Code, nếu không VS Code mở nhầm một chat mới ở cửa sổ đang dùng.
- Phải gọi liên kết lần nữa ngay trước khi gõ thì ô nhắn mới chắc chắn nhận chữ.
- Tìm "vscode" trong GNOME ra Antigravity; phải dùng chữ chỉ khớp với VS Code.
- Trạng thái chat và nhật ký là tệp nội bộ của Claude Code, bản sau có thể đổi dạng.
