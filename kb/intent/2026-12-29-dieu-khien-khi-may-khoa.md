---
description: "Bấm Điều khiển, Gõ chữ, Đổi màn lúc máy khóa thì hiện ô Mở khóa, rời điện thoại thì máy tự khóa lại"
type: task
---

# Điều khiển được khi máy đang khóa

*Ghi lại bằng lời người đặt, ngày 2026-12-29.*

> tôi muốn không cần mở máy vẫn chạy được các lệnh ở dưới tab trên điện thoại nhé

Được hỏi tab nào phải chạy khi máy khóa, và được báo là Ubuntu chặn, cách lách từng thử đã làm GNOME sập, người dùng vẫn chọn cả
**Điều khiển, Gõ chữ, Đổi màn**. Ra lệnh và Claude nằm ở intent `2026-12-29-face-id-cua-ngoai`.

Xem mã GNOME 42 (chưa chạy thử): lúc khóa nó chặn xem từ xa, ẩn mọi cửa sổ và giữ bàn phím cho màn hình khóa. Muốn vượt qua phải can thiệp
vào chính màn hình khóa, dễ sập và làm yếu khóa máy. Người dùng duyệt cách thay thế: **"duyệt nhé"** cho đề xuất dưới đây.

## What

- Máy đang khóa mà bấm Điều khiển, Gõ chữ hoặc Đổi màn thì hiện ngay ô Mở khóa và bàn phím, thay vì không có gì xảy ra.
- Máy được mở khóa từ điện thoại thì tự khóa lại khi không còn điện thoại nào xem quá 2 phút.
- Ra lệnh đang làm dở thì chờ xong mới khóa. Máy mở khóa tại bàn thì không tự khóa.
- Không làm: xem hay điều khiển màn hình trong lúc máy vẫn khóa.

## Why

Bấm vào ba tab này lúc máy khóa thì không thấy gì. Mở khóa từ xa rồi quên khóa lại thì ai ngồi vào bàn cũng dùng được máy.

## Check

`node --test test/server.test.mjs`, rồi thử trong trình duyệt cỡ iPhone với máy giả đang khóa.
