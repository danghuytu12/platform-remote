// Mục Ra lệnh: bật tắt nhanh và hiểu câu quen. Câu khác thì giao cho Claude tự làm từng bước: tra cứu, chạy lệnh, nhìn màn hình,
// dùng chuột và bàn phím. Lệnh tự chạy nằm trong hộp khóa không xóa được gì; bước khó hoàn tác thì hỏi người dùng trước.
// Windows không có hộp khóa, nên ở đó lệnh nào cũng hỏi trước.
import { execFile, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import { hasClaude, openBrain } from './brain.mjs';
import { PLAIN_KEYS, cleanEvents } from './events.mjs';
import { look, workProfile } from './look.mjs';
import { OS, UBUNTU, WINDOWS, mac, stopTree, ubuntu, ubuntuShell, windows, windowsShell } from './system.mjs';
import { understand } from './understand.mjs';

const PROPOSAL_MS = 15 * 60_000;
const RUN_MS = 60_000;
const STEPS = 60;
const WORK_MS = 12 * 60_000;
const REMEMBER_MS = 10 * 60_000; // nhớ vài câu gần nhất để hỏi nối tiếp, và giữ câu trả lời nếu điện thoại mất mạng
/** Tắt các ứng dụng này là mất kết nối từ điện thoại. */
const KEEP = { 'io.tailscale.ipn.macsys': 'Tắt Tailscale thì iPhone mất kết nối khi ở ngoài. Muốn tắt, hãy làm trên máy Mac.',
  'tailscale-ipn.exe': 'Tắt Tailscale thì iPhone mất kết nối khi ở ngoài. Muốn tắt, hãy làm tại máy.',
  'local.dieukhienmac': 'Đây là ứng dụng đang nối với iPhone. Muốn tắt, hãy làm trên máy Mac.' };

export function run(file, args, { input, timeout = 10_000, env, cwd } = {}) {
  return new Promise((resolve) => {
    const child = execFile(file, args, { timeout, env, cwd, windowsHide: true, maxBuffer: 4 * 1024 * 1024 }, (err, stdout, stderr) =>
      resolve({ code: err ? (typeof err.code === 'number' ? err.code : 1) : 0, stdout, stderr }));
    child.stdin.on('error', () => {});
    child.stdin.end(input);
  });
}

let userPath;
/** Các thư mục chương trình của người dùng (node, brew), hỏi một lần từ ngoài hộp khóa. */
export const loginPath = () => (userPath ??= WINDOWS ? Promise.resolve(process.env.PATH) : run(UBUNTU ? '/bin/bash' : '/bin/zsh', ['-lc', 'printf %s "$PATH"']).then((r) => r.stdout.split('\n').at(-1) || process.env.PATH));

/** Chạy lệnh đã duyệt, hoặc lệnh Claude tự chạy (boxed: trong hộp khóa, không xóa hay ghi đè được). Quá giờ thì dừng cả nhóm tiến trình, chỉ giữ phần cuối của kết quả. */
export async function runShell(command, timeout = RUN_MS, boxed = false, signal = undefined) {
  if (WINDOWS && boxed) throw new Error('Windows chưa có hộp khóa, lệnh này phải được duyệt trước');
  const PATH = boxed ? await loginPath() : process.env.PATH;
  return new Promise((resolve) => {
    const child = spawn(...(WINDOWS ? windowsShell(command) : UBUNTU ? ubuntuShell(command, boxed && 'work') : boxed ? ['/usr/bin/sandbox-exec', ['-p', workProfile(), '/bin/zsh', '-f', '-o', 'noclobber', '-c', command]] : ['/bin/zsh', ['-lc', command]]), { cwd: homedir(), detached: !WINDOWS, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, PATH } });
    let out = '';
    let late = false;
    const add = (c) => { out = (out + c).slice(-6000); };
    child.stdout.setEncoding('utf8').on('data', add);
    child.stderr.setEncoding('utf8').on('data', add);
    const kill = () => stopTree(child);
    const timer = setTimeout(() => { late = true; kill(); }, timeout);
    signal?.addEventListener('abort', kill, { once: true });
    const finish = (code) => { clearTimeout(timer); signal?.removeEventListener('abort', kill); resolve({ ok: code === 0 && !late, late, output: out.trim() }); };
    child.on('error', (err) => { add(err.message); finish(1); });
    child.on('exit', (code) => setTimeout(() => finish(code), 50)); // chương trình chạy nền có thể giữ ống dẫn mở mãi
  });
}

