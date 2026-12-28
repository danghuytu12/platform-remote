// Số liệu của máy: bộ xử lý, bộ nhớ, ổ đĩa, chương trình đang chạy nặng.
import { execFile } from 'node:child_process';
import { readFile, readdir, statfs } from 'node:fs/promises';
import { cpus, freemem, totalmem, uptime } from 'node:os';
import { promisify } from 'node:util';
import { OS } from './system.mjs';

const run = promisify(execFile);
const snapshot = () => cpus().reduce((a, c) => {
  const total = Object.values(c.times).reduce((x, y) => x + y, 0);
  return { idle: a.idle + c.times.idle, total: a.total + total };
}, { idle: 0, total: 0 });

export function parseVmStat(text) {
  const page = Number(/page size of (\d+)/.exec(text)?.[1]);
  const pages = (label) => Number(new RegExp(`${label}:\\s+(\\d+)`).exec(text)?.[1] ?? 0);
  return page * (pages('Pages active') + pages('Pages wired down') + pages('Pages occupied by compressor'));
}

export function parsePs(text, cores) {
  const byName = new Map(); // một ứng dụng thường có nhiều tiến trình cùng tên
  for (const line of text.trim().split('\n').slice(1)) {
    const m = /^\s*([\d.,]+)\s+(.+)$/.exec(line);
    if (!m) continue;
    const name = m[2].replace(/ Helper\b.*$/, ''); // "Google Chrome Helper (Renderer)" là một phần của Google Chrome
    byName.set(name, (byName.get(name) ?? 0) + Number(m[1].replace(',', '.')));
  }
  return [...byName].map(([name, cpu]) => ({ name, cpu: Math.round(cpu / cores) }))
    .filter((p) => p.cpu >= 1).sort((a, b) => b.cpu - a.cpu).slice(0, 4);
}

/** Phần bộ nhớ đang dùng thật, không tính phần Linux mượn tạm để nhớ file. */
export function parseMemInfo(text) {
  const kb = (label) => Number(new RegExp(`^${label}:\\s+(\\d+)`, 'm').exec(text)?.[1] ?? 0);
  return (kb('MemTotal') - kb('MemAvailable')) * 1024;
}

/** Từ /proc/<pid>/stat: tên chương trình và số nhịp bộ xử lý đã dùng. Tên có thể chứa dấu cách và dấu ngoặc. */
export function parseStat(text) {
  const end = text.lastIndexOf(')');
  const f = text.slice(end + 2).split(' ');
  return { name: text.slice(text.indexOf('(') + 1, end), ticks: Number(f[11]) + Number(f[12]) };
}

let ticks = { at: 0, by: new Map() };
/** ps của Linux chỉ cho trung bình từ lúc mở chương trình, nên tự so hai lần đo. Kết quả viết như của ps. */
async function busyNow() {
  const by = new Map();
  await Promise.all((await readdir('/proc')).filter((d) => /^\d+$/.test(d)).map(async (d) => {
    try { by.set(d, parseStat(await readFile(`/proc/${d}/stat`, 'utf8'))); } catch { /* vừa tắt */ }
  }));
  const at = Date.now();
  const lines = ticks.at ? [...by].map(([d, p]) => `${((p.ticks - (ticks.by.get(d)?.ticks ?? p.ticks)) * 1000 / (at - ticks.at)).toFixed(1)} ${p.name}`) : [];
  ticks = { at, by };
  return `cpu ten\n${lines.join('\n')}`;
}

let busy = '';
/** Trên Windows, phần nền đo chương trình đang chạy rồi báo sang, viết như kết quả của ps. */
export function setBusy(ps) { busy = String(ps); }

const measure = {
  windows: async () => ({ used: totalmem() - freemem(), ps: busy, disk: await statfs(`${process.env.SystemDrive ?? 'C:'}\\`) }),
  ubuntu: async () => {
    const [mem, ps, disk] = await Promise.all([readFile('/proc/meminfo', 'utf8'), busyNow(), statfs('/')]);
    return { used: parseMemInfo(mem), ps, disk };
  },
  mac: async () => {
    const [vm, ps, disk] = await Promise.all([run('/usr/bin/vm_stat'), run('/bin/ps', ['-Aceo', 'pcpu,comm', '-r']), statfs('/System/Volumes/Data')]);
    return { used: parseVmStat(vm.stdout), ps: ps.stdout, disk };
  },
}[OS];

let last = snapshot();
let cache = null;
let cachedAt = 0;

export async function machineStats() {
  if (cache && Date.now() - cachedAt < 2000) return cache;
  cachedAt = Date.now();
  const { used, ps, disk } = await measure();
  const now = snapshot();
  const total = now.total - last.total;
  const cpu = total > 0 ? Math.round(100 * (1 - (now.idle - last.idle) / total)) : (cache?.cpu ?? 0);
  last = now;
  cache = {
    cpu,
    mem: { used, total: totalmem() },
    disk: { free: disk.bavail * disk.bsize, total: disk.blocks * disk.bsize },
    uptime: Math.round(uptime()),
    heavy: parsePs(ps, cpus().length),
  };
  return cache;
}
