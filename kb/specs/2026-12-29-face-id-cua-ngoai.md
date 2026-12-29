---
description: "Face ID là cửa ngoài của trang trên Ubuntu; qua rồi thì Ra lệnh và Claude chạy được khi máy khóa"
---

# Face ID là cửa ngoài

Intent: kb/intent/2026-12-29-face-id-cua-ngoai.md

(Đã đổi: mật khẩu máy cũng vào được trang, thay cho mã 8 số. Mục tiêu 1, tiêu chí 1, 2, 7, 10 và rủi ro 1, 3 không còn đúng. Xem `kb/decisions/2026-12-29-face-id-hoac-mat-khau.md`.)

## Mục tiêu

1. Khi máy Ubuntu đã có Face ID của ít nhất một điện thoại, ai muốn vào trang cũng phải quét Face ID. Chỉ biết mật khẩu máy thì không vào được.
2. Qua Face ID rồi thì Ra lệnh và Claude dùng được ngay, dù máy đang khóa, không phải nhập mật khẩu máy.
3. Mật khẩu máy chỉ được hỏi ở ô Mở khóa, nằm bên trong.

## Ràng buộc

- Máy chủ là nơi chặn, không phải trang web. Gọi thẳng vào máy chủ mà chưa qua Face ID cũng bị từ chối.
- Tính theo cả máy, không theo từng điện thoại. Tính theo từng điện thoại thì người lạ mở trình duyệt mới, gõ mật khẩu là vào được.
- Điện thoại chưa ai bật Face ID thì vào như hiện nay, vì lần đầu phải vào được rồi mới bật được Face ID.
- Luôn còn một đường vào không cần Face ID: mã 8 số lấy tại máy. Muốn lấy mã phải ngồi ở máy đã mở khóa.
- Không lưu mật khẩu máy. Không mở khóa màn hình bằng Face ID.
- Mac, Windows, Android giữ nguyên.

## Tiêu chí chấp nhận

1. Khi máy đã có Face ID mà mở trang, thì chỉ thấy nút Face ID và lối vào bằng mã 8 số, không có ô mật khẩu.
2. Khi máy đã có Face ID mà gửi đúng mật khẩu máy, thì vẫn bị từ chối, và lời báo nói phải dùng Face ID.
3. Khi quét Face ID đúng, thì vào thẳng trang, không hỏi thêm mật khẩu.
4. Khi máy đang khóa mà đã qua Face ID, thì gửi việc ở Ra lệnh và nhắn ở Claude đều chạy và trả kết quả. Việc nào cần màn hình thì báo rõ là máy đang khóa.
5. Khi máy đang khóa mà đã qua Face ID, thì ô Mở khóa hiện trên khung hình và nhận mật khẩu máy như hiện nay.
6. Khi máy vừa khóa, mở lại trang, hoặc rời trang quá 5 phút, thì phải quét Face ID lại. Không tắt được việc hỏi lại này khi máy đã có Face ID.
7. Khi mở trang ở địa chỉ số lúc máy đã có Face ID, thì trang chỉ sang địa chỉ dạng tên. Ở địa chỉ số chỉ vào được bằng mã 8 số.
8. Khi nhập đúng mã 8 số lấy tại máy, thì vào được dù chưa có Face ID, rồi bật Face ID cho điện thoại đó được.
9. Khi tắt hoặc gỡ Face ID cuối cùng của máy, thì trang trở lại vào bằng mật khẩu máy.
10. Khi sắp bật Face ID lần đầu, thì trang nói trước rằng từ đó mật khẩu không vào được nữa và phải lấy mã 8 số nếu hỏng Face ID.

## Rủi ro cần test phủ

1. Gửi mật khẩu đúng bằng lệnh mạng, không qua trang, khi máy đã có Face ID.
2. Điện thoại đã vào từ trước bằng mật khẩu, hoặc đã tắt hỏi lại, sau đó máy khác bật Face ID.
3. Tailscale tắt hoặc máy đổi tên: không được tự mở lại đường mật khẩu.
4. File lưu Face ID hỏng hoặc trống: không được làm sập máy chủ.
5. Câu trả lời Face ID cũ gửi lại lần hai, hoặc của trang khác.
6. Tắt Face ID cuối cùng trong lúc trang khác đang mở.
7. Máy khóa giữa lúc việc ở Ra lệnh hoặc chat Claude đang chạy: việc chạy tiếp, quét Face ID xong thấy lại kết quả.
8. Mac và Windows, nơi không có Face ID: vẫn vào bằng mật khẩu như cũ.

## Cần làm rõ

1. Mất iPhone mà máy đang ở xa thì không vào được cho tới khi có người ngồi ở máy lấy mã 8 số. Đề xuất: chấp nhận, vì mở thêm đường bằng mật khẩu là bỏ luôn cửa ngoài. Khóa Face ID được iCloud đồng bộ, nên iPhone mới cùng tài khoản vẫn vào được.
