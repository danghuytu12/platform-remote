// Máy chủ: nhận hình và trạng thái từ phần Mac, phục vụ điện thoại đã ghép đôi.
import { readFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { ChatError } from './chatlog.mjs';
import { cleanEvents } from './events.mjs';
import { isLocalPeer } from './net.mjs';
import { Order } from './order.mjs';
import { problemWith } from './password.mjs';
import { MODES, Videos } from './video.mjs';

const COOKIE = '__Host-dkm';
const UNLOCK_MS = 30_000; // máy mở trong chừng này sau khi điện thoại gửi mật khẩu thì là do điện thoại mở
const SHARP_MS = 1500;
const CURSOR_MS = 60;        // chờ hình mới chừng này rồi mới báo riêng chỗ con trỏ
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.webp': 'image/webp', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json' };
const FILES = new Set(['/index.html', '/app.js', '/chat.js', '/sw.js', '/style.css', '/mu.png', '/app.webmanifest',
  '/stadium.webp', '/stadium-back.webp', '/stadium-mask.webp', '/flag.js', '/keyboard.js', '/lead.js', '/live.js', '/theme.css', '/theme.js',
  ...['ha-long', 'ho-sen', 'hoi-an', 'mua-vang'].flatMap((t) => [`/${t}.webp`, `/${t}-dong.webp`]),
  ...['saira-latin-600', 'saira-latin-800', 'saira-vietnamese-600', 'saira-vietnamese-800', 'philosopher-latin-700', 'philosopher-vietnamese-700'].map((f) => `/fonts/${f}.woff2`)]);
const HEADERS = {
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' blob:; font-src 'self'; connect-src 'self'; manifest-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Cache-Control': 'no-store',
};

