// Đặt mật khẩu cố định trong Terminal, chữ gõ không hiện ra. Chạy: dieu-khien mat-khau   (xóa: dieu-khien mat-khau xoa)
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { clearPassword, problemWith, savePassword } from './server/password.mjs';
import { dataDir } from './server/system.mjs';

if (process.argv[2] === 'xoa') { clearPassword(dataDir); console.log('Đã xóa mật khẩu. Giờ chỉ ghép được bằng mã 8 số.'); process.exit(0); }
if (!process.stdin.isTTY) { console.log('Mở Terminal và chạy: dieu-khien mat-khau'); process.exit(2); }

const rl = createInterface({ input: process.stdin, output: new Writable({ write: (_c, _e, done) => done() }), terminal: true });
rl.on('SIGINT', () => { console.log('\nChưa đặt mật khẩu.'); process.exit(2); });
const ask = async (text) => { process.stdout.write(text); const pw = await rl.question(''); process.stdout.write('\n'); return pw; };

console.log('Đặt mật khẩu để vào từ iPhone: ít nhất 8 ký tự, có chữ cái, không dấu. Chữ gõ sẽ không hiện ra.');
for (;;) {
  const pw = await ask('Mật khẩu: ');
  const problem = problemWith(pw);
  if (problem) { console.log(problem); continue; }
  if (await ask('Nhập lại: ') !== pw) { console.log('Hai lần nhập chưa giống nhau.'); continue; }
  await savePassword(dataDir, pw);
  break;
}
rl.close();
console.log('Đã đặt mật khẩu.');
