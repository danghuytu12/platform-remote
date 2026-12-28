# Chạy chat Claude Code từ điện thoại bằng cách nào

**Chọn:** công cụ tự chạy `claude` cho từng chat và nói chuyện bằng JSON (`--input-format stream-json --permission-prompt-tool stdio`).
Đây là đường mà bộ công cụ chính thức của Claude Code dùng, nên có đủ chữ hiện dần, xin phép, hỏi ý kiến, dừng và đổi chế độ.

**Mỗi lúc một nơi giữ chat.** Hai tiến trình cùng giữ một chat thì mỗi bên nhớ một kiểu và chat tách nhánh. Vì vậy:

- Chat rảnh ở VS Code: hỏi người dùng, rồi cho tiến trình Claude ở VS Code thoát. Đã thử: nhắn lại ở VS Code thì nó tự chạy lại và nhớ đủ.
- Chat đang chạy ở VS Code thì không lấy, vì sẽ mất việc đang làm.
- Điện thoại xong mà VS Code mở chat đó thì công cụ tự nhả. Rảnh 10 phút cũng nhả.

**Quyền:** giữ đúng chế độ của chat. "Không hỏi gì" chỉ hiện khi người dùng đã tự bật trong VS Code.

**Điều cần nhớ:**

- Tin gửi đúng lúc tiến trình bị tắt từ bên ngoài sẽ mất, nên phải báo lại nội dung tin đó cho người dùng gửi lại.
- Nhật ký của chat mới có vài dòng đầu chưa ghi thư mục: phải đọc lại, không nhớ luôn là trống.
- Kết quả của lệnh như `/usage` không nằm trong nhật ký, phải giữ riêng để hiện.