/** Những việc luôn phải hỏi trước dù Claude quên đánh dấu. */
const ASK = /\b(rm|rmdir|unlink|sudo|su|dd|mkfs\S*|diskutil|shutdown|reboot|halt|kill|killall|pkill|launchctl|csrutil|nvram|chmod|chown|mv|truncate|tee|tailscale|networksetup|ifconfig|pfctl|fdesetup|dscl|tccutil|crontab|security|scutil|pmset|systemsetup|spctl|xattr|systemctl|systemd-run|loginctl|poweroff|pkexec|apt|apt-get|dpkg|snap|flatpak|nmcli|dconf|gdbus|busctl|dbus-send|at|scp|sftp|ssh|rsync|nc|telnet|ftp|mail|sendmail|eval|base64|gh|sleepnow)\b|-delete\b|--force|\|\s*(\S*\/)?(ba|z|da)?sh\b|\bgit\b.*\b(push|reset|clean|checkout|restore|rebase)\b|\b(curl|wget)\b.*(\s-(d|F|T|X)|--data|--form|--upload|--post|--request|--json)|\b(brew|npm|npx|pnpm|yarn|pip3?|gem|cargo|mas|softwareupdate|installer|code)\b.*\b(install|uninstall|upgrade|update|add|remove|publish|i)\b|\bnpx\b|\bgsettings\s+(re)?set\b|\bdefaults\s+(write|delete|import)|\bcp\b(?!.*\s-[a-zA-Z]*n)|\bsed\b.*\s-[a-zA-Z]*i|\bosascript\b.*\b(tell|do shell|JavaScript)\b/i;
const TERMINALS = /^(Terminal|iTerm2?|Warp|Ghostty|kitty|Alacritty|WezTerm|Hyper|Code|Visual Studio Code|Cursor)$/i;

/** Đổi một bước act của Claude thành thao tác chuột, bàn phím. Trả về null nếu có thao tác không hợp lệ. */
export function toEvents(actions, display) {
  const out = [];
  const at = (x, y) => ({ display, x: Math.min(1, Math.max(0, x / 1000)), y: Math.min(1, Math.max(0, y / 1000)) });
  for (const a of actions ?? []) {
    const p = Number.isFinite(a.x) && Number.isFinite(a.y) ? at(a.x, a.y) : null;
    if (['click', 'double', 'right'].includes(a.type) && p) out.push([{ t: 'tap', ...p, button: a.type === 'right' ? 'right' : 'left', count: a.type === 'double' ? 2 : 1 }]);
    else if (a.type === 'drag' && p && Number.isFinite(a.x2) && Number.isFinite(a.y2)) {
      const steps = [0.1, 0.3, 0.5, 0.7, 0.9, 1].map((k) => ({ t: 'drag', ...at(a.x + (a.x2 - a.x) * k, a.y + (a.y2 - a.y) * k) }));
      out.push([{ t: 'down', ...p }, ...steps, { t: 'up' }]);
    } else if (a.type === 'scroll' && Number.isFinite(a.dy)) out.push([{ t: 'scroll', ...(p ?? at(500, 500)), dx: 0, dy: Math.max(-5000, Math.min(5000, a.dy)) }]);
    else if (a.type === 'type' && typeof a.text === 'string' && a.text) out.push([{ t: 'text', s: a.text.slice(0, 5000) }]);
    else if (a.type === 'key' && PLAIN_KEYS.has(String(a.key).toLowerCase())) out.push([{ t: 'key', key: String(a.key).toLowerCase(), mods: a.mods ?? [] }]);
    else if (a.type === 'wait') out.push('wait');
    else return null;
  }
  return out.length && out.every((e) => e === 'wait' || cleanEvents(e)) ? out : null;
}

