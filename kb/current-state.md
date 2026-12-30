# Hiện trạng

Xem và điều khiển máy Mac, Ubuntu, Windows và điện thoại Android từ iPhone. Cách cài và cách dùng: `HUONG-DAN.md`.

## Cách chạy

- Mỗi máy là một biểu tượng riêng trên iPhone, iPhone nối thẳng tới máy đó (cổng 8443, qua Wi-Fi hoặc Tailscale).
- `server/` và `public/` dùng chung cho Mac, Ubuntu, Windows. `mac/`, `ubuntu/`, `windows/` là phần chạy riêng từng máy.
- Android có máy chủ riêng viết bằng Java (`android/core`), chỉ dùng chung giao diện `public/`.
- Sửa `public/` hay `server/` thì phải gói lại mọi máy: `npm run goi-ubuntu`, `goi-windows`, `goi-android`, và cập nhật bản Mac.

## Mã nằm ở đâu

- Đây là bản công khai, có bản gộp cho mọi loại máy và cả bản Ubuntu cũ viết bằng Python (các file `.py` ở thư mục gốc).
- Mã được sửa ở một repo riêng rồi chép sang đây, không tự cập nhật. Địa chỉ Tailscale trong hướng dẫn đã che.

## Đã có

- Mac, Ubuntu, Windows làm được như nhau: xem, chạm, gõ, bàn di, nghe tiếng, ra lệnh bằng lời, gửi file, chat Claude Code.
- Cũng cho cả ba: giữ Ctrl/Shift/Alt khi bấm, chuyển cửa sổ sang màn kia, tự giảm độ nét khi mạng yếu, duyệt thư mục, đổi mật khẩu.
- Đang phóng to mà di hình thì có bản đồ nhỏ ở góc trên trái (cả bốn loại máy, vẽ trong `public/app.js`).
- Hình chiếm phần lớn iPhone. Bàn di, Ra lệnh, thông tin nằm trong ngăn kéo nhỏ, cỡ do `--tray` (mã ở mục Ngăn kéo trong `public/app.js`).
- Chuột của máy vẽ thành mũi tên to, đỏ trên điện thoại. Đổi màn thì chuột sang theo (Mac, Ubuntu, Windows). Vì sao làm vậy: `kb/decisions/2026-12-28-chuot-to-do.md`.
- Mở trang ra là chạm được ngay vào hình như điện thoại cảm ứng (cả bốn loại máy). Tắt Điều khiển thì chỉ xem, và nhớ là tắt. Vì sao: `kb/decisions/2026-12-28-cham-nhu-dien-thoai.md`.
- Mở trang thì ngăn kéo cất sẵn, bàn di chỉ hiện khi bấm nút. Đang xem thì iPhone không tự tắt màn hình, 15 phút không chạm thì thôi giữ.
- Mở trang, rời trang quá 5 phút hoặc máy vừa khóa thì phải nhập lại mật khẩu (bật sẵn, cả ba máy). Xem `kb/decisions/2026-12-29-hoi-mat-khau-moi-lan-mo.md`.
- Danh sách điện thoại đã đăng nhập, gỡ được từng chiếc (cả ba máy).
- Ubuntu: vào bằng Face ID ở địa chỉ tên Tailscale (`server/face.mjs`). Đã bật thì mở trang nào cũng phải quét Face ID hoặc nhập mật khẩu máy. Xem `kb/decisions/2026-12-29-face-id-hoac-mat-khau.md`.
- Ubuntu gửi hình dạng video VP8 (`server/video.mjs`, `Video` trong `ubuntu/agent.py`, `public/live.js`). Xem `kb/decisions/2026-12-30-video-cho-ubuntu.md`.
- Mac, Windows, Android, và iPhone không giải mã được video thì dùng ảnh rời (`/api/frame`).
- Mở lại trang hay đổi mạng thì bỏ hết kết nối đã chết rồi mới xin hình. Xem `kb/decisions/2026-12-30-bo-ket-noi-chet.md`.
- Mac, Ubuntu, Windows: thao tác gửi nhiều gói cùng lúc, máy xếp lại đúng thứ tự (`server/order.mjs`). Mũi tên chuột chạy ngay theo tay (`public/lead.js`).
- Kéo thả bằng nút **Kéo thả**, hoặc chạm rồi kéo ngay.
- Đọc bằng giọng nói ở ô ra lệnh và khung chat Claude (cả ba máy). Chung một bộ nghe trong `public/app.js`.
- Dùng chung một chat với VS Code: `server/bridge.mjs`, gọi qua `server/cau-noi` (Mac, Ubuntu) hoặc `cau-noi.exe` (Windows).
- Claude ở VS Code xin phép thì điện thoại hiện khung giống vậy và báo về iPhone, kể cả khi chưa mở chat đó. Xem `kb/decisions/2026-12-29-xin-phep-nhu-vs-code.md`.
- Chat chưa dùng chung và Claude trong cửa sổ lệnh đang chờ đồng ý cũng báo về iPhone, kèm “Trả lời ở máy”. Xem `kb/decisions/2026-12-29-bao-khi-claude-xong.md`.
- Claude đang chờ thì báo cả khi trang trên iPhone đang mở ở chỗ khác, chỉ thôi khi iPhone đang mở đúng chat đó. Gửi hỏng vì mạng thì gửi lại 3 lần.
- Claude ở VS Code làm xong mà không ai ở máy thì báo về iPhone, kể cả chat chưa dùng chung. Xem `kb/decisions/2026-12-29-bao-khi-claude-xong.md`.
- Chat mới từ điện thoại tự mở tab trong VS Code rồi gửi vào đó, khi máy đã bật dùng chung. Không mở được thì Claude chạy riêng và điện thoại báo.
- Chat mới từ điện thoại chọn sẵn Opus 5.6, Rất cao, Toàn quyền (nếu máy đã cho phép trong VS Code), tự chạy tiếp. Đặt ở `FIRST` trong `server/chats.mjs`.
- Nút Khóa máy và ô mật khẩu mở khóa nằm ngay trên khung hình. Mở khóa từ iPhone có ở cả ba.
- Năm giao diện: Manchester United (mặc định), Hạ Long, Hồ sen, Hội An, Mùa vàng, đổi ở Ra lệnh hoặc ngăn thông tin (cả bốn loại máy).
- Màu ở `public/theme.css`, chọn và nhớ ở `public/theme.js`. Xem `kb/decisions/2026-12-29-giao-dien-theo-canh-viet-nam.md`.
- Màn đăng nhập và khung hình lúc chưa có hình của máy hiện cảnh nền của giao diện, có một thứ chuyển động (cờ do `public/flag.js` vẽ). iPhone bật Giảm chuyển động thì đứng yên.
- Máy khóa mà bấm Điều khiển, Gõ chữ, Đổi màn thì tới ô mở khóa. Mở từ iPhone rồi rời đi 2 phút thì tự khóa lại. Xem `kb/decisions/2026-12-29-tu-khoa-lai.md`.
- Ubuntu mở khóa bằng `ubuntu/mat-khau.py mo-khoa`: hệ thống kiểm mật khẩu rồi `loginctl unlock-session`, không gõ vào màn hình khóa.
- Windows mở khóa qua một dịch vụ riêng chạy quyền hệ thống (`windows/MoKhoa.cs`), bộ cài hỏi trước khi bật. Xem `kb/decisions/2026-12-28-mo-khoa-windows.md`.
- Android: xem, chạm, gõ chữ, phím Quay lại, Màn chính, Gần đây.
- Bốn bộ cài đều gói được. `npm test` đạt hết trên Mac.
- Chạy `npm test` trên Ubuntu thì trượt 4 bài, vì các bài đó viết theo Mac (hộp khóa tìm `box.py` ở chỗ chỉ có sau khi đóng gói, và đường mạng kiểu Mac).
- Ubuntu 22.04 (GNOME 42) và từ 24.04 trở lên đều cài được. Tiện ích cho GNOME 42 do `scripts/tien-ich-cu.mjs` sinh ra lúc đóng gói, chỉ sửa mã ở `ubuntu/tien-ich`. GNOME 43 đến 45 bị bộ cài từ chối.
- Ubuntu: iPhone vào bằng mật khẩu đăng nhập máy (`ubuntu/mat-khau.py`), không có mật khẩu riêng. Mac và Windows vẫn đặt riêng. Xem `kb/decisions/2026-12-29-vao-bang-mat-khau-may.md`.

