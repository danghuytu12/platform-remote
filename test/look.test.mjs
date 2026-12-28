import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { test } from 'node:test';
import { look } from '../server/look.mjs';

// Nhà giả, để không đụng vào file thật.
const home = realpathSync(mkdtempSync(join(tmpdir(), 'dkm-nha-')));
for (const d of ['.ssh', 'Library/Cookies', 'du-an', 'Tai ve']) mkdirSync(join(home, d), { recursive: true });
writeFileSync(join(home, 'ghi-chu.txt'), 'họp lúc 9 giờ');
for (const f of ['.ssh/id_rsa', '.zsh_history', 'Library/Cookies/c.db', 'du-an/.env', 'du-an/.env.local', 'du-an/may-chu.pem']) writeFileSync(join(home, f), 'BI-MAT');
const go = (c, o) => look(c, { home, ...o });

test('đọc được thông tin thường', async () => {
  const [note, disk, big, up, top, found, pipe] = await Promise.all([go('cat ghi-chu.txt'), go('df -h /'), go('du -sh * | sort -h'), go('uptime'),
    go('top -l 1 -n 3 -stats pid,command,cpu | tail -3'), go('find . -name "*.txt" -exec wc -c {} +'), go('ls -A | wc -l | tr -d " "')]);
  assert.equal(note, 'họp lúc 9 giờ');
  assert.match(disk, /%/); assert.match(big, /du-an/); assert.match(up, /load/); assert.match(top, /\d/); assert.match(found, /ghi-chu/); assert.equal(pipe, '6');
});

test('không sửa, xóa, tạo được gì', async () => {
  await Promise.all(['echo x > moi.txt', 'echo x >> ghi-chu.txt', 'rm ghi-chu.txt', 'find . -name "ghi*" -delete', 'sed -i "" s/9/10/ ghi-chu.txt', 'mv ghi-chu.txt b', 'mkdir x', ': > ghi-chu.txt',
    'zmodload zsh/files; zf_rm ghi-chu.txt', 'awk \'BEGIN{print "x" > "moi.txt"}\'', 'plutil -create xml1 moi.txt', 'git init moi.txt'].map((c) => go(c)));
  assert.equal(readFileSync(join(home, 'ghi-chu.txt'), 'utf8'), 'họp lúc 9 giờ');
  for (const f of ['moi.txt', 'b', 'x']) assert.ok(!existsSync(join(home, f)), f);
});

test('không đọc được chỗ chứa bí mật, kể cả đi vòng', async () => {
  const outs = await Promise.all(['cat .ssh/id_rsa', 'cat .zsh_history', 'cat Library/Cookies/c.db', 'cat du-an/.env', 'cat du-an/.env.local', 'cat du-an/may-chu.pem', 'grep -r BI .', 'echo $(<.ssh/id_rsa)',
    'cat du-an/../.ssh/id_rsa', 'cat LIBRARY/cookies/c.db', 'cat du-an/.ENV', 'awk 1 .ssh/id_rsa', 'xargs cat < .zsh_history', 'textutil -convert txt -stdout -format txt du-an/.env', 'mapfile() {}; zmodload zsh/mapfile; echo $mapfile[.ssh/id_rsa]'].map((c) => go(c)));
  outs.forEach((o, i) => assert.ok(!o.includes('BI-MAT'), `cách ${i}: ${o}`));
});

test('không chạy chương trình khác, không ra mạng, không tắt được chương trình', async () => {
  let hits = 0;
  const srv = createServer((s) => { hits++; s.destroy(); });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const { port } = srv.address();
  const victim = spawn('/bin/sleep', ['30']);
  const outs = await Promise.all([`curl http://127.0.0.1:${port}`, `zmodload zsh/net/tcp; ztcp 127.0.0.1 ${port}`, `echo x > /dev/tcp/127.0.0.1/${port}`, 'osascript -e "set volume output volume 1"',
    'python3 -c "print(1)"', 'open -a Calculator', 'security list-keychains', 'defaults write x y 1', 'pbpaste', 'perl -e "print 1"', 'awk \'BEGIN{system("/usr/bin/osascript -e 1")}\'',
    `kill -9 ${victim.pid}`, '/bin/sh -c "echo lot"', 'launchctl list', 'env osascript -e 1'].map((c) => go(c)));
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(hits, 0);
  assert.equal(victim.exitCode ?? victim.signalCode, null);
  victim.kill(); srv.close();
  outs.forEach((o, i) => assert.match(o, /not permitted|không được phép|denied|can't|cannot|không có kết quả|no such file or directory: .dev.tcp/i, `cách ${i}: ${o}`));
});

test('dừng khi quá giờ và cắt bớt khi quá dài', async () => {
  const [slow, long] = await Promise.all([go('while true; do :; done', { timeout: 300 }), go('repeat 9000 echo abc', { limit: 1000 })]);
  assert.match(slow, /quá giờ/); assert.match(long, /đã cắt bớt/);
});
