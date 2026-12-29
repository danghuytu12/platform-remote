# Điều khiển các máy từ iPhone

Mở iPhone ra để xem màn hình máy của bạn, biết máy đang làm gì, và khi cần thì bấm chuột, gõ chữ, ra lệnh hay chat với Claude Code từ xa.

Một bộ mã này dùng cho máy Mac, Ubuntu, Windows và điện thoại Android. Mỗi máy là một biểu tượng riêng trên iPhone, iPhone nối thẳng tới máy đó, nên máy khác tắt cũng không ảnh hưởng. Phần đầu viết cho máy Mac, các máy khác xem mục "Thêm máy ..." ở dưới.

## Cài lần đầu

**Trên máy Mac**

1. Mở Terminal trong thư mục này, chạy `npm run cai-dat`. Biểu tượng điện thoại hiện trên thanh menu. Từ nay ứng dụng tự chạy mỗi khi bạn đăng nhập.
2. Mở Cài đặt hệ thống, vào Quyền riêng tư & Bảo mật, bật **Điều Khiển Mac** ở hai mục:
   - **Ghi màn hình** để điện thoại xem được hình.
   - **Trợ năng** để điện thoại bấm chuột và gõ phím được.
3. Bấm biểu tượng điện thoại, chọn **Khởi động lại**.

**Trên iPhone** (cùng Wi-Fi với máy Mac)

4. Trên Mac, bấm biểu tượng điện thoại, chọn **Lấy chứng chỉ cho iPhone**, rồi gửi file đó sang iPhone bằng AirDrop.
5. Trên iPhone, mở Cài đặt, Cài đặt chung, VPN & Quản lý thiết bị, chọn chứng chỉ vừa nhận và cài đặt.
6. Vào Cài đặt, Cài đặt chung, Giới thiệu, Cài đặt tin cậy chứng nhận, bật chứng chỉ đó.
7. Mở Safari, vào địa chỉ ghi trong menu trên máy Mac. Bấm Chia sẻ, chọn **Thêm vào MH chính**.
8. Mở biểu tượng mới trên màn hình chính và nhập mật khẩu (xem mục dưới). Chưa đặt mật khẩu thì trên Mac chọn **Ghép điện thoại mới** rồi nhập mã.

## Mật khẩu cố định

- Đặt hoặc đổi: chạy `npm run mat-khau`, rồi gõ mật khẩu vào hộp thoại hiện ra.
- Xóa: `npm run mat-khau -- xoa`. Khi đó chỉ vào được bằng mã 8 số.
- Sai 5 lần thì bị khóa 1 phút, mỗi lần sai tiếp theo khóa lâu gấp đôi, tối đa 1 giờ. Trong lúc đó vẫn vào được bằng mã 8 số.
- Đổi ngay trên iPhone: **Ra lệnh**, mục Gửi qua lại, **Mật khẩu vào máy**. Các điện thoại khác sẽ phải đăng nhập lại.
- Đổi bằng lệnh ở trên thì các điện thoại đang vào không bị thoát.
- **Hỏi mật khẩu khi mở trang** (ở Ra lệnh, mục Gửi qua lại, bật sẵn): mở trang, rời trang quá 5 phút, hoặc máy vừa khóa là phải nhập lại mật khẩu mới xem, mở khóa, ra lệnh hay chat Claude được, để người cầm iPhone của bạn không vào được máy. Máy chưa đặt mật khẩu thì không hỏi. Lần đầu nhập, chọn lưu mật khẩu khi iPhone hỏi. Từ đó chạm vào ô, chọn mật khẩu đã lưu là iPhone quét Face ID rồi điền giúp. Mỗi điện thoại tắt riêng được.
- **Điện thoại đã đăng nhập** (cùng chỗ): xem những chiếc đang vào được máy, chạm hai lần vào **Gỡ** để cho một chiếc ra ngay. Android chưa có hai phần này.

## Dùng hằng ngày

Mở ra là chạm được ngay vào hình, như điện thoại cảm ứng. Lỡ chạm thì máy cũng nhận, nên khi chỉ muốn xem hãy tắt **Điều khiển**. Các nút ở cuối màn hình, nút đang mở thì chạm lần nữa để đóng:

