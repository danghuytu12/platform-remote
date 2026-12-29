---
description: "Chạy được bản mới trên Ubuntu 22.04 (GNOME 42)"
type: task
---

# Chạy được bản mới trên Ubuntu 22.04

*Ghi lại bằng lời người đặt, ngày 2026-12-29.*

> chạy local ubuntu nhé

> tôi múô chạy bản mới

Máy của người đặt là Ubuntu 22.04, GNOME 42. Bộ cài hiện từ chối GNOME dưới 46. Người đặt đã đồng ý sửa ba phần (tiện ích GNOME, bộ cài, lệnh đóng gói) trên một nhánh trong máy, chưa đẩy lên GitHub, thay vì nâng hệ điều hành.

## What

- Tiện ích GNOME nạp được trên GNOME 42. Vẫn chỉ có một mã nguồn, bản cho GNOME 42 sinh ra lúc đóng gói.
- Bộ cài nhận GNOME 42 và tự chọn đúng bản tiện ích. Từ GNOME 46 trở lên giữ nguyên như cũ. GNOME 43 đến 45 vẫn từ chối vì chưa thử.
- `npm run goi-ubuntu` chạy được cả trên Ubuntu, không chỉ trên Mac.

## Why

Không phải nâng hệ điều hành mới dùng được bản mới.

## Check

`npm run goi-ubuntu` rồi `node --test test/ubuntu.test.mjs`. Thêm một lượt chạy trọn bộ trong GNOME 42 ẩn: đăng nhập, xem hình, bấm chuột, gõ tiếng Việt.
