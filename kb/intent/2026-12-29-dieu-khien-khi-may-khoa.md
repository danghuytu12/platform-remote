---
description: "Điều khiển, Gõ chữ, Đổi màn chạy được từ điện thoại khi máy Ubuntu đang khóa"
type: task
---

# Điều khiển được khi máy đang khóa

*Ghi lại bằng lời người đặt, ngày 2026-12-29.*

> tôi muốn không cần mở máy vẫn chạy được các lệnh ở dưới tab trên điện thoại nhé

Được hỏi tab nào phải chạy khi máy khóa, và được báo là Ubuntu chặn, cách lách từng thử đã làm GNOME sập, người dùng vẫn chọn cả
**Điều khiển, Gõ chữ, Đổi màn**. Ra lệnh và Claude nằm ở intent `2026-12-29-face-id-cua-ngoai`.

## What

- Tìm xem có cách nào cho điện thoại thấy và điều khiển màn hình khi máy đang khóa, mà không làm GNOME sập.
- Người đứng ở bàn không được thấy hay dùng máy khi chưa nhập mật khẩu.
- Có cách an toàn thì mới viết spec để người dùng duyệt. Không có thì báo rõ vì sao.
- Không làm: thử lần đầu trên màn hình thật của người dùng.

## Why

Khi ở xa mà máy đã khóa, người dùng vẫn muốn làm việc trên màn hình máy từ điện thoại.

## Check

Thử trong GNOME 42 ẩn: khóa máy, điện thoại vẫn nhận được hình và bấm được, GNOME không sập, màn hình ở bàn vẫn đòi mật khẩu.
