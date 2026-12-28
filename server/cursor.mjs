// Mac: chạy công cụ nhỏ báo chỗ con trỏ trong lúc điện thoại đang xem, kể cả khi người ngồi ở máy tự di chuột.
// Để ngoài ứng dụng chính vì đổi ứng dụng chính thì macOS bắt cấp lại quyền. Ubuntu và Windows thì phần chạy trên máy tự báo.
import { spawn } from 'node:child_process';
import { eachLine } from './wire.mjs';

export function cursorTool(tools, tell) {
  let child = null;
  return (on) => {
    if (on === Boolean(child)) return;
    if (!on) { child.stdin.end(); child = null; return; } // công cụ tự thoát khi đầu vào đóng, cả lúc máy chủ tắt đột ngột
    const mine = child = spawn(tools, ['cursor'], { stdio: ['pipe', 'pipe', 'ignore'] });
    const gone = () => { if (child === mine) child = null; };
    mine.stdin.on('error', () => {});
    mine.on('error', (err) => { console.error('Không xem được chỗ con trỏ:', err.message); gone(); });
    mine.on('close', gone);
    eachLine(mine.stdout, (line) => {
      const [display, x, y] = line.split(' ').map(Number);
      if (child === mine && Number.isInteger(display) && x >= 0 && x <= 1 && y >= 0 && y <= 1) tell({ t: 'cursor', display, x, y });
    });
  };
}
