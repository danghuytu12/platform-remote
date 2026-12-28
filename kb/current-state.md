# Hiện trạng

- Công cụ điều khiển máy Ubuntu này từ iPhone qua Safari đã viết xong. Cách dùng và cách xử lý trục trặc: `README.md`.
- Chạy bằng `./server.py`, cổng 8765, chỉ nhận máy trong mạng nội bộ. Công cụ không tự chạy khi bật máy.
- Mật khẩu (đã băm) và chứng chỉ được tạo ở `~/.config/remote-ubuntu` trong lần chạy đầu tiên.

## Đã thử được

- Đăng nhập, cử chỉ, gõ tiếng Việt, phím tắt, đổi màn hình: bằng iPhone giả lập trên một màn hình ẩn.
- Lấy hình từ hai màn hình thật.
- Phần mật khẩu và tự khoá lại: `./tests.py`.

## Chưa thử

- Safari trên iPhone thật.
- Mở khoá máy từ iPhone bằng mật khẩu Ubuntu đúng.
- Lệnh tường lửa trong `README.md`: chưa có xác nhận là đã chạy.

## Có thể làm tiếp (chưa ai yêu cầu)

- Dùng được khi ở ngoài mạng nội bộ.
- Tự chạy khi bật máy.
