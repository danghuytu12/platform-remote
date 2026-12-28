// Trang nhỏ để iPhone lấy chứng chỉ của máy này. Chỉ mở ở địa chỉ Tailscale, vì đường đó đã được mã hóa:
// trong Wi-Fi thường, người khác có thể tráo chứng chỉ giữa đường.
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { networkInterfaces } from 'node:os';

export const isTailscale = (ip) => { const [a, b] = ip.split('.').map(Number); return a === 100 && b >= 64 && b < 128; };
const address = () => Object.values(networkInterfaces()).flat().find((a) => a.family === 'IPv4' && isTailscale(a.address))?.address;

const page = (home) => `<!DOCTYPE html><html lang="vi"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Nối iPhone với máy Mac</title>
<style>body{font:17px/1.5 -apple-system,sans-serif;max-width:34rem;margin:0 auto;padding:2rem 1.25rem;color:#101013}a.b{display:block;background:#c8102e;color:#fff;text-align:center;padding:.9rem;border-radius:.6rem;text-decoration:none;font-weight:600}li{margin:.8rem 0}</style>
<h1>Nối iPhone với máy Mac</h1>
<ol><li><a class="b" href="/chung-chi.crt">Tải chứng chỉ</a>Safari hỏi thì chọn Cho phép.</li>
<li>Mở Cài đặt, bấm <b>Đã tải về hồ sơ</b> ở trên cùng, chọn Cài đặt.</li>
<li>Vào Cài đặt chung, Giới thiệu, Cài đặt tin cậy chứng nhận, bật <b>Dieu Khien Mac</b>.</li>
<li>Quay lại đây, <a href="${home}">mở máy Mac</a>. Bấm Chia sẻ, chọn Thêm vào MH chính.</li></ol></html>`;

export function serveCertificate(caPath, port, listenPort = 8442) {
  let server = null;
  let at = null;
  const check = () => {
    const ip = address();
    if (ip === at) return;
    server?.close();
    server = null;
    at = ip;
    if (!ip) return;
    server = createServer((req, res) => {
      const crt = req.url === '/chung-chi.crt';
      if (req.method !== 'GET' || (!crt && req.url !== '/')) { res.writeHead(404).end(); return; }
      res.writeHead(200, { 'Content-Type': crt ? 'application/x-x509-ca-cert' : 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
      res.end(crt ? readFileSync(caPath) : page(`https://${ip}${port}`));
    });
    server.on('error', (err) => { console.error('Không mở được trang chứng chỉ:', err.message); at = null; });
    server.listen(listenPort, ip);
  };
  check();
  setInterval(check, 15_000).unref(); // Tailscale có thể bật sau
}
