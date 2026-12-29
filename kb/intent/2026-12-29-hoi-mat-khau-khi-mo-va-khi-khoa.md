---
description: "Mở trang hoặc máy vừa khóa thì phải nhập mật khẩu mới dùng được"
type: task
---

# Hỏi mật khẩu khi mở trang và khi máy khóa

*Ghi lại bằng lời người đặt, ngày 2026-12-29.*

> tôi muốn cài đặt mật khẩu để vào trang mở khóa với ra lệnh các thông tin nhé, để bảo mật chứ không phải không cần bật màn hình vẫn làm được 1 số công việc mà chỉ cần biết link của tôi

Được hỏi nên hỏi mật khẩu khi nào, người dùng chọn: **"Mỗi lần mở, và khi máy khóa"**.

## What

- Mở trang, hoặc rời trang quá 5 phút: phải nhập mật khẩu vào máy trước khi thấy hay làm được gì.
- Máy vừa khóa: điện thoại đang vào cũng phải nhập lại mới mở khóa, ra lệnh, chat Claude, lấy file được. Nhập xong thì dùng tiếp như trước dù máy vẫn khóa.
- Bật sẵn cho mọi điện thoại, kể cả chiếc đã đăng nhập từ trước. Vẫn tắt được ở Ra lệnh.
- Máy chủ là nơi chặn, không phải trang web.
- Máy chưa đặt mật khẩu (Mac, Windows chỉ dùng mã 8 số) thì không hỏi, để khỏi tự nhốt mình ở ngoài.
- Không làm: Android (máy chủ riêng) và bản Python cũ ở thư mục gốc.

## Why

Điện thoại đã đăng nhập được nhớ rất lâu, nên ai cầm nó mở link ra là ra lệnh được cho máy, kể cả lúc máy đang khóa.

## Check

`node --test test/server.test.mjs`, rồi mở trang ở cỡ iPhone: tải lại trang và khóa máy đều phải hiện ô mật khẩu.
