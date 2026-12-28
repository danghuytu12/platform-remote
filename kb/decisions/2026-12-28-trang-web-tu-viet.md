# Tự viết trang web mở bằng Safari

**Đã chọn:** một trang web chạy trên máy Ubuntu, có mật khẩu, trước mắt chỉ dùng trong cùng mạng.
Claude đề xuất, người dùng đồng ý ("làm đi").

**Cách khác đã nêu:** bật chia sẻ màn hình có sẵn của Ubuntu và dùng app Remote Desktop trên iPhone, không cần viết mã.

**Claude tự quyết khi làm:**

- Dùng cổng điều khiển có sẵn của GNOME, vì máy chạy Wayland và nhờ vậy không phải cài thêm gì.
- Lấy hình bằng yêu cầu web thường, không dùng WebSocket, vì lo Safari không nhận WebSocket với chứng chỉ tự ký.
- Chữ có dấu được dán vào, vì GNOME chỉ gõ được các phím có trên bàn phím đang dùng.
- Mở khoá từ iPhone phải nhập mật khẩu Ubuntu, và máy tự khoá lại sau khi người dùng rời đi.
