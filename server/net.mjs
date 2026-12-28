import { BlockList } from 'node:net';
import { networkInterfaces } from 'node:os';

const priv = new BlockList();
priv.addSubnet('10.0.0.0', 8);
priv.addSubnet('172.16.0.0', 12);
priv.addSubnet('192.168.0.0', 16);
priv.addSubnet('100.64.0.0', 10); // Tailscale
priv.addSubnet('127.0.0.0', 8);
priv.addSubnet('169.254.0.0', 16);

/** Địa chỉ thuộc các dải mạng riêng chuẩn. */
export function isPrivateAddress(ip = '') {
  const v4 = ip.replace(/^::ffff:/, '');
  return /^\d+\.\d+\.\d+\.\d+$/.test(v4) && priv.check(v4);
}

/**
 * Chỉ nhận kết nối từ mạng riêng, kể cả khi router lỡ mở cổng ra internet.
 * Có nơi dùng dải địa chỉ công cộng cho mạng nội bộ (ví dụ 192.188.45.x),
 * nên máy nằm cùng mạng với một cổng mạng của máy này cũng được nhận.
 */
export function isLocalPeer(ip = '', interfaces = networkInterfaces()) {
  if (isPrivateAddress(ip)) return true;
  const v4 = ip.replace(/^::ffff:/, '');
  if (!/^\d+\.\d+\.\d+\.\d+$/.test(v4)) return false;
  const own = new BlockList();
  for (const a of Object.values(interfaces).flat()) {
    const bits = Number(a.cidr?.split('/')[1]);
    if (a.family === 'IPv4' && !a.internal && bits >= 16) own.addSubnet(a.address, bits);
  }
  return own.check(v4);
}
