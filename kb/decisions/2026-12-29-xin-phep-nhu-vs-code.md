# Khung xin phép trên điện thoại giống VS Code

- **Điện thoại chỉ cho phép những gì VS Code cũng cho.** Claude Code gửi `suppress_always_allow_rule` thì nút "Luôn cho phép" bị ẩn. Trước đây điện thoại bỏ qua dấu này nên cho rộng hơn VS Code.
- **Chỉ nêu lý do thuộc loại `hook`, `safetyCheck`, `subcommandResults`,** đúng những loại khung VS Code nêu (đo ở bản 2.1.358). Lý do nằm ở `decision_reason`, loại ở `decision_reason_type`.
- **Máy chủ chỉ nối vào chat VS Code khi chat đó đang chờ,** xem lại mỗi 5 giây. Không nối sẵn vào mọi chat, vì mỗi đường nối nhận toàn bộ chữ Claude viết ra. Đổi lại: iPhone báo chậm khoảng 6 đến 11 giây.
- **Màn hình khóa chỉ hiện tên thư mục, không hiện lệnh,** vì lệnh có thể chứa thông tin riêng. Mã chat đi kèm thông báo đã mã hóa, dùng để mở đúng chat.
- **Chat mở trước khi bật dùng chung thì không nối được giữa chừng.** VS Code phải mở lại Claude qua cầu nối. Điện thoại nói rõ việc này thay vì im lặng.
