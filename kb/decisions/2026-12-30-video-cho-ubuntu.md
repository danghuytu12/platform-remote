# Ubuntu gửi video, Mac và Windows vẫn gửi ảnh rời

**Người dùng chọn** ngày 2026-12-30: "Video cho Ubuntu trước". Mac và Windows cần mã nén riêng, và lúc này không có máy nào để thử.

- **VP8, không phải H.264.** Bộ nén VP8 nằm trong gói mà bộ cài Ubuntu đã bắt buộc, nên không phải cài thêm gì. Đánh đổi: nén bằng CPU, lúc cả màn hình
  chuyển động tốn khoảng 1,4 nhân (ảnh rời tốn khoảng 0,25 nhân). Màn hình đứng yên thì gần như không tốn. Không ai xem thì không nén.
- **Một câu trả lời web dài, không dùng WebSocket.** Giữ đúng `2026-12-28-giam-do-tre.md`.
- **Điện thoại báo đã nhận tới khung nào, máy mới nén khung tiếp.** Mạng yếu thì bớt khung và bớt nét, chứ hình không xếp hàng rồi trễ dần.
- **Con trỏ thật không nằm trong video.** Điện thoại tự vẽ mũi tên và cho chạy trước theo ngón tay, máy báo về thì khớp lại. Có con trỏ thật trong hình thì
  sẽ thấy hai con trỏ rời nhau. Ảnh rời vẫn có con trỏ thật như `2026-12-28-chuot-to-do.md`.
- **Chỉ quay màn đang xem.** Lần nào đổi màn cũng mất khoảng 0,25 giây. Ảnh rời lần đầu mất 0,4 giây, nhưng quay lại màn vừa xem chỉ 0,02 giây vì màn đó
  vẫn còn được quay. Giữ sẵn cả hai màn thì phải nén gấp đôi.
- **Thao tác gửi nhiều gói cùng lúc, có đánh số, máy xếp lại.** Mất một gói thì bỏ hết phần sau của lượt đó và nhả chuột: bấm muộn dễ trúng nhầm chỗ.
- **Hỏng ba lần liền thì trang tự về ảnh rời** cho tới khi mở lại trang. Vẫn nối mà 5 giây không ra hình thì về ngay. Mất mạng không tính là hỏng.
- **Ghi rõ chuẩn màu ở cả hai đầu.** VP8 không mang theo chuẩn màu. Ảnh rời trên Ubuntu trước đây bị nhạt màu cũng vì thiếu chỗ này, nay đã đúng.

## Đo trên màn hình ẩn, xem bằng Chrome cỡ iPhone

| Trường hợp | Ảnh rời | Video |
|---|---|---|
| Cuộn, mạng trễ 20 ms | 23 hình/giây | 45 đến 50 hình/giây |
| Cuộn, 20 Mbit/s, trễ 100 ms | 8 hình/giây | 47 hình/giây |
| Cuộn, 5 Mbit/s, trễ 100 ms | 3 hình/giây, trễ 350 ms | 31 đến 34 hình/giây, trễ 150 ms |
| Chạm tới lúc hình đổi, trễ 20 ms | 103 đến 106 ms | 97 đến 104 ms |
| Chạm tới lúc hình đổi, 5 Mbit/s, trễ 100 ms | 770 ms | 186 ms |
| Kéo, trễ 100 ms | 10 lần cập nhật/giây | 22 đến 32 lần cập nhật/giây (ngón tay giả chỉ di được 25 đến 37 lần/giây) |

Mạng tốt thì chạm không nhanh hơn trước bao nhiêu: khoảng 15 ms là do tiện ích GNOME cố ý chờ giữa lúc đưa chuột tới và lúc bấm, chưa đụng vào.
