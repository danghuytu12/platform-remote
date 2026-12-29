---
description: "Ubuntu có đủ và chạy được các tính năng của Mac"
type: task
---

# Ubuntu có đủ tính năng như Mac

*Ghi lại bằng lời người đặt, ngày 2026-12-29.*

> các tính năng của mac đã được làm ở ubuntu chưa, nếu chưa thì làm nhé

## What

- Thử từng tính năng của Mac trên bản Ubuntu, trong GNOME 42 ẩn. Món nào không chạy thì sửa.
- Mở khóa từ iPhone: Ubuntu kiểm mật khẩu rồi mở khóa thẳng, không gõ vào màn hình khóa nữa.

## Why

Mã đã có đủ nhưng phần lớn chưa từng chạy trên Ubuntu 22.04.

## Check

`node --test test/ubuntu.test.mjs`, và một lượt chạy mọi tính năng trong GNOME 42 ẩn.