- **Điều khiển**: bật sẵn, mép trên thanh nút sáng màu. Tắt đi thì chỉ xem: chạm không có gì xảy ra trên máy, chạm hai lần để phóng to một chỗ. iPhone nhớ bạn đã tắt cho những lần mở sau.
- **Gõ chữ**: gõ tới đâu, Mac hiện tới đó, kể cả khi thêm dấu hay xóa. Trước khi gõ, chạm vào ô chữ trên Mac rồi bấm nút này (iPhone không cho trang web tự mở bàn phím). Đang gõ mà chạm sang ô khác thì bàn phím vẫn còn, hình tự đưa ô đó lên trên bàn phím. Trong lúc gõ, Mac tạm chuyển sang bàn phím thường rồi tự trả lại bộ gõ cũ.
  Bấm "Thêm phím" để có mũi tên, chép, dán, hoàn tác, đầu dòng, cuối dòng, F5... Giữ mũi tên hoặc Xóa thì phím lặp lại.
  Phím **Cmd, Ctrl, Shift, Option** (máy khác là Ctrl, Shift, Alt): bấm một lần để giữ cho lần chạm hay phím kế tiếp, ví dụ Ctrl rồi gõ `c`. Bấm hai lần thì giữ luôn, tiện chọn nhiều file, bấm lần nữa để thả.
- **Ra lệnh**: bật tắt nhanh các ứng dụng hay dùng (dùng từ 3 ngày trở lên trong 30 ngày qua, ứng dụng khác thì gõ tên vào ô tìm), âm thanh, giao diện tối, Wi-Fi, màn hình, hoặc nói việc cần làm (xem dưới).
- **Claude**: xem và nhắn vào các chat Claude Code trên máy (xem dưới).
- **Đổi màn**: chuyển giữa các màn hình của máy Mac. Chuột của máy cũng sang giữa màn đó, kể cả khi đang chỉ xem (chỉ dời chuột, không bấm gì).
- **Phóng to**: cất ngăn kéo và giấu cả các nút nằm trên hình.

Hình máy tính luôn chiếm phần lớn màn hình iPhone. Bàn di, Ra lệnh và thông tin máy nằm trong một **ngăn kéo** nhỏ, cất sẵn khi mở trang:

- Kéo thanh ngang dưới hình lên, hoặc chạm vào nó, để mở ngăn: ứng dụng đang chạy, thông tin máy. Kéo xuống để thu lại, kéo hết xuống để cất. Đang mở mà chạm vào thanh thì mở to hoặc thu nhỏ ngay. iPhone nhớ cỡ bạn đã chọn.
- Cầm dọc thì hình lấp đầy khung nên chỉ thấy một phần bề ngang: vuốt để xem chỗ khác, chụm hai ngón để thấy cả màn hình. Xoay ngang iPhone cũng thấy cả màn hình, khi đó ngăn kéo nằm bên phải.
- **Đổi giao diện**: ở **Ra lệnh**, dòng **Giao diện trang này**, hoặc cuối ngăn thông tin máy. Có Manchester United (sẵn có), Hạ Long, Hồ sen (nền sáng), Hội An, Mùa vàng (nền tối). Chạm cái nào trang đổi ngay cái đó. Mỗi máy nhớ riêng trên từng điện thoại, nên chọn mỗi máy một giao diện thì nhìn là biết đang ở máy nào. Dòng **Giao diện tối** ở cùng chỗ là của máy tính, không phải của trang này.
- Đang xem thì iPhone không tự tắt màn hình. Để đó 15 phút không chạm thì iPhone lại tắt như thường, cho đỡ tốn pin.

### Hỏi và ra lệnh

Nói việc cần làm bằng lời thường, máy tự làm từng bước tới xong rồi báo lại. Khóa màn hình iPhone thì máy vẫn làm tiếp, mở lại trang trong 10 phút là thấy kết quả.

