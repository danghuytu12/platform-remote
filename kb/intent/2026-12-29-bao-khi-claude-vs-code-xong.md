---
description: "iPhone báo khi Claude ở VS Code làm xong, kể cả khi chưa mở chat đó trên điện thoại"
type: task
---

# iPhone báo khi Claude ở VS Code làm xong

*Ghi lại bằng lời người đặt, ngày 2026-12-29.*

> Tôi cần nói những tính năng gì nữa không

Được đề xuất bốn việc, người đặt chọn việc thứ nhất:

> 1

Việc thứ nhất là: "Báo khi Claude ở VS Code làm xong. Còn lúc Claude làm xong, iPhone chỉ báo nếu điện thoại đã nối vào chat đó."

## What

- Claude ở VS Code làm xong một lượt mà không ai ở máy, cũng không ai mở trang trên điện thoại, thì iPhone báo. Bấm vào thì tới thẳng chat đó.
- Đúng cả với chat chưa mở trên điện thoại lần nào, và chat chưa bật dùng chung.
- Có người đang dùng chuột, bàn phím của máy sau khi Claude xong thì không báo.
- Mỗi lần xong chỉ báo một lần. Claude chạy tiếp ngay thì không báo.

## Why

Người đặt giao việc ở máy rồi rời đi, cần biết lúc nào Claude xong.

## Check

`node --test test/chat.test.mjs test/server.test.mjs`, rồi giao một việc cho Claude trong VS Code, rời máy và chờ iPhone báo.
