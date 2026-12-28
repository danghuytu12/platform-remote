# Hiện trạng

- Công cụ điều khiển máy Ubuntu này từ iPhone qua Safari chạy bằng `./server.py`, cổng 8765, chỉ nhận máy trong mạng nội bộ.
- Cách dùng và cách xử lý trục trặc: `README.md`.
- Có: xem màn hình, chuột, bàn phím, gõ tiếng Việt, phím tắt, giữ Ctrl/Shift/Alt khi bấm chuột, hai màn hình.
- Có: gửi và lấy tệp, sao chép chữ qua lại, nghe tiếng, chuyển cửa sổ sang màn kia, mở khoá và khoá máy.
- Tự chạy khi đăng nhập: có sẵn lệnh `./server.py tu-chay`, chưa bật.
- Mật khẩu (đã băm) và chứng chỉ nằm ở `~/.config/remote-ubuntu`.

## Đã thử được

- Mọi tính năng ở trên trừ khoá và mở khoá: bằng iPhone giả lập trên màn hình ẩn, với loa ảo và thư mục giả.
- Lấy hình từ hai màn hình thật.
- Phần mật khẩu, tự khoá lại và tệp: `./tests.py`.

## Chưa thử

- Safari trên iPhone thật, nhất là âm thanh và lưu tệp về iPhone.
- Khoá máy, và mở khoá từ iPhone bằng mật khẩu Ubuntu đúng.
- Bật tự chạy rồi khởi động lại máy.

## Chưa có

- Dùng ở ngoài mạng nội bộ: cần cài thêm một dịch vụ mạng riêng (ví dụ Tailscale), chờ người dùng quyết định.
- Bật máy từ xa khi máy đã tắt.
