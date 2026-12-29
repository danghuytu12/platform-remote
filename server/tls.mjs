// Tạo chứng chỉ riêng cho máy này. Chứng chỉ gốc bị giới hạn: chỉ dùng được cho
// tên miền .local và địa chỉ mạng riêng, nên không thể giả các trang web khác.
import { execFileSync } from 'node:child_process';
import { X509Certificate, createHash, createPrivateKey, createPublicKey, generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync, chmodSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { join } from 'node:path';
import { isPrivateAddress } from './net.mjs';
import { WINDOWS } from './system.mjs';

const openssl = (args) => execFileSync('/usr/bin/openssl', args, { stdio: ['ignore', 'pipe', 'pipe'] });

// --- Tự viết chứng chỉ, vì Windows không có sẵn openssl ---

/** Một mục DER: loại, độ dài, nội dung. */
function der(tag, ...parts) {
  const body = Buffer.concat(parts);
  if (body.length < 128) return Buffer.concat([Buffer.from([tag, body.length]), body]);
  const size = Buffer.from(body.length.toString(16).padStart(body.length > 0xffff ? 6 : body.length > 0xff ? 4 : 2, '0'), 'hex');
  return Buffer.concat([Buffer.from([tag, 0x80 | size.length]), size, body]);
}
const seq = (...parts) => der(0x30, ...parts);
const oid = (hex) => der(0x06, Buffer.from(hex, 'hex'));
const bits = (unused, bytes) => der(0x03, Buffer.from([unused]), bytes);
const YES = der(0x01, Buffer.from([0xff]));
const RSA_SHA256 = seq(oid('2a864886f70d01010b'), der(0x05));
const common = (cn) => seq(der(0x31, seq(oid('550403'), der(0x0c, Buffer.from(cn))))); // CN
const utc = (ms) => der(0x17, Buffer.from(`${new Date(ms).toISOString().replace(/[-:T]/g, '').slice(2, 14)}Z`)); // hai số cuối của năm, đủ dùng tới 2049
const ext = (id, critical, value) => seq(oid(id), ...(critical ? [YES] : []), der(0x04, value));
const ipBytes = (ip) => Buffer.from(ip.split('.').map(Number));
/** Dấu riêng của khóa: băm phần khóa nằm trong SPKI. */
const keyId = (key) => createHash('sha1').update(createPublicKey(key).export({ type: 'pkcs1', format: 'der' })).digest();

function certificate({ subject, issuer, key, signer, days, extensions }) {
  const serial = randomBytes(16);
  serial[0] = (serial[0] & 0x7f) | 0x40; // số dương, không có số 0 ở đầu
  const now = Date.now();
  const body = seq(der(0xa0, der(0x02, Buffer.from([2]))), der(0x02, serial), RSA_SHA256, common(issuer),
    seq(utc(now - 3600_000), utc(now + days * 864e5)), common(subject), createPublicKey(key).export({ type: 'spki', format: 'der' }), der(0xa3, seq(...extensions)));
  const full = seq(body, RSA_SHA256, bits(0, sign('sha256', body, signer)));
  return `-----BEGIN CERTIFICATE-----\n${full.toString('base64').match(/.{1,64}/g).join('\n')}\n-----END CERTIFICATE-----\n`;
}

const newKey = () => generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey;
const pem = (key) => key.export({ type: 'pkcs8', format: 'pem' });
const ALLOWED = [['10.0.0.0', '255.0.0.0'], ['172.16.0.0', '255.240.0.0'], ['192.168.0.0', '255.255.0.0'], ['100.64.0.0', '255.192.0.0'], ['127.0.0.0', '255.0.0.0']];

/** Chứng chỉ gốc, cùng giới hạn như bản openssl ở dưới. domain: chỉ dùng được cho tên này. */
export function ownCA(name, domain = 'local') {
  const key = newKey();
  const crt = certificate({ subject: name, issuer: name, key, signer: key, days: 3650, extensions: [
    ext('551d13', true, seq(YES, der(0x02, Buffer.from([0])))), // là chứng chỉ gốc, không ký được chứng chỉ gốc khác
    ext('551d0f', true, bits(1, Buffer.from([0x06]))), // chỉ để ký
    ext('551d0e', false, der(0x04, keyId(key))),
    ext('551d1e', true, seq(der(0xa0, seq(der(0x82, Buffer.from(domain))), ...ALLOWED.map(([ip, mask]) => seq(der(0x87, ipBytes(ip), ipBytes(mask))))))),
  ] });
  return { key: pem(key), crt };
}

export function ownLeaf(ca, issuer, hostname, ips) {
  const key = newKey();
  const signer = createPrivateKey(ca.key);
  const crt = certificate({ subject: hostname.slice(0, 64), issuer, key, signer, days: 397, extensions: [
    ext('551d13', true, seq()),
    ext('551d0f', true, bits(5, Buffer.from([0xa0]))), // ký và trao khóa
    ext('551d25', false, seq(oid('2b06010505070301'))), // chỉ cho máy chủ web
    ext('551d23', false, seq(der(0x80, keyId(signer)))),
    ext('551d11', false, seq(der(0x82, Buffer.from(hostname)), ...['127.0.0.1', ...ips].map((ip) => der(0x87, ipBytes(ip))))),
  ] });
  return { key: pem(key), crt };
}

export function privateIPv4s() {
  return Object.values(networkInterfaces()).flat()
    .filter((a) => a.family === 'IPv4' && !a.internal && isPrivateAddress(a.address))
    .map((a) => a.address).sort();
}

export class Certs {
  #own; #domain;
  /** own: tự viết chứng chỉ, không gọi openssl. domain: chứng chỉ gốc chỉ dùng được cho tên này. */
  constructor(dataDir, hostname, own = WINDOWS, domain = 'local') {
    this.#own = own;
    this.#domain = domain;
    this.dir = join(dataDir, domain === 'local' ? 'tls' : `tls-${domain}`);
    this.hostname = hostname;
    mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    if (!existsSync(this.#p('ca.crt'))) this.#createCA();
  }

  get caPath() { return this.#p('ca.crt'); }
  #p(name) { return join(this.dir, name); }

  // Tên chứng chỉ dài nhất 64 chữ.
  get #caName() { return this.#domain === 'local' ? `Dieu Khien Mac (${this.hostname})` : `Dieu Khien Mac Face ID (${this.hostname.split('.')[0]})`.slice(0, 64); }

  #save(name, { key, crt }) {
    writeFileSync(this.#p(`${name}.key`), key, { mode: 0o600 });
    writeFileSync(this.#p(`${name}.crt`), crt);
  }

  #createCA() {
    if (this.#own) {
      writeFileSync(this.#p('ca.name'), this.#caName); // tên máy có thể đổi sau này, chứng chỉ gốc thì giữ tên cũ
      this.#save('ca', ownCA(this.#caName, this.#domain));
      return;
    }
    writeFileSync(this.#p('ca.cnf'), `[req]
distinguished_name=dn
prompt=no
x509_extensions=ext
[dn]
CN=${this.#caName}
[ext]
basicConstraints=critical,CA:TRUE,pathlen:0
keyUsage=critical,keyCertSign,cRLSign
subjectKeyIdentifier=hash
nameConstraints=critical,@nc
[nc]
permitted;DNS.0=${this.#domain}
permitted;IP.0=10.0.0.0/255.0.0.0
permitted;IP.1=172.16.0.0/255.240.0.0
permitted;IP.2=192.168.0.0/255.255.0.0
permitted;IP.3=100.64.0.0/255.192.0.0
permitted;IP.4=127.0.0.0/255.0.0.0
`);
    openssl(['req', '-x509', '-newkey', 'rsa:2048', '-sha256', '-nodes', '-days', '3650',
      '-config', this.#p('ca.cnf'), '-keyout', this.#p('ca.key'), '-out', this.#p('ca.crt')]);
    chmodSync(this.#p('ca.key'), 0o600);
  }

  /** Chứng chỉ của máy chủ; tạo lại khi địa chỉ mạng đổi hoặc sắp hết hạn. */
  current(ips = privateIPv4s()) {
    const wanted = JSON.stringify([this.hostname, ips]);
    const fresh = existsSync(this.#p('leaf.for')) && readFileSync(this.#p('leaf.for'), 'utf8') === wanted
      && new Date(new X509Certificate(readFileSync(this.#p('leaf.crt'))).validTo) - Date.now() > 30 * 864e5;
    if (!fresh && this.#own) {
      this.#save('leaf', ownLeaf({ key: readFileSync(this.#p('ca.key')) }, readFileSync(this.#p('ca.name'), 'utf8'), this.hostname, ips));
      writeFileSync(this.#p('leaf.for'), wanted);
    } else if (!fresh) {
      const san = [`DNS:${this.hostname}`, 'IP:127.0.0.1', ...ips.map((ip) => `IP:${ip}`)].join(',');
      writeFileSync(this.#p('leaf.cnf'), `[req]
distinguished_name=dn
prompt=no
[dn]
CN=${this.hostname.slice(0, 64)}
[ext]
basicConstraints=critical,CA:FALSE
keyUsage=critical,digitalSignature,keyEncipherment
extendedKeyUsage=serverAuth
subjectAltName=${san}
`);
      openssl(['req', '-new', '-newkey', 'rsa:2048', '-sha256', '-nodes', '-config', this.#p('leaf.cnf'),
        '-keyout', this.#p('leaf.key'), '-out', this.#p('leaf.csr')]);
      chmodSync(this.#p('leaf.key'), 0o600);
      openssl(['x509', '-req', '-sha256', '-days', '397', '-in', this.#p('leaf.csr'),
        '-CA', this.#p('ca.crt'), '-CAkey', this.#p('ca.key'), '-set_serial', String(Date.now()),
        '-extfile', this.#p('leaf.cnf'), '-extensions', 'ext', '-out', this.#p('leaf.crt')]);
      writeFileSync(this.#p('leaf.for'), wanted);
    }
    return { key: readFileSync(this.#p('leaf.key')), cert: readFileSync(this.#p('leaf.crt')), changed: !fresh };
  }
}
