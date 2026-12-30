import { createChat } from './chat.js';
import { followKeyboard } from './keyboard.js';
import { createLead } from './lead.js';
import { askWide, canLive, createAcks, createRuns, watchLive } from './live.js';

const $ = (id) => document.getElementById(id);
const stage = $('stage');
const screen = $('screen');
const pen = screen.getContext('2d', { alpha: false });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const KEYS = [
  ['Enter', 'return'], ['Esc', 'escape'], ['Tab', 'tab'], ['Xóa', 'delete'],
  ['←', 'left', [], 'Mũi tên trái'], ['↑', 'up', [], 'Mũi tên lên'], ['↓', 'down', [], 'Mũi tên xuống'], ['→', 'right', [], 'Mũi tên phải'],
  ['Chép', 'c', ['cmd']], ['Dán', 'v', ['cmd']], ['Hoàn tác', 'z', ['cmd']], ['Lưu', 's', ['cmd']],
  ['Chọn hết', 'a', ['cmd']], ['Đóng thẻ', 'w', ['cmd']], ['Tìm app', 'space', ['cmd']], ['Dừng lệnh', 'c', ['ctrl']],
  ['Đầu dòng', 'home'], ['Cuối dòng', 'end'], ['Trang trên', 'pageup'], ['Trang dưới', 'pagedown'],
  ['Xóa tới', 'forwarddelete'], ['F5', 'f5'], ['F11', 'f11'], ['F12', 'f12'],
];
/** Ubuntu và Windows có thêm hai phím này. Trên Mac đã có Đóng thẻ và danh sách ứng dụng. */
const PC_KEYS = [['Đổi cửa sổ', 'tab', ['alt']], ['Đóng cửa sổ', 'f4', ['alt']]];
const HOLD_KEYS = { mac: [['Cmd', 'cmd'], ['Ctrl', 'ctrl'], ['Shift', 'shift'], ['Option', 'alt']], pc: [['Ctrl', 'ctrl'], ['Shift', 'shift'], ['Alt', 'alt']] };
/** Giữ các phím này thì lặp lại, như bàn phím thật. */
const REPEAT = new Set(['left', 'right', 'up', 'down', 'delete', 'forwarddelete', 'pageup', 'pagedown']);
const ANDROID_KEYS = [['Quay lại', 'back'], ['Màn chính', 'home'], ['Gần đây', 'recents'], ...KEYS.slice(4, 8)];

/** Bộ nhớ nhỏ trên iPhone. Safari có thể chặn (chế độ riêng tư), khi đó coi như chưa nhớ gì. */
function recall(key) { try { return localStorage.getItem(key); } catch { return null; } }
function remember(key, value) { try { localStorage.setItem(key, value); } catch { /* không nhớ được thì thôi */ } }

let paired = false;
let control = false;
let touchable = false; // đã tự bật điều khiển một lần: mở trang ra là chạm được ngay như điện thoại cảm ứng, trừ khi lần trước người dùng đã tắt
let status = null;
let display = Number(recall('display')) || null; // màn hình xem lần trước
let seq = 0;
let frameAbort = null;
let online = true;
let lastOk = Date.now();

// --- Gọi máy Mac ---

/** Tên của lần mở trang này, chỉ nằm trong bộ nhớ. Tải lại trang là tên khác, nên máy đòi mật khẩu lại. */
const PAGE = { 'X-Page': crypto.randomUUID() };

async function api(path, { body, signal, timeout = 10_000 } = {}) {
  const limit = AbortSignal.timeout(timeout);
  const res = await fetch(path, {
    method: body ? 'POST' : 'GET',
    headers: { ...PAGE, ...(body && { 'Content-Type': 'application/json' }) },
    body: body && JSON.stringify(body),
    signal: signal ? AbortSignal.any([signal, limit]) : limit,
    cache: 'no-store', // không thì trình duyệt bắt hai câu hỏi giống nhau chờ nhau
  });
  if (res.status === 401) showPairing();
  return res;
}

function showPairing() {
  paired = false;
  frameAbort?.abort();
  $('desk').hidden = true;
  if (!$('pair').hidden) return;
  for (const d of document.querySelectorAll('dialog[open]')) d.close(); // hộp đang mở nằm đè lên trang đăng nhập
  $('pair').hidden = false;
  picked = false;
  riddle = null; // câu đố cũ có thể hết hạn rồi, bấm nút thì xin câu mới
  chooseLogin(canFace ? 'face' : 'password');
  keepAsking();
}

/** Mở lại trang lúc mạng chưa nối xong thì hỏi tới khi được, không thì trang không biết là vào được bằng Face ID. */
let asking = false;
async function keepAsking() {
  if (asking || facing) return;
  asking = true;
  while (!$('pair').hidden) {
    try { await askHow(); break; } catch { await wait(2000); }
  }
  asking = false;
}

/** Hỏi máy xem trang này vào bằng cách nào. */
async function askHow() {
  const l = await (await api('/api/login')).json();
  ofMachine = Boolean(l.machine);
  door = l.door ? { go: l.go } : null;
  offerFace(l.face);
  const usual = riddle ? 'face' : l.password ? 'password' : 'code';
  chooseLogin(picked && (loginBy !== 'face' || riddle) ? loginBy : usual, l.locked); // bạn đã tự chọn cách vào thì đừng đổi sang cách khác
  if (loginBy === 'face' && !document.hidden && Date.now() - facedAt > 3000) faceIn(true); // vừa bấm Hủy thì đừng hỏi lại ngay
}

function showDesk() {
  if (paired) return;
  paired = true;
  $('pair').hidden = true;
  $('desk').hidden = false;
  since = performance.now();
  frameLoop();
  resumeJob();
  loadShortcuts();
  drawNotify();
}

$('code').addEventListener('input', (e) => {
  const digits = e.target.value.replace(/\D/g, '').slice(0, 8);
  e.target.value = digits.length > 4 ? `${digits.slice(0, 4)} ${digits.slice(4)}` : digits;
});

let loginBy = 'password'; // cách vào đang hiện: 'face', 'password' hoặc 'code'
let picked = false; // cách đó do bạn tự bấm chọn
let door = null; // máy đã có Face ID, nên mở trang nào cũng phải quét hoặc nhập mật khẩu. { go: địa chỉ quét được, nếu không phải địa chỉ này }
let ofMachine = false; // vào bằng chính mật khẩu đăng nhập máy, không có mật khẩu riêng
let again = false; // điện thoại này vào rồi, chỉ bị hỏi lại vì mới mở trang, rời trang lâu hoặc máy vừa khóa
/** Quét được Face ID thì lối còn lại là mật khẩu. Không quét được thì là mật khẩu và mã 8 số. */
const otherLogin = () => (loginBy !== 'password' ? 'password' : canFace ? 'face' : 'code');
function chooseLogin(how, locked = again) {
  loginBy = how;
  again = Boolean(locked);
  $('face-in').hidden = how !== 'face';
  $('by-password').hidden = how !== 'password';
  $('by-code').hidden = how !== 'code';
  $('pair-send').hidden = how === 'face';
  $('pair-go').hidden = !(how === 'password' && door?.go);
  if (door?.go) $('pair-go').href = door.go;
  $('pair').classList.toggle('with-go', !$('pair-go').hidden);
  $('pair-error').textContent = '';
  $('pair-help').textContent = how === 'face' ? 'Quét Face ID để vào. Vào rồi mới tới ô mở khóa máy.'
    : how === 'code' ? 'Trên máy Mac, bấm biểu tượng điện thoại ở thanh menu, chọn Ghép điện thoại mới, rồi nhập mã vào đây.'
    : again ? `Nhập lại ${ofMachine ? 'mật khẩu đăng nhập máy Mac' : 'mật khẩu vào máy Mac'} để tiếp tục. Đã lưu mật khẩu trong iPhone thì chạm vào ô, chọn nó là iPhone hỏi Face ID rồi điền giúp.`
    : ofMachine ? 'Nhập mật khẩu đăng nhập máy Mac.' : 'Nhập mật khẩu bạn đã đặt trên máy Mac.';
  $('pair-other').textContent = { face: 'Dùng Face ID', password: 'Dùng mật khẩu', code: 'Dùng mã 8 số' }[otherLogin()];
}
$('pair-other').onclick = () => {
  picked = true;
  chooseLogin(otherLogin());
  if (loginBy === 'face') faceIn(false);
  else $(loginBy).focus();
};

/** iPhone vừa tự điền mật khẩu đã lưu thì vào luôn, khỏi bấm Kết nối. */
$('password').addEventListener('input', () => setTimeout(() => {
  try { if ($('password').value && $('password').matches(':autofill')) $('pair-form').requestSubmit(); } catch { /* Safari cũ không biết :autofill, bấm Kết nối như thường */ }
}, 150));

const phoneName = () => (navigator.userAgent.includes('Macintosh') && navigator.maxTouchPoints > 1 ? 'iPad' : ['iPhone', 'iPad', 'Android', 'Macintosh', 'Windows'].find((n) => navigator.userAgent.includes(n))?.replace('Macintosh', 'Máy Mac') ?? 'Trình duyệt khác');

function loginProblem(status, wait) {
  if (status === 429) {
    const time = wait > 60 ? `${Math.ceil(wait / 60)} phút` : `${wait} giây`;
    return `Sai nhiều lần quá. Thử lại sau ${time}, hoặc dùng ${canFace ? 'Face ID' : 'mã 8 số'}.`;
  }
  return loginBy === 'password' ? 'Mật khẩu không đúng. Kiểm tra chữ hoa, chữ thường rồi nhập lại.'
    : 'Mã không đúng hoặc đã hết hạn. Lấy mã mới trên máy Mac rồi nhập lại.';
}

$('pair-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('pair-error').textContent = '';
  if (loginBy === 'face') return;
  const how = loginBy;
  const field = $(how);
  if (!field.value) { field.focus(); return; }
  try {
    const body = how === 'password' ? { password: field.value } : { code: field.value.replace(/\D/g, '') };
    const res = await api('/api/pair', { body: { ...body, name: phoneName() } });
    if (!res.ok) {
      const { wait } = await res.json();
      $('pair-error').textContent = loginProblem(res.status, wait);
      return;
    }
    field.value = '';
    await refresh();
  } catch {
    $('pair-error').textContent = 'Chưa nối được tới máy Mac. Kiểm tra iPhone có cùng Wi-Fi với máy không.';
  }
});

// --- Vào bằng Face ID ---

const packed = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unpacked = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const hasFace = Boolean(window.PublicKeyCredential && navigator.credentials);
let riddle = null; // câu đố lấy sẵn từ máy, để chạm nút là hỏi Face ID ngay
let canFace = false; // địa chỉ này và trình duyệt này quét được Face ID để vào

function offerFace(face) {
  riddle = hasFace && face ? { ...face, at: Date.now() } : null;
  canFace = Boolean(riddle);
}

/** auto: trang tự hỏi. Safari có khi đòi phải chạm trước, khi đó im lặng và để nút lại. */
let facing = false;
let facedAt = 0;
async function faceIn(auto) {
  if (facing) return;
  facing = true;
  $('pair-error').textContent = '';
  try {
    if (!riddle || Date.now() - riddle.at > 9 * 60_000) riddle = { ...(await (await api('/api/login')).json()).face, at: Date.now() };
    const { challenge, rpId } = riddle;
    riddle = null; // mỗi câu đố chỉ dùng được một lần
    const got = await navigator.credentials.get({ publicKey: { challenge: unpacked(challenge), rpId, userVerification: 'required', timeout: 60_000 } });
    const r = got.response;
    const res = await api('/api/face', { body: { id: got.id, data: packed(r.clientDataJSON), auth: packed(r.authenticatorData), sig: packed(r.signature), name: phoneName() } });
    if (res.ok) await refresh();
    else $('pair-error').textContent = 'Máy không nhận Face ID này. Dùng mật khẩu, rồi bật lại ở Ra lệnh.';
  } catch {
    if (!auto && !paired) $('pair-error').textContent = 'Chưa vào được bằng Face ID. Thử lại, hoặc dùng mật khẩu.';
  } finally { facing = false; facedAt = Date.now(); }
}
$('face-in').onclick = () => faceIn(false);

async function setFace(on) {
  if (!on) return order('/api/face/set', { off: true });
  const ask = await order('/api/face/set', { ask: true });
  if (!ask.ok) return ask;
  try {
    const made = await navigator.credentials.create({ publicKey: {
      challenge: unpacked(ask.challenge), rp: { id: ask.rpId, name: 'Máy Mac' }, user: { id: unpacked(ask.user), name: 'Máy Mac', displayName: 'Máy Mac' },
      pubKeyCredParams: [{ type: 'public-key', alg: -7 }], attestation: 'none', timeout: 60_000,
      authenticatorSelection: { authenticatorAttachment: 'platform', residentKey: 'required', requireResidentKey: true, userVerification: 'required' } } });
    const r = made.response;
    return await order('/api/face/set', { id: made.id, key: packed(r.getPublicKey()), data: packed(r.clientDataJSON), auth: packed(r.getAuthenticatorData()) });
  } catch { return { ok: false, say: 'Chưa bật được Face ID. Thử lại nhé.' }; }
}

