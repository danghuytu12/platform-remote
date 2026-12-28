# Hiện trạng

- Công cụ điều khiển máy Ubuntu này từ iPhone qua Safari chạy bằng `./server.py`, cổng 8765, chỉ nhận máy trong mạng nội bộ hoặc qua Tailscale.
- Cách dùng và cách xử lý trục trặc: `README.md`.
- Có: xem màn hình, chuột, bàn phím, gõ tiếng Việt, phím tắt, giữ Ctrl/Shift/Alt khi bấm chuột, hai màn hình.
- Cầm dọc: hình ở trên, bàn di (kèm hai nút chuột và cột cuộn) ở dưới. Hình đang nhỏ thì chạm là phóng to, phóng to rồi chạm mới là bấm.
- Xoay ngang: hình chiếm hết chỗ, nút Bàn di biến cả hình thành bàn di.
- Đăng nhập có ô "Nhớ điện thoại này 30 ngày", mặc định không chọn; đăng xuất hoặc đổi mật khẩu thì hết nhớ.
- Có: gửi và lấy tệp, sao chép chữ qua lại, nghe tiếng, chuyển cửa sổ sang màn kia, mở khoá và khoá máy.
- Có: nút **Nói** để ra lệnh bằng lời (`commands.py`). Việc quen thuộc làm ngay; việc khác Claude viết lệnh, người dùng xem rồi mới chạy. Không có quyền quản trị.
- Có: nút **Claude** dùng như Claude Code: xem mọi chat, chat mới, chữ hiện dần, xin phép, hỏi ý kiến, dừng, ảnh, lệnh `/` (`agent.py`).
- Có: trong chat Claude, nút **+** (ảnh, chụp ảnh, tệp, tệp dự án, skill, lệnh, lập kế hoạch trước) và bảng **Model, effort và quyền**, kèm **Tự chạy tiếp khi bị gián đoạn** (mặc định tắt, `keep.py`). Lý do ở `kb/decisions/2026-12-28-tu-chay-tiep-va-tep-gui-claude.md`.
- Hai bảng này đã chạy trên máy thật từ 17:48 ngày 2026-12-28, chưa có người thử trên điện thoại thật. Chat đang mở ở VS Code từ trước thì phải đóng rồi mở lại mới đổi được effort từ điện thoại.
- Máy đang khoá vẫn dùng được chat Claude: điện thoại nhập mật khẩu Ubuntu một lần rồi bấm **Chỉ dùng Claude**. Lý do ở `kb/decisions/2026-12-28-claude-khi-may-khoa.md`.
- Dùng chung chat với VS Code (`bridge.py`): tin nhắn, câu trả lời và câu xin phép hiện ở cả hai nơi. Đã cài và đã thêm dòng `claudeCode.claudeProcessWrapper` vào cài đặt VS Code. VS Code của người dùng đã chạy qua cầu nối. Chuyển hoặc xoá thư mục này thì phải sửa hoặc bỏ dòng đó trước. Lý do ở `kb/decisions/2026-12-28-dung-chung-chat-voi-vs-code.md`.
- Chat **chưa dùng chung**, đang rảnh ở VS Code: điện thoại hỏi rồi lấy về, bấm **VS Code** thì trả lại. Trong lúc đó tab ở VS Code đứng yên, trang trên điện thoại có dòng nhắc. Claude đang chờ trả lời mà bấm **VS Code** thì việc đang chờ bị từ chối; đang chạy thì phải chờ xong hoặc Dừng. Lý do ở `kb/decisions/2026-12-28-chay-chat-tu-dien-thoai.md`.
- Chat **chưa dùng chung**, đang chạy dở ở VS Code: mở đúng tab, người dùng nhìn hình rồi mới bấm Gửi (`kb/decisions/2026-12-28-nhan-vao-chat-claude.md`).
- Khởi động lại công cụ làm dừng các chat đang chạy từ điện thoại: xem có chat nào đang chạy trước khi khởi động lại. Đừng cài hay khởi động lại công cụ từ một chat đang chạy ở điện thoại: chat đó nằm trong công cụ nên bị tắt giữa chừng. Làm từ VS Code.
- Tiện ích `claude-code-harness` của người dùng tự đồng ý khi Claude sửa tệp, kể cả ở chế độ "Hỏi trước khi làm".
- Giao diện sửa lại ngày 2026-12-28: tấm trượt vuốt xuống để đóng, **Khoá máy** và **Đăng xuất** phải chạm hai lần, giữ phím mũi tên hoặc ⌫ thì lặp, ô tìm chat, nút về tin mới nhất, nút chép mã. Đã thử bằng iPhone giả lập với dữ liệu giả, chưa thử trên iPhone thật.
- Giao diện theo màu Manchester United: đỏ cho thanh nút dưới và nút chính, vàng cho thứ đang bật, nền đen, màn đăng nhập có cổ áo chữ V. Không dùng huy hiệu câu lạc bộ. Màu đặt ở đầu `web/style.css`.
- Tắt màn hình ở bàn trong lúc dùng từ điện thoại: đã viết nhưng **đang tắt** (`HIDE_SCREENS = False` trong `server.py`) vì GNOME trên máy thật bị sập khi dùng.
- Hai màn hình được quay cùng lúc khi đang xem, nên chuyển màn không phải mở lại phiên. Thao tác được gửi song song tối đa 4 gói, máy xếp lại đúng thứ tự.
- Khi máy khoá, điện thoại phải nhập mật khẩu Ubuntu, và màn hình ở bàn mở theo.
- Dùng ở ngoài mạng: Tailscale đã cài trên máy và thấy iPhone; trang mở được qua địa chỉ Tailscale khi thử từ chính máy này.
- Hình gửi liên tục, tối đa 60 hình/giây khi mạng gần và 30 khi mạng xa, tự chỉnh độ nét theo mạng (`stream.py`); trình duyệt không hỗ trợ thì tự lùi về cách hỏi từng hình.
- Tự chạy khi đăng nhập vào máy: đã bật, tên `remote-ubuntu`. Tắt bằng `./server.py bo-tu-chay`.
- Mật khẩu tự đặt bằng `./server.py dat-mat-khau` hoặc trong nút Thêm trên iPhone, có hiệu lực ngay. Mật khẩu (đã băm), điện thoại được nhớ (đã băm) và chứng chỉ nằm ở `~/.config/remote-ubuntu`.

