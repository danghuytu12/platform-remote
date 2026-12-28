# Cách giảm độ trễ

Claude tự quyết ngày 2026-12-28, sau khi đo trên màn hình ẩn. Các số dưới đây là trước và sau khi sửa.

- **Quay cùng lúc cả hai màn khi đang xem.** Chuyển màn từ gần 200 ms còn khoảng 10 ms. Đánh đổi: máy tốn thêm chút sức khi màn không
  xem có hình động. Đã thử tạm dừng màn không xem, nhưng lúc bật lại GNOME không gửi hình cho tới khi màn đó thay đổi.
- **Gửi hình nguyên cỡ, giảm chất lượng nén thay vì thu nhỏ.** Nén nguyên cỡ mất 5 ms, thu nhỏ rồi nén mất 12 đến 18 ms.
- **Rút thời gian chờ khi dán chữ có dấu.** Từ 97 ms còn 48 ms tới lúc thấy chữ. Gõ dồn 234 chữ không sai chữ nào, cả khi máy bận.
- **Vẫn dùng yêu cầu web thường, không dùng WebSocket.** Safari có thể từ chối WebSocket với chứng chỉ tự tạo, và chưa thử được trên
  iPhone thật. Thay vào đó gửi song song nhiều gói có đánh số.