- Đọc bằng giọng nói: bấm micro cạnh ô, đọc, chữ hiện vào ô, xem lại rồi bấm **Gửi**. Lần đầu iPhone hỏi quyền micro và nhận dạng giọng nói, chọn cho phép. Nếu micro này không chạy, chạm vào ô rồi dùng micro trên bàn phím iPhone. Giọng nói do iPhone xử lý, có thể đi qua Apple, không gửi tới máy Mac.
- Câu quen làm ngay: "tắt Zalo", "mở ghi chú", "âm lượng 30", "tắt tiếng", "bật chế độ tối", "mở youtube.com", "khóa máy", "chụp màn hình" (lưu vào thư mục Ảnh và tải về iPhone được), "gõ chào bạn". Gõ không dấu cũng được.
- Hỏi: "file mới tải về là gì", "cái gì đang làm máy chậm", "nãy giờ tôi dùng gì". Hỏi nối tiếp được trong 10 phút.
- Việc khác: Claude trên máy Mac tự tra cứu, tìm trên mạng, chạy lệnh, nhìn màn hình và dùng chuột, bàn phím. Bấm **Dừng** để ngắt bất cứ lúc nào. Mỗi lúc chỉ làm một việc.
- Máy **hỏi trước** khi xóa, ghi đè, di chuyển file, gửi tin hay đăng bài, trả tiền, cài hay gỡ phần mềm, đổi cài đặt hệ thống, tắt máy. Đọc rồi bấm **Đồng ý** hoặc **Thôi**, sau 15 phút không bấm thì việc tự dừng.
- Lệnh máy tự chạy nằm trong hộp khóa của macOS: tạo mới được, nhưng không xóa hay đổi tên được file. Riêng thao tác bằng chuột và bàn phím thì hộp khóa không chặn được, máy chỉ hỏi trước khi Claude nhận ra đó là việc khó hoàn tác. Việc quan trọng thì nên nhìn màn hình trong lúc nó làm.
- Không làm được: việc cần mật khẩu máy (`sudo`), nhập mật khẩu, mã OTP hay số thẻ thay bạn, dùng chuột khi máy đang khóa, tắt Tailscale hoặc ứng dụng này.
- Khi Claude làm việc, câu của bạn, ảnh màn hình, ứng dụng và cửa sổ đang mở hoặc vừa dùng, và những gì máy tra được (có thể gồm nội dung file) được gửi tới Anthropic, tính vào tài khoản Claude trên máy.
- Lần đầu đụng tới Desktop, Documents hay Downloads, macOS có thể hiện bảng xin quyền trên máy Mac. Chọn cho phép.
- Gõ `$` rồi tới lệnh để dùng thẳng lệnh Terminal. Lệnh bị dừng sau 60 giây.

### Nút lệnh, thông báo, gửi qua lại

Cả ba nằm trong **Ra lệnh**.

- **Nút lệnh:** bấm **Thêm nút**, đặt tên và ghi việc cần làm, ví dụ "mở Chrome, mở Code, âm lượng 30". Sau đó bấm một cái là chạy. **Sửa nút** để đổi hoặc xóa.
- **Báo về iPhone:** bật một lần, máy sẽ báo khi làm xong việc hoặc cần bạn đồng ý mà bạn không mở trang. Riêng chat Claude đang chờ bạn trả lời thì trang đang mở cũng báo, trừ khi bạn đang mở đúng chat đó. Phải mở trang từ biểu tượng trên màn hình chính, iOS 16.4 trở lên. Thông báo đi qua Apple nhưng đã mã hóa, Apple không đọc được. Nội dung có thể hiện trên màn hình khóa.
- **Ảnh, file:** bấm **Sang Mac** thì file từ iPhone vào thư mục "Từ iPhone" trong thư mục nhà của máy Mac. Bấm **Về iPhone** thì chọn trong 12 file mới nhất ở Desktop, Downloads, Documents, hoặc ra lệnh "gửi file ... về điện thoại". Bấm **Tải**, xong bấm **Lưu**. Giữ trang mở trong lúc gửi.
- **Chữ đã chép:** đưa chữ vừa chép từ máy này sang máy kia rồi dán.
- **File bất kỳ:** bấm **Về iPhone**, rồi **Tìm trong các thư mục** để mở từng thư mục của bạn trên máy. Mục ẩn và file chứa khóa, mật khẩu thì không hiện.
- **Độ nét hình:** để **Tự động** thì mạng chậm máy gửi hình nhẹ hơn, màn hình đứng yên thì nét lại. Có thể chọn luôn nét hoặc luôn nhẹ.
- **Nghe tiếng máy trên iPhone:** bật trong mục Bật tắt nhanh. Đây là tiếng máy đang phát, không phải micro. Không nghe thấy gì thì tắt chế độ im lặng trên iPhone.

