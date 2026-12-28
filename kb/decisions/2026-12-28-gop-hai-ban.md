# Gộp hai bản thành một

**Người dùng chọn:** mỗi máy một biểu tượng, iPhone nối thẳng tới từng máy ("làm đi", sau khi được nêu các cách). Máy này tắt thì
máy khác vẫn dùng được.

**Claude tự quyết khi làm, người dùng chưa xác nhận:**

- Lấy thư mục này làm gốc, viết lại phần hay của `platform-remote` sang đây. Bản đó viết bằng Python và chỉ chạy trên Ubuntu.
- Hiểu "máy android cũng điều khiển được" là iPhone xem và chạm được vào điện thoại Android.
- Windows chưa có hộp khóa như Mac và Ubuntu, nên trong mục Ra lệnh, lệnh nào Claude viết cũng phải được duyệt trước.
- Android tự có máy chủ nhỏ trong ứng dụng, vì điện thoại không chạy được phần máy chủ chung.
- Hình tối đa 30 hình mỗi giây (Android 20). Mạng thông thì xin sẵn hình kế tiếp, mạng chậm thì không, để hình khỏi trễ.

**Khác với bản cũ:** bản cũ bắt nhập mật khẩu Ubuntu một lần mới cho chat Claude khi máy khóa, vì ra lệnh cho Claude gần như ngồi
tại máy. Bản này không hỏi: iPhone đã ghép là dùng được. Người dùng chưa chọn giữ kiểu nào.
