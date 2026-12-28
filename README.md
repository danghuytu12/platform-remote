# Điều khiển các máy từ iPhone

Bản gộp, dùng cho máy Mac, Ubuntu, Windows và điện thoại Android. Cách cài và cách dùng: [HUONG-DAN.md](HUONG-DAN.md).
Phần Windows và Android mới viết, chưa được thử trên máy thật.

Phần dưới đây và các tệp `.py`, thư mục `web/` ở ngoài cùng là bản cũ chỉ dành cho Ubuntu, giữ lại cho máy còn đang dùng.

---

# Điều khiển máy Ubuntu từ iPhone

Mở Safari trên iPhone để xem màn hình máy Ubuntu, bấm chuột và gõ chữ. iPhone không cần cài app.
Máy Ubuntu này đã có sẵn mọi thứ công cụ cần.

## Lần đầu

1. **Cho iPhone đi qua tường lửa của máy Ubuntu.** Mở cửa sổ lệnh và chạy lệnh dưới đây (chỉ cần một lần).
   `192.168.0.0/22` là mạng máy đang dùng; đổi mạng thì phải thêm lệnh cho mạng mới.

   ```
   sudo ufw allow from 192.168.0.0/22 to any port 8765 proto tcp
   ```

2. **Chạy công cụ:**

   ```
   cd ~/Documents/remote-ubuntu
   ./server.py
   ```

   Lần chạy đầu tiên hiện mật khẩu đăng nhập. Hãy lưu lại, vì mật khẩu chỉ hiện một lần.
   Muốn tự đặt mật khẩu dễ nhớ hơn, chạy `./server.py dat-mat-khau`.

3. **Trên iPhone**, nối cùng mạng với máy Ubuntu, mở Camera và quét mã vuông trên màn hình.
   Safari sẽ báo "Kết nối này không riêng tư" vì chứng chỉ do chính máy bạn tạo ra.
   Bấm **Hiển thị chi tiết**, rồi **truy cập trang web này**.

4. Nhập mật khẩu ở bước 2. Đánh dấu **Nhớ điện thoại này 30 ngày** nếu không muốn nhập lại, kể cả khi công cụ chạy lại.
   Chỉ nên chọn trên điện thoại của bạn và có khoá màn hình. **Thêm → Đăng xuất** thì điện thoại đó bị quên;
   đổi mật khẩu thì mọi điện thoại bị quên.

Những lần sau chỉ cần `./server.py`. Dừng bằng `Ctrl+C`.

## Dùng khi ở ngoài mạng (không bắt buộc)

Tailscale tạo một mạng riêng, được mã hoá, chỉ gồm các thiết bị của bạn. Không phải mở cổng nào ra Internet.

1. **Trên Ubuntu**, cài và đăng nhập. Lệnh thứ hai hiện một đường dẫn, mở nó để đăng nhập.
   `--accept-dns=false` để Tailscale không đổi cách máy tìm tên miền.

   ```
   curl -fsSL https://tailscale.com/install.sh | sh
   sudo tailscale up --accept-dns=false
   ```

2. **Cho Tailscale đi qua tường lửa**, chỉ riêng cổng của công cụ:

   ```
   sudo ufw allow in on tailscale0 to any port 8765 proto tcp
   ```

3. **Trên iPhone**, cài app **Tailscale** từ App Store, đồng ý thêm cấu hình VPN, đăng nhập **cùng tài khoản**, rồi bật lên.
4. **Tắt công cụ rồi chạy lại.** Cửa sổ lệnh hiện thêm địa chỉ dạng `https://100.x.x.x:8765`. Quét mã vuông để mở.
   Địa chỉ này dùng được cả khi ở nhà lẫn khi ra ngoài, miễn là Tailscale trên iPhone đang bật.
5. **Tránh bị mất kết nối sau 180 ngày:** ở trang quản lý https://login.tailscale.com/admin/machines, bấm nút ba chấm
   cạnh máy Ubuntu và chọn **Disable Key Expiry**.