### Chat Claude Code

Bấm **Claude** để thấy các chat Claude Code trên máy, mới nhất ở trên. Chat nào đang chờ bạn trả lời thì có dòng vàng.

- **Chat mới**: chọn thư mục dự án rồi nhắn. Khóa iPhone thì Claude vẫn làm tiếp. Nếu đã bật dùng chung với VS Code (xem bên dưới), máy tự mở một tab Claude mới trong VS Code ở thư mục đó và gửi tin vào đấy. Chưa bật, hoặc VS Code không mở được, thì Claude chạy riêng và iPhone báo cho bạn biết.
- Đầu danh sách chat có **Đã dùng trong 5 giờ** và **Đã dùng trong tuần**: phần trăm giới hạn của tài khoản Claude trên máy đó, kèm lúc đặt lại. Ngăn thông tin máy cũng có. Số được làm mới khoảng mỗi phút và không tốn lượt. Dùng khóa API thì không có mục này.
- Claude xin phép thì khung hiện ra giống trong VS Code: lệnh, mô tả, và lý do nếu có hook hỏi lại. Bấm **Có**, **Không**, hoặc gõ vào ô **Bảo Claude làm khác**. **Luôn cho phép** chỉ hiện khi VS Code cũng có lựa chọn đó.
- Dấu **+** để thêm ảnh, tệp từ iPhone, tệp trong dự án, lệnh và skill. Nút giữa để đổi model, độ nghĩ kỹ, quyền, và bật tự chạy tiếp khi bị gián đoạn.
- Chat mới chọn sẵn **Opus 5.6**, nghĩ **Rất cao**, **Toàn quyền**, và bật tự chạy tiếp khi bị gián đoạn. Muốn khác thì bấm nút giữa để đổi trước khi gửi.
- **Toàn quyền** cho Claude chạy mọi lệnh mà không hỏi. Mỗi máy phải cho phép một lần: trong VS Code, mở Settings, tìm `claude skip permissions`, bật **Allow Dangerously Skip Permissions**. Máy chưa bật thì chat mới chọn sẵn **Hỏi trước**.
- Chat cũ giữ quyền và phần tự chạy tiếp của riêng nó. Nhắn tiếp một chat không mở ở đâu cả thì dùng model và mức nghĩ đã chọn cho chat đó, chưa chọn thì là Opus 5.6, Rất cao.
- Bấm micro cạnh nút **Gửi** để đọc thay vì gõ, giống ô Hỏi và ra lệnh: chữ hiện vào ô, xem lại rồi bấm **Gửi**.
- Chat đang mở ở VS Code: lúc nó rảnh, iPhone hỏi bạn có muốn lấy về không. Nút **VS Code** để trả lại. Trên Windows, tab ở VS Code sẽ báo “Claude Code stopped unexpectedly” lúc bị lấy về; nội dung không mất.

**Dùng chung một chat ở cả VS Code và iPhone** (không bắt buộc, làm một lần). Trong VS Code, mở Settings, tìm `claude process wrapper`, dán đường dẫn này vào, rồi đóng và mở lại VS Code:

- Máy Mac: `/Users/<tên của bạn>/Applications/Điều Khiển Mac.app/Contents/Resources/server/cau-noi`
- Máy Ubuntu: `/home/<tên của bạn>/.local/share/dieu-khien/app/server/cau-noi`
- Máy Windows: `C:\Users\<tên của bạn>\AppData\Local\DieuKhien\cau-noi\cau-noi.exe`