function drawFace() {
  const f = status?.face;
  $('face-set').hidden = $('face-hint').hidden = !f || (f.here && !hasFace);
  if (!f) return;
  fill($('face-set'), [f.on, f.here], () => [f.here ? toggle('Vào bằng Face ID', f.on, setFace)
    : el('div', { className: 'row' }, el('span', { textContent: 'Vào bằng Face ID' }), el('span', { className: 'actions' }, ...(f.guide ? [el('button', { type: 'button', textContent: 'Cách bật', onclick: () => open(f.guide, '_blank', 'noopener') })] : [])))]);
  $('face-hint').textContent = f.here ? (status.door ? 'Mở trang phải quét Face ID hoặc nhập mật khẩu.' : 'Bật rồi thì mở trang bằng Face ID, khỏi gõ mật khẩu. Hỏng Face ID thì vẫn vào được bằng mật khẩu.') : `Face ID chỉ dùng được ở địa chỉ mới của máy. ${f.guide ? `Dùng Safari mở ${f.guide} rồi làm theo một lần, khoảng 3 phút.` : 'Bật Tailscale trên máy Mac trước.'}`;
}

// --- Hình trực tiếp ---

function notice(text) {
  if ($('notice').textContent !== text) $('notice').textContent = text;
  stage.classList.toggle('stale', Boolean(text) && !screen.hidden);
}

function noticeForState() {
  if (!online) return 'Mất kết nối. Đang nối lại';
  if (!status?.mac) return 'Đang nối tới máy Mac';
  if (!status.mac.perms.screen) return status.mac.help ?? 'Máy Mac chưa cho xem màn hình. Trên máy, mở Cài đặt hệ thống, Quyền riêng tư & Bảo mật, Ghi màn hình, rồi bật Điều Khiển Mac.';
  if (status.mac.locked && status.mac.unlock) return 'Máy đang khóa';
  if (screen.hidden) return 'Đang mở hình';
  return '';
}

function connected() { online = true; lastOk = Date.now(); }

/** Trượt một nhịp mạng thì giữ nguyên hình; quá 4 giây mới báo mất kết nối. */
function lost() {
  if (Date.now() - lastOk < 4000) return;
  online = false;
  notice(noticeForState());
}

/** Độ nét hình. Tự động: mạng chậm thì xin hình nhẹ, đứng yên hoặc mạng thông lại thì xin hình nét. */
const clarity = {
  mode: recall('clarity') ?? 'auto', light: false, again: false, slow: 0, quick: 0, patience: 40, last: 0,
  set(mode) { this.mode = mode; remember('clarity', mode); this.slow = this.quick = 0; this.light = mode === 'light'; this.again = true; frameAbort?.abort(); },
  judge(ms) {
    this.last = ms;
    if (this.mode !== 'auto') return;
    this.slow = ms > 220 ? this.slow + 1 : Math.max(0, this.slow - 0.5);
    this.quick = ms < 50 ? this.quick + 1 : 0;
    if (!this.light && this.slow >= 3) { this.light = true; this.patience = Math.min(640, this.patience * 2); }
    else if (this.light && this.quick >= this.patience) this.light = false;
    else return;
    this.slow = this.quick = 0;
  },
};
clarity.light = clarity.mode === 'light';
$('clarity').value = clarity.mode;
$('clarity').onchange = () => clarity.set($('clarity').value);

let since = 0; // lúc vừa vào hay vừa mở lại trang, để báo cho máy biết phải chờ bao lâu mới có hình
/** Vẽ một hình vừa giải mã xong đè lên hình cũ. */
function paint(picture, width, height) {
  if (screen.width !== width || screen.height !== height) {
    screen.width = width;
    screen.height = height;
    fit();
  }
  pen.drawImage(picture, 0, 0);
  picture.close();
  screen.hidden = false;
  if (since) { api('/api/ack', { body: { shown: Math.round(performance.now() - since) }, timeout: 5000 }).catch(() => {}); since = 0; }
  if (!map.hidden) drawMap();
  placeMouse();
  followCursor();
  connected();
  notice('');
}

/** Đang không ai nhìn hình, hoặc máy chưa có hình để xem. */
const resting = () => document.hidden || document.body.classList.contains('chatting') || display === null || !status?.mac?.perms.screen || (status.mac.locked && status.mac.unlock);

// Máy gửi được video và điện thoại giải mã được thì xem video: liền hình và nhẹ mạng hơn nhiều. Hỏng ba lần liền thì về ảnh rời.
// Mất mạng không tính là hỏng: ảnh rời lúc đó cũng không tới, mà mạng yếu lại càng cần video.
const acks = createAcks((ack) => api('/api/ack', { body: { ack }, timeout: 5000 }));
const live = { can: false, bad: 0 };
canLive().then((can) => { live.can = can; });

/** Vòng xin hình nghỉ một nhịp, có tin mới (trạng thái, đổi màn, mở lại trang) thì dậy ngay. */
let nudge = () => {};
const nap = (ms) => new Promise((r) => { nudge = r; setTimeout(r, ms); });

async function showLive() {
  const mine = display;
  if (!frameAbort || frameAbort.signal.aborted) frameAbort = new AbortController();
  const { signal } = frameAbort;
  const turn = new AbortController(); // dừng riêng lượt này
  const began = performance.now();
  let next = null, drawn = false, failed = false, heard = began;
  let waiting = 0; // từ lúc nào đáng lẽ phải có hình mà chưa thấy
  const draw = () => {
    const picture = next;
    next = null;
    if (!picture) return;
    if (mine !== display || signal.aborted) return picture.close();
    drawn = true;
    paint(picture, picture.displayWidth, picture.displayHeight);
  };
  const guard = setInterval(() => {
    const now = performance.now();
    if (waiting && now - waiting > 5000 && now - heard < 3000) { live.bad = 3; turn.abort(); } // vẫn nối mà chờ mãi không ra hình: về ảnh rời luôn
    else if (resting() || now - heard > 4500) turn.abort(); // máy đứng yên thì cứ 2 đến 3 giây cũng báo một lần, im lâu hơn là kết nối đã chết
  }, 300);
  try {
    const res = await askWide((one) => fetch(`/api/video?display=${mine}&mode=${clarity.mode}`, { headers: PAGE, cache: 'no-store', signal: AbortSignal.any([signal, turn.signal, one]) }));
    if (res.status === 401) return showPairing();
    heard = performance.now();
    const code = await watchLive(res, {
      acks,
      onDue(frame) { if (frame || !drawn) waiting ||= performance.now(); },
      onPicture(picture) { waiting = 0; if (next) next.close(); else requestAnimationFrame(draw); next = picture; }, // hai hình tới cùng một nhịp thì chỉ vẽ hình mới
      onMouse(at) { if (mine === display) { tellMouse(at); placeMouse(); followCursor(); } },
      onAlive() { heard = performance.now(); connected(); },
    });
    failed = code === 200 && !drawn;
    await wait(code === 200 ? 100 : 700);
  } catch (err) {
    if (signal.aborted || resting()) return; // đổi màn hình, đổi độ nét, sang chỗ khác
    failed = Boolean(err.broken);
    lost();
    if (turn.signal.aborted && !failed) woke = refresh(true); // tự dưng im: các kết nối khác chắc cũng chết theo
    else await wait(failed ? 100 : 1200);
  } finally {
    clearInterval(guard);
    if (drawn && live.bad < 3 && (!failed || performance.now() - began > 10_000)) live.bad = 0;
    if (failed) live.bad++;
    next?.close();
    next = null;
    seq = 0;
  }
}

let loops = 0;
async function frameLoop() {
  const me = ++loops; // bị đẩy ra màn đăng nhập rồi vào lại nhanh thì vòng cũ phải thôi
  let ahead = null;  // hình kế tiếp, xin sẵn trong lúc đang tải và vẽ hình này
  let swift = false; // mạng thông thì mới xin sẵn, mạng chậm mà xin dồn sẽ làm hình trễ thêm
  const ask = (id) => api(`/api/frame?display=${id}&after=${seq}&light=${clarity.light ? 1 : 0}&at=${encodeURIComponent(mouseAt)}`, { signal: frameAbort.signal, timeout: 28_000 });
  while (paired && me === loops) {
    const asked = woke;
    await Promise.race([asked, nap(3000)]); // vừa mở lại trang thì bỏ hết kết nối chết đã, không thì lại xin hình qua đúng kết nối đó
    if (asked !== woke || !paired) continue;
    if (resting()) { ahead = null; await nap(300); continue; }
    if (live.can && live.bad < 3 && status.mac.video) { ahead = null; clarity.again = false; await showLive(); continue; }
    const mine = display;
    if (ahead?.id !== mine || frameAbort.signal.aborted) { ahead = null; frameAbort = new AbortController(); }
    const { signal } = frameAbort;
    // Màn hình đứng yên thì xin lại một hình nét để đọc chữ.
    const still = clarity.mode === 'auto' && clarity.light ? setTimeout(() => { clarity.light = false; clarity.again = true; frameAbort.abort(); }, Math.max(1500, clarity.last * 4)) : 0;
    try {
      const res = await (ahead?.res ?? ask(mine)).finally(() => clearTimeout(still));
      ahead = null;
      if (mine !== display) continue;
      if (res.status === 200) {
        seq = Number(res.headers.get('X-Seq'));
        tellMouse(res.headers.get('X-Cursor') ?? '');
        if (swift) { ahead = { id: mine, res: ask(mine) }; ahead.res.catch(() => {}); }
        const began = performance.now();
        const data = await res.blob();
        const took = performance.now() - began;
        swift = took < 60;
        clarity.judge(took);
        // Giải mã xong mới vẽ đè lên hình cũ. Đổi src của thẻ ảnh sẽ làm Safari chớp trống giữa hai hình.
        const picture = await createImageBitmap(data);
        if (mine !== display) { picture.close(); continue; }
        paint(picture, picture.width, picture.height);
      } else if (res.status !== 204) await wait(1000);
      else if (res.headers.has('X-Cursor')) { tellMouse(res.headers.get('X-Cursor')); placeMouse(); followCursor(); } // hình không đổi, chỉ chuột đổi chỗ
    } catch (err) {
      ahead = null;
      if (clarity.again) { clarity.again = false; continue; } // chỉ đổi độ nét, hình đang hiện vẫn đúng
      seq = 0; // hình đang tải dở chưa được vẽ, xin lại
      if (signal.aborted) continue; // đổi màn hình hoặc vừa mở lại ứng dụng
      swift = false;
      lost();
      await wait(1200);
    }
  }
}

function pickDisplay(id) {
  if (id === display) return;
  display = id;
  if (id !== null) remember('display', id);
  seq = 0;
  mouseAt = '';
  lead.drop();
  screen.hidden = true;
  cover();
  notice(noticeForState());
  frameAbort?.abort();
  nudge();
  render();
}

// --- Trạng thái ---

let woke = Promise.resolve(); // lần hỏi lại gần nhất sau khi mở lại trang hay đổi mạng
/** fresh: các kết nối đang có dễ đã chết, hỏi qua nhiều kết nối cùng lúc để bỏ hết những cái chết. */
async function refresh(fresh = false) {
  try {
    const res = await askWide((signal) => api('/api/status', { signal }), fresh ? { wide: 5, gaps: [800, 800, 1200, 2000, 3000] } : {});
    if (!res.ok) return;
    status = await res.json();
    if (!online) seq = 0;
    connected();
    showDesk();
    render();
    nudge();
  } catch {
    if (!paired && $('pair').hidden) { $('desk').hidden = false; }
    lost();
  }
}

const clock = new Intl.DateTimeFormat('vi-VN', { hour: '2-digit', minute: '2-digit', hour12: false });
function duration(ms) {
  const m = Math.floor(ms / 60_000);
  if (m < 1) return 'dưới 1 phút';
  if (m < 60) return `${m} phút`;
  return `${Math.floor(m / 60)} giờ ${m % 60} phút`;
}
/** Kiểu đồng hồ trận đấu: 12' hoặc 1h05'. */
function minutes(ms) {
  const m = Math.max(1, Math.floor(ms / 60_000)); // phút đầu tiên là 1', như trong trận đấu
  return m < 60 ? `${m}'` : `${Math.floor(m / 60)}h${String(m % 60).padStart(2, '0')}'`;
}
const gb = (bytes) => `${Math.round(bytes / 1e9).toLocaleString('vi-VN')} GB`;
const gib = (bytes) => `${(bytes / 2 ** 30).toLocaleString('vi-VN', { maximumFractionDigits: 1 })} GB`;

/** Giao diện đang dùng, do theme.js đặt. */
const theme = () => document.documentElement.dataset.theme;

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

/** Hình của ô ứng dụng, mỗi giao diện một kiểu. */
function tile() {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 64 60');
  svg.setAttribute('aria-hidden', 'true');
  for (const path of $(`tile-${theme()}`).children) svg.append(path.cloneNode());
  return svg;
}

/** Chỉ vẽ lại khi nội dung đổi, để không làm mất cú chạm đang diễn ra. */
function fill(node, key, build) {
  const k = JSON.stringify(key);
  if (node.dataset.key === k) return;
  node.dataset.key = k;
  node.replaceChildren(...build());
}

/** Chạm vào ứng dụng đang hiện thì ẩn nó đi, chạm lần nữa thì hiện lại. */
async function hideApp(a) {
  if (!control) return toast('Đang chỉ xem.', true);
  a.active = false; // đổi ngay trên điện thoại, không đợi lần cập nhật sau
  render();
  toast((await order('/api/app', { hide: a.pid })).say);
}