Gói Personal miễn phí chỉ dành cho việc cá nhân, không dùng cho công việc kinh doanh. Mạng quá yếu thì chọn **Thêm → Nhẹ mạng**.
Mất iPhone thì xoá nó khỏi trang quản lý ở bước 5, rồi đổi mật khẩu công cụ ngay, nhất là khi đã chọn nhớ điện thoại đó.

## Tự chạy (không bắt buộc)

- `./server.py tu-chay`: công cụ tự chạy ngầm mỗi khi bạn đăng nhập vào máy, không cần mở cửa sổ lệnh.
  Khi đó ai có mật khẩu và ở cùng mạng đều vào được bất cứ lúc nào máy đang mở khoá.
- `./server.py bo-tu-chay`: thôi tự chạy và tắt bản đang chạy ngầm.
- `./server.py dia-chi`: xem lại địa chỉ và mã vuông.

## Cách điều khiển

**Cầm dọc:** hình ở trên, bàn di ở dưới, dùng cùng lúc.

| Trên hình | Trên máy Ubuntu |
|---|---|
| Chạm khi hình đang nhỏ | Chỉ phóng to chỗ đó, chưa bấm gì |
| Chạm khi đã phóng to | Bấm chuột trái |
| Giữ rồi thả, hoặc chạm hai ngón | Bấm chuột phải |
| Giữ rồi kéo | Kéo thả, bôi đen chữ |
| Kéo một ngón | Xem chỗ khác khi đã phóng to, nếu chưa thì cuộn trang |
| Kéo hai ngón | Cuộn trang |
| Chụm hai ngón | Phóng to, thu nhỏ |

| Trên bàn di | Trên máy Ubuntu |
|---|---|
| Kéo | Di chuyển con trỏ. Kéo chậm thì đi từng chút, kéo nhanh thì đi xa |
| Chạm, hoặc nút **Chuột trái** | Bấm chuột trái tại con trỏ |
| Giữ rồi thả, hoặc nút **Chuột phải** | Bấm chuột phải tại con trỏ |
| Giữ **Chuột trái**, ngón kia kéo trên bàn di | Kéo thả |
| Kéo trên cột **Cuộn** | Cuộn trang |

Con trỏ đang khuất ngoài hình thì lần chạm đầu trên bàn di chỉ đưa hình về chỗ con trỏ, để bạn không bấm nhầm chỗ không thấy.
Bấm **Bàn di** để ẩn hoặc hiện bàn di.

**Xoay ngang:** hình lớn nhất, không có ô bàn di riêng. Bấm **Bàn di** thì cả hình thành bàn di.

**Gõ chữ** mở bàn phím iPhone. **Phím** có Esc, Tab, Ctrl, Alt, mũi tên... Bấm Ctrl rồi gõ `c` là Ctrl+C.
Giữ phím mũi tên hoặc ⌫ thì phím lặp lại.

**Ctrl, Shift, Alt kèm chuột:** bấm Ctrl một lần thì lần chạm kế tiếp là Ctrl+bấm chuột. Bấm Ctrl hai lần thì giữ luôn
(tên phím được gạch chân), tiện để chọn nhiều tệp; bấm lần nữa để thả.

**Phóng to:** nút kính lúp phóng to quanh con trỏ, bấm lần nữa để xem lại cả màn hình. Khi đang phóng to,
một bản đồ nhỏ hiện ra lúc bạn di chuyển, cho biết đang xem chỗ nào.

**Khi mở bàn phím,** hình tự phóng to quanh con trỏ và hàng phím Esc, Tab, Ctrl... tự hiện. Đóng bàn phím thì hình trở lại như cũ.

**Màn hình iPhone** không tự tắt khi đang dùng. Sau 5 phút không chạm thì iPhone tắt như bình thường.

## Chat Claude Code

Bấm **Claude** để dùng Claude Code ngay trên điện thoại, không cần nhìn màn hình máy. Con số vàng trên nút là số chat vừa xong
hoặc đang chờ bạn mà bạn chưa xem.

- **Danh sách:** chat nào đang chạy, chờ bạn trả lời, đã xong, và 20 chat đã đóng gần nhất. Bấm vào chat nào cũng nhắn tiếp được.
  Từ 6 chat trở lên có ô tìm, gõ không dấu cũng ra.