export function createApp({ auth, password, faces = null, faceGuide = () => null, typing, commands, transfer, push, shortcuts, chats, os, send, machineStats, publicDir, onClients = () => {},
  frameWaitMs = 20_000, idleMs = 8_000, dragMs = 4_000, relockMs = 120_000, gapMs = 3_000 }) {
  let seq = 0;
  let mac = null;
  const frames = new Map();   // display -> { seq, jpeg }
  const waiters = new Set();  // { display, after, done }
  const wanted = new Map();   // display -> lần cuối có người xem
  const sharp = new Map();    // display -> lần cuối có người cần hình nét
  let cursor = null;          // { display, at } chỗ con trỏ, để điện thoại vẽ chuột và cho hình đi theo
  const history = [];         // ứng dụng đã dùng, chỉ giữ trong bộ nhớ
  let lastSeen = 0;
  let macAt = 0;              // lúc máy báo trạng thái gần nhất
  let clientShown = false;
  let dragTimer = null;
  let held = false; // đang giữ chuột trái từ bàn di
  let dragger = null;        // trang đang giữ chuột
  const sounds = [];         // vài mẩu tiếng gần nhất, mỗi mẩu khoảng 20 ms
  const listeners = new Set();
  let soundSeq = 0;
  let heard = 0;             // lần cuối có người nghe, 0 là đang tắt
  const videos = new Videos({ send });
  const order = new Order({ waitMs: gapMs, onGap: (page) => { if (dragTimer && dragger === page) dropMouse(); } });

  let unlockAsked = 0;       // lần cuối điện thoại gửi mật khẩu mở khóa máy
  let openedByPhone = false; // máy đang mở vì điện thoại mở: điện thoại đi thì khóa lại, để người ở bàn không dùng được
  let lockSent = 0;

  let lightNow = '';
  const syncWatch = () => {
    const now = Date.now();
    for (const w of waiters) { wanted.set(w.display, now); if (!w.light) sharp.set(w.display, now); }
    for (const [d, t] of wanted) if (now - t > idleMs) { wanted.delete(d); frames.delete(d); sharp.delete(d); }
    // Mạng yếu thì gửi hình nhẹ. Còn ai cần hình nét thì vẫn gửi hình nét.
    const light = [...wanted.keys()].filter((d) => now - (sharp.get(d) ?? 0) > SHARP_MS);
    send({ t: 'watch', displays: [...wanted.keys()], ...(light.length && { light }) });
    lightNow = light.join();
  };
  /** Chỉ báo ngay khi thật sự phải đổi độ nét. */
  const syncLight = (display) => { if ((Date.now() - (sharp.get(display) ?? 0) > SHARP_MS) !== lightNow.split(',').includes(String(display))) syncWatch(); };
  const syncViewing = () => {
    const viewing = Date.now() - lastSeen < idleMs || waiters.size > 0 || videos.size > 0;
    if (viewing !== clientShown) onClients(clientShown = viewing);
  };
  /** Điện thoại mở khóa rồi rời đi thì khóa lại. Việc ở Ra lệnh còn dở thì chờ, vì khóa là việc đó hỏng. Máy chưa báo đã khóa thì gửi lại. */
  const relock = () => {
    const now = Date.now();
    if (!openedByPhone || waiters.size || videos.size || now - lastSeen < relockMs || now - lockSent < 15_000 || commands?.working) return;
    lockSent = now;
    send({ t: 'lock' });
  };
  const tick = setInterval(() => {
    syncViewing();
    relock();
    if (wanted.size) syncWatch(); // nhắc lại, để luồng hình bị ngắt tự mở lại
    if (heard && !listeners.size && Date.now() - heard > idleMs) { heard = 0; sounds.length = 0; send({ t: 'sound', on: false }); }
    else if (heard) send({ t: 'sound', on: true });
  }, Math.min(3000, idleMs / 2));
  tick.unref();

  function onFrame(display, jpeg) {
    const frame = { seq: ++seq, jpeg };
    frames.set(display, frame);
    for (const w of [...waiters]) if (w.display === display) w.done(frame);
  }

  function onSound(pcm) {
    sounds.push({ seq: ++soundSeq, pcm });
    if (sounds.length > 50) sounds.shift();
    for (const go of [...listeners]) go();
  }

  function onMac(msg) {
    if (msg.t === 'cursor') {
      cursor = { display: msg.display, at: `${Number(msg.x).toFixed(4)} ${Number(msg.y).toFixed(4)}` };
      for (const w of waiters) w.nudge?.();
      videos.cursor(cursorOn);
      return;
    }
    if (msg.t === 'video-end') return videos.ended(msg.id);
    if (msg.t !== 'status') return;
    if (msg.perms.screen !== mac?.perms.screen || msg.perms.control !== mac?.perms.control) {
      console.error(new Date().toISOString(), `Quyền: xem màn hình ${msg.perms.screen ? 'có' : 'chưa'}, điều khiển ${msg.perms.control ? 'có' : 'chưa'}`);
    }
    if (msg.locked && !mac?.locked) { auth.lockAll(); openedByPhone = false; lockSent = 0; }
    if (!msg.locked && mac?.locked && Date.now() - unlockAsked < UNLOCK_MS) { openedByPhone = true; unlockAsked = 0; }
    mac = msg;
    macAt = Date.now();
    videos.sweep(); // vừa khóa hoặc rút màn hình thì ngừng gửi ngay
    const f = msg.locked ? { name: null, title: null } : msg.front;
    if (!f) return;
    const now = Date.now();
    const top = history[0];
    if (top && top.name === f.name) { top.title = f.title ?? top.title; top.last = now; return; }
    history.unshift({ name: f.name, title: f.title ?? null, start: now, last: now });
    history.length = Math.min(history.length, 40);
  }

  /** Lần cuối có người ngồi ở máy chạm chuột, bàn phím. 0: không biết, hoặc không có ai. Điều khiển từ điện thoại cũng làm máy tính là có chạm, nên trừ ra. */
  function touchedAt() {
    if (!mac?.displays?.length || mac.locked || !Number.isFinite(mac.idle)) return 0;
    const at = macAt - mac.idle * 1000;
    return at > lastSeen + 5000 ? at : 0;
  }

  /** Màn hình, chuột và bàn phím cho Claude dùng khi làm việc. */
  const screen = {
    list: () => mac?.displays ?? [],
    front: () => mac?.front?.name ?? null,
    terminal: () => mac?.front?.terminal === true,
    async shot(display, waitMs = 6000) {
      if (!mac?.perms.screen || mac.locked || !mac.displays.some((d) => d.id === display)) return null;
      const blurry = lightNow.split(',').includes(String(display));
      wanted.set(display, Date.now());
      sharp.set(display, Date.now());
      const have = frames.get(display);
      if (have && !blurry) return have.jpeg;
      const frame = await new Promise((resolve) => {
        const w = { display, light: false, done(f) { clearTimeout(timer); waiters.delete(w); resolve(f); } };
        const timer = setTimeout(() => w.done(null), waitMs);
        waiters.add(w);
        syncWatch();
      });
      return frame?.jpeg ?? null;
    },
    input(list) {
      const events = mac?.perms.control && !mac.locked && cleanEvents(list);
      if (events) input(events);
      return Boolean(events);
    },
  };

  /** Tình trạng máy bằng chữ, để Claude trả lời câu hỏi. */
  async function about() {
    const m = await machineStats();
    const gb = (n) => `${(n / 1e9).toFixed(1)} GB`;
    const at = (t) => new Date(t).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
    const front = mac?.locked ? 'Máy đang khóa.' : mac?.front ? `Đang dùng: ${mac.front.name}${mac.front.title ? `, cửa sổ "${mac.front.title}"` : ''}.` : '';
    return [`Bây giờ: ${new Date().toLocaleString('vi-VN', { dateStyle: 'full', timeStyle: 'short' })}.`, front,
      `Bộ xử lý ${m.cpu}%, bộ nhớ dùng ${gb(m.mem.used)} trên ${gb(m.mem.total)}, ổ đĩa trống ${gb(m.disk.free)} trên ${gb(m.disk.total)}, bật máy được ${Math.round(m.uptime / 360) / 10} giờ.`,
      m.heavy.length ? `Chạy nặng nhất: ${m.heavy.map((h) => `${h.name} ${h.cpu}%`).join(', ')}.` : '',
      'Ứng dụng đã dùng, mới nhất trước (chỉ nhớ từ lúc chương trình này mở):',
      ...history.map((h) => `${at(h.start)} đến ${at(h.last)}: ${h.name ? `${h.name}${h.title ? `, ${h.title}` : ''}` : 'máy khóa'}`)].filter(Boolean).join('\n');
  }

  const reply = (res, status, body, extra = {}) => {
    res.writeHead(status, { ...HEADERS, ...(body !== undefined && { 'Content-Type': 'application/json' }), ...extra });
    res.end(body === undefined ? undefined : JSON.stringify(body));
  };
  const cookieFor = (token) => `${COOKIE}=${token}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=34560000`;
  const tokenOf = (req) => (req.headers.cookie ?? '').split(/;\s*/)
    .find((c) => c.startsWith(`${COOKIE}=`))?.slice(COOKIE.length + 1);

  /** Chat Claude Code. Lỗi viết sẵn cho người dùng đọc thì đưa nguyên lời về điện thoại. */
  async function serveChat(req, res, url) {
    const { pathname, searchParams } = url;
    try {
      if (req.method === 'POST' && pathname === '/api/chat/file') return reply(res, 200, await chats.receive(searchParams.get('name'), req));
      const body = req.method === 'POST' ? await readJson(req, /\/(new|say)$/.test(pathname) ? 12_000_000 : undefined) : undefined; // tin nhắn có thể kèm ảnh
      const out = body === null ? null : await chats.handle(req.method, pathname, searchParams, body);
      return out ? reply(res, 200, out) : reply(res, 400, { error: 'bad_chat' });
    } catch (err) {
      if (err instanceof ChatError) return reply(res, 400, { error: 'chat', say: err.message });
      throw err;
    }
  }

  async function readJson(req, limit = 65_536) {
    const chunks = [];
    let size = 0;
    for await (const c of req) {
      if ((size += c.length) > limit) return null;
      chunks.push(c);
    }
    try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { return null; }
  }

  /** Chỗ con trỏ trên màn này: "x y", away nếu nó ở màn khác, rỗng nếu chưa biết. */
  const cursorOn = (display) => (!cursor ? '' : cursor.display === display ? cursor.at : 'away');

  function serveFrame(req, res, url) {
    const display = Number(url.searchParams.get('display'));
    const after = Number(url.searchParams.get('after') ?? 0);
    if (!Number.isInteger(display) || display < 0 || !Number.isFinite(after)) return reply(res, 400, { error: 'bad_request' });
    if (!mac?.displays.some((d) => d.id === display)) return reply(res, 404, { error: 'no_display' });
    syncViewing(); // vừa có người xem thì báo ngay, để chuột hiện ra cùng lúc với hình
    const light = url.searchParams.get('light') === '1';
    const known = url.searchParams.get('at'); // chỗ con trỏ điện thoại đang vẽ
    const withCursor = () => (cursor ? { 'X-Cursor': cursorOn(display) } : {});
    const fresh = !wanted.has(display);
    wanted.set(display, Date.now());
    if (!light) sharp.set(display, Date.now());
    if (fresh) syncWatch(); else syncLight(display);
    const write = (f) => {
      res.writeHead(200, { ...HEADERS, 'Content-Type': 'image/jpeg', 'Content-Length': f.jpeg.length, 'X-Seq': f.seq, ...withCursor() });
      res.end(f.jpeg);
    };
    const have = frames.get(display);
    if (have && have.seq > after) return write(have);
    let soon;
    // Con trỏ đổi chỗ thì thường có hình mới tới ngay sau. Không có thì trả riêng chỗ con trỏ.
    const w = { display, light, nudge() { if (known !== null && known !== cursorOn(display)) soon ??= setTimeout(() => w.done(null), CURSOR_MS); }, done(frame) {
      clearTimeout(timer);
      clearTimeout(soon);
      waiters.delete(w);
      wanted.set(display, Date.now());
      if (res.destroyed) return;
      if (frame) write(frame); else reply(res, 204, undefined, withCursor());
    } };
    const timer = setTimeout(() => w.done(null), frameWaitMs);
    waiters.add(w);
    w.nudge();
    res.on('close', () => { clearTimeout(timer); clearTimeout(soon); waiters.delete(w); });
  }

  /** Hình dạng video, gửi liền trong một câu trả lời. Máy nào chưa làm được thì điện thoại dùng ảnh rời ở trên. */
  function serveVideo(res, url, owner, known) {
    const display = Number(url.searchParams.get('display'));
    const mode = url.searchParams.get('mode') ?? 'auto';
    if (!MODES.includes(mode)) return reply(res, 400, { error: 'bad_request' });
    if (!mac?.video || !mac.displays.some((d) => d.id === display)) return reply(res, 404, { error: 'no_video' });
    if (mac.locked || !mac.perms.screen) return reply(res, 409, { error: 'locked' });
    videos.open(res, { display, mode, owner, headers: HEADERS, cursor: cursorOn(display),
      allowed: () => Boolean(mac?.video && mac.perms.screen && !mac.locked && mac.displays.some((d) => d.id === display) && known()) });
    syncViewing();
  }

  /** Tiếng máy đang phát: PCM 16 bit, 48 kHz, hai kênh. after = -1 là nghe từ lúc này trở đi. */
  function serveSound(res, url) {
    let after = Number(url.searchParams.get('after') ?? -1);
    if (!Number.isInteger(after)) return reply(res, 400, { error: 'bad_request' });
    if (!mac?.sound || mac.locked) return reply(res, 409, { error: 'no_sound' });
    if (after < 0 || after > soundSeq) after = soundSeq;
    if (!heard) send({ t: 'sound', on: true });
    heard = Date.now();
    const go = () => {
      clearTimeout(timer);
      listeners.delete(go);
      heard = Date.now();
      if (res.destroyed) return;
      const pcm = Buffer.concat(sounds.filter((s) => s.seq > after).map((s) => s.pcm));
      if (!pcm.length) return reply(res, 204);
      res.writeHead(200, { ...HEADERS, 'Content-Type': 'application/octet-stream', 'Content-Length': pcm.length, 'X-Seq': soundSeq });
      res.end(pcm);
    };
    const timer = setTimeout(go, Math.min(5000, frameWaitMs));
    if (soundSeq > after) return go();
    listeners.add(go);
    res.on('close', () => { clearTimeout(timer); listeners.delete(go); });
  }

  /**
   * Dời chuột mà không bấm, bằng những thao tác phần chạy trên máy đã có sẵn, nên không phải cài lại phần đó. Cuộn 0 dòng ở một chỗ là đưa chuột
   * tới đó. Bản Mac bỏ qua nếu lần trước cũng gửi đúng chỗ này, dù người ở máy đã di chuột đi, nên ghé qua một chỗ sát bên trước.
   */
  function pointAt({ display, x, y }) {
    if (held) return send({ t: 'drag', display, x, y }); // đang kéo thả thì kéo sang luôn
    for (const to of [x < 0.5 ? x + 0.01 : x - 0.01, x]) send({ t: 'scroll', display, x: to, y, dx: 0, dy: 0 });
  }

  function dropMouse() { clearTimeout(dragTimer); dragTimer = null; held = false; send({ t: 'up' }); }

  function input(events, owner) {
    for (const e of events) {
      if (e.t === 'typing') { if (e.on) typing.touch(); else typing.end(); continue; }
      if (e.t === 'text') typing.touch();
      if (e.t === 'unlock') unlockAsked = Date.now();
      if (e.t === 'point') { pointAt(e); continue; }
      send(e);
      // Mất mạng giữa lúc kéo thả thì tự nhả chuột.
      if (e.t === 'grab') held = true; else if (['up', 'down', 'tap', 'press'].includes(e.t)) held = false;
      if (e.t === 'down' || e.t === 'drag' || e.t === 'grab' || (e.t === 'move' && held)) {
        clearTimeout(dragTimer);
        dragTimer = setTimeout(dropMouse, dragMs);
        dragger = owner;
      } else if (e.t === 'up') { clearTimeout(dragTimer); dragTimer = null; }
    }
  }

  async function handle(req, res) {
    if (!isLocalPeer(req.socket.remoteAddress)) return req.socket.destroy();
    const url = new URL(req.url, 'https://x');
    const path = url.pathname === '/' ? '/index.html' : url.pathname;

    if (req.method === 'GET' && path === '/cai-ubuntu.sh') { // bộ cài cho máy Ubuntu, không chứa gì riêng tư
      const body = await readFile(join(publicDir, path)).catch(() => null);
      if (!body) return reply(res, 404, { error: 'not_found' });
      res.writeHead(200, { ...HEADERS, 'Content-Type': 'text/plain; charset=utf-8', 'Content-Length': body.length });
      return res.end(body);
    }
    if (req.method === 'GET' && FILES.has(path)) {
      const body = await readFile(join(publicDir, path));
      res.writeHead(200, { ...HEADERS, 'Content-Type': TYPES[extname(path)] });
      return res.end(body);
    }
    if (!path.startsWith('/api/')) return reply(res, 404, { error: 'not_found' });

    // Trang web khác không gửi lệnh thay điện thoại được.
    if (req.method === 'POST' && req.headers.origin !== `https://${req.headers.host}`) return reply(res, 403, { error: 'bad_origin' });

    const token = tokenOf(req);
    const page = String(req.headers['x-page'] ?? '').slice(0, 64); // mỗi lần mở trang là một tên mới, do trang tự đặt
    // Đã có Face ID thì mở trang nào cũng phải quét hoặc nhập mật khẩu. Hỏi lại sau mỗi lần chờ: Face ID có thể vừa được bật trong lúc đó.
    const door = () => Boolean(faces?.door);
    if (req.method === 'POST' && path === '/api/pair') {
      const body = await readJson(req);
      if (typeof body?.password === 'string') {
        const { ok, wait } = await password.check(body.password);
        if (!ok) return reply(res, wait ? 429 : 403, { error: wait ? 'wait' : 'bad_password', wait });
        return reply(res, 200, { ok: true }, { 'Set-Cookie': cookieFor(auth.welcome(body.name, token, page)) });
      }
      const got = auth.pair(body?.code ?? '', body?.name, token, page);
      return got ? reply(res, 200, { ok: true }, { 'Set-Cookie': cookieFor(got) }) : reply(res, 403, { error: 'bad_code' });
    }

    // Face ID thay được mật khẩu: iPhone ký câu đố của máy sau khi quét mặt.
    if (req.method === 'POST' && path === '/api/face') {
      const body = await readJson(req);
      const key = faces?.check(body, req.headers.host);
      if (!key) return reply(res, 403, { error: 'bad_face' });
      const got = auth.welcome(body.name, token, page);
      faces.usedBy(key, auth.idOf(got));
      return reply(res, 200, { ok: true }, { 'Set-Cookie': cookieFor(got) });
    }

    if (req.method === 'GET' && path === '/api/login') return reply(res, 200, { password: password.isSet, ...(password.machine && { machine: true }), ...(auth.isLocked(token, page, door()) && (door() || password.isSet) && { locked: true }),
      ...(door() && { door: true }), ...(faces?.any && faces.at(req.headers.host) && { face: faces.ask() }),
      // Face ID chỉ chạy ở địa chỉ dạng tên. Điện thoại lạ thì không cho biết tên đó.
      ...(door() && faces.host && !faces.at(req.headers.host) && auth.verify(token) && { go: `https://${faces.host}${/:\d+$/.exec(req.headers.host ?? '')?.[0] ?? ''}` }) });

    const entry = auth.enter(token, page, () => password.isSet, door());
    if (entry !== 'ok') return reply(res, 401, { error: entry ?? 'not_paired' });
    lastSeen = Date.now();

    if (req.method === 'GET' && path === '/api/frame') return serveFrame(req, res, url);
    const owner = `${auth.idOf(token)} ${page}`;
    if (req.method === 'GET' && path === '/api/video') return serveVideo(res, url, owner, () => auth.verify(token) && !(auth.isLocked(token, page, door()) && (door() || password.isSet)));
    if (req.method === 'POST' && path === '/api/ack') {
      const { ack, shown } = (await readJson(req)) ?? {};
      videos.ack(ack, owner);
      if (Number.isFinite(shown)) console.error(`Điện thoại chờ ${(shown / 1000).toFixed(1)} giây thì có hình`);
      return reply(res, 204);
    }
    if (req.method === 'GET' && path === '/api/sound') return serveSound(res, url);
    if (req.method === 'GET' && path === '/api/status') {
      return reply(res, 200, { mac, history, os, can: { chat: Boolean(chats), pad: Boolean(mac?.pad), sound: Boolean(mac?.sound), guard: true, order: true, change: !password.machine }, ask: door() || (password.isSet && auth.asks(token)), ...(door() && { door: true }), machine: await machineStats(), now: Date.now(),
        ...(faces?.host && { face: { here: faces.at(req.headers.host), on: faces.has(auth.idOf(token)), guide: faceGuide() } }) },
        { 'Set-Cookie': cookieFor(token) });
    }
    if (req.method === 'POST' && path === '/api/password') {
      const body = await readJson(req);
      if (typeof body?.old !== 'string' || typeof body?.new !== 'string') return reply(res, 400, { error: 'bad_password' });
      if (password.machine) return reply(res, 200, { ok: false, say: 'Đây là mật khẩu đăng nhập máy. Muốn đổi thì đổi tại máy.' });
      if (!password.isSet) return reply(res, 200, { ok: false, say: 'Máy này chưa có mật khẩu. Lần đầu phải đặt tại máy.' });
      const problem = problemWith(body.new);
      if (problem) return reply(res, 200, { ok: false, say: problem });
      const { ok, wait } = await password.check(body.old);
      if (!ok) return reply(res, 200, { ok: false, say: wait ? `Sai nhiều lần quá. Thử lại sau ${wait} giây.` : 'Mật khẩu đang dùng không đúng.' });
      await password.change(body.new);
      auth.keepOnly(token);
      push?.keepOnly(auth.idOf(token));
      faces?.keepOnly(auth.idOf(token));
      return reply(res, 200, { ok: true, say: 'Đã đổi mật khẩu. Các điện thoại khác phải đăng nhập lại.' });
    }
    if (path === '/api/devices') {
      if (req.method === 'POST') {
        const body = await readJson(req);
        if (typeof body?.ask === 'boolean') {
          if (door()) return reply(res, 200, { ok: false, say: 'Máy đã có Face ID nên mở trang nào cũng phải quét hoặc nhập mật khẩu. Muốn bỏ thì tắt Face ID.' });
          if (body.ask && !password.isSet) return reply(res, 200, { ok: false, say: 'Máy này chưa có mật khẩu. Đặt mật khẩu tại máy trước rồi bật lại.' });
          auth.setAsk(token, body.ask, page);
        } else if (typeof body?.remove === 'string' && auth.remove(body.remove, token)) { push?.removeOf(body.remove); faces?.removeOf(body.remove); }
        else return reply(res, 400, { error: 'bad_device' });
      }
      return reply(res, 200, { ok: true, list: auth.list(token) });
    }
    if (req.method === 'POST' && path === '/api/face/set') {
      const body = await readJson(req);
      if (body?.off === true) { faces?.removeOf(auth.idOf(token)); return reply(res, 200, { ok: true }); }
      if (!faces?.at(req.headers.host)) return reply(res, 400, { error: 'bad_host' });
      if (body?.ask === true) return reply(res, 200, { ok: true, ...faces.ask(true) });
      if (!faces.add(body, auth.idOf(token), req.headers.host)) return reply(res, 200, { ok: false, say: 'Chưa bật được Face ID. Thử lại nhé.' });
      auth.lockOthers(token, page);
      return reply(res, 200, { ok: true, say: 'Đã bật. Từ giờ mở trang bằng Face ID, hoặc nhập mật khẩu máy.' });
    }
    if (req.method === 'GET' && path === '/api/switches') return reply(res, 200, await commands.state());
    if (req.method === 'POST' && ['/api/command', '/api/answer', '/api/stop', '/api/run', '/api/app', '/api/switch'].includes(path)) {
      const result = await commands.handle(path, await readJson(req));
      return result ? reply(res, 200, result) : reply(res, 400, { error: 'bad_command' });
    }
    if (chats && /^\/api\/chats?(\/|$)/.test(path)) return serveChat(req, res, url);
    if (req.method === 'POST' && path === '/api/upload') return reply(res, 200, await transfer.receive(req, url.searchParams.get('name')));
    if (req.method === 'GET' && path === '/api/folder') {
      const out = await transfer.browse(url.searchParams.get('path') ?? '');
      return out ? reply(res, 200, out) : reply(res, 404, { error: 'no_folder' });
    }
    if (req.method === 'GET' && path === '/api/files') return reply(res, 200, await transfer.recent());
    if (req.method === 'GET' && path === '/api/file') {
      if (!await transfer.download(url.searchParams.get('id'), res, HEADERS)) reply(res, 404, { error: 'no_file' });
      return;
    }
    if (req.method === 'POST' && path === '/api/reveal') return reply(res, 200, await transfer.reveal((await readJson(req))?.id));
    if (req.method === 'POST' && path === '/api/clip') {
      const body = await readJson(req, 2_000_000);
      if (typeof body?.text === 'string' && body.text) return reply(res, 200, await transfer.setClip(body.text));
      return body?.get === true ? reply(res, 200, await transfer.getClip()) : reply(res, 400, { error: 'bad_clip' });
    }
    if (path === '/api/shortcuts') {
      if (req.method === 'POST' && !shortcuts.save((await readJson(req))?.list)) return reply(res, 400, { error: 'bad_shortcuts' });
      return reply(res, 200, { list: shortcuts.list });
    }
    if (req.method === 'GET' && path === '/api/push') return reply(res, 200, { key: push.publicKey });
    if (req.method === 'POST' && path === '/api/push') {
      const body = await readJson(req);
      if (typeof body?.off === 'string') { push.remove(body.off); return reply(res, 200, { ok: true }); }
      if (!push.add(body?.sub, auth.idOf(token))) return reply(res, 400, { error: 'bad_sub' });
      const got = body.hello !== true || await push.send('Đã bật thông báo', 'Máy Mac sẽ báo khi làm xong việc hoặc cần bạn đồng ý.', { subs: [{ endpoint: body.sub.endpoint, ...body.sub.keys }], once: true }) > 0;
      if (!got) push.remove(body.sub.endpoint);
      return reply(res, 200, { ok: got });
    }
    if (req.method === 'POST' && path === '/api/input') {
      const body = await readJson(req);
      videos.ack(body?.ack, owner); // báo nhận hình đi nhờ gói thao tác
      const events = cleanEvents(body?.events);
      if (!events) return reply(res, 400, { error: 'bad_events' });
      const ready = () => mac?.perms.control;
      if (!ready()) return reply(res, 409, { error: 'no_control_permission' });
      if (body.run === undefined) input(events, owner); // trang bản cũ gửi từng gói một, chờ xong mới gửi tiếp
      else if (![body.run, body.n].every((n) => Number.isSafeInteger(n) && n > 0)) return reply(res, 400, { error: 'bad_events' });
      else if (!await order.take(owner, body.run, body.n, () => { if (ready()) input(events, owner); })) return reply(res, 409, { error: 'gap' });
      return reply(res, 204);
    }
    return reply(res, 404, { error: 'not_found' });
  }

  return {
    onFrame, onSound, onMac, about, screen,
    onVideo: (id, key, data) => videos.frame(id, key, data),
    lastSeen: () => lastSeen,
    touchedAt,
    canControl: () => Boolean(mac?.perms.control),
    close: () => { clearInterval(tick); clearTimeout(dragTimer); videos.close(); },
    listener: (req, res) => handle(req, res).catch((err) => {
      console.error(new Date().toISOString(), req.method, req.url, err);
      if (!res.headersSent) reply(res, 500, { error: 'server_error' }); else res.destroy();
    }),
  };
}
