# Hiện trạng

- Công cụ điều khiển máy Ubuntu này từ iPhone qua Safari chạy bằng `./server.py`, cổng 8765, chỉ nhận máy trong mạng nội bộ hoặc qua Tailscale.
- Cách dùng và cách xử lý trục trặc: `README.md`.
- Có: xem màn hình, chuột, bàn phím, gõ tiếng Việt, phím tắt, giữ Ctrl/Shift/Alt khi bấm chuột, hai màn hình.
- Có: gửi và lấy tệp, sao chép chữ qua lại, nghe tiếng, chuyển cửa sổ sang màn kia, mở khoá và khoá máy.
- Có: nút **Nói** để ra lệnh bằng lời (`commands.py`). Việc quen thuộc làm ngay; việc khác Claude viết lệnh, người dùng xem rồi mới chạy. Không có quyền quản trị.
- Giao diện theo màu Manchester United: đỏ cho khung và nút chính, vàng cho thứ đang bật, nền đen, màn đăng nhập có cổ áo chữ V. Không dùng huy hiệu câu lạc bộ. Màu đặt ở đầu `web/style.css`.
- Có: khoá máy mà vẫn dùng từ điện thoại. Màn hình ở bàn tắt, hình chuyển sang màn hình ảo; chạm chuột hay bàn phím ở bàn thì máy khoá thật.
- Khoá ở bàn khi điện thoại đang xem: sau 4 giây không ai chạm vào máy, điện thoại tự dùng tiếp, không hỏi mật khẩu.
- Dùng ở ngoài mạng: Tailscale đã cài trên máy và thấy iPhone; trang mở được qua địa chỉ Tailscale khi thử từ chính máy này.
- Hình gửi liên tục và tự chỉnh độ nét theo mạng (`stream.py`); trình duyệt không hỗ trợ thì tự lùi về cách hỏi từng hình.
- Tự chạy khi đăng nhập: có sẵn lệnh `./server.py tu-chay`, chưa bật. Có thể chạy ngầm tạm thời bằng `systemd-run`, tên `remote-ubuntu-tam`, mất khi khởi động lại máy.
- Mật khẩu tự đặt bằng `./server.py dat-mat-khau` hoặc trong nút Thêm trên iPhone, có hiệu lực ngay. Mật khẩu (đã băm) và chứng chỉ nằm ở `~/.config/remote-ubuntu`.

## Đã thử được

- Mọi tính năng ở trên trừ khoá và mở khoá: bằng iPhone giả lập trên màn hình ẩn, với loa ảo và thư mục giả.
- Ra lệnh bằng lời: với giọng nói giả lập. Claude thật viết lệnh đúng ý với 10 câu thử, chỉ xem lệnh, không chạy.
- Tắt hai màn hình thật, lấy hình cả hai màn từ màn hình ảo, rồi bật lại như cũ.
- Lấy hình từ hai màn hình thật. iPhone thật đã đăng nhập và xem được màn hình qua Tailscale.
- Trên máy và iPhone thật: mở máy đang khoá mà màn hình ở bàn vẫn tắt. Chạm chuột hoặc bàn phím ở bàn thì máy khoá ngay.
- Quy tắc nhận hay chặn địa chỉ: bằng mạng ảo.
- Phần mật khẩu, tự khoá lại, chứng chỉ và tệp: `./tests.py`.

## Chưa thử

- Trên máy thật: khoá ở bàn rồi điện thoại tự dùng tiếp (mới đạt trên màn hình ẩn).
- Giao diện và cách gửi hình mới trên iPhone thật.
- Nút Nói với micro và Safari thật trên iPhone.
- Âm thanh và lưu tệp về iPhone, trên iPhone thật.
- Bật tự chạy rồi khởi động lại máy.

## Cần sửa trên máy

- Nguồn phần mềm Yarn thiếu khoá xác thực, làm bước cập nhật danh sách phần mềm báo lỗi.

## Chưa có

- Bật máy từ xa khi máy đã tắt.
