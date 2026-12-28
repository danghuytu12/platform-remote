// Đặt mật khẩu cố định bằng hộp thoại trên Mac. Chạy: npm run mat-khau   (xóa: npm run mat-khau -- xoa)
import { execFileSync } from 'node:child_process';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { clearPassword, problemWith, savePassword } from '../server/password.mjs';

const dir = process.env.DKM_DATA ?? join(homedir(), 'Library/Application Support/DieuKhienMac');
if (process.argv[2] === 'xoa') { clearPassword(dir); console.log('Đã xóa mật khẩu. Giờ chỉ ghép được bằng mã 8 số.'); process.exit(0); }

const script = (body) => execFileSync('/usr/bin/osascript', ['-e', `activate\n${body}`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).replace(/\n$/, '');
function ask(text) {
  try {
    const out = script(`set r to display dialog ${JSON.stringify(text)} default answer "" with hidden answer buttons {"Hủy", "Tiếp tục"} default button 2 cancel button 1 with title "Điều Khiển Mac" giving up after 900
if gave up of r then error number -128
return text returned of r`);
    return out;
  } catch { console.log('Chưa đặt mật khẩu: hộp thoại đã đóng.'); process.exit(2); }
}

let note = '';
for (;;) {
  const pw = ask(`${note}Đặt mật khẩu để vào từ iPhone.\n\nÍt nhất 8 ký tự, có chữ cái, không dấu.`);
  const problem = problemWith(pw);
  if (problem) { note = `${problem}\n\n`; continue; }
  if (ask('Nhập lại mật khẩu một lần nữa.') !== pw) { note = 'Hai lần nhập chưa giống nhau.\n\n'; continue; }
  await savePassword(dir, pw);
  break;
}
console.log('Đã đặt mật khẩu.');
script('display dialog "Đã đặt mật khẩu. Trên iPhone, mở ứng dụng và nhập mật khẩu này." buttons {"Xong"} default button 1 with title "Điều Khiển Mac" giving up after 60');
