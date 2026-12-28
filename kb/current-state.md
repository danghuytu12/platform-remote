# Hiện trạng

Xem và điều khiển máy Mac, Ubuntu, Windows và điện thoại Android từ iPhone. Cách cài và cách dùng: `HUONG-DAN.md`.

## Cách chạy

- Mỗi máy là một biểu tượng riêng trên iPhone, iPhone nối thẳng tới máy đó (cổng 8443, qua Wi-Fi hoặc Tailscale).
- `server/` và `public/` dùng chung cho Mac, Ubuntu, Windows. `mac/`, `ubuntu/`, `windows/` là phần chạy riêng từng máy.
- Android có máy chủ riêng viết bằng Java (`android/core`), chỉ dùng chung giao diện `public/`.
- Sửa `public/` hay `server/` thì phải gói lại mọi máy: `npm run goi-ubuntu`, `goi-windows`, `goi-android`, và cập nhật bản Mac.

## Đã có

- Mac, Ubuntu, Windows: xem, chạm, gõ, bàn di, ra lệnh bằng lời, gửi file, chat Claude Code.
- Mac, Ubuntu: nghe tiếng máy, dùng chung một chat với VS Code (`server/bridge.mjs`, `server/cau-noi`).
- Android: xem, chạm, gõ chữ, phím Quay lại, Màn chính, Gần đây.
- Bốn bộ cài đều gói được. `npm test` đạt hết trên Node 22 và 24.

## Chưa thử trên máy thật

- iPhone thật với giao diện mới; bàn di và nghe tiếng trên Mac; bản mới trên Ubuntu.
- Toàn bộ phần Windows và Android: viết mới, chưa chạy trên máy thật lần nào.
- Dùng chung chat với VS Code thật: mới thử bằng Claude thật và một chương trình đóng vai VS Code.

## Đang chờ người dùng

- Bản Mac đang cài vẫn là bản cũ. Cài bản mới bằng `npm run cai-dat` khi ngồi tại máy, vì macOS sẽ hỏi lại hai quyền.
- Máy Ubuntu có thể vẫn dùng bản cũ (platform-remote). Cách chuyển ở mục "Thêm máy Ubuntu" trong `HUONG-DAN.md`.
- Mã đã đẩy lên GitHub `danghuytu12/platform-remote`, nhánh `gop-bon-may`. Nhánh `main` vẫn là bản Ubuntu cũ, chưa gộp vào. Repo đang công khai.
- Lịch sử lưu ngầm của thư mục này không đẩy lên. Địa chỉ Tailscale trong hướng dẫn được che ở bản trên GitHub.

## Chưa có

- Windows: nghe tiếng, bật tắt Wi-Fi, dùng chung chat với VS Code, hộp khóa cho lệnh (nên lệnh nào cũng hỏi trước).
- Android: bàn di, nghe tiếng, ra lệnh, chat Claude, gửi file.
- Từ bản cũ chưa mang sang: giữ Ctrl/Shift/Alt khi bấm chuột, đưa cửa sổ sang màn kia, tự giảm độ nét khi mạng yếu.

## Cần nhớ

- Khóa ký Android ở `~/Library/Application Support/DieuKhienMac/android`, không nằm trong thư mục này. Mất thì phải gỡ ứng dụng ra cài lại.
- Máy đang khóa thì chat Claude từ iPhone vẫn dùng được, không hỏi mật khẩu máy. Xem `kb/decisions/2026-12-28-gop-hai-ban.md`.
- Ubuntu: nút Tắt màn hình (`ubuntu/tools.py`) dùng `PowerSaveMode`. Sổ bản cũ ghi cách này từng làm GNOME sập trên màn hình ẩn để thử.