Từ đó tin nhắn, câu trả lời và câu xin phép hiện ở cả hai nơi, trả lời ở đâu cũng được. Claude ở VS Code cần bạn đồng ý mà bạn không đang mở chat đó trên iPhone thì iPhone báo sau khoảng 10 giây (nếu đã bật **Báo về iPhone**), bấm vào thông báo là tới thẳng câu hỏi. Chat chưa dùng chung và Claude chạy trong cửa sổ lệnh cũng được báo, nhưng thông báo ghi thêm “Trả lời ở máy” vì iPhone chưa trả lời thay được. Claude ở VS Code làm xong thì iPhone cũng báo, kể cả chat chưa dùng chung, nhưng chỉ khi không có ai ở máy: có người chạm chuột hay bàn phím sau khi Claude xong thì thôi, vừa chạm ngay trước đó thì đợi máy yên một phút. Chat mở từ trước khi dán đường dẫn này thì phải tải lại cửa sổ VS Code rồi mở lại chat mới dùng chung được. **Trước khi gỡ chương trình này, hãy xóa dòng đó trong VS Code**, nếu không Claude trong VS Code sẽ không mở được.

### Bàn di chuột và kéo thả

Bấm nút **Bàn di chuột** ở góc hình là bàn di hiện trong ngăn kéo dưới hình. Bấm lại nút đó để cất đi.

- Kéo để đưa con trỏ, chạm để bấm, chạm hai lần để bấm đúp, giữ để bấm chuột phải, cột bên phải để cuộn.
- Kéo thả bằng một ngón: đưa con trỏ tới thứ cần kéo, bấm **Kéo thả**, kéo trên bàn di, rồi bấm **Thả ra** (hoặc chạm một cái vào bàn di).
- Nhanh hơn, như trên laptop: chạm một cái rồi kéo ngay, nhấc ngón là thả.
- Hoặc giữ **Chuột trái** bằng một ngón và kéo bằng ngón khác.

Chuột của máy hiện trên iPhone là mũi tên to màu đỏ, dù bạn hay người ngồi ở máy đang di. Không thấy nó thì chuột đang ở màn hình khác: bật **Điều khiển** hoặc bấm **Đổi màn** là nó về màn đang xem.

Hình tự đi theo con trỏ khi bạn dùng bàn di.

### Chạm thẳng vào hình

Khi **Điều khiển** đang bật, hình dùng như màn hình cảm ứng:

- Chạm là bấm chuột, chạm hai lần là bấm đúp.
- Giữ tới khi hiện vòng vàng: thả ra là chuột phải, kéo đi là kéo thả hoặc bôi đen chữ. Kéo tới mép thì hình tự trôi theo.
- Vuốt một ngón để cuộn trang. Hình còn phần bị khuất về phía đó thì di hình trước, tới mép mới cuộn. Vuốt hai ngón thì lúc nào cũng là cuộn trang.
- Vuốt nhanh rồi nhấc tay thì hình hay trang trôi thêm một đoạn. Chạm vào là dừng, lần chạm đó không tính là bấm.
- Chụm hai ngón để phóng to, thu nhỏ. Trong lúc di hình, góc trên bên trái hiện bản đồ nhỏ, khung vàng là chỗ đang xem.
- Chạm vào chiếc áo để đưa ứng dụng đó lên trước. Chạm vào áo viền vàng (ứng dụng đang hiện) để ẩn nó đi, chạm lần nữa để hiện lại. Ẩn không làm tắt ứng dụng.

### Nhiều màn hình, khóa và mở khóa

- Máy có từ hai màn hình thì ở cuối trang có nút **Chuyển cửa sổ sang màn kia**: đưa cửa sổ đang dùng sang màn kế tiếp, hình trên iPhone đi theo. Trên Mac, cửa sổ đang toàn màn hình thì không dời được.
- **Khóa máy** ở góc trái dưới khung hình, chạm hai lần để khóa, không cần bật Điều khiển. Đang phóng to thì nút ẩn đi. Khi máy khóa, giữa khung hình trên iPhone hiện ô **Mật khẩu máy**: nhập rồi bấm **Mở khóa**. Màn hình tại chỗ cũng mở theo, nên người ngồi đó nhìn thấy. Trên Windows phải đồng ý bật phần này lúc cài.
- Máy đang khóa mà bấm **Điều khiển**, **Gõ chữ** hay **Đổi màn** thì iPhone đưa tới ô mật khẩu máy. Mở khóa từ iPhone rồi rời trang quá 2 phút thì máy tự khóa lại, kể cả khi có người đang ngồi ở bàn. Mở khóa tại bàn thì không tự khóa.
- Máy vừa khởi động lại mà chưa ai đăng nhập thì vẫn phải đăng nhập tại máy.

## Dùng khi ra ngoài