- **Chat mới:** chọn thư mục rồi nhắn.
- **Nhắn:** chữ của Claude hiện dần khi đang viết. Đang chạy vẫn nhắn thêm được. 
- **Dừng:** khi Claude đang chạy và ô nhắn trống, nút Gửi thành nút **Dừng**.
- **Claude xin phép:** bạn thấy đúng lệnh sẽ chạy hoặc chữ sẽ sửa, rồi chọn **Cho phép**, **Từ chối** hoặc **Luôn cho phép**.
  Gõ vào ô nhắn rồi gửi thì Claude bỏ việc đó và làm theo lời bạn.
- **Claude hỏi ý kiến, xin duyệt kế hoạch:** bấm câu trả lời ngay trong chat.
- **Việc Claude đã làm:** chạm vào từng dòng để xem lệnh và kết quả.
- **Đọc lại:** kéo lên xa thì hiện nút mũi tên để về tin mới nhất. Khối mã có nút **Chép**.
- **Nút +** (Thêm vào tin): ảnh (tối đa 4), chụp ảnh, tệp (tối đa 10, mỗi tệp 25 MB), tệp có sẵn trong dự án, skill, lệnh, và bật
  **Lập kế hoạch trước**. Gõ `/` trong ô nhắn cũng ra danh sách lệnh và skill.
- **Nút ghi tên model, cạnh nút +** (Model, effort và quyền): chọn model, mức Claude nghĩ kỹ, và việc nào phải hỏi bạn. Chat đang chạy từ điện thoại
  hoặc dùng chung thì đổi là có tác dụng ngay, chat khác thì từ tin nhắn kế tiếp. "Toàn quyền" chỉ bật được khi bạn đã bật
  "Allow Dangerously Skip Permissions" trong cài đặt Claude Code của VS Code.
- **Tự chạy tiếp khi bị gián đoạn** (trong cùng bảng, mặc định tắt, bật riêng từng chat): rớt mạng, hết lượt dùng, hoặc máy tắt giữa
  chừng thì máy tự nhắn Claude làm tiếp. Hết lượt thì chờ tới giờ có lại, lỗi khác thì thử lại thưa dần, tối đa 6 lần. Bạn bấm Dừng hoặc
  tự nhắn tiếp thì thôi. Chat đang chạy ở chế độ nào thì chạy tiếp ở chế độ đó.
- Tệp gửi cho Claude nằm ở `~/.local/share/remote-ubuntu/tep-gui-claude`, tự xoá sau 30 ngày.

**Dùng chung với VS Code.** Khi đã bật phần dùng chung (xem ngay dưới), chat đang mở ở VS Code hiện ở cả hai nơi:

- Nhắn từ điện thoại thì tin và câu trả lời hiện luôn trong tab ở VS Code, và ngược lại. Chat đang chạy dở cũng nhắn thêm được.
- Claude xin phép thì cả hai nơi cùng hỏi. Trả lời ở đâu cũng được, nơi kia tự cất câu hỏi đi.
- Dưới tên chat có dòng "Dùng chung với VS Code".

**Bật phần dùng chung:** trong VS Code mở Settings, tìm `claudeProcessWrapper`, điền đường dẫn đầy đủ tới tệp `bridge.py` trong thư mục này,
rồi bấm `Ctrl+Shift+P` và chọn **Developer: Reload Window**. Chat mở từ trước lúc bật thì chưa dùng chung được.
**Chuyển hoặc xoá thư mục này thì phải sửa hoặc xoá dòng cài đặt đó trước**, nếu không Claude trong VS Code không mở được.

**Chat chưa dùng chung** (chưa bật, hoặc mở từ trước lúc bật) thì mỗi lúc chỉ một nơi giữ:

- Chat đang mở ở VS Code và đã xong: lần đầu nhắn từ điện thoại, trang hỏi bạn có chuyển chat sang không. Chuyển rồi, tab ở VS Code báo
  "Claude Code stopped unexpectedly" và đứng yên. Nội dung không mất.
