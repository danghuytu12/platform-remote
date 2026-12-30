# Đang quay thì không cho GNOME đưa thẳng cửa sổ ra màn

- **Vì sao hỏng:** cửa sổ toàn màn hình được GNOME đưa thẳng ra màn, không vẽ lại. Lúc đó phần quay của mutter 42 chỉ ghi được vào bộ nhớ DMA-BUF,
  còn ta nhận bộ nhớ thường, nên nó gửi khung cỡ 0. Bộ nén nén khung đó thành màu xanh lá đặc.
- **Cách chữa:** tiện ích xin GNOME thôi đưa thẳng (`disable_unredirect`) đúng trong lúc có màn đang được quay, xong thì trả lại, để chơi game hay
  xem phim ở máy không bị ảnh hưởng khi không có điện thoại nào xem.
- **Khung cỡ 0 thì bỏ, không nén,** phòng khi GNOME còn hỏng vì lý do khác.
- **Đã đo trên màn hình thật** lúc có cửa sổ toàn màn hình: bình thường 4 khung rỗng, 0 khung có hình; chặn đưa thẳng thì 0 rỗng, 10 có hình; bỏ chặn thì
  rỗng trở lại. Phép đo này chặn bằng một cửa sổ trong suốt 1 điểm ảnh, không phải bằng tiện ích: tiện ích mới chỉ chạy sau khi đăng nhập lại.
- **Không nhận DMA-BUF:** GStreamer 1.20 đi kèm Ubuntu 22.04 không hiểu kiểu xếp điểm ảnh của card đồ họa.
- **Đừng nhầm với lỗi vẽ của Safari:** iPhone vẫn giải mã đủ, chỉ là hình máy gửi đã hỏng từ đầu.
