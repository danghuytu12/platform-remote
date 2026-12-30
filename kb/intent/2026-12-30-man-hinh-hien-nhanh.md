---
description: "Mở lại trang trên điện thoại thì hơn 10 giây mới thấy màn hình máy tính"
type: bug
---

# Màn hình máy tính hiện rất lâu trên điện thoại

*Ghi lại bằng lời người đặt — 2026-12-30.*

> hiển thị màn hình ở máy tính rất lâu trên điện thoại hãy fix nhé

Type: bug

## Reproduce

Đang xem thì tắt màn hình điện thoại hoặc đổi mạng, để các kết nối cũ chết mà không bên nào biết, rồi mở lại trang.
Dựng lại trong Chrome cỡ iPhone với một đường ống làm chết các kết nối: 13 giây mới có hình.

## Expected

Mở lại trang thì một đến hai giây là có hình, kể cả khi mọi kết nối cũ đã chết.

## Test

`node --test test/live.test.mjs`, và đo lại cảnh trên trong Chrome trước và sau khi sửa.
