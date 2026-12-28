# Dùng chung chat với VS Code

**Chọn:** VS Code mở Claude qua `bridge.py` (cài đặt có sẵn `claudeCode.claudeProcessWrapper`). Điện thoại nối vào đúng Claude đó, nên
tin nhắn và câu trả lời hiện ở cả hai nơi. Người dùng đồng ý thêm dòng cài đặt này ngày 2026-12-28.

**Vì sao:** trước đây điện thoại chạy một Claude riêng. Mỗi chat chỉ một Claude giữ được, nên tab ở VS Code đứng yên và không hiện tin mới.

**Quy ước:** Claude xin phép thì cả hai nơi cùng hỏi, nơi nào trả lời trước thì tính, nơi kia cất câu hỏi đi.

**Đánh đổi:** VS Code phụ thuộc vào tệp `bridge.py`. Tệp mất hoặc đổi chỗ thì Claude trong VS Code không mở được, cho tới khi sửa hoặc bỏ dòng cài đặt.
