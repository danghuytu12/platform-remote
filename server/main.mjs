// Được phần Mac mở kèm. Đọc hình và trạng thái từ stdin, gửi lệnh ra stdout, ghi nhật ký ra stderr.
import { createServer } from 'node:https';
import { join } from 'node:path';
import { createSecureContext } from 'node:tls';
import { createApp } from './app.mjs';
import { Auth } from './auth.mjs';
import { Chats } from './chats.mjs';
import { machineStats, setBusy } from './machine.mjs';
import { MachineGate, PasswordGate, clearPassword } from './password.mjs';
import { Faces, tailscaleName } from './face.mjs';
import { Commands, loginPath } from './commands.mjs';
import { Push } from './push.mjs';
import { Shortcuts } from './store.mjs';
import { serveCertificate } from './certificate.mjs';
import { cursorTool } from './cursor.mjs';
import { OS, WINDOWS, dataDir, localName } from './system.mjs';
import { Certs } from './tls.mjs';
import { Transfer } from './transfer.mjs';
import { NO_KEYBOARD, TypingSession, keyboardTool } from './typing.mjs';
import { FrameParser } from './wire.mjs';

const port = Number(process.env.DKM_PORT ?? 8443);
const hostname = localName();
const tools = process.env.DKM_TOOLS ?? join(import.meta.dirname, { mac: '../bin/tools', ubuntu: '../tools.py', windows: '../DieuKhien.exe' }[OS]);
const send = (msg) => process.stdout.write(`${JSON.stringify(msg)}\n`);

const auth = new Auth(dataDir);
const typing = new TypingSession(OS !== 'mac' ? NO_KEYBOARD : keyboardTool(process.env.DKM_KEYBOARD ?? join(import.meta.dirname, '../bin/keyboard')));
process.on('exit', () => typing.endNow());
const certs = new Certs(dataDir, hostname);
const push = new Push(dataDir);
const faces = OS === 'ubuntu' ? new Faces(dataDir) : null; // các máy khác chưa có đường đưa chứng chỉ này sang iPhone
const transfer = new Transfer({ tools });
const commands = new Commands({
  offer: (path) => transfer.offer(path),
  keepShot: (jpeg) => transfer.keepShot(jpeg),
  notify: (title, body) => push.send(title, body),
  lastSeen: () => app.lastSeen(),
  tools,
  about: () => app.about(),
  screen: { list: () => app.screen.list(), front: () => app.screen.front(), terminal: () => app.screen.terminal(), shot: (d) => app.screen.shot(d), input: (e) => app.screen.input(e) },
  lock: () => app.canControl() && (send({ t: 'lock' }), true),
});
const chats = new Chats({ dir: dataDir, path: loginPath, notify: (title, body, chat) => push.send(title, body, { chat }), lastSeen: () => app.lastSeen(), touchedAt: () => app.touchedAt() }).start();
const followCursor = OS === 'mac' ? cursorTool(tools, (msg) => app.onMac(msg)) : () => {};
const app = createApp({
  chats, os: OS,
  faces, faceGuide: () => guide?.() ?? null,
  auth, password: OS === 'ubuntu' ? new MachineGate(join(import.meta.dirname, '../mat-khau.py')) : new PasswordGate(dataDir), typing, commands, transfer, push, shortcuts: new Shortcuts(dataDir), send, machineStats,
  publicDir: join(import.meta.dirname, '../public'),
  onClients: (viewing) => { send({ t: 'viewing', on: viewing }); followCursor(viewing); },
});

/** Tên Tailscale của máy và chứng chỉ riêng cho tên đó. Địa chỉ số vẫn dùng chứng chỉ cũ, nên iPhone đang vào không bị ảnh hưởng. */
let named = null; // { host, caPath, home, certs, context }
async function syncName() {
  const host = faces && await tailscaleName();
  if (!host) return; // Tailscale đang tắt thì giữ tên đã biết
  const own = named?.host === host ? named.certs : new Certs(dataDir, host, undefined, host);
  const c = own.current([]);
  if (named?.host === host && !c.changed) return;
  named = { host, caPath: own.caPath, home: `https://${hostname}:${port}`, certs: own, context: createSecureContext({ key: c.key, cert: c.cert, minVersion: 'TLSv1.2' }) };
  faces.host = host;
}
const syncNameSafely = () => syncName().catch((err) => console.error('Không chuẩn bị được địa chỉ cho Face ID:', err.message));
await syncNameSafely();

const { key, cert } = certs.current();
const SNICallback = (name, done) => done(null, name.toLowerCase() === named?.host ? named.context : undefined);
const server = createServer({ key, cert, minVersion: 'TLSv1.2', SNICallback }, app.listener);
server.requestTimeout = 60 * 60_000; // file lớn qua mạng chậm
server.keepAliveTimeout = 90_000; // ngừng tay vài giây rồi chạm tiếp thì khỏi phải bắt tay lại từ đầu, đỡ ba lượt đi về
server.on('error', (err) => { console.error('Không mở được cổng', port, err.message); process.exit(1); });
server.listen(port, '0.0.0.0', () => {
  send({ t: 'ready', url: `https://${hostname}:${port}`, ca: certs.caPath, devices: auth.deviceCount });
  console.error(new Date().toISOString(), `Đang chạy ở https://${hostname}:${port}`);
});
setInterval(() => {
  syncNameSafely();
  try {
    const c = certs.current();
    if (c.changed) server.setSecureContext({ key: c.key, cert: c.cert, minVersion: 'TLSv1.2' });
  } catch (err) { console.error('Không làm mới được chứng chỉ:', err.message); }
}, 60_000).unref();
const guide = OS !== 'mac' ? serveCertificate(certs.caPath, `:${port}`, () => named) : null;

const parser = new FrameParser((type, body) => {
  if (type === 1) return app.onFrame(body.readUInt32BE(0), body.subarray(4));
  if (type === 3) return app.onSound(body);
  if (type === 4) return app.onVideo(body.readUInt32BE(0), body[4] === 1, body.subarray(5));
  const msg = JSON.parse(body.toString('utf8'));
  if (msg.t === 'pair') send({ t: 'code', ...auth.startPairing() });
  else if (msg.t === 'revoke') {
    auth.revokeAll();
    push.clear();
    faces?.clear();
    clearPassword(dataDir); // điện thoại bị mất có thể đã lưu mật khẩu
    send({ t: 'revoked' });
  }
  else if (msg.t === 'busy') setBusy(msg.ps);
  else app.onMac(msg);
});
let fresh = WINDOWS;
process.stdin.on('data', (c) => {
  // .NET có khi tự chèn ba byte đánh dấu UTF-8 vào đầu ống dẫn.
  if (fresh && c[0] === 0xef) c = c.subarray(3);
  fresh = false;
  parser.push(c);
});
/** Nhả cổng ngay để bản mới mở được, rồi cho các chat đang chạy vài giây ghi nốt nhật ký. */
let leaving = false;
function leave() {
  if (leaving) return;
  leaving = true;
  server.close();
  server.closeAllConnections();
  setTimeout(() => process.exit(0), 5000);
  chats.close().finally(() => process.exit(0));
}
process.on('SIGTERM', leave);
process.stdin.on('end', leave);
