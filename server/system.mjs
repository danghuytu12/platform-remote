// Những việc macOS, Ubuntu và Windows làm khác nhau. Phần còn lại của máy chủ dùng chung cho cả ba.
import { existsSync, readFileSync } from 'node:fs';
import { homedir, hostname as osHostname } from 'node:os';
import { join } from 'node:path';
import { execFile, execFileSync } from 'node:child_process';

export const OS = { linux: 'ubuntu', win32: 'windows' }[process.platform] ?? 'mac';
export const UBUNTU = OS === 'ubuntu';
export const WINDOWS = OS === 'windows';
const DAY = 86_400_000;

/** Từ kết quả mdls (mỗi ứng dụng một đoạn, cách nhau bằng ký tự 0): số ngày đã dùng trong 30 ngày qua. */
export const usedDays = (text, now) => text.split('\0').map((part) => (part.match(/\d{4}-\d\d-\d\d \d\d:\d\d:\d\d(?= \+0000)/g) ?? [])
  .filter((d) => now - Date.parse(`${d.replace(' ', 'T')}Z`) < 30 * DAY).length);
const OFTEN_DAYS = 3; // dùng ít hơn chừng này thì chưa gọi là hay dùng

const osa = (...lines) => ['/usr/bin/osascript', lines.flatMap((l) => ['-e', l])];

/** run chạy một chương trình và trả về { code, stdout }. Các hàm trả về mảng là lệnh để nơi gọi tự chạy. */
export const mac = (tools, run) => ({
  open: (path) => ['/usr/bin/open', [path]],
  mute: (on) => osa(`set volume output muted ${on}`),
  setVolume: (v) => osa(`set volume output volume ${v}`, 'set volume output muted false'),
  async volume() {
    const { stdout } = await run(...osa('get volume settings'));
    const level = /output volume:(\d+)/.exec(stdout)?.[1];
    return { volume: level === undefined ? null : Number(level), muted: /output muted:true/.test(stdout) }; // màn hình ngoài có loa riêng thì Mac không chỉnh được
  },
  display: (on) => (on ? ['/usr/bin/caffeinate', ['-u', '-t', '2']] : ['/usr/bin/pmset', ['displaysleepnow']]),
  wake: ['/usr/bin/caffeinate', ['-u', '-t', '1']],
  wifiPort: async () => /Hardware Port: Wi-Fi\nDevice: (\S+)/.exec((await run('/usr/sbin/networksetup', ['-listallhardwareports'])).stdout)?.[1] ?? '',
  wifiOn: async (port) => /: On/.test((await run('/usr/sbin/networksetup', ['-getairportpower', port])).stdout),
  setWifi: (port, on) => ['/usr/sbin/networksetup', ['-setairportpower', port, on ? 'on' : 'off']],
  route: async () => /interface: (\S+)/.exec((await run('/sbin/route', ['-n', 'get', 'default'])).stdout)?.[1],
  async often(apps, now) {
    const { stdout } = await run('/usr/bin/mdls', ['-raw', '-nullMarker', '-', '-name', 'kMDItemUsedDates', ...apps.map((a) => a.path)]);
    const days = usedDays(stdout, now);
    return apps.map((a, i) => [days[i] ?? 0, a.path]).filter(([n]) => n >= OFTEN_DAYS).sort((a, b) => b[0] - a[0]).slice(0, 12).map(([, p]) => p);
  },
  own: () => null,
});

/** Tách một dòng lệnh đơn giản thành từng phần. Có ký hiệu của shell thì trả về null. */
export function words(line) {
  const out = [];
  const rest = line.trim().replace(/\s*(?:'([^']*)'|"([^"\\$`]*)"|([^\s'"\\$`|&;<>(){}*?#]+))(?=\s|$)/gy, (_, a, b, c) => { out.push(a ?? b ?? c); return ''; });
  return rest.trim() ? null : out;
}

export const ubuntu = (tools, run) => ({
  open: (path) => [tools, ['open', path]],
  mute: (on) => [tools, ['mute', on ? 'on' : 'off']],
  setVolume: (v) => [tools, ['volume', String(v)]],
  async volume() { try { return JSON.parse((await run(tools, ['volume'])).stdout); } catch { return { volume: null, muted: false }; } },
  display: (on) => [tools, ['screen', on ? 'on' : 'off']],
  wake: [tools, ['screen', 'on']],
  wifiPort: async () => /^wifi:(.+)$/m.exec((await run('/usr/bin/nmcli', ['-t', '-f', 'TYPE,DEVICE', 'device'])).stdout)?.[1] ?? '',
  wifiOn: async () => /enabled/.test((await run('/usr/bin/nmcli', ['radio', 'wifi'], { env: { ...process.env, LC_ALL: 'C' } })).stdout),
  setWifi: (_port, on) => ['/usr/bin/nmcli', ['radio', 'wifi', on ? 'on' : 'off']],
  route: async () => / dev (\S+)/.exec((await run('/usr/sbin/ip', ['route', 'get', '1.1.1.1'])).stdout)?.[1],
  often: async (apps) => apps.filter((a) => a.used !== undefined).sort((a, b) => a.used - b.used).slice(0, 12).map((a) => a.path),
  /** Lệnh "may ..." của Claude: chạy thẳng công cụ có sẵn, không qua shell, vì trong hộp khóa không gọi được tới màn hình. */
  own(command) {
    const [name, what, ...args] = words(command) ?? [];
    return name === 'may' && { apps: 0, open: 1, quit: 1, hide: 1, dark: 1, notify: 1 }[what] === args.length ? [tools, [what, ...args]] : null;
  },
});