Cài Tailscale trên máy Mac, địa chỉ có dạng **https://100.x.x.x:8443**. Địa chỉ này dùng được cả trong lẫn ngoài văn phòng.

- iPhone cần cài Tailscale, đăng nhập cùng tài khoản và đang bật.
- Lần đầu mở địa chỉ này, nhập lại mật khẩu một lần rồi thêm vào màn hình chính.
- Tailscale bắt đăng nhập lại trên máy Mac sau khoảng 6 tháng. Muốn bỏ, vào trang quản lý Tailscale, mục Machines, chọn máy Mac, rồi Disable key expiry.
- Máy Mac khởi động lại thì phải có người đăng nhập tại máy, sau đó mới kết nối được.

Đừng mở cổng trên router hay đưa trang này lên internet công khai.

## Thêm máy Ubuntu

iPhone nối thẳng với máy Ubuntu, không đi qua máy Mac. Trên màn hình chính sẽ có thêm một biểu tượng **Máy Ubuntu**, cách dùng giống hệt máy Mac. Cần Ubuntu 22.04, hoặc từ 24.04 trở lên, màn hình GNOME mặc định.

**Trên máy Ubuntu**

1. Lấy bộ cài. File nằm ở `build/cai-ubuntu.sh` trên máy Mac (chưa có thì chạy `npm run goi-ubuntu`), chép sang bằng USB, Zalo hay cách nào cũng được.
2. Mở Terminal ở chỗ để file, chạy `bash cai-ubuntu.sh`. Máy hỏi gì thì trả lời: mật khẩu máy, đăng nhập Tailscale cùng tài khoản với iPhone, có cài Claude không.
3. **Đăng xuất Ubuntu rồi đăng nhập lại** một lần.

**Trên iPhone** (đang bật Tailscale)

4. Mở Safari, vào địa chỉ `http://100.x.x.x:8442` mà bộ cài in ra, làm theo 4 bước trên trang đó.

Khác với máy Mac:

- Ubuntu mặc định tự khóa sau 5 phút không dùng, đổi trong Cài đặt, Quyền riêng tư, Khóa màn hình.
- Trong Terminal, nút Chép lấy phần đang bôi đen, không lỡ dừng lệnh đang chạy.
- Ô chữ của vài ứng dụng cũ không nhận chữ trực tiếp thì máy dán hộ, xong trả lại chữ bạn đang chép (nếu đang chép ảnh thì phải chép lại).
- Biểu tượng điện thoại ở thanh trên cùng: ghép điện thoại mới, gỡ mọi điện thoại, khởi động lại. Khi iPhone đang xem, Ubuntu hiện thêm dấu đang chia sẻ màn hình.
- Lệnh trong Terminal của Ubuntu: `dieu-khien khoi-dong-lai`, `bat-lai` (khi iPhone nhắc), `nhat-ky`, `go-bo` (gỡ hết). Cập nhật thì chạy lại bộ cài mới, iPhone đã ghép vẫn giữ.
- Vào từ iPhone bằng chính mật khẩu đăng nhập Ubuntu, không đặt mật khẩu riêng. Đổi mật khẩu Ubuntu thì dùng mật khẩu mới. Mất điện thoại thì vừa gỡ điện thoại, vừa đổi mật khẩu Ubuntu. Chỉ đổi mật khẩu thì Face ID đã bật vẫn vào được.
- **Vào bằng Face ID** (chỉ máy Ubuntu, cần Tailscale): trang `http://100.x.x.x:8442` đưa iPhone sang địa chỉ dạng tên, vì Face ID không chạy ở địa chỉ số. Vào bằng mật khẩu một lần, mở **Ra lệnh**, mục Gửi qua lại, bật **Vào bằng Face ID**. Từ đó ai mở trang cũng phải quét Face ID, hoặc bấm **Dùng mật khẩu** rồi nhập mật khẩu máy. Safari có khi bắt chạm nút biểu tượng Face ID trước. Qua Face ID rồi thì Ra lệnh và Claude dùng được ngay dù máy đang khóa.
- **Hỏng Face ID hoặc thêm điện thoại mới:** bấm **Dùng mật khẩu**, nhập mật khẩu máy, rồi bật lại Face ID ở Ra lệnh. Ai biết mật khẩu máy và vào được mạng của bạn cũng vào được trang, nên đặt mật khẩu khó đoán.
- iPhone đã dùng từ trước cũng làm theo trang đó một lần: cài thêm chứng chỉ **Face ID**, thêm biểu tượng mới, bật lại thông báo ở biểu tượng mới rồi xóa biểu tượng cũ. Địa chỉ cũ không quét được Face ID, chỉ vào bằng mật khẩu hoặc mã 8 số.

