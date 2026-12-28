# Tắt màn hình ở bàn thay vì khoá thật, trong lúc dùng từ điện thoại

**Đã ngừng dùng ngày 2026-12-28.** Lúc 11:31, GNOME trên máy thật bị sập 18 giây sau khi chuyển sang màn hình ảo, người dùng bị đăng xuất.
Chỗ sập nằm trong libwayland-server. Nhiều khả năng do thêm và gỡ màn hình khi ứng dụng đang chạy, nhưng chưa chứng minh được.

**Đã chọn:** tắt các màn hình thật, chuyển hình sang màn hình ảo chỉ điện thoại thấy. Khoá thật ngay khi có người chạm chuột hay
bàn phím ở bàn, khi màn hình thật bật lại, khi điện thoại rời đi khoảng 2 phút, hoặc khi công cụ dừng.

**Vì sao:** GNOME chặn mọi điều khiển từ xa khi máy khoá thật. Cách này không phải cài thêm gì.

**Người dùng đã đồng ý** thử trên hai màn hình thật sau khi được giải thích cách làm.

**Claude tự quyết khi làm:** sau khi nhập đúng mật khẩu Ubuntu một lần, các lần sau chỉ cần bấm "Điều khiển tiếp", cho tới khi
đăng nhập lại vào công cụ.

**Đừng làm:** tự chỉnh đèn màn hình qua PowerSaveMode. Trên màn hình ẩn dùng để thử, việc này làm GNOME sập.

**Đừng khoá bằng lệnh Lock của GNOME** (`org.gnome.ScreenSaver.Lock`) khi màn hình ở bàn đang tắt. Trên máy thật, lệnh này bị treo khoảng
45 giây. Dùng `loginctl lock-session`: khoá ngay, không có hiệu ứng.
