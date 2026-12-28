# Hiện trạng

- Công cụ điều khiển máy Ubuntu này từ iPhone qua Safari chạy bằng `./server.py`, cổng 8765, chỉ nhận máy trong mạng nội bộ hoặc qua Tailscale.
- Cách dùng và cách xử lý trục trặc: `README.md`.
- Có: xem màn hình, chuột, bàn phím, gõ tiếng Việt, phím tắt, giữ Ctrl/Shift/Alt khi bấm chuột, hai màn hình.
- Có: gửi và lấy tệp, sao chép chữ qua lại, nghe tiếng, chuyển cửa sổ sang màn kia, mở khoá và khoá máy.
- Dùng ở ngoài mạng: Tailscale đã cài trên máy và thấy iPhone; trang mở được qua địa chỉ Tailscale khi thử từ chính máy này.
- Tự chạy khi đăng nhập: có sẵn lệnh `./server.py tu-chay`, chưa bật. Có thể chạy ngầm tạm thời bằng `systemd-run`, tên `remote-ubuntu-tam`, mất khi khởi động lại máy.
- Mật khẩu tự đặt bằng `./server.py dat-mat-khau`, có hiệu lực ngay. Mật khẩu (đã băm) và chứng chỉ nằm ở `~/.config/remote-ubuntu`.

## Đã thử được

- Mọi tính năng ở trên trừ khoá và mở khoá: bằng iPhone giả lập trên màn hình ẩn, với loa ảo và thư mục giả.
- Lấy hình từ hai màn hình thật.
- Quy tắc nhận hay chặn địa chỉ: bằng mạng ảo.
- Phần mật khẩu, tự khoá lại, chứng chỉ và tệp: `./tests.py`.

## Chưa thử

- Vào từ iPhone thật bằng 4G/5G qua Tailscale.
- Safari trên iPhone thật, nhất là âm thanh và lưu tệp về iPhone.
- Khoá máy, và mở khoá từ iPhone bằng mật khẩu Ubuntu đúng.
- Bật tự chạy rồi khởi động lại máy.

## Cần sửa trên máy

- Nguồn phần mềm Yarn thiếu khoá xác thực, làm bước cập nhật danh sách phần mềm báo lỗi.

## Chưa có

- Bật máy từ xa khi máy đã tắt.