/**
 * Máy đang vào mạng bằng đường nào: 'wifi', mã của card khác, hoặc undefined nếu không chắc. best là card Windows chọn để ra mạng,
 * links là các card đang nối. VPN và máy ảo chỉ là lớp bọc bên ngoài, nên lúc đó có Wi-Fi đang nối thì coi như đang dùng Wi-Fi.
 */
export function routeOf({ best, links = [] }) {
  const real = links.filter((l) => l.real);
  const used = real.find((l) => l.id === best);
  if (used ? used.wifi : real.some((l) => l.wifi)) return 'wifi';
  return (used ?? real[0])?.id;
}

/** noBox: Windows chưa có hộp khóa cho lệnh, nên mọi lệnh Claude viết đều phải được chủ máy duyệt trước. */
export const windows = (tools, run) => {
  const wifi = async () => { try { return JSON.parse((await run(tools, ['wifi'])).stdout); } catch { return {}; } };
  return {
    ...ubuntu(tools, run),
    noBox: true,
    wifiPort: async () => ((await wifi()).wifi ? 'wifi' : ''),
    wifiOn: async () => Boolean((await wifi()).on),
    setWifi: (_port, on) => [tools, ['wifi', on ? 'on' : 'off']],
    route: async () => routeOf(await wifi()),
    /** runs: số lần đã mở, days: lần cuối cách đây mấy ngày, do Windows tự ghi. */
    often: async (apps) => apps.filter((a) => a.runs >= OFTEN_DAYS && a.days <= 30).sort((a, b) => b.runs - a.runs || a.days - b.days).slice(0, 12).map((a) => a.path),
  };
};

/** Cách chạy một lệnh: bình thường, hoặc trong hộp khóa của từng hệ máy. */
export const BOX = join(import.meta.dirname, '../box.py');
export const ubuntuShell = (command, box) => (box ? ['/usr/bin/python3', ['-I', BOX, box, command]] : ['/bin/bash', ['-lc', command]]);

/** PowerShell nhận lệnh đã mã hóa, nên dấu ngoặc kép và chữ có dấu trong lệnh không bị hiểu sai. Kết quả luôn là UTF-8. */
export const windowsShell = (command) => [`${process.env.SystemRoot ?? 'C:\\Windows'}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`,
  ['-NoProfile', '-NonInteractive', '-NoLogo', '-OutputFormat', 'Text', '-EncodedCommand',
    Buffer.from(`$ProgressPreference = 'SilentlyContinue'\n[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)\n${command}`, 'utf16le').toString('base64')]];

/** Dừng một lệnh cùng mọi chương trình nó đã mở. */
export function stopTree(child) {
  if (WINDOWS) { if (child.pid && child.exitCode === null) execFile('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true }, () => {}); return; }
  try { process.kill(-child.pid, 'SIGKILL'); } catch { /* đã xong */ }
}

const DATA = { mac: () => join(homedir(), 'Library/Application Support/DieuKhienMac'), ubuntu: () => join(homedir(), '.local/share/dieu-khien/data'),
  windows: () => join(process.env.LOCALAPPDATA ?? join(homedir(), 'AppData/Local'), 'DieuKhien/data') };
export const dataDir = process.env.DKM_DATA ?? DATA[OS]();
const NAME = { mac: () => execFileSync('/usr/sbin/scutil', ['--get', 'LocalHostName'], { encoding: 'utf8' }).trim(), ubuntu: () => osHostname().split('.')[0],
  windows: () => osHostname().split('.')[0].toLowerCase().replace(/[^a-z0-9-]/g, '') || 'may-tinh' };
export const localName = () => `${NAME[OS]()}.local`;

/** Desktop, Downloads, Documents. Ubuntu tiếng Việt đặt tên khác, nên đọc từ cấu hình. Windows có thể để trong OneDrive, nên phần nền báo sang. */
export function folders(home = homedir(), linux = UBUNTU, told = process.env.DKM_FOLDERS) {
  if (told) return JSON.parse(told);
  const names = { DESKTOP: 'Desktop', DOWNLOAD: 'Downloads', DOCUMENTS: 'Documents' };
  const file = join(home, '.config/user-dirs.dirs');
  if (linux && existsSync(file)) {
    for (const m of readFileSync(file, 'utf8').matchAll(/^XDG_(DESKTOP|DOWNLOAD|DOCUMENTS)_DIR="\$HOME\/(.+)"$/gm)) names[m[1]] = m[2];
  }
  return Object.values(names).map((n) => join(home, n));
}