function render() {
  if (!status) return;
  const { mac, history, machine, now } = status;
  fitMachine();
  openWanted();
  drawGuard();

  if (mac) {
    if (!mac.displays.some((d) => d.id === display)) pickDisplay(mac.displays[0]?.id ?? null);
    if (!touchable && mac.perms.control) { touchable = true; if (recall('control') !== 'off') setControl(true); }
    $('tab-display').hidden = mac.displays.length < 2;
    drawCarry();
    drawLock();
    $('display-number').textContent = mac.displays.findIndex((d) => d.id === display) + 1;

    const top = history[0];
    const away = mac.idle >= 300;
    $('doing').textContent = mac.locked ? 'Máy đang khóa'
      : away ? `Không ai chạm vào máy ${duration(mac.idle * 1000)}`
      : `Đang dùng ${mac.front.name || 'máy Mac'}`;
    $('doing-more').textContent = mac.locked ? mac.unlock ? 'Hình tạm ngừng tới khi mở khóa.' : 'Mở khóa tại máy để tiếp tục.'
      : [away && `Đang mở ${mac.front.name}`, mac.front.title].filter(Boolean).join('. ');

    $('unlock').hidden = !(mac.locked && mac.unlock);

    const played = !mac.locked && !away && top ? now - top.start : null;
    $('clock').hidden = played === null;
    if (played !== null) {
      $('clock').textContent = minutes(played);
      $('clock').setAttribute('aria-label', `Đã dùng ${duration(played)}`);
    }

    // Khóa so sánh ghi rõ từng giá trị: thứ tự trường trong dữ liệu từ Mac thay đổi ngẫu nhiên.
    fill($('apps'), [theme(), mac.apps.map((a) => [a.pid, a.name, a.active])], () => mac.apps.map((a, i) => {
      const number = el('span', { className: 'number', textContent: theme() === 'mu' ? i + 1 : [...a.name][0]?.toUpperCase() }); // áo đấu thì in số, hình khác thì in chữ đầu của tên
      number.setAttribute('aria-hidden', 'true');
      const b = el('button', { onclick: () => (a.active ? hideApp(a) : act({ t: 'app', pid: a.pid })) },
        el('span', { className: 'tile' }, tile(), number), el('span', { className: 'name', textContent: a.name }));
      if (a.active) b.setAttribute('aria-current', 'true');
      return el('li', {}, b);
    }));
    $('squad').hidden = !mac.apps.length;
    if (!screen.hidden && (!mac.perms.screen || (mac.locked && mac.unlock))) screen.hidden = true;
  }

  const rows = history.slice(0, 12).map((h, i) => [clock.format(h.start), h.name ?? 'Khóa máy',
    minutes((i === 0 ? now : history[i - 1].start) - h.start), h.title ?? '']);
  fill($('history'), rows, () => rows.map(([at, name, long, title]) => el('li', {},
    el('time', { textContent: at }), el('span', { textContent: name }), el('span', { className: 'long', textContent: long }),
    ...(title ? [el('span', { className: 'title', textContent: title })] : []))));

  const bars = [
    ...(machine.cpu === null ? [] : [['Bộ xử lý', machine.cpu / 100, `${machine.cpu}%`]]), // Android không cho đọc
    ['Bộ nhớ', machine.mem.used / machine.mem.total, `${gib(machine.mem.used)} / ${gib(machine.mem.total)}`],
    ['Ổ đĩa', 1 - machine.disk.free / machine.disk.total, `Còn ${gb(machine.disk.free)}`],
  ];
  fill($('machine'), bars, () => bars.flatMap(([name, part, value]) => {
    const fillBar = el('i');
    fillBar.style.width = `${Math.min(100, Math.round(part * 100))}%`;
    return [el('dt', { textContent: name }), el('dd', {}, el('span', { className: part >= 0.85 ? 'meter tired' : 'meter' }, fillBar), el('span', { className: 'value', textContent: value }))];
  }));
  $('heavy').textContent = machine.cpu === null ? (machine.battery >= 0 ? `Pin còn ${machine.battery}%.` : '') : machine.heavy.length
    ? `Chạy nặng nhất: ${machine.heavy.map((p) => `${p.name} ${p.cpu}%`).join(', ')}.` : 'Không có gì chạy nặng.';
  notice(noticeForState());
}

// --- Gửi thao tác ---

let queue = [];
let flying = 0;      // số gói đang trên đường
const runs = createRuns();
let slidAt = 0, slideTimer = 0;
let toastTimer;