**Nếu máy Ubuntu đang dùng bản cũ (platform-remote):** hai bản dùng cổng khác nhau nên chạy song song được. Khi bản mới đã chạy tốt, vào thư mục bản cũ chạy `./server.py bo-tu-chay`, rồi đổi đường dẫn `claude process wrapper` trong VS Code sang đường dẫn mới ở mục Chat Claude Code. Làm xong hai việc đó mới xóa thư mục cũ.

## Thêm máy Windows

iPhone nối thẳng với máy Windows, không đi qua máy Mac. Cần Windows 10 (bản 1809 trở lên) hoặc Windows 11. **Phần này mới viết xong, chưa được thử trên máy Windows thật.**

**Trên máy Windows**

1. Lấy file `build/cai-windows.zip` trên máy Mac (chưa có thì chạy `npm run goi-windows`), chép sang máy Windows.
2. Bấm chuột phải vào file, chọn **Giải nén tất cả**. Mở thư mục vừa giải nén, bấm đúp **cai-dat.cmd**. Nếu Windows báo "Windows đã bảo vệ PC của bạn", bấm **Thông tin thêm**, rồi **Vẫn chạy**.
3. Làm theo các bước hiện ra: bấm **Có** khi Windows hỏi quyền mở tường lửa, đồng ý bật mở khóa từ iPhone (hỏi quyền thêm một lần), đặt mật khẩu để vào từ iPhone, đăng nhập Tailscale cùng tài khoản với iPhone, chọn có cài Claude không.

**Trên iPhone** (đang bật Tailscale)

4. Mở Safari, vào địa chỉ `http://100.x.x.x:8442` mà bộ cài in ra, làm theo các bước trên trang đó.

Khác với máy Mac:

- Biểu tượng điện thoại nằm cạnh đồng hồ, có thể bị giấu sau mũi tên nhỏ. Bấm vào để ghép điện thoại, lấy chứng chỉ, đặt mật khẩu, gỡ mọi điện thoại, xem nhật ký, khởi động lại.
- Mở khóa từ iPhone: nhập đúng thứ màn hình khóa đang hỏi, mật khẩu hoặc mã PIN. Sai nhiều lần thì Windows tạm chặn như khi gõ tại máy. Phần này là một dịch vụ riêng chạy bằng quyền hệ thống, chỉ có khi bạn đồng ý lúc cài.
- Đang hiện bảng hỏi quyền quản trị thì iPhone không xem và không bấm được. Phải làm tại máy.
- Cửa sổ chạy bằng quyền quản trị, ví dụ Task Manager, có thể không nhận chuột và phím từ iPhone.
- Trong mục Ra lệnh, Claude muốn xem hay chạy lệnh gì đều hỏi bạn trước, vì Windows chưa có phần khóa an toàn như Mac và Ubuntu. Đọc lệnh rồi mới bấm **Đồng ý**.
- Bật tắt Wi-Fi: đang vào mạng bằng Wi-Fi, hoặc không chắc, thì máy không cho tắt để iPhone khỏi mất kết nối.
- Nếu dùng chung Wi-Fi mà không qua Tailscale, mạng đó phải được Windows đặt là **Mạng riêng tư**.
- Cập nhật: chạy bộ cài mới, mật khẩu và iPhone đã ghép vẫn giữ. Gỡ: xóa dòng `claude process wrapper` trong VS Code (nếu đã đặt) và đóng VS Code, rồi vào Cài đặt, Ứng dụng, chọn **Điều Khiển Windows**, Gỡ cài đặt.

## Thêm điện thoại Android

Xem và chạm vào điện thoại Android từ iPhone. Cần Android 11 trở lên. **Phần này mới viết xong, chưa được thử trên điện thoại thật.**

