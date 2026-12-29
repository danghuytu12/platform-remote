// Mac vào từ iPhone bằng chính mật khẩu đăng nhập máy, không còn mật khẩu riêng. Chạy: npm run mat-khau để xóa mật khẩu riêng của bản trước.
import { dataDir } from '../server/system.mjs';
import { clearPassword } from '../server/password.mjs';

clearPassword(dataDir);
console.log('iPhone vào bằng mật khẩu đăng nhập máy Mac. Muốn đổi thì vào Cài đặt hệ thống, Người dùng & Nhóm.');
