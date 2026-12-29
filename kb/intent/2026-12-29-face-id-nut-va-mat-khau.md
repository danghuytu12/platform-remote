---
description: "Màn vào của Ubuntu: nút Face ID là biểu tượng, lối dự phòng là mật khẩu máy thay cho mã 8 số"
type: task
---

# Nút Face ID là biểu tượng, dự phòng bằng mật khẩu

*Ghi lại bằng lời người đặt, 2026-12-29.*

> Button vào bằng faceid thay bằng button icon nhé và không phải nhập mã 8 chứ số mà là nhập mật khẩu để vào nhé

Kèm ảnh chụp màn vào trên iPhone: nút đỏ chữ "Vào bằng Face ID", bên dưới là "Dùng mã 8 số".

Type: task

## What

- Nút Face ID ở màn vào chỉ còn biểu tượng, trình đọc màn hình vẫn đọc được tên.
- Dưới nút là "Dùng mật khẩu". Nhập đúng mật khẩu máy thì vào được, dù máy đã có Face ID.
- Việc này đổi quyết định `kb/decisions/2026-12-29-face-id-cua-ngoai.md` (trước đó mật khẩu không vào được). Xem `kb/decisions/2026-12-29-face-id-hoac-mat-khau.md`.

## Why

Hỏng Face ID thì phải ra tận máy lấy mã 8 số, bất tiện. Người dùng muốn gõ mật khẩu là vào được từ xa.

## Check

`node --test test/face.test.mjs`, và mở màn vào ở cỡ iPhone.
