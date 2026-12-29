---
description: "Vào trang bằng Face ID, không phải nhập mật khẩu mỗi lần"
type: task
---

# Vào bằng Face ID

*Ghi lại bằng lời người đặt, ngày 2026-12-29.*

> tôi muốn login vào thêm faceid nữa nhé

Được hỏi chọn cách nào, người dùng chọn: **"Face ID thật, chứng chỉ riêng"**. Nghĩa là đổi sang địa chỉ dạng tên của Tailscale,
iPhone cài thêm một chứng chỉ và thêm lại biểu tượng một lần.

## What

- Trang hỏi mật khẩu thì có thêm nút Face ID, và tự hỏi Face ID khi trình duyệt cho phép. Mật khẩu và mã 8 số vẫn dùng được.
- Bật và tắt ở Ra lệnh, sau khi đã vào bằng mật khẩu.
- Địa chỉ cũ vẫn vào được như trước, chỉ không có Face ID.
- Gỡ một điện thoại, hoặc gỡ mọi điện thoại, thì Face ID của nó cũng hết dùng được.
- Không làm: Mac, Windows, Android. Mở khóa màn hình Ubuntu vẫn cần mật khẩu máy.

## Why

Từ khi mở trang nào cũng phải nhập mật khẩu, gõ mỗi lần thì chậm.

## Check

`node --test test/face.test.mjs test/server.test.mjs`, rồi thử trong trình duyệt có Face ID giả, và trên iPhone thật.
