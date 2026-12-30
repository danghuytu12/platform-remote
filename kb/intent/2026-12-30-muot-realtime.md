---
description: "Xem và điều khiển màn hình từ iPhone mượt và tức thì nhất có thể"
type: task
spec: kb/specs/2026-12-30-muot-realtime.md
---

# Thao tác màn hình mượt, tức thì

*Ghi lại bằng lời người đặt — 2026-12-30.*

> Tôi muốn giao diện thao tác màn hình phải mượt realtime nhất có thể

Type: task

## What

Hình trên iPhone chạy liền như xem video, chạm và kéo thấy phản hồi ngay, cả khi ở ngoài mạng nhà.

- Ubuntu gửi hình dạng video nén thay cho từng ảnh rời. iPhone hoặc máy nào chưa làm được thì vẫn dùng ảnh rời như cũ.
- Mọi máy: thao tác gửi đi không phải chờ gói trước về, mũi tên chuột chạy ngay theo ngón tay.

## Why

Đo ngày 2026-12-30 trên máy Ubuntu, cảnh cuộn chữ 1920x1080 ở 30 hình/giây: ảnh rời tốn 31 Mbit/s (127 KB mỗi hình), video VP8 tốn 3,5 đến
12 Mbit/s. Màn hình đứng yên thì 145 KB so với khoảng 1 KB mỗi hình. Mạng ngoài nhà không chở nổi 31 Mbit/s nên hình giật và trễ dồn.
Thao tác thì mỗi lúc chỉ một gói được đi, nên mạng trễ 100 ms là chỉ còn 10 lần cập nhật mỗi giây khi kéo.

## Check

Đo trước và sau bằng cùng một cảnh, qua mạng giả có độ trễ và giới hạn băng thông: số hình mỗi giây, thời gian từ lúc chạm tới lúc hình
đổi. `npm test` không trượt thêm bài nào so với nhánh chính.
