---
description: "Face ID, trang cài chứng chỉ và mật khẩu máy cho Mac và Windows, giống Ubuntu"
---

# Face ID và mật khẩu máy trên Mac, Windows

Intent: kb/intent/2026-12-29-face-id-mac-windows.md

## Mục tiêu

1. Mac và Windows vào được bằng Face ID như Ubuntu: nút biểu tượng, bên dưới là "Dùng mật khẩu".
2. Trên Mac, iPhone lấy được chứng chỉ từ một trang web, không phải gửi file bằng AirDrop.
3. Mac vào bằng mật khẩu đăng nhập máy. Windows giữ mật khẩu riêng.

## Ràng buộc

- iPhone đang vào bằng địa chỉ và chứng chỉ cũ vẫn vào được như trước, không phải ghép lại.
- Chứng chỉ Face ID chỉ dùng được cho đúng tên Tailscale của máy đó.
- Trang cài chứng chỉ chỉ mở ở địa chỉ Tailscale.
- Trên Mac, cập nhật không làm mất quyền Ghi màn hình và Trợ năng.
- Không lưu mật khẩu máy, không để nó trong dòng lệnh hay nhật ký.
- Máy chưa bật Tailscale thì mọi thứ như hiện nay.

## Tiêu chí chấp nhận

1. Khi mở trang cài chứng chỉ của Mac hoặc Windows trên iPhone, thì trang chỉ cách cài chứng chỉ Face ID và dẫn sang địa chỉ dạng tên.
2. Khi vào ở địa chỉ dạng tên, thì mục Gửi qua lại ở Ra lệnh có công tắc Vào bằng Face ID, bật được và lần sau quét là vào.
3. Khi vào ở địa chỉ số hoặc `.local`, thì mọi thứ chạy như trước, và có lối sang cách bật Face ID.
4. Khi Tailscale cài ở chỗ quen thuộc của Mac hoặc Windows mà không nằm trong đường dẫn lệnh, thì máy vẫn đọc được tên.
5. Khi máy chưa có mật khẩu mà Face ID hỏng, thì lối còn lại là mã 8 số, không phải ô mật khẩu không bao giờ đúng.
6. Khi gỡ mọi điện thoại tại máy, thì Face ID cũng bị gỡ hết.
7. Khi vào Mac bằng mật khẩu máy, thì mật khẩu đúng vào được, sai 5 lần phải chờ, và không kiểm được thì coi như sai.

## Rủi ro cần test phủ

1. Chứng chỉ do Windows tự viết: iPhone nhận ở đúng tên Tailscale, từ chối ở tên khác. Hiện phần tự viết chỉ cho phép `.local`.
2. Lệnh Tailscale vắng mặt, treo, hoặc trả chữ hỏng: máy chủ vẫn chạy.
3. Máy Mac hoặc Windows cập nhật từ bản cũ, có điện thoại và mật khẩu sẵn.
4. Máy không có mật khẩu.
5. Mật khẩu máy có dấu, khoảng trắng, trống, hoặc rất dài.

## Cần làm rõ

1. Mật khẩu để vào trang. Đã chốt: Mac dùng mật khẩu máy như Ubuntu; Windows giữ mật khẩu riêng, vì nhiều máy Windows đăng nhập bằng mã PIN hoặc không có mật khẩu, ứng dụng không kiểm được mã PIN và chủ máy sẽ không vào được.
2. Máy làm việc này là Ubuntu nên phần riêng của Mac và Windows chưa chạy thử được. Đã chốt: làm xong thì chủ máy cập nhật và thử trên máy thật rồi mới gộp.