function toast(text, offerControl = false) {
  $('toast-text').textContent = text;
  $('toast-action').hidden = !offerControl;
  $('toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('toast').hidden = true; }, 3500);
}

/** Thao tác làm con trỏ trên Mac đi chỗ khác, nên ô gõ phải bắt đầu dòng mới. */
const MOVES_CARET = new Set(['tap', 'down', 'press', 'grab', 'app', 'lock', 'key', 'carry']);

const held = new Set();   // Ctrl, Shift, Alt đang giữ cho lần bấm kế tiếp
const locked = new Set(); // phím giữ luôn tới khi bấm thả
const TAKES_HELD = new Set(['tap', 'down', 'press', 'grab', 'key']);
function drawHeld() {
  for (const b of $('hold-keys').children) {
    b.setAttribute('aria-pressed', held.has(b.dataset.mod));
    b.classList.toggle('locked', locked.has(b.dataset.mod));
  }
}
function dropHeld() { held.clear(); locked.clear(); drawHeld(); }
/** Một lần: giữ cho lần bấm kế tiếp. Hai lần: giữ luôn. Ba lần: thả. */
function hold(mod, label) {
  if (!control) return toast('Đang chỉ xem.', true);
  if (!held.has(mod)) { held.add(mod); if (!recall('hold-seen')) { remember('hold-seen', '1'); toast(`Đang giữ ${label} cho lần bấm kế tiếp. Bấm ${label} lần nữa để giữ luôn.`); } }
  else if (!locked.has(mod)) locked.add(mod);
  else { held.delete(mod); locked.delete(mod); }
  drawHeld();
}
function withHeld(event) {
  if (!held.size || !TAKES_HELD.has(event.t)) return event;
  const mods = [...new Set([...(event.mods ?? []), ...held])];
  for (const m of held) if (!locked.has(m)) held.delete(m);
  drawHeld();
  return { ...event, mods };
}

function act(event) {
  if (!control) return toast('Đang chỉ xem.', true);
  event = withHeld(event);
  leadBy(event);
  if (event.t === 'move' || event.t === 'press') following = performance.now();
  if (MOVES_CARET.has(event.t)) newLine();
  send(event);
}

function send(event) {
  const last = queue.at(-1);
  if (event.t === 'drag' && last?.t === 'drag') queue[queue.length - 1] = event;
  else if (['scroll', 'move', 'wheel'].includes(event.t) && last?.t === event.t && Math.abs(last.dx + event.dx) < 4000 && Math.abs(last.dy + event.dy) < 4000) { last.dx += event.dx; last.dy += event.dy; }
  else if (event.t === 'text' && last?.t === 'text' && last.s.length + event.s.length <= 4000) last.s += event.s;
  else queue.push(event);
  flush();
}

function dropQueue() { queue = []; runs.drop(); newLine(); dropDrag(); }

const MOST = 4;       // Safari chỉ mở sáu đường tới một máy, phải chừa cho hình, tiếng và trạng thái
const SLIDE_MS = 14;  // kéo, cuộn thì gom theo nhịp khung hình
const SLIDES = new Set(['drag', 'move', 'scroll', 'wheel']);

/** Máy xếp được thứ tự thì gửi nhiều gói cùng lúc, không chờ gói trước về. Máy bản cũ thì từng gói một. */
function flush() {
  const ordered = status?.can?.order === true;
  while (queue.length && flying < (ordered ? MOST : 1)) {
    if (ordered && queue.length === 1 && SLIDES.has(queue[0].t)) {
      const early = slidAt + SLIDE_MS - performance.now();
      if (early > 0) { slideTimer ||= setTimeout(() => { slideTimer = 0; flush(); }, early); return; }
      slidAt = performance.now();
    }
    ship(queue.splice(0, 200), ordered);
  }
}

async function ship(events, ordered) {
  const number = runs.next(!flying);
  const mine = number.run;
  flying++;
  try {
    const res = await api('/api/input', { body: { events, ack: acks.take(), ...(ordered && number) }, timeout: 5000 });
    if (mine !== runs.now || res.ok) return; // lượt cũ đã bỏ và đã báo rồi
    const missing = res.status === 409 && (await res.json().catch(() => null))?.error !== 'gap';
    if (mine !== runs.now) return;
    dropQueue();
    toast(missing ? 'Máy Mac chưa cho điều khiển. Trên máy, mở Cài đặt hệ thống, Quyền riêng tư & Bảo mật, Trợ năng, rồi bật Điều Khiển Mac.' : 'Máy Mac không nhận thao tác này.');
  } catch {
    if (mine !== runs.now) return;
    dropQueue(); // không gửi lại thao tác cũ: lúc nối lại màn hình có thể đã khác
    toast('Thao tác chưa tới máy Mac. Thử lại khi có kết nối.');
  } finally {
    flying--;
    flush();
  }
}

function setControl(on) {
  if (!on) dropDrag();
  control = on;
  remember('control', on ? 'on' : 'off');
  document.body.classList.toggle('controlling', on);
  $('tab-control').setAttribute('aria-pressed', on);
  if (!on) dropHeld();
  drawCarry();
  drawPad();
  $('toast').hidden = true;
  if (on && mouseAt === 'away') bringMouse(); // chuột đang ở màn khác thì đưa về màn đang xem
  if (!on) openPanel(null);
  else if (!recall('guide-seen')) showGuide();
}
/** Máy đang khóa thì không có hình để chạm hay gõ: đưa thẳng tới ô mở khóa. */
function askUnlock() {
  if (!(status?.mac?.locked && status.mac.unlock)) return false;
  setFull(false);
  showCommand(false);
  openPanel(null);
  $('unlock-password').focus();
  toast('Máy đang khóa. Nhập mật khẩu máy để dùng phần này.');
  return true;
}
$('tab-control').onclick = () => { if (!askUnlock()) setControl(!control); };
$('toast-action').onclick = () => setControl(true);

function showGuide() { $('guide').showModal(); }
$('show-guide').onclick = showGuide;
for (const b of document.querySelectorAll('[data-themes]')) b.onclick = () => { $('themes').showModal(); document.querySelector('.look :checked').focus(); };
document.addEventListener('theme', render);
$('guide-close').onclick = () => $('guide').close();
$('guide').addEventListener('close', () => remember('guide-seen', '1'));

let typingOpen = false;
function openPanel(name) {
  const typing = name === 'type';
  $('panel-type').hidden = !typing;
  $('tab-type').setAttribute('aria-pressed', typing);
  if (typing) $('type').focus(); else { $('type').blur(); moreKeys(false); }
  if (typing !== typingOpen) { typingOpen = typing; newLine(); send({ t: 'typing', on: typing }); }
}
$('tab-type').onclick = () => {
  if (askUnlock()) return;
  const opening = !typingOpen;
  if (opening) showCommand(false);
  // Muốn gõ tức là muốn điều khiển, khỏi phải bật riêng.
  if (opening && !control) setControl(true);
  openPanel(opening ? 'type' : null);
};
// Bấm nút không làm mất ô đang gõ, nhờ vậy bàn phím iPhone không nhảy lên xuống.
document.querySelector('.dock').addEventListener('mousedown', (e) => { if (e.target.closest('.panel button')) e.preventDefault(); });

$('tab-display').onclick = () => {
  if (askUnlock()) return;
  const list = status.mac.displays;
  goDisplay(list[(list.findIndex((d) => d.id === display) + 1) % list.length].id);
};
/** Sang màn khác thì chuột cũng sang, và hình nhìn vào chỗ chuột. */
function goDisplay(id) {
  lastAt = { x: 0.5, y: 0.5 };
  pickDisplay(id);
  bringMouse();
}

function drawCarry() { $('carry').hidden = !control || status?.os === 'android' || (status?.mac?.displays.length ?? 0) < 2; }
/** Đưa cửa sổ đang dùng sang màn hình kế tiếp, rồi vùng nhìn đi theo. */
$('carry').onclick = () => {
  const list = status.mac.displays;
  const to = list[(list.findIndex((d) => d.id === display) + 1) % list.length].id;
  act({ t: 'carry', display: to });
  goDisplay(to);
};

let full = false;
$('tab-full').onclick = () => setFull(!full);
function setFull(on) {
  if (on === full) return;
  full = on;
  if (full) showCommand(false);
  drawPad();
  document.body.classList.toggle('full', full);
  $('tab-full').setAttribute('aria-pressed', full);
  $('full-label').textContent = full ? 'Thu nhỏ' : 'Phóng to';
  cover();
}

/** Nút phím. Phím mũi tên, phím xóa giữ lâu thì lặp lại. */
function pressable(b, go, repeat) {
  let timer, again = false;
  const stop = () => { clearTimeout(timer); clearInterval(timer); };
  b.onclick = () => { if (again) { again = false; return; } go(); };
  if (!repeat) return b;
  b.addEventListener('pointerdown', () => { again = false; stop(); timer = setTimeout(() => { again = true; go(); timer = setInterval(() => (control ? go() : stop()), 80); }, 420); });
  for (const type of ['pointerup', 'pointercancel', 'pointerleave']) b.addEventListener(type, stop);
  b.addEventListener('contextmenu', (e) => e.preventDefault());
  return b;
}
document.addEventListener('visibilitychange', () => { if (document.hidden) for (const b of document.querySelectorAll('.keys button')) b.dispatchEvent(new Event('pointercancel')); });

function keyButton([label, key, mods = [], spoken]) {
  const b = pressable(el('button', { type: 'button', textContent: label }), () => act({ t: 'key', key, mods }), REPEAT.has(key));
  if (spoken) b.setAttribute('aria-label', spoken);
  return b;
}
const NEAR = ['return', 'escape', 'tab', 'delete']; // đã có sẵn cạnh ô gõ
$('keys').append(...KEYS.filter(([, key]) => !NEAR.includes(key)).map(keyButton));
$('type-keys').append(...KEYS.filter(([, key]) => ['escape', 'tab'].includes(key)).map(keyButton),
  pressable(el('button', { type: 'button', textContent: 'Xóa' }), () => (held.size ? act({ t: 'key', key: 'delete', mods: [] }) : eraseOne()), true),
  el('button', { type: 'button', id: 'more-keys', textContent: 'Thêm phím', onclick: () => moreKeys($('keys').hidden) }));

/** Bảng phím đầy đủ cần chỗ, nên mở ra thì cất bàn phím iPhone. */
function moreKeys(on) {
  $('keys').hidden = !on;
  $('more-keys').textContent = on ? 'Bớt phím' : 'Thêm phím';
  $('more-keys').setAttribute('aria-expanded', on);
  if (on) $('type').blur();
}

// --- Gõ trực tiếp ---
// Mac luôn được giữ giống hệt ô gõ. Mỗi lần ô đổi, chỉ gửi phần khác: xóa lùi mấy chữ rồi gõ tiếp.
// Nhờ vậy lúc iPhone đổi "tieng" thành "tiếng" thì Mac cũng đổi theo.

let onMac = []; // những chữ của dòng này đã gõ vào Mac
const segmenter = new Intl.Segmenter('vi', { granularity: 'grapheme' });
const letters = (s) => [...segmenter.segment(s.normalize('NFC'))].map((x) => x.segment);

function syncTyping() {
  const want = letters($('type').value);
  let same = 0;
  while (same < want.length && same < onMac.length && want[same] === onMac[same]) same++;
  const added = want.slice(same).join('');
  if (held.size && /^[a-z0-9]$/i.test(added) && same === onMac.length) { // đang giữ Ctrl mà gõ C thì là Ctrl C
    $('type').value = onMac.join('');
    act({ t: 'key', key: added.toLowerCase(), mods: [] });
    return;
  }
  for (let i = onMac.length; i > same; i--) send({ t: 'key', key: 'delete', mods: [] });
  for (let i = 0; i < added.length; i += 4000) send({ t: 'text', s: added.slice(i, i + 4000) });
  onMac = want;
}

function newLine() {
  onMac = [];
  $('type').value = '';
}

/** Ô còn chữ thì bớt một chữ trong ô, hết chữ thì xóa tiếp phần có sẵn trên Mac. */
function eraseOne() {
  if (!onMac.length) { send({ t: 'key', key: 'delete', mods: [] }); return; }
  $('type').value = letters($('type').value).slice(0, -1).join('');
  syncTyping();
}

$('type').addEventListener('input', syncTyping);
$('type').addEventListener('keydown', (e) => {
  if (e.key === 'Backspace' && !$('type').value) { e.preventDefault(); eraseOne(); }
});
$('type-form').addEventListener('submit', (e) => {
  e.preventDefault();
  syncTyping();
  act({ t: 'key', key: 'return', mods: [] });
});

/** Chạm hai lần mới khóa, nên không cần bật Điều khiển trước. */
let lockArmed;
function drawLock() { $('lock').hidden = full || !status?.mac?.perms.control || status.mac.locked; }
function armLock(on) {
  clearTimeout(lockArmed);
  lockArmed = on ? setTimeout(armLock, 3000, false) : null;
  $('lock').textContent = on ? 'Chạm lần nữa' : 'Khóa máy';
  $('lock').classList.toggle('armed', on);
}
$('lock').addEventListener('pointerdown', (e) => e.stopPropagation()); // nút nằm trên hình, đừng tính là chạm vào máy
$('lock').onclick = () => {
  if (!lockArmed) return armLock(true);
  armLock(false);
  newLine();
  send({ t: 'lock' });
  setTimeout(refresh, 1200); // hỏi lại ngay, để ô mật khẩu hiện ra sớm
};

/** Lúc khóa thì không xem được hình, nên có ô riêng để tự nhập mật khẩu máy. */
$('unlock').addEventListener('pointerdown', (e) => e.stopPropagation()); // ô nằm trên hình, đừng tính là chạm vào máy
$('unlock').addEventListener('submit', async (e) => {
  e.preventDefault();
  const field = $('unlock-password');
  if (!field.value) { field.focus(); return; }
  const s = field.value;
  field.value = '';
  field.blur();
  send({ t: 'unlock', s });
  for (let i = 0; i < 10; i++) { // Windows phải cất hình khóa trước, nên lâu hơn
    await wait(1000);
    await refresh();
    if (status?.mac && !status.mac.locked) return toast('Đã mở khóa. Rời điện thoại quá 2 phút thì máy tự khóa lại.');
  }
  toast('Máy chưa mở khóa. Kiểm tra mật khẩu rồi thử lại.');
});

// --- Ra lệnh ---

let commandOpen = false;
let machineState = null;
let stateTimer;

function showCommand(on) {
  if (on === commandOpen) return;
  commandOpen = on;
  $('command').hidden = !on;
  drawPad();
  $('tab-command').setAttribute('aria-pressed', on);
  clearInterval(stateTimer);
  if (!on) { $('ask').blur(); stopListening(); return; }
  setFull(false);
  openPanel(null);
  $('command').scrollTop = 0;
  loadSwitches();
  stateTimer = setInterval(() => { if (!document.hidden) loadSwitches(); }, 5000);
}
$('tab-command').onclick = () => showCommand(!commandOpen);

let busy = 0; // đang đổi dở thì không để số liệu cũ ghi đè
async function loadSwitches() {
  if (busy) return;
  try {
    const res = await api('/api/switches');
    if (res.ok && !busy) { machineState = await res.json(); drawSwitches(); }
  } catch { /* khung hình đã báo mất kết nối */ }
}

/** Gửi một việc và trả về câu trả lời của máy Mac. */
async function order(path, body, timeout = 15_000) {
  busy++;
  try {
    const res = await api(path, { body, timeout });
    if (res.ok) return await res.json();
    return { ok: false, say: 'Máy Mac không nhận yêu cầu này.' };
  } catch {
    return { ok: false, lost: true, say: 'Chưa nhận được trả lời từ máy Mac. Xem lại trên màn hình trước khi thử lần nữa.' };
  } finally {
    busy--;
    setTimeout(loadSwitches, 400);
  }
}

/** Việc có thể lâu: máy Mac báo đang làm tới đâu, mạng chập chờn hay khóa màn hình thì hỏi lại tiếp. */
async function longOrder(path, body, draw, asked) {
  let r = await order(path, body);
  const id = r.job ?? body.job;
  let shown = null;
  if (r.job) remember('job', JSON.stringify([id, asked]));
  for (let lost = 0; id && !r.proposal && (r.job || (r.lost && ++lost < 200));) {
    if (r.job) { lost = 0; if (r.say !== shown) draw({ ok: true, wait: true, say: shown = r.say, job: id }); }
    else await new Promise((done) => setTimeout(done, 2000));
    r = await order('/api/answer', { id });
  }
  if (!r.proposal && !r.lost) remember('job', '');
  draw(r);
}

function toggle(label, on, run) {
  const b = el('button', { type: 'button', className: 'row' }, el('span', { textContent: label }), el('span', { className: 'knob' }));
  b.setAttribute('role', 'switch');
  b.setAttribute('aria-checked', on);
  b.onclick = async () => {
    const next = b.getAttribute('aria-checked') !== 'true';
    b.setAttribute('aria-checked', next);
    b.setAttribute('aria-busy', 'true');
    const r = await run(next);
    b.removeAttribute('aria-busy');
    if (r.ok) return;
    b.setAttribute('aria-checked', !next);
    if (r.stuck) reply(label, r); else toast(r.say);
  };
  return b;
}

function drawSwitches() {
  const m = machineState;
  fill($('switches'), [m.volume, m.sound, m.dark, m.wifi], () => {
    const rows = [toggle('Âm thanh', m.sound, (on) => order('/api/switch', { id: 'sound', on }))];
    if (m.volume !== null) {
      const slider = el('input', { type: 'range', min: 0, max: 100, step: 1, value: m.volume });
      slider.setAttribute('aria-label', 'Âm lượng');
      slider.oninput = () => { if (!slider.dataset.held) { slider.dataset.held = '1'; busy++; } };
      slider.onchange = async () => {
        const r = await order('/api/switch', { id: 'volume', value: Number(slider.value) });
        if (slider.dataset.held) { delete slider.dataset.held; busy--; }
        if (!r.ok) toast(r.say);
      };
      rows.push(el('label', { className: 'row' }, el('span', { textContent: 'Âm lượng' }), slider));
    }
    rows.push(toggle('Giao diện tối', m.dark, (on) => order('/api/switch', { id: 'dark', on })));
    if (m.wifi !== null) rows.push(toggle('Wi-Fi', m.wifi, (on) => order('/api/switch', { id: 'wifi', on })));
    const display = (text, on) => el('button', { type: 'button', textContent: text, onclick: async () => toast((await order('/api/switch', { id: 'display', on })).say) });
    rows.push(el('div', { className: 'row' }, el('span', { textContent: 'Màn hình' }), el('span', { className: 'actions' }, display('Tắt', false), display('Bật', true))));
    return rows;
  });
  drawApps();
}

const bare = (s) => s.normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/gi, 'd').toLowerCase();
function drawApps() {
  if (!machineState) return;
  const want = bare($('app-filter').value.trim());
  const { apps, often } = machineState;
  const list = want ? apps.filter((a) => bare(a.name).includes(want)) : often.map((path) => apps.find((a) => a.path === path)).filter(Boolean);
  fill($('all-apps'), [want, list.map((a) => [a.path, a.on])], () => list.length
    ? list.map((a) => toggle(a.name, a.on, (on) => order('/api/app', { path: a.path, on })))
    : [el('p', { className: 'hint', textContent: 'Không có ứng dụng nào tên như vậy.' })]);
}
$('app-filter').addEventListener('input', drawApps);

/** Một câu trả lời: lời nói, lệnh chờ duyệt, các lựa chọn hoặc kết quả. */
function reply(asked, first) {
  const card = el('li');
  const draw = (r) => {
    const parts = [el('p', { className: 'asked', textContent: asked }), el('p', { className: `say${r.ok ? '' : ' bad'}${r.wait ? ' wait' : ''}`, textContent: r.say })];
    const actions = [];
    const button = (text, cls, run) => actions.push(el('button', { type: 'button', textContent: text, className: cls, onclick: run }));
    const follow = (say, path, body) => () => { draw({ ok: true, wait: true, say }); return longOrder(path, body, draw, asked); };
    if (r.proposal) {
      const { id, command } = r.proposal;
      parts.push(el('pre', { textContent: command }));
      button('Đồng ý', 'go', follow('Đang làm', '/api/run', { id, job: r.job }));
      button('Thôi', '', follow('Đang dừng', '/api/stop', { id: r.job }));
    }
    if (r.wait && r.job) button('Dừng', '', () => order('/api/stop', { id: r.job })); // vòng hỏi lại sẽ tự hiện kết quả
    for (const c of r.choices ?? []) button(c.name, 'go', follow('Đang làm', '/api/app', { path: c.path, on: c.on }));
    if (r.stuck) button('Buộc tắt', 'danger', follow('Đang tắt', '/api/app', { path: r.stuck, on: false, force: true }));
    if (r.files) parts.push(el('div', { className: 'file-list' }, ...r.files.map(fileRow)));
    if (r.output) parts.push(el('pre', { textContent: r.output }));
    if (r.looked) parts.push(el('details', {}, el('summary', { textContent: 'Đã làm những gì' }), el('pre', { textContent: r.looked.join('\n\n') })));
    if (actions.length) parts.push(el('div', { className: 'actions' }, ...actions));
    card.replaceChildren(...parts);
  };
  draw(first);
  $('replies').prepend(card);
  while ($('replies').children.length > 5) $('replies').lastChild.remove();
  card.scrollIntoView({ block: 'start' }); // ngăn kéo thấp, không cuộn tới thì không thấy câu trả lời
  return draw;
}

// --- Đọc bằng giọng nói: iPhone nghe và chuyển thành chữ vào ô, người dùng xem lại rồi bấm Gửi ---

const Recognition = window.SpeechRecognition ?? window.webkitSpeechRecognition;
let listening = null;
let voiceBroken = !Recognition;
let voice = null; // ô đang nhận giọng nói: { box, mic, hint }

