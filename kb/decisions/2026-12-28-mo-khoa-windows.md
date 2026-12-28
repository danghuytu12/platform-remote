# Mở khóa Windows bằng một dịch vụ riêng

**Người dùng chọn:** Windows phải có đủ chức năng giao diện như Mac, gồm cả mở khóa.

**Claude tự quyết khi làm, người dùng chưa xác nhận:**

- Ứng dụng thường không gõ được vào màn hình khóa, nên cần một dịch vụ chạy bằng quyền hệ thống. Đây là phần có quyền cao nhất trong
  cả bộ, nên tách thành một file, chỉ làm một việc, và bộ cài hỏi trước khi bật.
- Dịch vụ nằm trong Program Files, dựng từ mã đã kiểm SHA-256. Để ở thư mục người dùng thì chương trình khác có thể tráo file để chiếm máy.
- Chỉ nhận yêu cầu từ đúng tài khoản đã cài, không nhận qua mạng, và nghỉ 1,5 giây sau mỗi lần. Mật khẩu không ghi ra file, nhật ký hay dòng lệnh.
- Chỉ gõ khi phiên đang khóa và màn nhận phím là màn đăng nhập của Windows (Winlogon). Kiểm lại trước từng chữ.