- Muốn làm tiếp ở máy: bấm **VS Code** trong chat. Tab mở lại với đủ phần đã nhắn từ điện thoại. Claude đang chờ bạn trả lời thì
  việc đang chờ bị từ chối. Claude đang chạy thì chờ xong hoặc bấm **Dừng** trước.
- Chat đang chạy dở ở VS Code: không chuyển được. Nhắn hoặc dừng thì máy đưa VS Code ra cho bạn nhìn rồi mới bấm.
- Chat đang mở trong cửa sổ lệnh: chỉ đọc được.

Đóng trang thì Claude vẫn chạy tiếp trên máy. Tắt hoặc khởi động lại công cụ thì các chat chỉ chạy từ điện thoại dừng theo (chat dùng chung vẫn chạy trong VS Code); nhắn lại là
tiếp tục được. **Khi máy đang khoá:** nhập mật khẩu Ubuntu rồi bấm **Chỉ dùng Claude**. Máy vẫn khoá, điện thoại chỉ xem và nhắn chat được. Mỗi điện thoại
nhập một lần, tới khi đăng xuất hoặc công cụ khởi động lại. Chat đang chạy dở ở VS Code mà chưa dùng chung thì phải mở khoá máy mới nhắn được.

## Ra lệnh bằng lời

Bấm **Nói**, nói việc cần làm rồi dừng lại, máy tự nhận. Lần đầu Safari hỏi quyền dùng micro, hãy bấm **Cho phép**.
Không dùng được micro thì gõ vào ô, hoặc bấm biểu tượng micro trên bàn phím iPhone.

**Việc quen thuộc, máy làm ngay:**

- "Mở Chrome", "mở YouTube", "vào trang vnexpress.net", "tìm thời tiết Hà Nội trên Google"
- "Tăng âm lượng", "âm lượng 30", "tắt tiếng"
- "Chụp màn hình" (lưu vào thư mục Ảnh), "khoá máy", "máy còn bao nhiêu dung lượng"
- "Gõ chào bạn" để gõ chữ vào Ubuntu. Hoặc nói câu bất kỳ rồi bấm **Gõ chữ này vào Ubuntu** khi máy còn đang nghe.

**Việc khác, máy hỏi lại trước khi làm:** ví dụ "tìm các tệp PDF tải về tuần này", "nén thư mục Tài liệu", "chương trình nào
đang ngốn bộ nhớ". Claude viết sẵn lệnh và giải thích, bạn đọc rồi bấm **Chạy** hoặc **Không chạy**. Lệnh có thể khó
hoàn tác được ghi rõ. Đang chạy thì có nút dừng, và lệnh tự dừng sau 10 phút. Tắt máy, khởi động lại, cho máy ngủ và đóng
cửa sổ cũng luôn hỏi lại.

- **Không làm được việc cần quyền quản trị**, như cài phần mềm hệ thống. Bạn tự làm trong cửa sổ lệnh.
- **Claude có thể hiểu sai.** Đọc kỹ trước khi bấm Chạy, nhất là khi có dòng cảnh báo.
- **Dữ liệu đi đâu:** tiếng nói có thể được gửi tới Apple để chuyển thành chữ. Với việc không quen thuộc, câu bạn nói, đường dẫn
  thư mục cá nhân và tối đa 3 yêu cầu gần nhất kèm lệnh được gửi tới Claude. Kết quả chạy lệnh và nội dung tệp thì không gửi.
- Phần này dùng tài khoản Claude Code đang đăng nhập trên máy Ubuntu và tính vào hạn mức của tài khoản đó.

## Khoá và mở khoá máy

- **Khoá:** chọn **Thêm → Khoá máy** rồi chạm lần nữa để đồng ý, nói "khoá máy", hoặc khoá ở bàn như bình thường.
- **Mở:** nhập mật khẩu Ubuntu trên điện thoại. Màn hình ở bàn cũng mở theo, nên người ở bàn nhìn thấy.

Chức năng tắt màn hình ở bàn trong lúc dùng từ điện thoại đang tạm tắt, vì nó làm Ubuntu bị đăng xuất đột ngột.

## Trong nút Thêm


