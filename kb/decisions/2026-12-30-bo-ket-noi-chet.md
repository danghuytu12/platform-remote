# Mở lại trang thì bỏ hết kết nối cũ trước khi xin hình

Điện thoại tắt màn hay đổi mạng thì các kết nối đang có chết mà không ai báo. Trình duyệt vẫn dùng lại chúng, và máy giữ kết nối tới 90 giây
để chạm cho nhanh, nên lúc mở lại có thể có vài kết nối chết. Trước đây câu hỏi trạng thái chờ 10 giây, câu xin hình chờ 6 giây rồi lại rơi vào một kết nối chết khác.

- Mở lại trang hoặc có mạng lại: hỏi trạng thái qua năm đường cùng lúc (`askWide` trong `public/live.js`). Đường nào trả lời trước thì lấy,
  các đường kia bị bỏ, nên kết nối chết được đóng luôn. Xong mới xin hình. Trang web không tự đóng một kết nối cụ thể được, nên phải làm vòng như vậy.
- Lúc thường thì chỉ hỏi một đường, 1,5 giây chưa thấy trả lời mới hỏi thêm.
- Đang xem mà 4,5 giây không nhận được gì thì coi như kết nối đã chết. Máy đứng yên vẫn báo mỗi 2 đến 3 giây, nên không được đặt thấp hơn.
- Vòng xin hình được gọi dậy ngay khi có trạng thái mới, không chờ hết nhịp 300 ms.
- Thao tác chạm và gõ không gửi lặp như vậy: bấm hai lần là sai.
- Điện thoại báo cho máy đã chờ bao lâu mới có hình, máy ghi vào nhật ký một dòng, chỉ có số giây.