/** Nói bằng lời các thao tác sẽ làm, để người dùng duyệt. */
const describe = (actions) => actions.map((a) => ({ click: 'Bấm chuột', double: 'Bấm đúp', right: 'Bấm chuột phải', drag: 'Kéo thả', scroll: 'Cuộn', wait: 'Chờ',
  type: `Gõ: ${a.text}`, key: `Nhấn phím ${[...(a.mods ?? []), a.key].join(' + ')}` }[a.type])).join('\n');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export class Commands {
  #keepShot; #tools; #run; #brain; #shell; #lock; #now; #look; #about; #screen; #waitMs; #proposalMs; #pace; #offer; #notify; #lastSeen; #noticeMs; #working = false; #favorites = null; #proposals = new Map(); #jobs = new Map(); #turns = []; #wifi = null; #sys;
  constructor({ tools, lock, run: runner = run, brain, screen = null, shell = runShell, look: looker = look, about = () => '', waitMs = 4000, proposalMs = PROPOSAL_MS, pace = 400, now = Date.now,
    offer = async () => null, keepShot = async () => null, notify = () => {}, lastSeen = () => Date.now(), noticeMs = 6000, system = { mac, ubuntu, windows }[OS] }) {
    this.#sys = system(tools, runner);
    this.#keepShot = keepShot; this.#offer = offer; this.#notify = notify; this.#lastSeen = lastSeen; this.#noticeMs = noticeMs;
    this.#tools = tools; this.#lock = lock; this.#run = runner; this.#brain = brain ?? (() => openBrain(tools)); this.#shell = shell; this.#now = now;
    this.#look = looker; this.#about = about; this.#screen = screen;
    this.#waitMs = waitMs; this.#proposalMs = proposalMs; this.#pace = pace;
  }

  async #apps() {
    const list = JSON.parse((await this.#run(this.#tools, ['apps'])).stdout);
    return list.filter((a) => a.id !== 'local.dieukhienmac')
      .sort((a, b) => Boolean(b.pid) - Boolean(a.pid) || a.name.localeCompare(b.name, 'vi'));
  }

  /** Các ứng dụng hay dùng, dùng nhiều đứng trước. Máy chưa ghi nhận gì thì tạm lấy ứng dụng đang mở. */
  async #often(apps) {
    if (!this.#favorites || this.#now() - this.#favorites.at > REMEMBER_MS) {
      const paths = await this.#sys.often(apps, this.#now());
      this.#favorites = { at: this.#now(), paths };
    }
    return this.#favorites.paths.length ? this.#favorites.paths : apps.filter((a) => a.pid).map((a) => a.path);
  }

  /** Claude đang làm dở một việc ở Ra lệnh. Chỉ chờ chủ máy duyệt thì không tính, vì lúc đó không có gì đang chạy. */
  get working() { return this.#working && !this.#proposals.size; }

  async #wifiPort() { return (this.#wifi ??= await this.#sys.wifiPort()); }

  async state() {
    const port = await this.#wifiPort();
    const [vol, dark, wifi, apps] = await Promise.all([
      this.#sys.volume(), this.#run(this.#tools, ['dark']), port ? this.#sys.wifiOn(port) : null, this.#apps(),
    ]);
    const often = await this.#often(apps);
    return {
      volume: vol.volume,
      sound: !vol.muted,
      dark: dark.stdout.trim() === 'on',
      wifi,
      apps: apps.map(({ name, path, pid }) => ({ name, path, on: Boolean(pid) })),
      often,
    };
  }

  /** Chụp các màn hình, cất trong máy và đưa về điện thoại. */
  async #shot() {
    const files = [];
    for (const d of this.#screen?.list() ?? []) {
      const jpeg = await this.#screen.shot(d.id);
      const file = jpeg && await this.#keepShot(jpeg);
      if (file) files.push(file);
    }
    return files.length ? { ok: true, say: 'Đã chụp màn hình và lưu vào thư mục Ảnh trên máy.', files } : { ok: false, say: 'Chưa chụp được: máy đang khóa, màn hình đang tắt hoặc chưa có quyền xem màn hình.' };
  }

  async setSwitch(id, on) {
    const word = on ? 'bật' : 'tắt';
    if (id === 'sound') return this.#did(this.#sys.mute(!on), `Đã ${word} âm thanh.`);
    if (id === 'dark') return this.#did([this.#tools, ['dark', on ? 'on' : 'off']], `Đã chuyển sang giao diện ${on ? 'tối' : 'sáng'}.`);
    if (id === 'display') return this.#did(this.#sys.display(on), `Đã ${word} màn hình.`);
    if (id === 'wifi') {
      const port = await this.#wifiPort();
      if (!port) return { ok: false, say: 'Máy này không có Wi-Fi.' };
      if (!on) {
        const route = await this.#sys.route();
        if (!route || route === port) return { ok: false, say: 'Máy Mac đang vào mạng bằng Wi-Fi. Tắt đi thì iPhone mất kết nối, nên tôi không tắt.' };
      }
      return this.#did(this.#sys.setWifi(port, on), `Đã ${word} Wi-Fi.`);
    }
    return null;
  }

  async setVolume({ value, delta }) {
    if (delta !== undefined) value = ((await this.#sys.volume()).volume ?? NaN) + delta;
    if (!Number.isFinite(value)) return { ok: false, say: 'Loa đang dùng không cho máy Mac chỉnh âm lượng.' };
    const v = Math.round(Math.min(100, Math.max(0, value)));
    return this.#did(this.#sys.setVolume(v), `Âm lượng: ${v}%.`);
  }

  async setApp(path, on, force = false) {
    const app = (await this.#apps()).find((a) => a.path === path);
    if (!app) return { ok: false, say: 'Không tìm thấy ứng dụng này trên máy.' };
    if (on) return this.#did(this.#sys.open(app.path), `Đã mở ${app.name}.`);
    if (KEEP[app.id]) return { ok: false, say: KEEP[app.id] };
    if (!app.pid) return { ok: true, say: `${app.name} đang tắt sẵn.` };
    const { code } = await this.#run(this.#tools, [force ? 'kill' : 'quit', String(app.pid)]);
    if (code === 0) return { ok: true, say: `Đã tắt ${app.name}.` };
    return { ok: false, say: `${app.name} chưa tắt, có thể đang hỏi bạn có lưu không. Xem trên màn hình, hoặc buộc tắt và mất phần chưa lưu.`, stuck: app.path };
  }

  async hideApp(pid) {
    const { code } = await this.#run(this.#tools, ['hide', String(pid)]);
    return code === 0 ? { ok: true, say: 'Đã ẩn. Chạm lần nữa để hiện lại.' } : { ok: false, say: 'Ứng dụng này chưa ẩn được, có thể đang mở toàn màn hình.' };
  }

  async #did([file, args], say) {
    const { code } = await this.#run(file, args);
    return code === 0 ? { ok: true, say } : { ok: false, say: 'Máy Mac không làm được việc này.' };
  }

  async command(text, job = {}) {
    const apps = await this.#apps();
    const u = understand(text, apps);
    switch (u?.kind) {
      case 'app': return this.setApp(u.app.path, u.on);
      case 'choose': return { ok: true, say: `Bạn muốn ${u.on ? 'mở' : 'tắt'} ứng dụng nào?`, choices: u.apps.map(({ name, path }) => ({ name, path, on: u.on })) };
      case 'switch': return this.setSwitch(u.id, u.on);
      case 'volume': return this.setVolume(u);
      case 'link': return this.#did(this.#sys.open(u.url), `Đã mở ${u.url}.`);
      case 'shot': return this.#shot();
      case 'type': return this.#screen?.input([{ t: 'text', s: u.text }]) ? { ok: true, say: 'Đã gõ vào chỗ con trỏ đang đứng.' } : { ok: false, say: 'Máy Mac chưa cho điều khiển, hoặc đang khóa, nên chưa gõ được.' };
      case 'lock': return this.#lock() ? { ok: true, say: 'Đã khóa máy Mac.' } : { ok: false, say: 'Máy Mac chưa cho điều khiển, nên chưa khóa được.' };
      case 'shell': return this.#typed(u.command, job);
      default:
    }
    return this.#think(text, apps, job);
  }

  /** Claude tự làm từng bước tới khi xong. Bước khó hoàn tác thì dừng lại hỏi. */
  async #think(text, apps, job) {
    if (this.#working) return { ok: false, say: 'Tôi đang làm dở việc trước. Chờ xong, hoặc bấm Dừng ở việc đó rồi gửi lại.' };
    this.#working = true;
    const brain = this.#brain();
    const abort = new AbortController();
    job.stop = () => { job.stopped = true; abort.abort(); brain.close(); job.decide?.(false); };
    const log = [];
    const finish = (r) => ({ ...r, ...(log.length && { looked: log }) });
    try {
      const start = this.#now();
      this.#turns = this.#turns.filter((t) => start - t.at < REMEMBER_MS).slice(-3);
      const open = apps.filter((a) => a.pid).map((a) => a.name).join(', ');
      const screens = this.#screen?.list() ?? [];
      let say = [`Tình trạng máy:\nỨng dụng đang mở: ${open || 'không có'}.\n${await this.#about()}\nMàn hình: ${screens.map((d, i) => `số ${i + 1} ${d.name ?? ''}`).join(', ') || 'chưa có'}.`,
        ...this.#turns.map((t) => `Trước đó chủ máy nói: ${t.text}\nBạn đáp: ${t.say}`), `Yêu cầu: ${text}`].join('\n\n');
      let images = [];
      let worked = 0; // thời gian làm, không tính lúc chờ người dùng duyệt
      let sawScreen = false;
      for (let n = 0; ; n++) {
        const last = n >= STEPS || worked > WORK_MS;
        const began = this.#now();
        const step = await brain.ask(last ? `${say}\n\nHết lượt. Chọn answer: nói đã làm tới đâu.` : say, images);
        if (job.stopped) return finish({ ok: true, say: 'Đã dừng. Những bước đã làm xong thì vẫn giữ nguyên.' });
        if (!step) return finish({ ok: false, say: hasClaude() ? 'Claude trên máy Mac chưa trả lời được. Thử lại sau ít phút nhé.' : 'Máy Mac chưa cài Claude nên chỉ làm được các câu quen như mở, tắt ứng dụng, âm lượng.' });
        if (step.kind === 'answer') {
          this.#turns.push({ at: this.#now(), text, say: step.text });
          const files = (await Promise.all((step.files ?? []).slice(0, 5).map((p) => this.#offer(String(p))))).filter(Boolean);
          return finish({ ok: true, say: step.text, ...(files.length && { files }) });
        }
        if (last) return finish({ ok: false, say: 'Việc này dài quá nên tôi dừng ở đây. Xem lại màn hình rồi nhắn tôi làm tiếp nhé.' });
        job.say = step.text;
        images = [];
        const command = (step.command ?? '').trim();
        const display = screens[(step.display || 1) - 1]?.id;

        if (step.kind === 'look' && command) {
          if (this.#sys.noBox) {
            worked += this.#now() - began;
            const yes = await this.#approval(job, `Cho xem thông tin trên máy? ${step.text}`, command);
            if (job.stopped) return finish({ ok: true, say: 'Đã dừng. Lệnh này chưa chạy.' });
            if (!yes) return finish({ ok: false, say: 'Chờ lâu không thấy bạn duyệt nên tôi dừng. Lệnh này chưa chạy.' });
            job.say = 'Đang xem';
            worked -= this.#now() - began;
          }
          log.push(command);
          say = `Kết quả:\n${await this.#look(command, { signal: abort.signal })}`;
        } else if (step.kind === 'run' && command) {
          const own = this.#sys.own(command); // công cụ có sẵn, chạy thẳng không qua shell
          const danger = step.danger || this.#sys.noBox || (!own && ASK.test(command));
          if (danger) {
            worked += this.#now() - began;
            const yes = await this.#approval(job, step.danger ? step.text : `Cần bạn đồng ý trước. Việc này: ${step.text}`, command);
            if (job.stopped) return finish({ ok: true, say: 'Đã dừng. Lệnh này chưa chạy.' });
            if (!yes) return finish({ ok: false, say: 'Chờ lâu không thấy bạn duyệt nên tôi dừng. Lệnh này chưa chạy.' });
            job.say = 'Đang chạy';
            worked -= this.#now() - began;
          }
          log.push(command);
          const r = own ? await this.#run(...own).then(({ code, stdout, stderr }) => ({ ok: code === 0, output: `${stdout}${stderr ?? ''}`.trim().slice(-6000) }))
            : await this.#shell(command, RUN_MS, !danger, abort.signal);
          say = `${r.late ? 'Quá 60 giây nên đã bị dừng.' : r.ok ? 'Chạy xong.' : 'Lệnh báo lỗi.'} Kết quả:\n${r.output || '[không in gì]'}`;
        } else if (step.kind === 'screen' || step.kind === 'act') {
          if (step.kind === 'act') {
            const events = toEvents(step.actions, display);
            if (!sawScreen || !events) { say = sawScreen ? 'Thao tác không hợp lệ, chưa làm gì. Xem lại actions và display.' : 'Chưa làm gì. Phải dùng screen để xem màn hình trước.'; continue; }
            const typed = step.actions.filter((a) => a.type === 'type').map((a) => a.text).join('\n');
            const danger = step.danger || step.actions.some((a) => a.type === 'key' && a.key === 'delete' && a.mods?.includes('cmd'))
              || (typed && (this.#screen.terminal?.() || TERMINALS.test(this.#screen.front() ?? '')));
            if (danger) {
              worked += this.#now() - began;
              const yes = await this.#approval(job, step.danger ? step.text : `Cần bạn đồng ý trước. Việc này: ${step.text}`, describe(step.actions));
              if (job.stopped) return finish({ ok: true, say: 'Đã dừng. Bước này chưa làm.' });
              if (!yes) return finish({ ok: false, say: 'Chờ lâu không thấy bạn duyệt nên tôi dừng. Bước này chưa làm.' });
              job.say = 'Đang làm';
              worked -= this.#now() - began;
            }
            log.push(`${step.text}\n${describe(step.actions)}`);
            for (const e of events) {
              if (job.stopped) break;
              if (e === 'wait') { await sleep(this.#pace * 5); continue; }
              if (!this.#screen.input(e)) return finish({ ok: false, say: 'Máy đang khóa, hoặc chưa cho điều khiển chuột, bàn phím (quyền Trợ năng cho Điều Khiển Mac), nên tôi dừng ở bước này.' });
              await sleep(e[0].t === 'text' ? this.#pace + e[0].s.length * 14 : this.#pace);
            }
            await sleep(this.#pace * 2);
          }
          if (!sawScreen) await this.#run(...this.#sys.wake); // màn hình đang tắt thì bật lên
          const jpeg = display === undefined ? null : await this.#screen.shot(display);
          if (jpeg) { images = [jpeg]; sawScreen = true; }
          say = jpeg ? `Ảnh màn hình số ${step.display || 1} lúc này. Đang ở trước: ${this.#screen.front() ?? 'không rõ'}.` : 'Không chụp được màn hình: máy đang khóa, màn hình đang tắt, sai số màn hình hoặc chưa có quyền.';
        } else say = 'Bước này thiếu command. Gửi lại.';
        worked += this.#now() - began;
      }
    } finally {
      this.#working = false;
      brain.close();
    }
  }

  /** Hiện việc cần duyệt trên điện thoại và chờ. Mỗi lần duyệt chỉ dùng cho đúng việc đang hiện. */
  async #approval(job, say, command) {
    const id = randomUUID();
    const yes = await new Promise((resolve) => {
      const timer = setTimeout(() => job.decide(false), this.#proposalMs);
      timer.unref();
      job.decide = (v) => { clearTimeout(timer); job.proposal = null; job.decide = null; this.#proposals.delete(id); resolve(v); };
      this.#proposals.set(id, job);
      job.proposal = { say, id, command, danger: true };
      this.#tell('Cần bạn đồng ý', say, () => job.proposal?.id === id);
    });
    return yes && !job.stopped;
  }

  /** Báo về điện thoại nếu vài giây sau vẫn không ai mở trang xem. */
  #tell(title, body, still = () => true) {
    const at = Date.now();
    setTimeout(() => { if (still() && this.#lastSeen() < at + this.#noticeMs / 4) this.#notify(title, body); }, this.#noticeMs).unref();
  }

  async #typed(command, job) {
    if (!await this.#approval(job, 'Chạy đúng lệnh bạn vừa gõ.', command)) return { ok: true, say: 'Lệnh này chưa chạy.' };
    job.say = 'Đang chạy';
    const r = await this.#shell(command, RUN_MS, false);
    return { ok: r.ok, say: r.late ? 'Quá 60 giây nên đã dừng lệnh.' : r.ok ? 'Đã chạy xong.' : 'Lệnh báo lỗi.', output: r.output };
  }

  /** Việc có thể mất vài phút, nên làm nền: điện thoại hỏi lại vài giây một lần, khóa màn hình cũng không mất kết quả. */
  #start(text) {
    for (const [id, j] of this.#jobs) if (j.result && this.#now() - j.at > REMEMBER_MS) this.#jobs.delete(id);
    const id = randomUUID();
    const began = Date.now();
    const job = { id, say: 'Đang xem yêu cầu', result: null, proposal: null };
    this.command(text, job).catch((err) => {
      console.error(new Date().toISOString(), 'Lỗi khi làm yêu cầu:', err);
      return { ok: false, say: 'Máy Mac gặp lỗi khi làm việc này. Thử lại nhé.' };
    }).then((r) => {
      job.result = r;
      job.at = this.#now();
      if (!job.stopped && Date.now() - began > this.#noticeMs) this.#tell(r.ok ? 'Máy Mac đã làm xong' : 'Máy Mac chưa làm được', r.say);
    });
    this.#jobs.set(id, job);
    return job;
  }

  async #answer(job) {
    if (!job) return { ok: false, say: 'Máy Mac không còn giữ việc này. Bạn gửi lại nhé.' };
    for (const end = Date.now() + this.#waitMs; !job.result && !job.proposal && Date.now() < end;) await sleep(40);
    if (job.result) return job.result;
    if (job.proposal) { const { say, ...proposal } = job.proposal; return { ok: true, say, proposal, job: job.id }; }
    return { ok: true, say: job.say, job: job.id };
  }

  async #approve(id) {
    const job = this.#proposals.get(id);
    if (!job) return { ok: false, say: 'Việc này đã hết hạn. Gửi lại yêu cầu nhé.' };
    console.error(new Date().toISOString(), 'Một bước được duyệt từ điện thoại');
    job.decide(true);
    await sleep(0);
    return this.#answer(job);
  }

  async #stop(id) {
    const job = this.#jobs.get(id);
    if (job && !job.result) { if (job.stop) job.stop(); else { job.stopped = true; job.decide?.(false); } }
    return this.#answer(job);
  }

  async handle(path, body) {
    const b = body ?? {};
    if (path === '/api/command' && typeof b.text === 'string' && b.text.trim() && b.text.length <= 1000) return this.#answer(this.#start(b.text));
    if (path === '/api/answer' && typeof b.id === 'string') return this.#answer(this.#jobs.get(b.id));
    if (path === '/api/stop' && typeof b.id === 'string') return this.#stop(b.id);
    if (path === '/api/run' && typeof b.id === 'string') return this.#approve(b.id);
    if (path === '/api/app' && Number.isInteger(b.hide) && b.hide > 0) return this.hideApp(b.hide);
    if (path === '/api/app' && typeof b.path === 'string' && typeof b.on === 'boolean') return this.setApp(b.path, b.on, b.force === true);
    if (path === '/api/switch' && b.id === 'volume' && Number.isFinite(b.value)) return this.setVolume({ value: b.value });
    if (path === '/api/switch' && typeof b.id === 'string' && typeof b.on === 'boolean') return this.setSwitch(b.id, b.on);
    return null;
  }
}
