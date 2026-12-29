# Báo về iPhone khi Claude làm xong hoặc đang chờ

- **Chỉ báo khi không ai ở máy.** Người ngồi ở bàn tự thấy Claude xong; báo mọi lượt thì điện thoại rung cả ngày. Có người chạm vào máy hoặc mở trang sau lúc xong thì bỏ. Vừa chạm trước đó thì đợi máy yên 60 giây.
- **Điều khiển từ điện thoại không tính là có người ở máy.** Hệ điều hành coi đó cũng là chạm chuột, nên lần chạm nào sát lúc điện thoại đang dùng thì trừ ra (`touchedAt` trong `server/app.mjs`).
- **Biết Claude xong bằng cách xem trạng thái phiên mỗi 5 giây** (`~/.claude/sessions`), không nối vào chat. Nhờ vậy đúng cả với chat chưa bật dùng chung. Đổi lại: lượt ngắn hơn 5 giây ở chat chưa nối có thể không được báo.
- **Câu xin phép thì vẫn báo cả khi có người ở máy,** vì Claude đứng chờ tới khi có người trả lời.
- **Mọi chat đang chờ đều báo,** cả chat chưa dùng chung và Claude trong cửa sổ lệnh. Những chat đó không trả lời từ điện thoại được nên thông báo ghi “Trả lời ở máy”. Mỗi câu hỏi báo một lần.
- **Trang đang mở không có nghĩa là đã thấy câu hỏi.** iPhone hay để mở trang xem màn hình, nên trước đây câu hỏi bị bỏ qua, và đóng trang rồi cũng không báo lại. Giờ chỉ thôi báo khi iPhone đã hiện đúng câu hỏi đó: trang gửi lại dấu của lần đọc trước sau khi vẽ xong (`#watch` trong `server/chats.mjs`). Claude xong thì vẫn theo luật cũ.
- **Chờ mỗi địa chỉ của Apple 3 giây, không phải 250 ms như Node mặc định.** Đo trên máy Ubuntu ngày 2026-12-29: nối tới Apple mất 240 đến 261 ms, 35 trên 40 lần quá 250 ms, nên thông báo hay hỏng với `ETIMEDOUT` (`server/push.mjs`).
- **Gửi hỏng vì mạng thì gửi lại sau 2, 10, 30 giây.** Trước đây hỏng một lần là mất hẳn. Apple từ chối thì không gửi lại, điện thoại bị gỡ giữa chừng thì thôi.
- **Claude do chương trình khác tự chạy thì không báo** (`sdk-cli`), và Claude trong cửa sổ lệnh chỉ báo lúc chờ, không báo lúc xong.
