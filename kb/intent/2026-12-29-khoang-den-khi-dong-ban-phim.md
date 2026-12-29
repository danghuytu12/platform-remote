---
description: "Hết khoảng đen nửa dưới màn hình sau khi đóng bàn phím iPhone"
type: bug
---

# Khoảng đen ở nửa dưới màn hình

*Ghi lại bằng lời người đặt, ngày 2026-12-29.*

> Lỗi UI khoảng đen ở màn hình hãy sửa cho tôi nhé

Kèm ảnh chụp iPhone đang mở một chat Claude: bàn phím đã đóng, nhưng ô nhắn vẫn nằm giữa màn hình, bên dưới đen trống.

## Reproduce

Mở một chat, chạm ô nhắn cho bàn phím hiện lên. Đóng bàn phím, sang ứng dụng khác rồi quay về, hoặc chạm Quay lại. Khi Safari không báo
bàn phím đã đóng, hoặc báo chiều cao cũ, thì trang vẫn chừa chỗ cho bàn phím.

## Expected

Không có bàn phím thì trang cao hết màn hình. Đang gõ thì ô nhắn vẫn nằm ngay trên bàn phím.

## Test

`node --test test/keyboard.test.mjs`, rồi thử trên iPhone thật.
