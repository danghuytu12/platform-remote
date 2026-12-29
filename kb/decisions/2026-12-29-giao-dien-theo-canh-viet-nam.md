# Giao diện theo cảnh Việt Nam, Manchester United vẫn là mặc định

- **Người dùng giao Claude tự chọn giao diện.** Chọn bốn cảnh Việt Nam, hai nền sáng (Hạ Long, Hồ sen) và hai nền tối (Hội An, Mùa vàng), để khác hẳn nhau
  chứ không chỉ đổi màu nút. Mỗi giao diện có cảnh nền, màu và hình ô ứng dụng riêng: cánh buồm, hoa sen, đèn lồng, nón lá.
- **Manchester United giữ nguyên và là mặc định,** vì người dùng đã yêu cầu giao diện đó. Tên câu lạc bộ, lời hát, áo đấu và cách gọi kiểu bóng đá chỉ có ở đó.
- **`style.css` chỉ dùng tên biến màu,** mọi giá trị nằm ở `theme.css`. Màu viết cứng chỉ còn ở thứ vẽ đè lên hình của máy (chuột đỏ, nút trên hình).
- **Dải sau giờ và pin của iPhone luôn tối, kể cả ở nền sáng.** Trang mở từ màn hình chính thì iPhone luôn vẽ giờ và pin màu trắng.
- **Cảnh nền tự vẽ, xuất ra WebP.** Không dùng ảnh trên mạng nên không vướng bản quyền. Không dùng SVG vì máy chủ Android không gửi loại đó, và vẽ lại các lớp mờ
  thì nặng cho điện thoại.
- **Nhớ trong trình duyệt của từng điện thoại, không gửi về máy.** Mỗi địa chỉ máy nhớ riêng, nên đặt được mỗi máy một giao diện. Mở cùng một máy bằng địa chỉ khác thì phải chọn lại.
- **`theme.js` là script thường, chạy ở đầu trang,** để trang hiện ra đã đúng giao diện, không nháy qua màu khác.
