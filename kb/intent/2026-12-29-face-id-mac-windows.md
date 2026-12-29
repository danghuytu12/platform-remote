---
description: "Mac và Windows có đủ những gì Ubuntu có: Face ID, trang cài chứng chỉ, vào bằng mật khẩu máy"
type: task
spec: kb/specs/2026-12-29-face-id-mac-windows.md
---

# Đưa tính năng của Ubuntu sang Mac và Windows

*Ghi lại bằng lời người đặt, 2026-12-29.*

> bổ sung các tính năng trên ubuntu cho mac và window nhé

Type: task

## What

Đối chiếu mã ở `main`, Ubuntu hơn hai máy kia ở ba chỗ:

| Tính năng | Ubuntu | Mac | Windows |
|---|---|---|---|
| Vào bằng Face ID | có | chưa | chưa |
| Trang cài chứng chỉ cho iPhone (cổng 8442) | có | chưa | có, chưa có phần Face ID |
| Vào bằng mật khẩu đăng nhập máy | có | mật khẩu riêng | mật khẩu riêng |

Các phần còn lại (tự khóa lại, tới ô mở khóa khi máy khóa, báo chat Claude, hỏi lại khi mở trang) đã dùng chung cho cả ba.

Không làm trong việc này: hộp khóa cho lệnh trên Windows, và Android.

## Why

Người dùng có cả ba loại máy và muốn vào máy nào cũng giống nhau.

## Check

`npm test`, rồi thử trên máy Mac và Windows thật.