1. **Cài ứng dụng.** File nằm ở `build/dieu-khien-android.apk` trên máy Mac (chưa có thì chạy `npm run goi-android`, lần đầu tải khoảng 400 MB vào thư mục `build`). Gửi file sang điện thoại qua cáp USB hoặc Google Drive, mở file và cho phép cài từ nguồn này.
2. **Trên điện thoại Android**, mở ứng dụng Điều Khiển Android và làm lần lượt:
   - Đặt mật khẩu.
   - Bật quyền Trợ năng. Nếu máy báo cài đặt bị hạn chế, mở Thông tin ứng dụng, bấm dấu ba chấm, chọn cho phép rồi bật lại.
   - Bấm **Bắt đầu chia sẻ** và đồng ý chia sẻ cả màn hình.
3. **Trên iPhone**, bật Tailscale ở cả hai máy, dùng Safari mở địa chỉ `http://100.x.x.x:8442` ghi trong ứng dụng rồi làm theo trang đó. Không dùng Tailscale thì bấm **Gửi chứng chỉ sang iPhone**, rồi mở địa chỉ Wi-Fi ghi trong ứng dụng.

Cách dùng: chạm là chạm, vuốt là cuộn, giữ rồi thả là nhấn giữ, giữ rồi kéo là kéo thả. Trong **Gõ chữ**, bấm "Thêm phím" để có Quay lại, Màn chính và Gần đây.

Cần biết trước:

- Mỗi lần dừng chia sẻ hoặc khởi động lại điện thoại, phải cầm máy đồng ý lại. Đây là quy định của Android.
- Nhiều máy đời mới tự dừng chia sẻ khi khóa màn hình. Có thể bật "Giữ màn hình luôn sáng khi đang chia sẻ", nhưng sẽ tốn pin và ai cầm máy cũng dùng được.
- Ô mật khẩu và ứng dụng chặn chụp màn hình, như ngân hàng, có thể hiện màu đen.
- Chưa có: bàn di, nghe tiếng, Ra lệnh, Claude và gửi file.
- Khi dùng mạng di động thì phải qua Tailscale.
- Mất iPhone thì mở ứng dụng trên điện thoại Android và bấm **Gỡ mọi iPhone**.
- Khóa ký ứng dụng nằm ở `Thư viện/Application Support/DieuKhienMac/android` trên máy Mac. Nên chép một bản cất đi: mất khóa thì muốn cập nhật phải gỡ ứng dụng ra cài lại.

## Nên biết

- Máy Mac được giữ thức để điện thoại luôn nối được. Màn hình vẫn tắt như thường. Nếu máy tắt nguồn thì không nối được.
- Mất điện thoại: bấm biểu tượng trên thanh menu, chọn **Gỡ mọi điện thoại**. Mật khẩu cũng bị xóa theo, vì điện thoại có thể đã lưu nó, nên bạn cần đặt mật khẩu mới.
- Biểu tượng trên thanh menu đổi hình khi có điện thoại đang xem.
- Mục "Vừa làm" chỉ nằm trong bộ nhớ, tắt ứng dụng là mất, không ghi ra đĩa.
- Sửa giao diện hoặc phần máy chủ xong thì chạy `npm run cap-nhat`, không phải cấp lại quyền. Chỉ khi sửa `mac/main.swift` mới cần `npm run cai-dat`, và lúc đó macOS sẽ hỏi lại hai quyền ở bước 2.
- macOS thỉnh thoảng hỏi lại có cho ghi màn hình tiếp không. Chọn cho phép.
- Gỡ hoàn toàn: `npm run go-bo`.

## Trong thư mục có gì

- `mac/`, `ubuntu/`, `windows/`, `android/`: phần chạy riêng trên từng loại máy (chụp màn hình, chuột, bàn phím, biểu tượng)
- `scripts/`: các lệnh cài và gói
- `server/`: phần dùng chung cho Mac, Ubuntu, Windows: nhận kết nối, kiểm tra điện thoại, ra lệnh, thông báo và chuyển file
- `public/`: giao diện trên iPhone, dùng chung cho mọi máy
- `test/`: kiểm tra tự động, chạy bằng `npm test`
- `kb/`: sổ ghi hiện trạng, yêu cầu và các quyết định, để lần sau làm tiếp