function micHint(text) { if (voice) { voice.hint.textContent = text; voice.hint.hidden = !text; } }

function useKeyboardMic() {
  voice.box.focus();
  micHint('Bấm biểu tượng micro trên bàn phím iPhone rồi đọc, chữ sẽ hiện vào ô.');
}

function stopListening() {
  if (!listening) return;
  const r = listening;
  listening = null;
  clearTimeout(r.watch);
  voice.mic.setAttribute('aria-pressed', 'false');
  micHint('');
  sound.run();
  r.onresult = r.onerror = r.onend = r.onstart = null;
  try { r.abort(); } catch { /* đã dừng */ }
}

function listen() {
  const r = new Recognition();
  const { box, mic } = voice;
  const before = box.value.trim();
  r.lang = 'vi-VN';
  r.interimResults = true;
  r.onstart = () => { clearTimeout(r.watch); micHint('Đang nghe, bạn đọc đi.'); };
  r.onresult = (e) => {
    clearTimeout(r.watch);
    const heard = [...e.results].map((x) => x[0].transcript.trim()).join(' ').trim();
    const all = [before, heard].filter(Boolean).join(' ');
    box.value = box.maxLength > 0 ? all.slice(0, box.maxLength) : all;
    box.dispatchEvent(new Event('input')); // ô chat tự cao lên và đổi nút Dừng thành Gửi
    box.scrollLeft = box.scrollWidth;
    box.scrollTop = box.scrollHeight;
  };
  const broken = () => { voiceBroken = true; stopListening(); useKeyboardMic(); };
  r.onerror = (e) => {
    if (e.error === 'no-speech') { stopListening(); micHint('Chưa nghe thấy gì. Bấm micro rồi đọc lại nhé.'); }
    else if (e.error === 'network') { stopListening(); micHint('iPhone chưa chuyển được giọng nói vì mạng yếu. Thử lại nhé.'); }
    else if (e.error !== 'aborted') broken();
  };
  r.onend = () => { stopListening(); micHint(box.value.trim() !== before ? 'Xem lại chữ rồi bấm Gửi.' : 'Chưa nghe thấy gì. Bấm micro rồi đọc lại nhé.'); };
  // Có bản iOS không báo lỗi mà cứ im. Chờ đủ lâu để người dùng kịp trả lời bảng xin quyền.
  r.watch = setTimeout(() => { stopListening(); useKeyboardMic(); }, 12_000);
  listening = r;
  sound.pause(); // để micro không nghe nhầm tiếng máy
  mic.setAttribute('aria-pressed', 'true');
  micHint('Đang bật micro');
  box.blur();
  try { r.start(); } catch { broken(); }
}

/** Bấm micro của một ô: bắt đầu nghe, hoặc đang nghe thì dừng. */
function toggleVoice(box, mic, hint) {
  if (listening && voice.box !== box) stopListening();
  if (listening) { // dừng nhẹ để nhận nốt chữ cuối, quá 2 giây thì dừng hẳn
    const r = listening;
    setTimeout(() => { if (listening === r) r.onend(); }, 2000);
    try { r.stop(); } catch { r.onend(); }
    return;
  }
  voice = { box, mic, hint };
  if (voiceBroken) useKeyboardMic(); else listen();
}
/** Thôi nghe và cất lời nhắc, khi gửi đi hoặc rời khỏi ô đó. */
function endVoice() { stopListening(); micHint(''); }
$('mic').onclick = () => toggleVoice($('ask'), $('mic'), $('mic-hint'));

$('command-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  endVoice();
  const text = $('ask').value.trim();
  if (!text) { $('ask').focus(); return; }
  $('ask').value = '';
  $('ask').blur();
  await runCommand(text);
});

async function runCommand(text) {
  $('ask-hint').hidden = true;
  await longOrder('/api/command', { text }, reply(text, { ok: true, wait: true, say: 'Đang xem yêu cầu' }), text);
}

// --- Nút lệnh lưu sẵn ---

let shortcuts = [];
let editingShortcuts = false;
let shortcutAt = -1; // -1 là nút mới

function drawShortcuts() {
  $('shortcuts').classList.toggle('editing', editingShortcuts);
  $('shortcuts').replaceChildren(
    ...shortcuts.map((s, i) => el('button', { type: 'button', textContent: s.name, onclick: () => (editingShortcuts ? openShortcut(i) : runCommand(s.text)) })),
    ...(shortcuts.length < 20 ? [el('button', { type: 'button', className: 'plain', textContent: 'Thêm nút', onclick: () => openShortcut(-1) })] : []),
    ...(shortcuts.length ? [el('button', { type: 'button', className: 'plain', textContent: editingShortcuts ? 'Xong' : 'Sửa nút', onclick: () => { editingShortcuts = !editingShortcuts; drawShortcuts(); } })] : []));
}

async function loadShortcuts() {
  try {
    const res = await api('/api/shortcuts');
    if (res.ok) { shortcuts = (await res.json()).list; drawShortcuts(); }
  } catch { /* lần mở sau sẽ thử lại */ }
}

function openShortcut(i) {
  shortcutAt = i;
  $('shortcut-name').value = shortcuts[i]?.name ?? '';
  $('shortcut-text').value = shortcuts[i]?.text ?? $('ask').value.trim();
  $('shortcut-delete').hidden = i < 0;
  $('shortcut').showModal();
}

async function saveShortcuts(list) {
  try {
    const res = await api('/api/shortcuts', { body: { list } });
    if (!res.ok) throw new Error();
    shortcuts = (await res.json()).list;
    if (!shortcuts.length) editingShortcuts = false;
    drawShortcuts();
    $('shortcut').close();
  } catch { toast('Chưa lưu được nút. Thử lại nhé.'); }
}

$('shortcut-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const text = $('shortcut-text').value.trim();
  if (!text) { $('shortcut-text').focus(); return; }
  const item = { name: $('shortcut-name').value.trim() || text.slice(0, 40), text };
  saveShortcuts(shortcutAt < 0 ? [...shortcuts, item] : shortcuts.map((s, i) => (i === shortcutAt ? item : s)));
});
$('shortcut-cancel').onclick = () => $('shortcut').close();
$('shortcut-delete').onclick = () => saveShortcuts(shortcuts.filter((_, i) => i !== shortcutAt));

// --- Gửi ảnh, file, chữ qua lại ---

