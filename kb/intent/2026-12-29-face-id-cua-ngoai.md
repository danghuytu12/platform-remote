---
description: "Face ID là cửa ngoài, vào rồi thì Ra lệnh và Claude chạy được dù máy đang khóa"
type: task
spec: kb/specs/2026-12-29-face-id-cua-ngoai.md
---

# Face ID là cửa ngoài

*Ghi lại bằng lời người đặt, ngày 2026-12-29.*

> tôi muốn không cần mở máy vẫn chạy được các lệnh ở dưới tab trên điện thoại nhé và tôi cần thêm bước login ở ngoài nữa dùng faceid
> của máy thì mới vào được màn đăng nhập mở khóa máy

Được hỏi Face ID đứng ở đâu, người dùng chọn: **"Face ID là cửa ngoài"**. Nghĩa là mở trang phải quét Face ID, qua rồi thì dùng được
ngay Ra lệnh và Claude dù máy đang khóa, mật khẩu máy chỉ hỏi ở ô Mở khóa.

Được hỏi tab nào phải chạy khi máy khóa, người dùng chọn cả: Ra lệnh, Claude, Điều khiển, Gõ chữ, Đổi màn. Ba tab sau cần hình của
máy và khó hơn hẳn, nên tách sang intent `2026-12-29-dieu-khien-khi-may-khoa`.

## What

- Điện thoại đã bật Face ID thì mở trang phải quét Face ID, không vào bằng mật khẩu được nữa.
- Qua Face ID rồi thì tab Ra lệnh và Claude chạy được khi máy đang khóa, không phải nhập mật khẩu máy.
- Ô Mở khóa và mật khẩu máy chỉ hiện ở trong, sau khi đã qua Face ID.
- Vẫn có đường vào khi Face ID hỏng hoặc mất điện thoại.
- Không làm: Mac, Windows, Android. Mở khóa màn hình bằng Face ID.

## Why

Hiện giờ Face ID chỉ thay cho mật khẩu, ai biết mật khẩu máy vẫn vào được mà không cần Face ID.

## Check

`node --test test/face.test.mjs test/server.test.mjs test/commands.test.mjs`, rồi thử trong trình duyệt có Face ID giả, và trên iPhone thật.