## Chưa thử trên máy thật

- Mở lại trang có hình sau một đến hai giây: mới thử trong Chrome cỡ iPhone. Số giây điện thoại phải chờ có trong `journalctl --user -u dieu-khien`.
- Video và mũi tên chạy theo tay: đã thử với GNOME thật trên màn hình ẩn và Chrome cỡ iPhone, chưa thử từ iPhone thật (Safari giải mã có mượt không, màu có đúng không).
- Bốn giao diện mới: đã thử trong Chrome cỡ iPhone, cầm dọc và ngang, chưa xem trên iPhone thật.
- Đóng bàn phím thì trang cao lại hết màn hình (`public/keyboard.js`): đã thử với bàn phím iPhone giả, chưa thử từ iPhone thật.
- Vào bằng Face ID: đã thử với Face ID ảo của Chrome, chưa thử từ iPhone thật.
- Khung xin phép và bấm thông báo tới thẳng chat: đã thử với Claude Code thật và trình duyệt cỡ iPhone, chưa thử từ iPhone thật.
- Chuột to màu đỏ, đổi màn kéo chuột theo, chạm như điện thoại cảm ứng: đã thử với máy giả hai màn hình, chưa thử từ iPhone thật.
- Hỏi mật khẩu khi mở trang và khi máy khóa, iPhone tự điền bằng Face ID, giữ iPhone sáng: mới thử trong trình duyệt trên máy tính.
- Tự khóa lại sau khi mở khóa từ iPhone: mới thử với máy giả, chưa thử trên máy thật.
- Thông báo Claude đang chờ hiện lên lúc trang đang mở trên iPhone: mới thử phần máy chủ. Lúc trang đóng thì đã thấy báo trên iPhone thật.
- Micro ở khung chat Claude trên iPhone thật: mới thử bằng bộ nghe giả.
- iPhone thật với giao diện mới; bản mới trên Ubuntu.
- Ubuntu 22.04: đã chạy từng tính năng của Mac trong GNOME 42 ẩn. Chưa thử trên màn hình thật: mở khóa bằng mật khẩu thật, tắt màn hình, Claude.
- Trên Mac: bàn di, nghe tiếng, mở khóa, chuyển cửa sổ, bấm kèm phím giữ.
- Toàn bộ phần Windows (gồm dịch vụ mở khóa, mới chỉ biên dịch được) và Android: viết mới, chưa chạy trên máy thật lần nào.
- Chat mới mở tab trong VS Code: đã thử với VS Code thật trên Mac (gọi thẳng phần máy chủ, chưa bấm từ iPhone). Chưa thử trên Ubuntu, Windows, và lúc VS Code đang tắt hẳn.