- **Gửi và lấy tệp:** tệp từ iPhone vào thư mục Downloads, không đè lên tệp trùng tên. Lấy về được mọi tệp trong thư mục
  cá nhân, trừ mục ẩn, mỗi tệp tối đa 300 MB.
- **Sao chép chữ qua lại** giữa hai máy.
- **Nghe tiếng của Ubuntu:** chỉ tiếng máy đang phát, không phải micro. iPhone phải tắt chế độ im lặng.
- **Chuyển cửa sổ sang màn kia:** chuyển cửa sổ đang dùng, rồi vùng nhìn đi theo.
- **Độ nét hình:** để **Tự động** thì công cụ tự giảm nét khi mạng chậm và làm nét lại khi màn hình đứng yên.
- **Đổi mật khẩu** ngay trên iPhone. Các máy khác đang đăng nhập sẽ phải đăng nhập lại.

## Cần biết

- **Máy phải đang bật và đã đăng nhập.** Máy tắt, ngủ, hoặc vừa khởi động lại mà chưa ai đăng nhập thì không vào được.
- **Khi máy khoá**, xem phần "Khoá và mở khoá máy". Điện thoại rời trang khoảng 2 phút, hoặc đăng xuất,
  thì máy tự khoá thật.
- **Người ngồi trước máy nhìn thấy mọi thứ bạn làm**. Họ cũng dừng được việc chia sẻ bằng biểu tượng trên thanh trên cùng.
- **Gõ chữ có dấu sẽ thay nội dung đang sao chép** trên máy Ubuntu, vì chữ có dấu được đưa vào bằng cách dán.
- **Chỉ dùng trong mạng nội bộ hoặc qua Tailscale.** Đừng mở cổng này trên bộ định tuyến để đi thẳng ra Internet.

## Khi gặp trục trặc

- **iPhone không mở được trang:** kiểm tra hai máy cùng mạng, đã chạy lệnh tường lửa, và `./server.py` còn đang chạy.
  Wi-Fi dành cho khách thường chặn các máy thấy nhau.
- **Địa chỉ thay đổi:** xem địa chỉ mới ở cửa sổ đang chạy công cụ. Safari sẽ báo chứng chỉ thêm một lần.
- **Quên hoặc muốn đổi mật khẩu:** chạy `./server.py dat-mat-khau` rồi gõ mật khẩu khi được hỏi
  (đừng viết mật khẩu ngay trên dòng lệnh), hoặc `./server.py mat-khau-moi` để máy tạo
  ngẫu nhiên. Có hiệu lực ngay, và iPhone đang đăng nhập sẽ phải đăng nhập lại.
- **Xem chi tiết lỗi:** chạy `./server.py --verbose`.

## Các tệp

- `server.py`: máy chủ web, đăng nhập.
- `desktop.py`: lấy hình màn hình, điều khiển chuột và bàn phím.
- `desk.py`: biết có người chạm chuột hay bàn phím thật ở bàn.
- `stream.py`: gửi hình liên tục và tự chỉnh độ nét theo mạng.
- `commands.py`: hiểu yêu cầu bằng lời, hỏi Claude và chạy lệnh đã được đồng ý.
- `chats.py`: đọc các chat Claude Code và mở đúng tab trong VS Code.
- `agent.py`: chạy chat Claude Code từ điện thoại.
- `keep.py`: nhớ model, effort của từng chat và lượt đang dở để tự chạy tiếp.
- `bridge.py`: nối điện thoại vào chat đang mở ở VS Code. VS Code tự gọi tệp này, không chạy tay.
- `files.py`, `sound.py`: gửi và lấy tệp, âm thanh.
- `auth.py`: mật khẩu và chống dò mật khẩu.
- `tests.py`: tự kiểm tra phần mật khẩu, khoá máy, tệp, ra lệnh và chat.
- `web/`: trang hiện trên iPhone.

Mật khẩu (đã băm), danh sách điện thoại được nhớ (đã băm) và chứng chỉ nằm ở `~/.config/remote-ubuntu`, ngoài thư mục này.
Lựa chọn của từng chat Claude cũng ở đó (`chats.json`), không kèm nội dung chat.
