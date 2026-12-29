---
description: "Điện thoại hiện đã dùng bao nhiêu lượt Claude trong 5 giờ và trong tuần"
type: task
---

# Mức dùng Claude trên điện thoại

*Ghi lại bằng lời người đặt, ngày 2026-12-30.*

> Tôi muốn hiển thị cả token claude theo 5h và tuần trên điện thoại nhé

## What

- Hiện mức đã dùng trong cửa sổ 5 giờ và trong tuần, mỗi cái kèm lúc đặt lại, cùng số với mục mức dùng của Claude Code trong VS Code.
- Có ở hai chỗ: đầu danh sách chat Claude, và ngăn thông tin máy.
- Claude chỉ cho biết phần trăm đã dùng, không cho biết số token hay giới hạn tính bằng token, nên điện thoại hiện phần trăm.
- Tài khoản không có giới hạn kiểu này (dùng khóa API) thì không hiện. Chưa hỏi được thì nói rõ, không hiện số cũ đã quá lúc đặt lại.
- Việc xem không tốn lượt Claude, và máy chủ không đọc khóa đăng nhập Claude.

## Why

Người đặt giao việc cho Claude từ iPhone. Biết còn bao nhiêu thì biết có nên giao tiếp hay chờ tới lúc đặt lại.

## Check

- So số trên trang với số Claude Code trả về cùng lúc trên máy Ubuntu thật.
- Chụp hai chỗ hiện ở cả năm giao diện, cỡ iPhone dọc và ngang: chữ đọc rõ, không đẩy lệch danh sách chat.
- `node --test test/usage.test.mjs`, rồi `npm test`.
