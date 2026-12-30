---
description: "Ubuntu gửi video VP8 thay cho ảnh rời, thao tác gửi song song, mũi tên chuột chạy ngay theo tay"
---

# Thao tác màn hình mượt, tức thì

Intent: kb/intent/2026-12-30-muot-realtime.md

## Mục tiêu

1. Xem máy Ubuntu từ iPhone thấy hình chạy liền, trong mạng nhà lẫn ngoài mạng nhà.
2. Chạm, kéo, cuộn, dùng bàn di thấy phản hồi ngay, không dồn lại rồi chạy bù.
3. Mạng yếu thì hình giảm số khung hoặc mờ đi một chút, nhưng không trễ thêm.

## Ràng buộc

- Không cài thêm phần mềm: bộ nén VP8 nằm trong gói `gstreamer1.0-plugins-good` mà bộ cài Ubuntu đã bắt buộc.
- Vẫn dùng yêu cầu web thường, không dùng WebSocket (`kb/decisions/2026-12-28-giam-do-tre.md`). Hình đi trong một câu trả lời dài, không ngắt.
- Mac, Windows, Android và iPhone không giải mã được video thì tự dùng ảnh rời như hiện nay, không phải cài lại.
- Video đi qua đúng các lớp kiểm như ảnh hiện nay: đã đăng nhập, trang chưa bị khóa, máy chưa khóa. Bị khóa giữa chừng thì luồng đóng ngay.
- Claude xem màn hình vẫn nhận ảnh rời như cũ.
- Không ai xem thì không nén.

## Tiêu chí chấp nhận

1. Khi cuộn một trang chữ trên máy Ubuntu, mạng trễ 20 ms, thì điện thoại vẽ ít nhất 45 hình mỗi giây.
2. Khi chạm vào màn hình, mạng trễ 20 ms, thì từ lúc chạm tới lúc hình trên điện thoại đổi ở mức giữa không quá 100 ms.
3. Khi mạng chỉ 5 Mbit/s và trễ 100 ms mà cuộn liên tục 20 giây, thì điện thoại vẽ ít nhất 15 hình mỗi giây, và hình không trễ dần theo thời gian.
4. Khi màn hình đứng yên, thì trong 1 giây chữ rõ như ảnh hiện nay, rồi gần như không tốn mạng.
5. Khi kéo ngón trên bàn di, thì mũi tên chuột chạy ngay trong khung hình kế tiếp, rồi khớp về đúng chỗ máy báo.
6. Khi mạng trễ 100 ms mà kéo liên tục, thì máy nhận ít nhất 30 lần cập nhật mỗi giây, đúng thứ tự.
7. Khi đổi màn hình, xoay điện thoại, sang ứng dụng khác rồi quay lại, thì hình hiện lại, không phải tải lại trang.
8. Khi điện thoại không giải mã được video, hoặc video lỗi giữa chừng, thì trang tự về ảnh rời và vẫn xem được.
9. Khi máy khóa, hoặc điện thoại bị gỡ, lúc đang xem, thì không còn hình nào được gửi thêm.

## Rủi ro cần test phủ

1. Gói thao tác tới lộn thứ tự hoặc mất một gói: không được bấm sai chỗ, không được kẹt chuột đang giữ.
2. Mất mạng giữa lúc kéo thả: máy phải tự nhả chuột như hiện nay.
3. Hai điện thoại cùng xem một màn, một mạng nhanh một mạng chậm: máy chậm không kéo máy nhanh.
4. Gọi thẳng đường video khi chưa đăng nhập, khi trang đang bị hỏi lại mật khẩu, khi máy khóa.
5. Hình cuối cùng trước khi màn hình đứng yên bị bỏ: điện thoại giữ mãi hình cũ.
6. Chuyển qua lại giữa video và ảnh rời, đổi mức Độ nét lúc đang xem.
7. Bản giao diện mới gặp máy chủ cũ (Android, Mac chưa cập nhật): vẫn xem và bấm được.

## Đã rõ

1. Mac và Windows chưa làm video. Người dùng chọn ngày 2026-12-30: "Video cho Ubuntu trước". Hai máy đó vẫn được phần gửi thao tác và mũi tên chạy ngay.

## Còn phải thử

1. iPhone thật giải mã VP8 có mượt không thì chưa thử được từ đây. Mã nguồn WebKit có nhận VP8. Không được thì trang tự về ảnh rời.
2. Tiêu chí 1, 2 và 6 sát mức, có lúc hụt khi máy bận (45 đến 50 hình mỗi giây, chạm 97 đến 104 ms, kéo 22 đến 32 lần mỗi giây). Số đo ở `kb/decisions/2026-12-30-video-cho-ubuntu.md`.
