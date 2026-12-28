// Chuyển ảnh, file và chữ đã chép giữa iPhone và Mac.
import { randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, readdir, realpath, rename, rm, stat, statfs, access } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, extname, isAbsolute, join, relative } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { run } from './commands.mjs';
import { OS, UBUNTU, WINDOWS, folders } from './system.mjs';

const KEEP_MS = 60 * 60_000;
const TYPES = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', heic: 'image/heic', pdf: 'application/pdf', mp4: 'video/mp4', mov: 'video/quicktime',
  mp3: 'audio/mpeg', m4a: 'audio/mp4', txt: 'text/plain', csv: 'text/csv', zip: 'application/zip', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' };
/** Tên file an toàn: không có đường dẫn, không ẩn, không ký tự lạ. */
export function safeName(s, windows = WINDOWS) {
  const name = basename(String(s ?? '').normalize('NFC').replace(/[\p{Cc}\p{Cf}/\\:]+/gu, '_')).replace(/^\.+/, '').trim().slice(-120) || 'file';
  if (!windows) return name;
  // Windows cấm thêm vài ký tự, dấu chấm ở cuối, và mấy cái tên dành riêng cho thiết bị.
  const clean = name.replace(/[<>"|?*]+/g, '_').replace(/[. ]+$/, '') || 'file';
  return /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(clean) ? `_${clean}` : clean;
}

/** Chỗ này có hay chứa bí mật không. inside là đường dẫn tính từ thư mục nhà. */
export function isPrivatePath(inside, windows = WINDOWS) {
  const p = windows ? inside.replaceAll('\\', '/') : inside;
  // Trên Windows, dấu hai chấm là ổ đĩa khác hoặc phần ẩn đi kèm một file.
  return p.startsWith('..') || isAbsolute(inside) || (windows && p.includes(':')) || /^(Library|snap|AppData)(\/|$)/i.test(p) || /(^|\/)\./.test(p)
    || /\.(pem|key|p12|pfx|p8|keychain|keychain-db|kdbx|mobileprovision|ppk|ovpn)$/i.test(p);
}

export class Transfer {
  #home; #inbox; #files = new Map(); #run; #tools;
  constructor({ home = homedir(), run: runner = run, tools = '' } = {}) { this.#home = home; this.#tools = tools; this.#inbox = join(home, 'Từ iPhone'); this.#run = runner; }

  async receive(req, name) {
    const size = Number(req.headers['content-length']);
    if (!Number.isFinite(size)) return { ok: false, say: 'Không rõ file nặng bao nhiêu nên chưa nhận.' };
    await mkdir(this.#inbox, { recursive: true });
    const disk = await statfs(this.#inbox);
    if (size > disk.bavail * disk.bsize - 2e9) { req.resume(); return { ok: false, say: 'Ổ đĩa máy Mac không đủ chỗ cho file này.' }; }
    const clean = safeName(name);
    const part = join(this.#inbox, `.dang-nhan-${randomUUID()}`);
    try {
      await pipeline(req, createWriteStream(part, { flags: 'wx' }));
      const ext = extname(clean);
      const stem = clean.slice(0, clean.length - ext.length);
      let path = join(this.#inbox, clean);
      for (let n = 2; await access(path).then(() => true, () => false); n++) path = join(this.#inbox, `${stem} ${n}${ext}`);
      await rename(part, path);
      return { ok: true, say: `Đã gửi ${basename(path)} vào thư mục "Từ iPhone".`, file: await this.offer(path) };
    } catch (err) {
      await rm(part, { force: true });
      throw err;
    }
  }

  /** Cho điện thoại tải một file. Trả về null nếu không phải file thường, hoặc nằm ở chỗ hay chứa bí mật. */
  async offer(path) {
    try {
      if (WINDOWS && !/^(~|[a-z]:)[\\/]/i.test(path)) return null; // không đụng tới máy khác trong mạng
      const real = await realpath(path.replace(/^~(?=[\\/])/, this.#home));
      const inside = relative(await realpath(this.#home), real);
      if (isPrivatePath(inside)) return null;
      const s = await stat(real);
      if (!s.isFile()) return null;
      for (const [id, f] of this.#files) if (Date.now() - f.at > KEEP_MS) this.#files.delete(id);
      const id = randomUUID();
      this.#files.set(id, { path: real, at: Date.now() });
      return { id, name: basename(real).normalize('NFC'), size: s.size, time: s.mtimeMs };
    } catch { return null; }
  }

  /** File mới nhất ở những chỗ hay để. Chạy bằng chương trình riêng để nếu macOS dừng lại hỏi quyền thì máy chủ không kẹt theo. */
  async recent() {
    const dirs = [...folders(this.#home), this.#inbox];
    if (WINDOWS) return { ok: true, files: await this.#newest(dirs), blocked: false };
    const show = UBUNTU ? ['-printf', '%Ts %p\\n'] : ['-exec', '/usr/bin/stat', '-f', '%m %N', '{}', '+'];
    const lists = await Promise.all(dirs.map((d) => this.#run('/usr/bin/find', [d, '-maxdepth', '1', '-type', 'f', '-not', '-name', '.*', ...show], { timeout: 6000 })));
    const top = lists.flatMap((r) => r.stdout.split('\n')).map((l) => /^(\d+) (\/.+)$/.exec(l)).filter(Boolean).sort((a, b) => b[1] - a[1]).slice(0, 12);
    return { ok: true, files: (await Promise.all(top.map((m) => this.offer(m[2])))).filter(Boolean),
      blocked: lists.slice(0, 3).some((r) => r.code !== 0 && !/No such file/.test(r.stderr)) };
  }

  /** Như trên cho Windows: không có bảng xin quyền nên đọc thẳng. */
  async #newest(dirs) {
    const found = await Promise.all(dirs.map(async (d) => {
      const names = (await readdir(d, { withFileTypes: true }).catch(() => [])).filter((e) => e.isFile() && !/^(\.|~\$|desktop\.ini$)|\.(lnk|url)$/i.test(e.name));
      return Promise.all(names.map(async (e) => ({ path: join(d, e.name), at: (await stat(join(d, e.name)).catch(() => null))?.mtimeMs ?? 0 })));
    }));
    const top = found.flat().sort((a, b) => b.at - a.at).slice(0, 12);
    return (await Promise.all(top.map((f) => this.offer(f.path)))).filter(Boolean);
  }

  async download(id, res, headers) {
    const f = this.#files.get(id);
    if (!f || (!WINDOWS && await this.#run('/usr/bin/head', ['-c', '1', f.path], { timeout: 6000 }).then((r) => r.code !== 0))) return false;
    const { size } = await stat(f.path);
    res.writeHead(200, { ...headers, 'Content-Type': TYPES[extname(f.path).slice(1).toLowerCase()] ?? 'application/octet-stream', 'Content-Length': size, 'Content-Disposition': 'attachment' });
    await pipeline(createReadStream(f.path, { end: Math.max(0, size - 1) }), res).catch(() => {}); // điện thoại ngắt giữa chừng
    return true;
  }

  async reveal(id) {
    const f = this.#files.get(id);
    const ok = Boolean(f) && (await (OS !== 'mac' ? this.#run(this.#tools, ['reveal', f.path]) : this.#run('/usr/bin/open', ['-R', f.path]))).code === 0;
    return { ok, say: ok ? 'Đã mở thư mục trên máy Mac.' : 'Không tìm thấy file này trên máy Mac.' };
  }

  // Thiếu LANG thì pbcopy, pbpaste làm hỏng chữ có dấu.
  async setClip(text) {
    const { code } = await this.#run(...(OS !== 'mac' ? [this.#tools, ['clip', 'set']] : ['/usr/bin/pbcopy', []]), { input: text, env: { ...process.env, LANG: 'en_US.UTF-8' } });
    return code === 0 ? { ok: true, say: 'Đã chép sang máy Mac. Dán ở đâu cũng được.' } : { ok: false, say: 'Máy Mac chưa nhận được chữ này.' };
  }

  async getClip() {
    const { stdout } = await this.#run(...(OS !== 'mac' ? [this.#tools, ['clip', 'get']] : ['/usr/bin/pbpaste', []]), { env: { ...process.env, LANG: 'en_US.UTF-8' } });
    return stdout ? { ok: true, text: stdout } : { ok: false, say: 'Trên máy Mac chưa chép chữ nào.' };
  }
}
