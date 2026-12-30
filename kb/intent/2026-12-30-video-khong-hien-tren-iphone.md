---
description: "Mở cửa sổ toàn màn hình trên Ubuntu thì iPhone không thấy màn hình, chỉ thấy xanh lá đặc"
type: bug
---

# Ubuntu mở toàn màn hình thì điện thoại không thấy hình

*Ghi lại bằng lời người đặt — 2026-12-30.*

> đang không xem được màn hình máy tính

> thao tác web ở điện thaoij với màn hình may tính không realtime hãy sửa cho tôi nhé

Type: bug

## Reproduce

Trên Ubuntu 22.04, mở một cửa sổ toàn màn hình rồi xem màn đó từ điện thoại. Mọi khung quay được đều rỗng, điện thoại hiện màu xanh lá đặc,
cả khi xem bằng video lẫn ảnh rời. Nhật ký GNOME ghi `Failed to record screen cast frame: Unknown SPA buffer type 2`.

## Expected

Cửa sổ toàn màn hình vẫn xem và thao tác được, mượt như lúc thường.

## Test

`node --test test/ubuntu.test.mjs`, và đếm khung rỗng trên màn hình thật lúc có cửa sổ toàn màn hình.