## Đang chờ người dùng

- Bản đang chạy trên máy Mac đã đủ hai quyền. Mã có thêm phần tự mở lại sau khi bật quyền, chưa cài: cài lại thì phải bật quyền lần nữa.
- Máy Ubuntu có thể vẫn dùng bản cũ (platform-remote). Cách chuyển ở mục "Thêm máy Ubuntu" trong `HUONG-DAN.md`.

## Chưa có

- Windows: lấy chat từ VS Code về mà tab ở đó không báo lỗi (Windows không có tín hiệu cho thoát êm). Dùng chung qua cầu nối thì không gặp.
- Windows: hộp khóa cho lệnh (nên lệnh nào cũng hỏi trước).
- Android: bàn di, nghe tiếng, ra lệnh, chat Claude, gửi file, hỏi lại mật khẩu, danh sách điện thoại.
- Từ bản Ubuntu cũ chưa mang sang: hỏi mật khẩu máy trước khi cho chat Claude lúc máy khóa.

## Cần nhớ

- Khóa ký Android ở `~/Library/Application Support/DieuKhienMac/android`, không nằm trong thư mục này. Mất thì phải gỡ ứng dụng ra cài lại.
- Máy đang khóa thì ra lệnh và chat Claude từ iPhone vẫn dùng được, sau khi quét Face ID hoặc nhập lại mật khẩu.
- Ubuntu: đừng thử nút Tắt màn hình (`ubuntu/tools.py`) trên màn hình ẩn, GNOME sẽ sập vì màn hình giả không có hàm tắt. Màn hình thật thì chưa thử.
