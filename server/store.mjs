// Đọc, ghi file dữ liệu nhỏ dạng JSON. Chỉ người dùng này đọc được, ghi xong mới thay file cũ.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

export function readStore(file, fallback) {
  try { return JSON.parse(readFileSync(file, 'utf8')); } catch (err) {
    if (err.code !== 'ENOENT') console.error(new Date().toISOString(), 'Không đọc được', file, err.message);
    return fallback;
  }
}

export function writeStore(file, value) {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  writeFileSync(`${file}.tmp`, JSON.stringify(value, null, 2), { mode: 0o600 });
  renameSync(`${file}.tmp`, file);
}

/** Các câu lệnh lưu thành nút trên điện thoại. */
export class Shortcuts {
  #file;
  constructor(dataDir) { this.#file = `${dataDir}/shortcuts.json`; }
  get list() { return readStore(this.#file, []); }
  save(list) {
    if (!Array.isArray(list) || list.length > 20) return false;
    const clean = list.map((s) => ({ name: String(s?.name ?? '').trim().slice(0, 40), text: String(s?.text ?? '').trim().slice(0, 1000) }));
    if (clean.some((s) => !s.name || !s.text)) return false;
    writeStore(this.#file, clean);
    return true;
  }
}
