---
description: "Vào từ iPhone bằng chính mật khẩu đăng nhập máy Ubuntu"
type: task
---

# Vào bằng mật khẩu máy, không đặt mật khẩu riêng

*Ghi lại bằng lời người đặt, ngày 2026-12-29.*

> tôi chỉ cần nhập pass ở máy tôi thôi, không còn set mật khẩu gì nữa, hãy sửa cho tôi nhé

Hiểu là: trên iPhone nhập mật khẩu đăng nhập Ubuntu là vào được. Chỉ áp dụng cho Ubuntu, Mac và Windows giữ nguyên.

## What

- Ubuntu tự kiểm mật khẩu. Ứng dụng không lưu mật khẩu, không còn bước đặt hay đổi mật khẩu riêng.
- Vẫn chặn dò: sai 5 lần thì chờ 1 phút, rồi lâu dần.
- Mã 8 số vẫn dùng được.

## Why

Bớt một mật khẩu phải nhớ.

## Check

`node --test test/ubuntu.test.mjs test/server.test.mjs`, rồi vào từ iPhone bằng mật khẩu máy.
