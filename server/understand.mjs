// Hiểu các câu lệnh quen thuộc bằng tiếng Việt, có dấu hay không dấu đều được. Không hiểu thì trả về null.
export const plain = (s) => s.normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/gi, 'd').toLowerCase()
  .replace(/[^a-z0-9%.:/+-]+/g, ' ').replace(/\s+/g, ' ').trim();

// Tên quen gọi của các ứng dụng, theo mã ứng dụng.
const ALIASES = {
  'com.microsoft.VSCode': ['vscode', 'vs code', 'code'], 'com.google.Chrome': ['chrome', 'trinh duyet chrome'],
  'com.apple.systempreferences': ['cai dat', 'cai dat he thong'], 'com.apple.Notes': ['ghi chu'], 'com.apple.calculator': ['may tinh', 'may tinh bo tui'],
  'com.apple.Music': ['nhac', 'nghe nhac'], 'com.apple.Photos': ['anh', 'thu vien anh'], 'com.apple.iCal': ['lich'], 'com.apple.mail': ['thu', 'mail'],
  'com.apple.MobileSMS': ['tin nhan'], 'com.apple.reminders': ['loi nhac', 'nhac nho'], 'com.apple.AddressBook': ['danh ba'], 'com.apple.Maps': ['ban do'],
  'com.apple.weather': ['thoi tiet'], 'com.apple.Preview': ['xem truoc'], 'com.apple.ActivityMonitor': ['giam sat hoat dong'], 'com.apple.VoiceMemos': ['ghi am'],
};

const SWITCHES = [
  [/^(am thanh|tieng|loa)$/, 'sound'],
  [/^(giao dien toi|che do toi|nen toi|dark mode|dark)$/, 'dark'],
  [/^(giao dien sang|che do sang|nen sang|light mode)$/, 'light'],
  [/^(wifi|wi-fi|wi fi)$/, 'wifi'],
  [/^(man hinh|man hinh mac)$/, 'display'],
];

export function findApps(name, apps, on) {
  const want = plain(name);
  const tight = want.replace(/ /g, '');
  if (!tight) return [];
  const score = (a) => {
    const names = [plain(a.name), ...(ALIASES[a.id] ?? [])];
    if (names.some((n) => n.replace(/ /g, '') === tight)) return 3;
    return want.length >= 3 && names.some((n) => ` ${n}`.includes(` ${want}`)) ? 2 : 0;
  };
  const scored = apps.map((a) => [score(a), a]).filter(([s]) => s);
  const best = Math.max(0, ...scored.map(([s]) => s));
  const hits = scored.filter(([s]) => s === best).map(([, a]) => a);
  const running = hits.filter((a) => a.pid);
  return !on && running.length ? running : hits;
}

export function understand(text, apps) {
  const typed = text.trim();
  const raw = typed.startsWith('$') ? typed : typed.replace(/[\s.,!?…]+$/, ''); // đọc bằng giọng nói thường có dấu chấm cuối câu
  if (raw.startsWith('$')) return raw.slice(1).trim() ? { kind: 'shell', command: raw.slice(1).trim() } : null;
  const s = plain(raw).replace(/^(hay|lam on|giup toi|cho toi) /, '').replace(/( (giup|cho) (toi|minh|em|anh)| nhe| nha| di| voi| ngay)+$/, '');

  if (/^khoa (may|may mac|man hinh)$/.test(s)) return { kind: 'lock' };
  if (/^chup (anh |hinh )?man hinh( may| mac| may mac| may tinh)?$/.test(s)) return { kind: 'shot' };
  const words = /^gõ (?:chữ )?(\S[\s\S]*)$/iu.exec(typed.normalize('NFC')); // giữ nguyên dấu câu của chữ cần gõ
  if (words) return { kind: 'type', text: words[1] };

  let m = /^(tang|giam) (?:am luong|am thanh|tieng|volume|loa)(?: (len|xuong|con|toi|den))?(?: (\d{1,3}) ?%?)?$/.exec(s);
  if (m) {
    if (m[2] && m[3]) return { kind: 'volume', value: Math.min(100, Number(m[3])) };
    return { kind: 'volume', delta: (m[1] === 'tang' ? 1 : -1) * Number(m[3] ?? 12) };
  }
  m = /^(?:(?:chinh|dat|de|cho) )?(?:am luong|volume)(?: (?:len|xuong|con|toi|den|la|o))? (\d{1,3}) ?%?$/.exec(s);
  if (m) return { kind: 'volume', value: Math.min(100, Number(m[1])) };

  m = /^(mo|bat|chay|khoi dong|vao|tat|dong|thoat)(?: (?:ung dung|app|phan mem|trang|web))? (.+)$/.exec(s);
  if (!m) return null;
  const on = !['tat', 'dong', 'thoat'].includes(m[1]);
  const what = m[2];
  const sw = SWITCHES.find(([re]) => re.test(what))?.[1];
  if (sw === 'light') return { kind: 'switch', id: 'dark', on: !on };
  if (sw) return { kind: 'switch', id: sw, on };
  const hits = findApps(what, apps, on);
  if (hits.length === 1) return { kind: 'app', app: hits[0], on };
  if (hits.length > 1) return { kind: 'choose', apps: hits.slice(0, 6), on };
  const link = on && /(?:^|\s)((?:https?:\/\/)?[a-z0-9-]+(?:\.[a-z0-9-]+)+(?:[/?#:]\S*)?)$/i.exec(raw);
  if (link && plain(link[1]) === what) return { kind: 'link', url: /^https?:/i.test(link[1]) ? link[1] : `https://${link[1]}` };
  return null;
}
