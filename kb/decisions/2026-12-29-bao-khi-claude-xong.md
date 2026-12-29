# Báo về iPhone khi Claude ở VS Code làm xong

- **Chỉ báo khi không ai ở máy.** Người ngồi ở bàn tự thấy Claude xong; báo mọi lượt thì điện thoại rung cả ngày. Có người chạm vào máy hoặc mở trang sau lúc xong thì bỏ. Vừa chạm trước đó thì đợi máy yên 60 giây.
- **Điều khiển từ điện thoại không tính là có người ở máy.** Hệ điều hành coi đó cũng là chạm chuột, nên lần chạm nào sát lúc điện thoại đang dùng thì trừ ra (`touchedAt` trong `server/app.mjs`).
- **Biết Claude xong bằng cách xem trạng thái phiên mỗi 5 giây** (`~/.claude/sessions`), không nối vào chat. Nhờ vậy đúng cả với chat chưa bật dùng chung. Đổi lại: lượt ngắn hơn 5 giây ở chat chưa nối có thể không được báo.
- **Câu xin phép thì vẫn báo cả khi có người ở máy,** vì Claude đứng chờ tới khi có người trả lời.
