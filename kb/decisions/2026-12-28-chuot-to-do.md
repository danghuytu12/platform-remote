# Chuột to màu đỏ, và chuột đi theo màn đang xem

- **Điện thoại tự vẽ mũi tên đỏ đè lên con trỏ thật,** không đổi con trỏ của máy: người ngồi ở máy không thấy gì khác, và cỡ mũi tên giữ nguyên dù hình thu nhỏ.
  Con trỏ thật vẫn nằm trong hình, vì nhờ nó mà mỗi lần chuột đi thì máy gửi hình mới.
- **Máy báo chỗ con trỏ liên tục khi có người xem.** Chỗ con trỏ đi kèm hình. Hình không đổi mà chuột đổi chỗ thì máy chủ trả riêng chỗ mới.
- **Trên Mac việc này do `tools cursor` làm,** không phải ứng dụng chính: đổi ứng dụng chính thì macOS bắt cấp lại quyền Ghi màn hình và Trợ năng.
- **Đưa chuột sang màn khác bằng thao tác cuộn 0 dòng** (`pointAt` trong `server/app.mjs`): phần chạy trên cả ba máy đã hiểu sẵn, nên không phải cài lại phần đó.
- **Đổi màn lúc chỉ xem cũng dời chuột.** Người dùng muốn chuột luôn ở màn vừa chuyển tới. Chỉ dời, không bấm.