const size = (n) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1000))} KB`);

/** Một file trên Mac: tải về trước, rồi chạm lần nữa để lưu, vì iPhone chỉ mở bảng lưu ngay sau một cú chạm. */
function fileRow(f) {
  const note = el('small', { textContent: size(f.size) });
  const b = el('button', { type: 'button', textContent: 'Tải' });
  b.onclick = async () => {
    if (f.size > 500e6) { note.textContent = 'File trên 500 MB thì iPhone không giữ nổi trong trang này.'; return; }
    b.disabled = true;
    try {
      const res = await api(`/api/file?id=${f.id}`, { timeout: 30 * 60_000 });
      if (!res.ok) throw new Error();
      const parts = [];
      let got = 0;
      for (const reader = res.body.getReader(); ;) {
        const { done, value } = await reader.read();
        if (done) break;
        parts.push(value);
        got += value.length;
        note.textContent = `Đang tải ${Math.floor((100 * got) / Math.max(1, f.size))}%`;
      }
      const file = new File(parts, f.name, { type: res.headers.get('Content-Type') });
      note.textContent = `${size(f.size)}, đã tải xong`;
      b.textContent = 'Lưu';
      b.className = 'go';
      b.onclick = () => keepFile(file);
    } catch { note.textContent = 'Chưa tải được. Lấy lại danh sách rồi thử lần nữa.'; }
    b.disabled = false;
  };
  return el('div', { className: 'row' }, el('span', { className: 'file' }, el('span', { textContent: f.name }), note), el('span', { className: 'actions' }, b));
}

async function keepFile(file) {
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file] }); } catch (err) { if (err.name !== 'AbortError') toast('iPhone chưa mở được bảng lưu. Chạm Lưu lần nữa.'); }
    return;
  }
  const a = el('a', { href: URL.createObjectURL(file), download: file.name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
}

function upload(file) {
  const note = el('small', { textContent: 'Đang chờ gửi' });
  const actions = el('span', { className: 'actions' });
  $('transfers').prepend(el('div', { className: 'row' }, el('span', { className: 'file' }, el('span', { textContent: file.name }), note), actions));
  return () => new Promise((done) => {
    const x = new XMLHttpRequest(); // fetch không cho biết đã gửi được bao nhiêu
    const fail = () => { note.textContent = 'Chưa gửi được. Giữ trang mở rồi gửi lại nhé.'; done(false); };
    x.open('POST', `/api/upload?name=${encodeURIComponent(file.name)}`);
    x.setRequestHeader('X-Page', PAGE['X-Page']);
    x.upload.onprogress = (e) => { note.textContent = `Đang gửi ${Math.floor((100 * e.loaded) / Math.max(1, e.total))}%`; };
    x.onerror = fail;
    x.onload = () => {
      if (x.status !== 200) return fail();
      const r = JSON.parse(x.responseText);
      note.textContent = r.say;
      if (r.file) actions.append(el('button', { type: 'button', textContent: 'Mở trên Mac', onclick: async () => toast((await order('/api/reveal', { id: r.file.id })).say) }));
      return done(r.ok);
    };
    x.send(file);
  });
}

$('file-send').onclick = () => $('file-pick').click();
$('file-pick').onchange = async () => {
  const jobs = [...$('file-pick').files].map(upload);
  $('file-pick').value = '';
  for (const go of jobs) await go();
};

$('file-get').onclick = async () => {
  $('transfers').replaceChildren(el('p', { className: 'hint', textContent: 'Đang tìm file mới nhất trên máy Mac' }));
  let r = null;
  try { r = await (await api('/api/files', { timeout: 20_000 })).json(); } catch { /* báo ở dưới */ }
  const say = (textContent) => el('p', { className: 'hint', textContent });
  $('transfers').replaceChildren(...(r?.files ?? []).map(fileRow),
    ...(!r ? [say('Chưa hỏi được máy Mac. Thử lại nhé.')] : r.blocked ? [say('Có thư mục chưa xem được. Trên máy Mac, nếu có bảng hỏi quyền thì chọn cho phép rồi thử lại.')] : []),
    el('button', { type: 'button', className: 'row', onclick: () => openFolder('') }, el('span', { textContent: 'Tìm trong các thư mục' }), el('span', { textContent: '›' })),
    say('Hoặc ra lệnh, ví dụ: gửi file báo cáo tháng 12 về điện thoại.'));
};

/** Duyệt thư mục nhà trên máy. Mục ẩn và chỗ chứa bí mật không hiện. */
async function openFolder(path) {
  const say = (textContent) => el('p', { className: 'hint', textContent });
  let r = null;
  try { const res = await api(`/api/folder?path=${encodeURIComponent(path)}`, { timeout: 20_000 }); r = res.ok ? await res.json() : null; } catch { /* báo ở dưới */ }
  if (!r?.ok) return toast(r?.say ?? 'Chưa mở được thư mục này.');
  const row = (text, mark, to) => el('button', { type: 'button', className: 'row', onclick: () => openFolder(to) }, el('span', { textContent: text }), el('span', { textContent: mark }));
  const up = r.path.split('/').slice(0, -1).join('/');
  $('transfers').replaceChildren(
    r.path ? row(r.path, 'Lên trên', up) : say('Thư mục của bạn trên máy Mac'),
    ...r.folders.map((name) => row(name, '›', r.path ? `${r.path}/${name}` : name)),
    ...r.files.map(fileRow),
    ...(r.folders.length || r.files.length ? [] : [say('Thư mục này trống.')]),
    ...(r.more ? [say(`Còn ${r.more} file cũ hơn chưa hiện.`)] : []));
}

// --- Hỏi lại mật khẩu khi mở trang, và các điện thoại đã đăng nhập ---

function drawGuard() {
  drawFace();
  const can = Boolean(status?.can?.guard);
  $('guard').hidden = $('guard-hint').hidden = !can;
  $('password-row').hidden = status?.can?.change === false;
  if (!can) return;
  $('guard-hint').textContent = status.door ? 'Mở trang, rời trang quá 5 phút hoặc máy vừa khóa thì phải quét Face ID lại, hoặc nhập mật khẩu.'
    : 'Mở trang, rời trang quá 5 phút hoặc máy vừa khóa thì phải nhập lại mật khẩu vào máy. Đã lưu mật khẩu trong iPhone thì chỉ cần Face ID.';
  fill($('guard'), [status.ask, status.door], () => [
    el('div', { className: 'row' }, el('span', { textContent: 'Điện thoại đã đăng nhập' }),
      el('span', { className: 'actions' }, el('button', { type: 'button', textContent: 'Xem', onclick: openDevices }))),
    ...(status.door ? [] : [toggle('Hỏi mật khẩu khi mở trang', status.ask, (ask) => order('/api/devices', { ask }))]),
  ]);
}

const day = (iso) => (iso ? new Date(iso).toLocaleString('vi-VN', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' }) : 'chưa rõ');
function drawDevices(list) {
  $('devices-list').replaceChildren(...list.map((d) => {
    const name = el('span', { textContent: d.me ? `${d.name} (máy này)` : d.name }, el('small', { textContent: `Đăng nhập ${day(d.paired)}. ${d.me ? 'Đang dùng' : `Dùng lần cuối: ${day(d.seen)}`}` }));
    if (d.me) return el('div', { className: 'row' }, name);
    let sure = false;
    const b = el('button', { type: 'button', textContent: 'Gỡ', onclick: async () => {
      if (!sure) { sure = true; b.textContent = 'Chạm lần nữa'; b.classList.add('danger'); return; }
      const r = await order('/api/devices', { remove: d.id });
      if (r.ok) drawDevices(r.list); else { sure = false; b.textContent = 'Chưa gỡ được'; }
    } });
    return el('div', { className: 'row' }, name, el('span', { className: 'actions' }, b));
  }));
}
async function openDevices() {
  try { drawDevices((await (await api('/api/devices')).json()).list); $('devices').showModal(); } catch { toast('Chưa lấy được danh sách. Thử lại nhé.'); }
}

$('password-open').onclick = () => { $('password-form').reset(); $('password-say').textContent = ''; $('password-new').showModal(); };
$('password-cancel').onclick = () => $('password-new').close();
$('password-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const r = await order('/api/password', { old: $('password-old').value, new: $('password-next').value });
  if (!r.ok) { $('password-say').textContent = r.say; return; }
  $('password-form').reset();
  $('password-new').close();
  toast(r.say);
});

$('clip-send').onclick = async () => {
  let text;
  try { text = await navigator.clipboard.readText(); } catch { return toast('iPhone chưa cho đọc chữ đã chép. Chạm lại rồi chọn Dán.'); }
  if (!text) return toast('iPhone chưa chép chữ nào.');
  toast((await order('/api/clip', { text })).say);
};

$('clip-get').onclick = async () => {
  let r;
  const text = order('/api/clip', { get: true }).then((x) => { r = x; if (!x.ok) throw new Error(); return new Blob([x.text], { type: 'text/plain' }); });
  // Safari chỉ cho chép ngay trong cú chạm, nên đưa lời hứa vào trước rồi chữ tới sau.
  try { await navigator.clipboard.write([new ClipboardItem({ 'text/plain': text })]); toast('Đã chép vào iPhone. Dán ở đâu cũng được.'); }
  catch { toast(r && !r.ok ? r.say : 'iPhone chưa cho chép. Chạm lại nhé.'); }
};

// --- Thông báo ---

const canNotify = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
function notifyHint(text) { $('notify-hint').textContent = text; $('notify-hint').hidden = !text; }

async function turnNotify(on) {
  notifyHint('');
  if (!canNotify) {
    notifyHint('Chỉ bật được khi mở trang từ biểu tượng trên màn hình chính iPhone. Trong Safari, bấm Chia sẻ rồi chọn Thêm vào Màn hình chính.');
    return { ok: false, say: 'Chưa bật được thông báo.' };
  }
  try {
    if (on && await Notification.requestPermission() !== 'granted') {
      notifyHint('iPhone đang chặn thông báo của trang này. Mở Cài đặt, Thông báo, Máy Mac rồi bật lên.');
      return { ok: false, say: 'iPhone chưa cho phép thông báo.' };
    }
    await navigator.serviceWorker.register('/sw.js');
    const reg = await navigator.serviceWorker.ready;
    const old = await reg.pushManager.getSubscription();
    if (!on) {
      if (old) { await order('/api/push', { off: old.endpoint }); await old.unsubscribe(); }
      return { ok: true };
    }
    const { key } = await (await api('/api/push')).json();
    const applicationServerKey = Uint8Array.from(atob(key.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
    const sub = old ?? await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey });
    const r = await order('/api/push', { sub, hello: true }, 25_000);
    if (!r.ok) { await sub.unsubscribe(); notifyHint('Máy Mac chưa gửi được thông báo tới Apple. Kiểm tra mạng của máy Mac rồi bật lại.'); }
    return r.ok ? r : { ok: false, say: 'Chưa bật được thông báo.' };
  } catch (err) {
    notifyHint(`iPhone chưa bật được thông báo (${err.name}).`);
    return { ok: false, say: 'Chưa bật được thông báo.' };
  }
}

async function drawNotify() {
  let on = false;
  try {
    const sub = canNotify && Notification.permission === 'granted' && await (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription();
    if (sub) on = (await api('/api/push', { body: { sub } })).ok; // máy Mac có thể đã quên, nên nhắc lại
  } catch { /* coi như chưa bật */ }
  $('notify').replaceChildren(toggle('Báo về iPhone', on, turnNotify));
}
if (canNotify) navigator.serviceWorker.addEventListener('message', (e) => { if (e.data === 'open-command' && paired) showCommand(true); else want(e.data?.chat); });

/** Mở lại trang khi máy Mac còn đang làm dở, hoặc vừa làm xong, thì hiện tiếp việc đó. */
async function resumeJob() {
  const saved = recall('job');
  if (!saved) return;
  const [id, asked] = JSON.parse(saved);
  showCommand(true);
  await longOrder('/api/answer', { id, job: id }, reply(asked, { ok: true, wait: true, say: 'Đang xem lại việc này' }), asked);
}

// --- Khung nhìn ---

const MAX_ZOOM = 8;
const view = { scale: 1, x: 0, y: 0, w: 1, h: 1, W: 1, H: 1 }; // w, h: cỡ hình khi vừa khung. W, H: cỡ khung lúc tính
let lastAt = { x: 0.5, y: 0.5 };                   // chỗ vừa chạm, để phóng to đúng chỗ đang làm
let filled = true;                                 // hình đang tự lấp đầy khung; tự chụm hai ngón thì thôi

let aimUntil = 0;                                  // bàn phím vừa hiện lên: nhìn vào ô đang gõ, đừng để nó bị che
/** Chỗ đang làm: nơi chuột đứng, chưa biết thì nơi vừa chạm. */
function spot() { return (!mouse.hidden && mousePlace()) || lastAt; }

/** Tính lại cỡ hình khi khung hoặc hình đổi kích thước. */
function fit() {
  const { clientWidth: W, clientHeight: H } = stage;
  if (!W || !H) return; // đang mở chat Claude, khung hình bị ẩn
  const k = Math.min(W / screen.width, H / screen.height);
  const aim = performance.now() < aimUntil;
  const middle = aim ? spot() : { x: (view.W / 2 - view.x) / (view.w * view.scale), y: (view.H / 2 - view.y) / (view.h * view.scale) };
  view.w = screen.width * k;
  view.h = screen.height * k;
  screen.style.width = `${view.w}px`;
  screen.style.height = `${view.h}px`;
  if (filled) lookAt(fillScale(), middle); else if (aim) lookAt(view.scale, middle); else setView(view.scale, view.x, view.y);
}

function setView(scale, x, y) {
  const before = `${view.scale} ${view.x} ${view.y}`;
  view.scale = Math.min(MAX_ZOOM, Math.max(1, scale));
  const place = (size, room, at) => size <= room + 0.5 ? (room - size) / 2 : Math.min(0, Math.max(room - size, at));
  Object.assign(view, { W: stage.clientWidth, H: stage.clientHeight });
  view.x = place(view.w * view.scale, view.W, x);
  view.y = place(view.h * view.scale, view.H, y);
  screen.style.transform = `translate(${view.x}px, ${view.y}px) scale(${view.scale})`;
  placeMouse();
  if (before !== `${view.scale} ${view.x} ${view.y}`) showMap(); // chỉ đổi độ nét thì vùng nhìn không đổi, đừng hiện
}

// Bản đồ nhỏ: hiện trong lúc di vùng nhìn, để biết đang ở góc nào của màn hình. Không nhận chạm.
const map = $('map');
let mapTimer;
function showMap() {
  clearTimeout(mapTimer);
  map.hidden = view.scale <= 1.02 || screen.hidden;
  if (map.hidden) return;
  drawMap();
  mapTimer = setTimeout(() => { map.hidden = true; }, 1200);
}
function drawMap() {
  const k = 128 / Math.max(view.w, view.h);
  const w = Math.round(view.w * k);
  const h = Math.round(view.h * k);
  if (map.width !== w * 2 || map.height !== h * 2) {
    Object.assign(map, { width: w * 2, height: h * 2 });
    Object.assign(map.style, { width: `${w}px`, height: `${h}px` });
  }
  const c = map.getContext('2d');
  c.setTransform(2, 0, 0, 2, 0, 0);
  c.drawImage(screen, 0, 0, w, h);
  c.fillStyle = '#00000099';
  c.fillRect(0, 0, w, h);
  // Phần đang thấy, tính theo tỷ lệ 0 đến 1 của màn hình.
  const part = (at, size, room) => [Math.max(0, -at / size), Math.min(1, room / size)];
  const [x, pw] = part(view.x, view.w * view.scale, stage.clientWidth);
  const [y, ph] = part(view.y, view.h * view.scale, stage.clientHeight);
  c.drawImage(screen, x * screen.width, y * screen.height, pw * screen.width, ph * screen.height, x * w, y * h, pw * w, ph * h);
  c.strokeStyle = '#ffd451';
  c.lineWidth = 2;
  c.strokeRect(x * w + 1, y * h + 1, pw * w - 2, ph * h - 2);
}

// Chuột của máy: con trỏ thật trong hình rất nhỏ, nên vẽ đè một mũi tên to, màu đỏ lên đúng chỗ đó.
const MOUSE_SIZE = 40; // cao bao nhiêu điểm trên điện thoại, dù hình đang thu nhỏ
const mouse = $('mouse');
let mouseAt = ''; // máy báo kèm hình: "x y", away nếu chuột ở màn khác, rỗng nếu chưa biết
const lead = createLead(() => { placeMouse(); followCursor(); });
let aimed = false; // mũi tên đang theo cú chạm thẳng vào hình, chứ không phải theo bàn di
/** Thao tác này đưa chuột tới đâu thì mũi tên tới đó ngay. */
function leadBy(e) {
  if (!mouseAt) return; // máy không báo chỗ chuột thì không vẽ
  if (e.display === display && e.x >= 0) { aimed = true; return lead.go(e.x, e.y); }
  const from = e.t === 'move' && (e.dx || e.dy) && mousePlace();
  const d = from && status?.mac?.displays.find((x) => x.id === display);
  if (d) { aimed = false; lead.go(from.x + e.dx / d.w, from.y + e.dy / d.h); }
}
/** Máy báo chỗ chuột: "x y", away nếu ở màn khác, rỗng nếu chưa biết. */
function tellMouse(at) {
  mouseAt = at;
  const [x, y] = at.split(' ').map(Number);
  if (x >= 0 && y >= 0) lead.told(x, y);
  else if (at === 'away' && !aimed) lead.drop(); // bàn di vừa đẩy chuột sang màn khác
}
/** Chỗ mũi tên trên màn đang xem, từ 0 đến 1. null nếu không biết hoặc chuột ở màn khác. */
function mousePlace() {
  if (lead.at) return lead.at;
  const [x, y] = mouseAt.split(' ').map(Number);
  return x >= 0 && y >= 0 ? { x, y } : null;
}

function placeMouse() {
  const at = mousePlace();
  mouse.hidden = screen.hidden || Boolean(status?.mac?.locked) || !at;
  if (mouse.hidden) return;
  const { x, y } = at;
  const wide = view.w * view.scale;
  const real = 40 * wide / (status?.mac?.displays.find((d) => d.id === display)?.w ?? 1920); // phóng to nhiều thì con trỏ thật cũng to, phải che hết nó
  mouse.style.height = `${Math.max(MOUSE_SIZE, real)}px`;
  mouse.style.transform = `translate(${view.x + x * wide}px, ${view.y + y * view.h * view.scale}px)`;
}
/** Đưa chuột của máy vào giữa màn đang xem. Chỉ dời, không bấm gì, nên lúc chỉ xem cũng làm. */
function bringMouse() {
  const { mac, os } = status;
  if (os !== 'android' && mac.perms.control && !mac.locked) send({ t: 'point', display, x: 0.5, y: 0.5 });
}

let following = 0; // lần cuối dùng bàn di
/** Đang phóng to mà dùng bàn di thì hình đi theo con trỏ. */
function followCursor() {
  if (mouse.hidden || view.scale <= 1.02 || performance.now() - following > 1500) return;
  const { x, y } = mousePlace();
  const { clientWidth: W, clientHeight: H } = stage;
  const shift = (at, room) => { const edge = room * 0.18; return at < edge ? edge - at : at > room - edge ? room - edge - at : 0; };
  const dx = shift(view.x + x * view.w * view.scale, W);
  const dy = shift(view.y + y * view.h * view.scale, H);
  if (dx || dy) setView(view.scale, view.x + dx, view.y + dy);
}

function lookAt(scale, at) {
  setView(scale, stage.clientWidth / 2 - at.x * view.w * scale, stage.clientHeight / 2 - at.y * view.h * scale);
}
const sideways = matchMedia('(orientation: landscape)');
/** Cầm dọc: hình lấp đầy khung. Cầm ngang, hoặc màn hình bên kia cũng đứng: thấy cả màn hình. */
const fillScale = () => (sideways.matches || screen.height > screen.width ? 1 : Math.max(stage.clientWidth / view.w, stage.clientHeight / view.h));
/** Cho hình lấp đầy lại, quanh chỗ vừa chạm. */
function cover() { filled = true; fit(); lookAt(fillScale(), lastAt); }
sideways.addEventListener('change', () => { drawTray(); cover(); });

new ResizeObserver(fit).observe(stage);

followKeyboard({ onOpen: () => { aimUntil = performance.now() + 800; } });

/** Đổi chỗ chạm thành vị trí trên màn hình Mac (0 đến 1). */
function locate(clientX, clientY) {
  if (screen.hidden) return null;
  const r = stage.getBoundingClientRect();
  const x = (clientX - r.left - view.x) / (view.w * view.scale);
  const y = (clientY - r.top - view.y) / (view.h * view.scale);
  return x >= 0 && x <= 1 && y >= 0 && y <= 1 ? { display, x, y } : null;
}

// --- Ngón tay ---
// Chạm: bấm. Giữ rồi thả: chuột phải. Giữ rồi kéo: kéo thả, tới mép thì hình trôi theo. Vuốt: di phần hình đang khuất, tới mép thì cuộn.
// Hai ngón: chụm để phóng, vuốt để cuộn. Chỉ xem thì chạm hai lần để phóng to chỗ đó.

const fingers = new Map();
let g = null;     // cử chỉ một ngón
let two = null;   // cử chỉ hai ngón
let lastTap = { t: 0, x: 0, y: 0, count: 0 };
let viewTapTimer;
let glide = 0;

function mark(x, y, held = false) {
  const r = stage.getBoundingClientRect();
  const dot = el('i', { className: held ? 'touch held' : 'touch' });
  dot.style.left = `${x - r.left}px`;
  dot.style.top = `${y - r.top}px`;
  if (!held) dot.addEventListener('animationend', () => dot.remove());
  stage.append(dot);
  return dot;
}

/** Cuộn sao cho nội dung trên Mac đi đúng theo ngón tay. */
function scrollBy(at, dx, dy) {
  const mac = status?.mac?.displays.find((d) => d.id === display);
  const k = Math.min(6, (mac?.w ?? 1920) / (view.w * view.scale));
  act({ t: 'scroll', ...at, dx: dx * k, dy: dy * k });
}

/** Vuốt: phần hình đang khuất thì di hình trước, tới mép thì cuộn tiếp nội dung, như trang web đang phóng to trên iPhone. */
function slide(at, dx, dy) {
  const { x, y } = view;
  if (view.scale > 1.02) setView(view.scale, x + dx, y + dy);
  if (!control || !at) return;
  const restX = dx - (view.x - x);
  const restY = dy - (view.y - y);
  if (Math.abs(restX) > 0.05 || Math.abs(restY) > 0.05) scrollBy(at, restX, restY);
}

/** Thả tay ra vẫn trôi thêm một đoạn, như cuộn trên iPhone. */
let drift = 0; // đang trôi nhanh chừng nào
function coast(at, vx, vy) {
  let before = performance.now();
  const step = (now) => {
    const dt = Math.min(50, now - before);
    before = now;
    const slow = 0.996 ** dt;
    vx *= slow;
    vy *= slow;
    drift = Math.hypot(vx, vy);
    if (drift < 0.06) { drift = 0; return; }
    slide(at, vx * dt, vy * dt);
    glide = requestAnimationFrame(step);
  };
  if (Math.hypot(vx, vy) > 0.25) glide = requestAnimationFrame(step);
}

function endHold() {
  if (!g) return;
  clearTimeout(g.press);
  clearInterval(g.keep);
  clearInterval(g.edge);
  g.ring?.remove();
  if (g.dragging) act({ t: 'up' });
  g.dragging = false;
}

const EDGE = 44; // sát mép khung chừng này thì hình bắt đầu trôi
/** Kéo thả tới sát mép thì hình trôi theo, để thả được vào chỗ đang khuất. */
function edgeDrag(mine) {
  if (Math.hypot(mine.lx - mine.x, mine.ly - mine.y) < 30) return; // vừa nhấc lên ở gần mép thì chưa trôi
  const r = stage.getBoundingClientRect();
  const px = Math.min(r.width - 1, Math.max(0, mine.lx - r.left));
  const py = Math.min(r.height - 1, Math.max(0, mine.ly - r.top));
  const push = (at, room) => 9 * (at < EDGE ? EDGE - at : at > room - EDGE ? room - EDGE - at : 0) / EDGE;
  const { x, y } = view;
  setView(view.scale, x + push(px, r.width), y + push(py, r.height));
  if (view.x === x && view.y === y) return;
  mine.at = locate(px + r.left, py + r.top) ?? mine.at;
  act({ t: 'drag', ...mine.at });
}

function twoState() {
  const [a, b] = [...fingers.values()];
  const r = stage.getBoundingClientRect();
  return { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, cx: (a.x + b.x) / 2 - r.left, cy: (a.y + b.y) / 2 - r.top };
}

stage.addEventListener('pointerdown', (e) => {
  stage.setPointerCapture(e.pointerId);
  cancelAnimationFrame(glide);
  const stopped = drift > 0.15; // chạm để dừng đà trôi thì không tính là bấm
  drift = 0;
  fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (fingers.size === 1) {
    const mine = { x: e.clientX, y: e.clientY, lx: e.clientX, ly: e.clientY, t: performance.now(), vx: 0, vy: 0, stopped, at: locate(e.clientX, e.clientY) };
    g = mine;
    if (!control || !mine.at) return;
    mine.press = setTimeout(() => { mine.held = true; mine.ring = mark(mine.x, mine.y, true); }, 420);
  } else if (fingers.size === 2) {
    endHold();
    g = null;
    const now = twoState();
    const r = stage.getBoundingClientRect();
    two = { start: now, last: now, mode: null, at: locate(now.cx + r.left, now.cy + r.top) };
  }
});

stage.addEventListener('pointermove', (e) => {
  const f = fingers.get(e.pointerId);
  if (!f) return;
  f.x = e.clientX;
  f.y = e.clientY;
  if (two && fingers.size === 2) return moveTwo();
  if (g) moveOne(e);
});

function moveTwo() {
  const now = twoState();
  if (!two.mode) {
    if (Math.abs(now.d - two.start.d) > 16) two.mode = 'zoom';
    else if (Math.hypot(now.cx - two.start.cx, now.cy - two.start.cy) > 12) two.mode = control && two.at ? 'scroll' : 'zoom';
    else return;
    two.last = now;
  }
  const { last } = two;
  if (two.mode === 'scroll') scrollBy(two.at, now.cx - last.cx, now.cy - last.cy);
  else {
    const scale = Math.min(MAX_ZOOM, Math.max(1, view.scale * now.d / last.d));
    const k = scale / view.scale;
    filled = false;
    setView(scale, now.cx - (last.cx - view.x) * k, now.cy - (last.cy - view.y) * k);
  }
  two.last = now;
}

function moveOne(e) {
  if (!g.moved) {
    if (Math.hypot(e.clientX - g.x, e.clientY - g.y) < 8) return;
    g.moved = true;
    // Vuốt gần thẳng thì giữ cho thẳng, vuốt chéo thì đi cả hai chiều.
    const ax = Math.abs(e.clientX - g.x);
    const ay = Math.abs(e.clientY - g.y);
    g.only = ay > ax * 1.5 ? 'y' : ax > ay * 1.5 ? 'x' : '';
    clearTimeout(g.press);
    if (g.held) {
      const mine = g;
      mine.dragging = true;
      act({ t: 'down', ...mine.at });
      mine.keep = setInterval(() => act({ t: 'drag', ...mine.at }), 1500); // giữ yên ngón vẫn là đang kéo
      mine.edge = setInterval(() => edgeDrag(mine), 16);
    }
  }
  const now = performance.now();
  const dt = Math.max(1, now - g.t);
  const dx = e.clientX - g.lx;
  const dy = e.clientY - g.ly;
  Object.assign(g, { lx: e.clientX, ly: e.clientY, t: now, vx: g.vx * 0.6 + (dx / dt) * 0.4, vy: g.vy * 0.6 + (dy / dt) * 0.4 });
  if (g.dragging) {
    const r = stage.getBoundingClientRect();
    g.ring.style.left = `${e.clientX - r.left}px`;
    g.ring.style.top = `${e.clientY - r.top}px`;
    g.at = locate(e.clientX, e.clientY) ?? g.at;
    act({ t: 'drag', ...g.at });
  } else slide(g.at, g.only === 'y' ? 0 : dx, g.only === 'x' ? 0 : dy);
}

function tap() {
  const now = performance.now();
  const again = now - lastTap.t < 380 && Math.hypot(g.x - lastTap.x, g.y - lastTap.y) < 24;
  lastTap = { t: now, x: g.x, y: g.y, count: again ? (lastTap.count % 3) + 1 : 1 };
  lastAt = { x: g.at.x, y: g.at.y };
  if (control) {
    mark(g.x, g.y);
    act({ t: 'tap', ...g.at, button: 'left', count: lastTap.count });
    return;
  }
  clearTimeout(viewTapTimer);
  if (lastTap.count === 2) {
    if (view.scale > fillScale() * 1.02) cover(); else { filled = false; lookAt(Math.max(3, fillScale() * 1.8), g.at); }
  } else viewTapTimer = setTimeout(() => toast('Đang chỉ xem. Chạm hai lần để phóng to.', true), 400);
}

function lift(e) {
  if (!fingers.delete(e.pointerId)) return;
  if (two) { if (fingers.size === 0) two = null; return; } // nhấc nốt ngón còn lại không tính là chạm
  if (!g) return;
  const done = g;
  if (e.type === 'pointerup' && done.at && !done.moved) {
    if (done.held) { lastAt = { x: done.at.x, y: done.at.y }; act({ t: 'tap', ...done.at, button: 'right', count: 1 }); } else if (!done.stopped) tap();
  }
  endHold();
  g = null;
  if (e.type === 'pointerup' && done.moved && !done.held && performance.now() - done.t < 60) coast(done.at, done.only === 'y' ? 0 : done.vx, done.only === 'x' ? 0 : done.vy);
}
stage.addEventListener('pointerup', lift);
stage.addEventListener('pointercancel', lift);
stage.addEventListener('contextmenu', (e) => e.preventDefault());
stage.addEventListener('mousedown', (e) => { if (!e.target.closest('#unlock')) e.preventDefault(); }); // đang gõ mà chạm sang ô khác thì bàn phím iPhone vẫn còn

// --- Ngăn kéo: bàn di, ra lệnh và thông tin nằm trong một khoảng nhỏ, kéo thanh ở mép để đổi cỡ ---
// Cầm dọc thì ngăn ở dưới, kéo lên xuống. Cầm ngang thì ngăn ở bên phải, kéo sang trái phải. Mỗi chiều nhớ một cỡ riêng.

// Mở trang ra thì ngăn cất sẵn để hình to nhất. Kéo hoặc chạm thanh là hiện thông tin máy, bấm nút bàn di hay Ra lệnh thì ngăn mở theo.

const grip = $('grip');
let infoOpen = false;
const trayShut = () => full || !document.querySelector('.rest:not([hidden])');
function openTray() {
  setFull(false);
  if (trayShut()) { infoOpen = true; drawPad(); }
}
function shutTray() {
  padOn = infoOpen = false;
  showCommand(false);
  drawPad();
}
const TRAY = { tall: { key: 'tray', small: 176, least: 120 }, wide: { key: 'tray-wide', small: 160, least: 130 } };
const trayKind = () => (sideways.matches ? TRAY.wide : TRAY.tall);
/** Ngăn to nhất vẫn phải chừa chỗ cho hình. */
const trayMost = () => Math.max(trayKind().least, stagePlusTray() - (sideways.matches ? 260 : 150));
function stagePlusTray() {
  const side = sideways.matches ? 'width' : 'height';
  const open = document.querySelector('.rest:not([hidden])');
  return stage.getBoundingClientRect()[side] + (open?.getBoundingClientRect()[side] ?? 0);
}
const traySize = () => Number(recall(trayKind().key)) || trayKind().small;
function drawTray(size = traySize()) { document.documentElement.style.setProperty('--tray', `${Math.round(size)}px`); }
function keepTray(size) { remember(trayKind().key, Math.round(Math.min(trayMost(), Math.max(trayKind().least, size)))); drawTray(); }
drawTray();

let pull = null; // ngón đang kéo thanh
const pullAt = (e) => (sideways.matches ? e.clientX : e.clientY);
grip.addEventListener('pointerdown', (e) => {
  if (pull) return;
  grip.setPointerCapture(e.pointerId);
  const size = trayShut() ? 0 : stagePlusTray() - stage.getBoundingClientRect()[sideways.matches ? 'width' : 'height'];
  pull = { id: e.pointerId, from: pullAt(e), size, now: size, most: trayMost(), moved: false };
});
grip.addEventListener('pointermove', (e) => {
  if (pull?.id !== e.pointerId) return;
  const by = pull.from - pullAt(e);
  if (!pull.moved && Math.abs(by) < 6) return;
  if (!pull.moved && trayShut()) { drawTray(0); openTray(); pull.most = trayMost(); } // đang cất mà kéo lên thì mở ngăn ra
  pull.moved = true;
  pull.now = Math.min(pull.most, Math.max(0, pull.size + by));
  drawTray(pull.now);
});
function letGo(e) {
  if (pull?.id !== e.pointerId) return;
  const p = pull;
  pull = null;
  if (p.moved) {
    if (p.now < trayKind().least * 0.6) { drawTray(); shutTray(); } else keepTray(p.now); // kéo gần hết thì cất ngăn đi
  } else if (e.type === 'pointerup') turnTray();
}
grip.addEventListener('pointerup', letGo);
grip.addEventListener('pointercancel', letGo);
grip.addEventListener('contextmenu', (e) => e.preventDefault());
/** Chạm thanh kéo: đang cất thì mở, đang nhỏ thì mở to, đang to thì thu lại. */
function turnTray() {
  if (trayShut()) return openTray();
  const { small } = trayKind();
  keepTray(traySize() > small + 20 ? small : trayMost());
}
grip.addEventListener('keydown', (e) => {
  const step = { ArrowUp: 40, ArrowLeft: 40, ArrowDown: -40, ArrowRight: -40 }[e.key];
  if (step && !trayShut()) keepTray(traySize() + step); else if (e.key === 'Enter' || e.key === ' ') turnTray(); else return;
  e.preventDefault();
});

// --- Bàn di: kéo đưa con trỏ đi, chạm để bấm, giữ để bấm chuột phải ---

let padOn = false; // chạm thẳng vào hình là chính, bàn di chỉ hiện khi bấm nút
function drawPad() {
  const can = Boolean(status?.can?.pad);
  const show = can && control && padOn && !commandOpen && !full;
  $('pad-toggle').hidden = !can || full;
  drawLock();
  $('pad-toggle').setAttribute('aria-pressed', show);
  $('pad').hidden = !show;
  if (!show) dropDrag();
  $('info').hidden = commandOpen || show || !infoOpen;
  document.body.classList.toggle('shut', !full && trayShut());
}
$('pad-toggle').addEventListener('pointerdown', (e) => e.stopPropagation()); // nút nằm trên hình, đừng tính là chạm vào máy
$('pad-toggle').onclick = () => {
  padOn = $('pad').hidden; // đang không thấy bàn di mà bấm nút thì luôn là muốn mở
  showCommand(false);
  if (padOn && !control) setControl(true); // muốn dùng chuột tức là muốn điều khiển
  drawPad();
};

/** Đang giữ chuột trái để kéo thả, không cần giữ ngón nào trên nút. */
let dragHeld = 0;
function drawDrag() {
  $('pad-drag').setAttribute('aria-pressed', Boolean(dragHeld));
  $('pad-drag').textContent = dragHeld ? 'Thả ra' : 'Kéo thả';
}
function startDrag() {
  if (dragHeld || !control) return;
  act({ t: 'grab' });
  dragHeld = setInterval(() => act({ t: 'move', dx: 0, dy: 0 }), 1500); // để yên ngón vẫn là đang kéo
  drawDrag();
}
function dropDrag() {
  if (!dragHeld) return;
  clearInterval(dragHeld);
  dragHeld = 0;
  send({ t: 'up' });
  drawDrag();
}
$('pad-drag').onclick = () => { if (dragHeld) dropDrag(); else { startDrag(); $('pad-hint').hidden = true; } };

let pf = null;        // ngón đang trên bàn di
let padTap = { t: 0, count: 0 };
let grabbed = null;   // nút Chuột trái đang được giữ

const area = $('pad-area');
area.addEventListener('pointerdown', (e) => {
  if (pf) return;
  area.setPointerCapture(e.pointerId);
  pf = { id: e.pointerId, x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, t: e.timeStamp, at: performance.now(), moved: false, again: performance.now() - padTap.t < 320 };
});
area.addEventListener('pointermove', (e) => {
  if (pf?.id !== e.pointerId) return;
  if (!pf.moved && Math.hypot(e.clientX - pf.sx, e.clientY - pf.sy) < 5) return;
  if (!pf.moved && pf.again && !grabbed && !dragHeld) { pf.drag = true; startDrag(); } // chạm rồi kéo ngay là kéo thả, như trên laptop
  pf.moved = true;
  $('pad-hint').hidden = true;
  if (grabbed && !grabbed.holding) { grabbed.holding = true; act({ t: 'grab' }); grabbed.keep = setInterval(() => act({ t: 'move', dx: 0, dy: 0 }), 1500); } // giữ yên vẫn là đang kéo
  const dx = e.clientX - pf.x;
  const dy = e.clientY - pf.y;
  const speed = Math.hypot(dx, dy) / Math.max(4, e.timeStamp - pf.t); // kéo chậm thì đi từng chút, kéo nhanh thì đi xa
  const k = 0.8 + Math.min(3.2, speed * 2.2);
  Object.assign(pf, { x: e.clientX, y: e.clientY, t: e.timeStamp });
  act({ t: 'move', dx: dx * k, dy: dy * k });
});
function padLift(e) {
  if (pf?.id !== e.pointerId) return;
  const f = pf;
  pf = null;
  if (f.drag) { padTap.t = 0; return dropDrag(); }
  if (dragHeld && !f.moved) return dropDrag(); // đang kéo thả mà chạm một cái là thả ra
  if (f.moved || e.type !== 'pointerup' || grabbed) return;
  const now = performance.now();
  if (now - f.at > 420) { act({ t: 'press', button: 'right', count: 1 }); return; }
  padTap = { t: now, count: now - padTap.t < 380 ? (padTap.count % 3) + 1 : 1 };
  act({ t: 'press', button: 'left', count: padTap.count });
}
area.addEventListener('pointerup', padLift);
area.addEventListener('pointercancel', padLift);

$('pad-left').addEventListener('pointerdown', (e) => { $('pad-left').setPointerCapture(e.pointerId); dropDrag(); grabbed = { holding: false }; });
for (const type of ['pointerup', 'pointercancel']) {
  $('pad-left').addEventListener(type, () => {
    if (!grabbed) return;
    clearInterval(grabbed.keep);
    if (grabbed.holding) act({ t: 'up' }); else if (type === 'pointerup') act({ t: 'press', button: 'left', count: 1 });
    grabbed = null;
  });
}
$('pad-right').onclick = () => { dropDrag(); act({ t: 'press', button: 'right', count: 1 }); };

let wheelY = null;
$('pad-wheel').addEventListener('pointerdown', (e) => { $('pad-wheel').setPointerCapture(e.pointerId); wheelY = e.clientY; });
$('pad-wheel').addEventListener('pointermove', (e) => { if (wheelY !== null) { act({ t: 'wheel', dx: 0, dy: (e.clientY - wheelY) * 3 }); wheelY = e.clientY; } });
for (const type of ['pointerup', 'pointercancel']) $('pad-wheel').addEventListener(type, () => { wheelY = null; });
for (const id of ['pad-area', 'pad-wheel', 'pad-left', 'pad-right']) $(id).addEventListener('contextmenu', (e) => e.preventDefault());

// --- Nghe tiếng máy đang phát ---

const sound = {
  on: false, turn: 0, ctx: null,
  toggle(on) {
    this.on = on;
    if (!on) { this.turn++; this.ctx?.suspend(); return { ok: true }; }
    this.ctx ??= new AudioContext({ sampleRate: 48_000 }); // phải tạo ngay trong lúc bấm thì iPhone mới cho phát
    this.run();
    toast('Không nghe thấy gì thì tắt chế độ im lặng trên iPhone.');
    return { ok: true };
  },
  pause() { this.turn++; },
  async run() {
    if (!this.on) return;
    const me = ++this.turn;
    const { ctx } = this;
    let after = -1, at = 0, lead = 0.07, calm = 0; // lead: để dành chừng này giây phòng mạng chập chờn
    ctx.resume();
    while (me === this.turn) {
      try {
        const res = await api(`/api/sound?after=${after}`);
        if (me !== this.turn) return;
        if (res.status !== 200) { if (res.status !== 204) await wait(2000); continue; }
        after = Number(res.headers.get('X-Seq'));
        const pcm = new Int16Array(await res.arrayBuffer());
        const n = pcm.length >> 1;
        const piece = ctx.createBuffer(2, n, 48_000);
        for (let c = 0; c < 2; c++) { const out = piece.getChannelData(c); for (let i = 0; i < n; i++) out[i] = pcm[2 * i + c] / 32768; }
        // Hụt tiếng thì để dành nhiều hơn, êm 20 giây thì bớt lại; dồn nhiều quá thì bỏ bớt cho khớp với hình.
        const now = ctx.currentTime;
        if (at < now) { if (at) lead = Math.min(0.3, lead + 0.03); at = now + lead; calm = now; } else if (now - calm > 20) { lead = Math.max(0.07, lead - 0.01); calm = now; }
        if (at - now > lead + 0.15) continue;
        const from = ctx.createBufferSource();
        from.buffer = piece;
        from.connect(ctx.destination);
        from.start(at);
        at += piece.duration;
      } catch { await wait(1000); }
    }
  },
};
$('listen').append(toggle('Nghe tiếng máy trên iPhone', false, (on) => sound.toggle(on)));

// --- Mỗi hệ máy có vài thứ khác nhau: thứ gì máy đang nối không làm được thì ẩn nút đi ---

const chat = createChat({ api, page: PAGE, el, toast, recall, remember, bare, toggleVoice, endVoice });
$('tab-claude').onclick = () => { openPanel(null); showCommand(false); chat.show(true); };

/** Bấm thông báo của một chat thì tới thẳng chat đó. Chưa đăng nhập thì chờ đăng nhập xong. */
let wanted = '';
function want(id) { if (/^[0-9a-f-]{36}$/.test(id ?? '')) { wanted = id; openWanted(); } }
function openWanted() {
  if (!wanted || !paired || !status?.can?.chat) return;
  const id = wanted;
  wanted = '';
  openPanel(null);
  showCommand(false);
  chat.show(true, id);
}
if (location.hash.startsWith('#chat=')) { want(location.hash.slice(6)); history.replaceState(null, '', '/'); }

let fitted = '';
function fitMachine() {
  const { os, can } = status;
  const key = JSON.stringify([os, can]);
  if (key === fitted) return;
  fitted = key;
  $('tab-claude').hidden = !can?.chat;
  $('tab-command').hidden = can?.command === false;
  $('listen').hidden = !can?.sound;
  if (os === 'windows') $('unlock-password').placeholder = 'Mật khẩu hoặc mã PIN';
  $('hold-keys').hidden = os === 'android';
  $('hold-keys').replaceChildren(...(os === 'android' ? [] : HOLD_KEYS[os === 'mac' ? 'mac' : 'pc']).map(([label, mod]) => {
    const b = el('button', { type: 'button', textContent: label, onclick: () => hold(mod, label) });
    b.dataset.mod = mod;
    return b;
  }));
  drawHeld();
  if (os !== 'mac' && os !== 'android' && !$('keys').dataset.pc) { $('keys').dataset.pc = '1'; $('keys').append(...PC_KEYS.map(keyButton)); }
  if (os === 'android') {
    $('keys').replaceChildren(...ANDROID_KEYS.map(keyButton));
    for (const [id, text] of [['guide-tap', 'Chạm'], ['guide-double', 'Chạm hai lần'], ['guide-hold', 'Nhấn giữ']]) $(id).textContent = text;
  }
  drawPad();
}
setInterval(() => { if (paired && !document.hidden && status?.can?.chat) chat.peek(); }, 8000);

// --- Luôn nối lại ---

let leftAt = Date.now();
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { leftAt = Date.now(); sound.pause(); frameAbort?.abort(); endHold(); dropDrag(); g = null; two = null; fingers.clear(); cancelAnimationFrame(glide); drift = 0; return; }
  if (paired && status?.ask && Date.now() - leftAt > 5 * 60_000) showPairing(); // cất hình cũ đi ngay, khỏi chờ máy trả lời
  frameAbort?.abort(); // kết nối cũ thường đã chết khi iPhone tạm dừng ứng dụng
  sound.run();
  wake();
});
/** Mở lại trang hoặc có mạng lại. Đang ở màn vào thì hỏi lại cách vào, vì Face ID có thể vừa được bật hay tắt ở máy khác. */
function wake() { since = paired ? performance.now() : 0; woke = refresh(true); nudge(); woke.then(() => { if (!$('pair').hidden) keepAsking(); }); }
addEventListener('online', () => { frameAbort?.abort(); wake(); }); // đổi mạng: hình đang xem đi qua kết nối cũ

// --- Giữ iPhone sáng khi đang xem. Để đó quá lâu không chạm thì thôi, cho đỡ tốn pin ---

const AWAKE_MS = 15 * 60_000;
let awake = null, waking = false, touchedAt = Date.now();
async function keepAwake() {
  if (!paired || document.hidden || Date.now() - touchedAt > AWAKE_MS) { awake?.release().catch(() => {}); awake = null; return; }
  if (waking || !navigator.wakeLock || (awake && !awake.released)) return;
  waking = true;
  try { awake = await navigator.wakeLock.request('screen'); } catch { awake = null; /* iPhone sắp hết pin thì không cho, lần sau thử lại */ }
  waking = false;
}
document.addEventListener('pointerup', () => { touchedAt = Date.now(); keepAwake(); }, true);
document.addEventListener('visibilitychange', () => { if (!document.hidden) touchedAt = Date.now(); keepAwake(); });
setInterval(keepAwake, 10_000);

(async () => {
  for (;;) {
    if (!document.hidden && $('pair').hidden) await refresh();
    await wait(2000);
  }
})();