## Đã thử được

- Mọi tính năng ở trên trừ khoá và mở khoá: bằng iPhone giả lập trên màn hình ẩn, với loa ảo và thư mục giả.
- Ra lệnh bằng lời: với giọng nói giả lập. Claude thật viết lệnh đúng ý với 10 câu thử, chỉ xem lệnh, không chạy.
- Đọc danh sách chat thật (chỉ xem). Mở, nhắn, dừng chat với VS Code và Claude Code thật trên màn hình ẩn, có một và hai cửa sổ VS Code.
- Chat từ iPhone giả lập với Claude thật: xin phép, hỏi ý kiến, ảnh, dừng, xếp hàng tin, đổi chế độ, mở lại, chuyển qua lại với VS Code thật.
- Lấy hình từ hai màn hình thật. iPhone thật đã đăng nhập và xem được màn hình qua Tailscale.
- Quay cùng lúc hai màn hình thật và chuyển màn từ iPhone thật.
- Từ iPhone thật: lấy một chat đang mở ở VS Code và nhắn tiếp, tin tới Claude.
- Dùng chung chat: bằng VS Code thật trên màn hình ẩn và Claude thật. Nhắn từ hai phía, xin phép rồi trả lời ở từng phía.
- Hai bảng mới: iPhone giả lập cỡ thường, cỡ nhỏ và xoay ngang, với Claude giả. Effort và tệp gửi kèm: với Claude thật. Rớt mạng giữa chat: với Claude thật, máy hẹn giờ chạy tiếp đúng (Claude tự thử lại khoảng 3 phút rồi mới báo lỗi).
- Quy tắc nhận hay chặn địa chỉ: bằng mạng ảo.
- Phần mật khẩu, tự khoá lại, chứng chỉ và tệp: `./tests.py`.

## Chưa thử

- Dùng chung chat giữa iPhone thật và VS Code của người dùng.
- Bấm **VS Code** trên iPhone thật để trả chat về máy. Lần đầu, VS Code sẽ hỏi có cho mở liên kết không.
- Độ trễ trên iPhone thật: các số đo hiện có là trên màn hình ẩn.
- Làm đen màn hình ở bàn bằng bảng màu (`SetCrtcGamma`) thay cho màn hình ảo. Mới đọc được là hai màn đều có bảng màu.
- Bàn di, chạm để phóng to và ô nhớ điện thoại trên iPhone thật. Mới thử bằng iPhone giả lập.
- Nút Nói với micro và Safari thật trên iPhone.
- Âm thanh và lưu tệp về iPhone, trên iPhone thật.
- Hai bảng mới trên iPhone thật, nhất là **Chụp ảnh** và gửi tệp.
- Tự chạy tiếp khi hết lượt dùng thật và khi máy tắt thật: mới thử bằng Claude giả.
- Tự chạy sau khi khởi động lại máy.
- Dùng Claude khi máy khoá, và nút **VS Code** lúc Claude đang chờ, trên iPhone thật. Mới thử bằng iPhone giả lập và Claude thật.

## Cần sửa trên máy

- Nguồn phần mềm Yarn thiếu khoá xác thực, làm bước cập nhật danh sách phần mềm báo lỗi.

## Chưa có

- Bật máy từ xa khi máy đã tắt.
