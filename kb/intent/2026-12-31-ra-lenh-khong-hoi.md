---
description: "Ra lệnh từ điện thoại thì máy làm luôn tới khi xong, không hỏi đồng ý ở bước nào"
type: task
---

# Ra lệnh thì làm luôn, không hỏi lại

*Ghi lại bằng lời người đặt — 2026-12-31.*

> phần ra lệnh ở chat thì không cần phải hỏi xác thực, tất cả chỉ cần gửi và làm luôn đến khi xong

Type: task

## What

Mục Ra lệnh bỏ hẳn bước **Đồng ý / Thôi**: gửi là máy làm tới khi xong, kể cả xóa, gửi tin, cài phần mềm và lệnh gõ sau dấu `$`.
Áp dụng cho Mac, Ubuntu, Windows. Nút **Dừng** vẫn còn.

## Why

Đang phải ngồi canh điện thoại để bấm Đồng ý, không bấm thì việc bị bỏ dở.

## Check

`node --test test/commands.test.mjs test/ubuntu.test.mjs test/windows.test.mjs test/extras.test.mjs`
