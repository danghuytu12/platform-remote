// Nhớ lựa chọn của từng chat Claude, và lượt nào đang dở để tự chạy tiếp. Ghi ra đĩa vì phải nhớ được qua lúc máy tắt.
// Chỉ có mã chat, lựa chọn và mốc giờ, không có nội dung chat.
import { join } from 'node:path';
import { readStore, writeStore } from './store.mjs';

const MAX_CHATS = 200;
const WAITS = [60, 120, 300, 600, 900, 1800]; // giây chờ trước mỗi lần thử lại; hết danh sách thì thôi
const NO_CLOCK = 900;                         // hết lượt dùng mà Claude không báo giờ có lại
export const AFTER_START = 20;                // máy vừa bật: chờ mạng lên đã
export const GO_ON = '(Tự chạy tiếp) Lượt trước bị gián đoạn. Hãy làm tiếp từ chỗ đang dở.';

export class Keeper {
  #file; #infoFile; #chats; #now;
  constructor(dir, now = () => Date.now() / 1000) {
    this.#now = now;
    this.#file = dir && join(dir, 'chats.json');
    this.#infoFile = dir && join(dir, 'claude.json');
    this.#chats = new Map(Object.entries((dir && readStore(this.#file, {})) || {}));
    this.info = (dir && readStore(this.#infoFile, {})) || {};
  }

  get(chat) { return { ...this.#chats.get(chat) }; }
  all() { return [...this.#chats].map(([id, k]) => [id, { ...k }]); }

  /** Giá trị rỗng thì bỏ hẳn, để tệp chỉ có những gì đang dùng. */
  put(chat, more) {
    const old = this.#chats.get(chat) ?? {};
    const next = Object.fromEntries(Object.entries({ ...old, ...more }).filter(([, v]) => v));
    if (JSON.stringify(next) === JSON.stringify(old)) return;
    this.#chats.delete(chat);
    if (Object.keys(next).length) this.#chats.set(chat, next);
    if (this.#chats.size > MAX_CHATS) this.#chats.delete(this.#chats.keys().next().value);
    this.#write(this.#file, Object.fromEntries(this.#chats));
  }

  /** Danh sách Claude Code báo lần gần nhất, để có sẵn ngay sau khi khởi động lại. */
  learn(models, commands) {
    const next = { models, commands };
    if (JSON.stringify(next) === JSON.stringify(this.info)) return;
    this.info = next;
    this.#write(this.#infoFile, next);
  }

  #write(file, value) {
    if (file) try { writeStore(file, value); } catch (err) { console.error('Không ghi được', file, err.message); }
  }

  /** Lượt vừa hỏng: hẹn giờ chạy tiếp nếu người dùng đã bật. */
  broke(chat, why, reset = 0) {
    const k = this.get(chat);
    if (!k.auto) return this.put(chat, { busy: false });
    const tries = k.tries ?? 0;
    if (tries >= WAITS.length) return this.put(chat, { busy: false, at: 0, seen: 0, why: 'gave' });
    const wait = reset ? Math.max(60, reset - this.#now() + 60) : why === 'limit' ? NO_CLOCK : WAITS[tries];
    return this.put(chat, { busy: false, tries: tries + 1, at: Math.round(this.#now() + wait), seen: 0, why });
  }
  fine(chat) { this.put(chat, { busy: false, tries: 0, at: 0, seen: 0, why: '' }); }
  cancel(chat) { this.put(chat, { at: 0, seen: 0, why: '' }); }
}
