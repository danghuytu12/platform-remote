"use strict";
const $ = (id) => document.getElementById(id);
const stage = $("stage"), canvas = $("screen"), ctx = canvas.getContext("2d", { alpha: false });
const QUALITY = { auto: [1440, 60], net: [1920, 75], nhe: [960, 45] };   // chỉ dùng cho cách lấy hình dự phòng
const store = {
  get(k, d) { try { return localStorage.getItem(k) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* chế độ riêng tư */ } },
};

let quality = QUALITY[store.get("net", "auto")] ? store.get("net", "auto") : "auto";
// Cầm dọc: bàn di là ô riêng dưới hình. Xoay ngang: không đủ chỗ, nên cả hình thành bàn di khi bật.
const tall = matchMedia("(orientation: portrait)");
let padTall = store.get("bandi-doc", "1") === "1", padWide = store.get("bandi", "0") === "1";
let monitors = [], monitor = null, hiding = false;

// ---------- Gọi máy Ubuntu ----------
class ApiError extends Error {
  constructor(status, body) { super(body.error || "Máy Ubuntu trả lời lỗi."); this.status = status; this.body = body; }
}
async function api(path, body) {
  const res = await fetch("/api/" + path, body === undefined ? {} : {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  if (res.ok) return res.status === 204 ? null : res.json();
  throw new ApiError(res.status, await res.json().catch(() => ({})));
}
const OFFLINE = "Không liên lạc được với máy Ubuntu. Khi ở ngoài, kiểm tra Tailscale trên iPhone đang bật. Nếu vẫn không được, máy hoặc công cụ có thể đã tắt.";
const say = (e) => (e instanceof ApiError ? e.message : OFFLINE);

let toastTimer;
function seat() { ([...OVERS, ...SHEETS].map($).find((s) => !s.hidden) || stage).append($("toast")); }
function toast(text, stay) {
  seat();
  $("toast").textContent = text; $("toast").hidden = !text;
  clearTimeout(toastTimer); if (!stay) toastTimer = setTimeout(() => { $("toast").hidden = true; }, 2500);
}

const chat = { ctl: null, /** Ngừng theo dõi chat đang xem. */ leave() { this.ctl?.abort(); this.ctl = null; this.confirming = false; } };
const voice = {
  rec: null, start: null,
  /** Ngừng nghe mà không gửi gì. */
  hush() { const r = this.rec; this.rec = null; $("v-mic").setAttribute("aria-pressed", "false"); if (r) { r.abort(); if (sound.on && !gate) sound.run(); } },
};

// ---------- Tấm trượt ----------
const SHEETS = ["menu", "files", "text", "voice", "chats", "chat", "pass", "help"];
const OVERS = ["o-set", "o-add", "o-find"];     // mở đè lên chat, không làm chat ngừng theo dõi
function openOver(id) { document.activeElement?.blur(); for (const o of OVERS) $(o).hidden = o !== id; seat(); }
function closeOvers() { for (const o of OVERS) $(o).hidden = true; seat(); }
for (const o of OVERS) $(o).addEventListener("click", (e) => { if (e.target === $(o) || e.target.closest("[data-close]")) closeOvers(); });
function openSheet(id) {
  closeKeyboard(); chat.leave(); closeOvers(); for (const s of SHEETS) $(s).hidden = s !== id; seat();
  $("b-more").setAttribute("aria-expanded", id === "menu");
}
function closeSheets() { if (!$("help").hidden) store.set("daxem", "2"); voice.hush(); chat.leave(); closeOvers(); for (const s of SHEETS) $(s).hidden = true; seat(); $("b-more").setAttribute("aria-expanded", "false");
  if (solo) { setSolo(false); connect(); }     // đóng Claude lúc máy khoá: về màn mở khoá
}
for (const s of SHEETS) $(s).addEventListener("click", (e) => { if (e.target === $(s)) closeSheets(); });
document.addEventListener("keydown", (e) => { if (e.key === "Escape") { if (OVERS.some((o) => !$(o).hidden)) closeOvers(); else closeSheets(); } });

/** Vuốt phần đầu của tấm xuống để đóng, như các tấm khác trên iPhone. */
for (const h of document.querySelectorAll(".panel:not(.full) > header")) {
  const p = h.parentElement, over = OVERS.includes(p.parentElement.id); let from = null, down = 0;
  h.addEventListener("touchstart", (e) => { from = e.target.closest("button") ? null : e.touches[0].clientY; down = 0; }, { passive: true });
  h.addEventListener("touchmove", (e) => {
    if (from === null) return; e.preventDefault();      // không chặn thì cú vuốt nuốt mất lần chạm kế tiếp
    down = Math.max(0, e.touches[0].clientY - from); p.style.transition = "none"; p.style.transform = `translateY(${down}px)`;
  }, { passive: false });
  const end = (e) => { if (from === null) return; from = null; p.style.transition = p.style.transform = ""; if (e.type === "touchend" && down > 80) { if (over) closeOvers(); else closeSheets(); } };
  h.addEventListener("touchend", end); h.addEventListener("touchcancel", end);
}

// ---------- Màn chờ: đăng nhập, mở khoá, kết nối lại ----------
const GATES = {
  wait: { text: "Đang kết nối…" },
  login: { text: "Nhập mật khẩu bạn đã đặt cho công cụ này, không phải mật khẩu Ubuntu.", go: "Đăng nhập", pw: true },
  locked: { title: "Máy đang khoá" },    // showLocked điền phần còn lại
  closed: { title: "Đã dừng chia sẻ", text: "Việc chia sẻ màn hình đã bị dừng tại máy Ubuntu.", go: "Kết nối lại" },
  offline: { title: "Mất kết nối", text: OFFLINE, go: "Thử lại" },
  error: { text: "Chưa xem được màn hình.", go: "Thử lại" },
};
let gate = "wait";
// Máy đang khoá mà chỉ dùng Claude: không có hình, không điều khiển được gì khác.
let solo = false, claudeOk = false;
function setSolo(on) { solo = on; document.body.classList.toggle("solo", on); }
const inChat = () => !$("chats").hidden || !$("chat").hidden;
function goSolo() {
  setSolo(true); gate = null; stopFrames(); askDone(); awake(false); toast("");
  $("gate").hidden = $("bar").hidden = $("b-zoom").hidden = true; panels();
  if (!inChat()) chat.list(); else if (!$("chat").hidden && chat.last.name) chat.head(chat.last);
}
function showGate(kind, error) {
  setSolo(false);
  const g = GATES[kind], changed = gate !== kind;
  gate = kind; stopFrames(); closeKeyboard(); closeSheets(); askDone(); toast("");
  $("gate").hidden = false; $("bar").hidden = $("b-zoom").hidden = true; panels(); awake(false);
  $("gate-title").textContent = g.title || "Máy Ubuntu"; $("gate-text").textContent = g.text; showPw(false);
  $("gate-field").hidden = !g.pw; $("gate-keep").hidden = kind !== "login"; if (changed) $("gate-pw").value = "";
  $("gate").classList.toggle("busy", kind === "wait"); $("gate-pw").placeholder = kind === "locked" ? "Mật khẩu Ubuntu" : "Mật khẩu của công cụ";
  $("gate-pw").autocomplete = kind === "login" ? "current-password" : "off";
  $("gate-go").hidden = !g.go; $("gate-go").textContent = g.go || ""; $("gate-go").disabled = false;
  $("gate-claude").hidden = kind !== "locked"; $("gate-err").hidden = !error; $("gate-err").textContent = error || "";
}
const WHY = {
  touched: "Có người chạm chuột hoặc bàn phím ở máy, nên máy đã khoá lại. ",
  desk: "Màn hình ở bàn vừa bật lên, nên máy đã khoá lại. ",
};
function showLocked(st) {
  claudeOk = st.claude; if (claudeOk && inChat()) return goSolo();    // đang đọc chat thì cứ đọc tiếp
  Object.assign(GATES.locked, {
    pw: !st.trusted, go: st.trusted ? "Điều khiển tiếp" : st.can_hide ? "Mở trên điện thoại" : "Mở khoá",
    text: (WHY[st.reason] || "") + (st.trusted ? "" : "Nhập mật khẩu bạn dùng để đăng nhập Ubuntu. ")
      + (auto(st) ? "Điện thoại tự dùng tiếp khi không ai chạm vào máy trong vài giây." : st.can_hide ? "Màn hình ở bàn sẽ tắt, chỉ điện thoại thấy." : "Mở khoá thì màn hình ở bàn cũng mở theo. Chỉ dùng Claude thì máy vẫn khoá."),
  });
  showGate("locked"); if (auto(st)) resumeSoon();
}
// Máy khoá ở bàn thì điện thoại tự dùng tiếp, trừ khi chính người dùng chọn "Khoá hẳn máy".
const QUIET = 4, auto = (st) => st.trusted && st.reason !== "locked";
let waiting = 0;
async function resumeSoon() {
  const me = ++waiting, still = () => me === waiting && gate === "locked" && !document.hidden && !$("gate-go").disabled;
  while (still()) {
    try {
      const st = await api("state"); if (!still()) return;
      if (!st.locked) return connect();
      if (st.quiet >= QUIET) { $("gate-go").disabled = true; $("gate-go").textContent = "Đang mở…"; await api("unlock", {}); return connect(); }
    } catch (err) { if (me === waiting && gate === "locked") handle(err); return; }
    await sleep(700);
  }
}
function showPw(on) {
  $("gate-pw").type = on ? "text" : "password"; $("gate-eye").textContent = on ? "Ẩn" : "Hiện"; $("gate-eye").setAttribute("aria-pressed", on);
}
$("gate-nho").checked = store.get("nho", "0") === "1";
$("gate-eye").addEventListener("click", () => showPw($("gate-pw").type === "password"));
$("gate-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const password = $("gate-pw").value, kind = gate;
  $("gate-go").disabled = true; $("gate-go").textContent = "Đang kiểm tra…"; showPw(false); $("gate-err").hidden = true;
  try {
    if (kind === "login") { const remember = $("gate-nho").checked; store.set("nho", +remember); await api("login", { password, remember }); }
    else if (kind === "locked") await api("unlock", { password });
    $("gate-pw").value = ""; $("gate-pw").blur();
    await connect();
  } catch (err) {
    if (err.status === 401) showGate("login"); else showGate(kind, say(err));
  }
});

$("gate-claude").addEventListener("click", async () => {
  const password = $("gate-pw").value, b = $("gate-claude");
  if (!claudeOk && !password) { showGate("locked", "Nhập mật khẩu Ubuntu trước, rồi bấm lại nút này."); return $("gate-pw").focus(); }
  b.disabled = true; showPw(false);
  try { if (!claudeOk) await api("claude", { password }); claudeOk = true; $("gate-pw").value = ""; $("gate-pw").blur(); goSolo(); }
  catch (err) { if (err.status === 401) showGate("login"); else showGate("locked", say(err)); } finally { b.disabled = false; }
});

async function connect(want) {
  try {
    let st = await api("state");
    if (st.locked) return showLocked(st);
    st = await api("start", { monitor: want ?? monitor });
    showMonitor(st);
    if (st.hidden && !hiding) toast("Màn hình ở bàn đã tắt, chỉ điện thoại thấy");
    $("m-hide").hidden = !st.can_hide; $("m-lock").querySelector("b").textContent = st.can_hide ? "Khoá hẳn máy" : "Khoá máy";
    hiding = st.hidden; $("m-hide").querySelector("b").textContent = hiding ? "Mở lại màn hình ở bàn" : "Khoá máy, vẫn dùng từ điện thoại";
    setSolo(false); gate = null; $("gate").hidden = true; $("bar").hidden = $("b-zoom").hidden = false; panels(); awake(true);
    startFrames(); if (sound.on) sound.run();
    if (store.get("daxem", "0") !== "2") openSheet("help");
  } catch (err) { handle(err); }
}
function showMonitor(st) {
  monitors = st.monitors; monitor = st.monitor;
  const i = monitors.findIndex((m) => m.id === monitor);
  $("b-mon").hidden = $("m-move").hidden = monitors.length < 2; $("b-mon").lastElementChild.textContent = `Màn ${i + 1}`;
  $("mons").replaceChildren(...monitors.map((m, k) => { const b = document.createElement("b"); b.className = k === i ? "on" : ""; return b; }));
}
/** Chuyển màn mà không ngắt luồng hình: hình của màn kia tự tới tiếp trên luồng đang mở. */
let switching = 0;
async function switchTo(id) {
  const me = ++switching; showMonitor({ monitors, monitor: id });
  try { const st = await api("start", { monitor: id }); if (me === switching) showMonitor(st); }
  catch (err) { if (me === switching && !gate) handle(err); }
}
function handle(err) {
  if (!(err instanceof ApiError)) return showGate("offline");
  if (err.status === 401) return showGate("login");
  showGate("error", err.message);
}

// ---------- Âm thanh ----------
const sound = {
  on: false, turn: 0, ctx: null,
  async toggle() {
    this.on = !this.on; $("m-sound").setAttribute("aria-pressed", this.on);
    if (!this.on) { this.turn++; this.ctx.suspend(); return; }
    // Phải tạo ngay trong lúc bấm nút thì iPhone mới cho phát tiếng.
    this.ctx ??= new AudioContext({ sampleRate: 48000 });
    this.ctx.resume(); this.run();
    toast("Không nghe thấy gì? Tắt chế độ im lặng trên iPhone");
  },
  async run() {
    const me = ++this.turn, ctx = this.ctx; let seq = -1, at = 0, misses = 0, lead = 0.07, calm = 0;
    if (ctx.state !== "running") ctx.resume();
    while (me === this.turn && this.on) {
      try {
        const res = await fetch("/api/sound?seq=" + seq);
        if (me !== this.turn) return;
        if (res.status === 204) continue;
        if (!res.ok) {
          if (res.status === 503) { this.on = false; $("m-sound").setAttribute("aria-pressed", false); toast((await res.json()).error); }
          return;    // 401, 409: phần nhận hình sẽ báo và tự nối lại
        }
        seq = Number(res.headers.get("X-Seq")); misses = 0;
        const pcm = new Int16Array(await res.arrayBuffer()), n = pcm.length / 2;
        const buf = ctx.createBuffer(2, n, 48000);
        for (let c = 0; c < 2; c++) { const out = buf.getChannelData(c); for (let i = 0; i < n; i++) out[i] = pcm[2 * i + c] / 32768; }
        // Đệm ít nhất có thể để tiếng khớp hình. Hụt thì đệm dày thêm, êm 20 giây thì bớt lại; dồn nhiều quá thì bỏ bớt.
        const now = ctx.currentTime;
        if (at < now) { if (at) lead = Math.min(0.3, lead + 0.03); at = now + lead; calm = now; }
        else if (now - calm > 20) { lead = Math.max(0.07, lead - 0.01); calm = now; }
        if (at - now > lead + 0.15) continue;
        const src = ctx.createBufferSource(); src.buffer = buf; src.connect(ctx.destination); src.start(at); at += buf.duration;
      } catch { if (++misses > 5) return; await sleep(500); }
    }
  },
};
$("m-sound").addEventListener("click", () => { closeSheets(); sound.toggle(); });

// ---------- Nhận hình ----------
let run = 0, live = null, canStream = true;
function stopFrames() { run++; sound.turn++; live?.abort(); live = null; }
async function startFrames() {
  live?.abort(); const me = ++run; let misses = 0;
  while (me === run) {
    try {
      const why = canStream ? await stream(me, () => { if (misses) toast(""); misses = 0; }) : await poll(me);
      if (me !== run) return;
      if (why) return ended(why.reason);
    } catch (err) {
      if (me !== run) return;
      if (err instanceof ApiError) return err.status === 409 ? ended(err.body.reason) : handle(err);
    }
    if (++misses > 5) return showGate("offline");
    toast("Đang nối lại…", true); await sleep(300 * misses);
  }
}
/** Nhận hình liên tục. Mỗi gói: loại(1) số(4) rộng(2) cao(2) độ dài(4) rồi tới nội dung. */
async function stream(me, good) {
  const ctl = live = new AbortController(), id = Math.random().toString(36).slice(2);
  // Trình duyệt không chịu trả hình từng phần thì sau 6 giây chuyển sang cách cũ.
  let first = false, dead = setTimeout(() => { if (!first) { canStream = false; ctl.abort(); } }, 6000);
  try {
    const res = await fetch(`/api/stream?id=${id}&q=${quality}`, { signal: ctl.signal });
    if (!res.ok) throw new ApiError(res.status, await res.json().catch(() => ({})));
    const reader = res.body.getReader(); let parts = [], have = 0, next = null, painting = false;
    // Vừa nhận vừa vẽ. Điện thoại vẽ không kịp thì bỏ hình cũ, chỉ vẽ hình mới nhất.
    const paint = async () => {
      if (painting) return; painting = true;
      try {
        while (next && me === run) {
          const f = next; next = null;
          const bmp = await createImageBitmap(new Blob([f.body], { type: "image/jpeg" }));
          if (me !== run) return bmp.close();
          draw(bmp, f.w, f.h); ack(id, f.n);
        }
      } catch { ctl.abort(); } finally { painting = false; }
    };
    const take = async (n) => {
      while (have < n) { const { done, value } = await reader.read(); if (done) throw new Error("đứt luồng hình"); parts.push(value); have += value.length; }
      const all = parts.length === 1 ? parts[0] : new Uint8Array(have);
      if (parts.length > 1) { let at = 0; for (const p of parts) { all.set(p, at); at += p.length; } }
      parts = [all.subarray(n)]; have -= n; return all.subarray(0, n);
    };
    while (me === run) {
      const h = await take(13), v = new DataView(h.buffer, h.byteOffset, 13), kind = v.getUint8(0), n = v.getUint32(1);
      const w = v.getUint16(5), hgt = v.getUint16(7), body = await take(v.getUint32(9));
      // Quá 15 giây không có gói nào (bình thường 5 giây có một) nghĩa là mạng đã đứt.
      first = true; clearTimeout(dead); dead = setTimeout(() => ctl.abort(), 15000);
      if (kind === 2) return JSON.parse(new TextDecoder().decode(body));
      if (kind === 1) { next = { body, w, h: hgt, n }; paint(); } else ack(id, n);
      good();
    }
  } finally { clearTimeout(dead); ctl.abort(); }
}
function ack(id, n) { ackNext = { id, n }; flush(); }
/** Cách dự phòng: hỏi từng hình một. */
async function poll(me) {
  let seq = -1;
  while (me === run) {
    const t0 = performance.now(), [w, q] = QUALITY[quality];
    const res = await fetch(`/api/frame?seq=${seq}&w=${w}&q=${q}`);
    if (me !== run) return;
    if (res.status === 200) {
      const next = Number(res.headers.get("X-Seq")), bmp = await createImageBitmap(await res.blob());
      if (me !== run) return bmp.close();
      draw(bmp, bmp.width, bmp.height); seq = next;
    } else if (res.status !== 204) throw new ApiError(res.status, await res.json().catch(() => ({})));
    await sleep(Math.max(0, 33 - (performance.now() - t0)));
  }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function ended(reason) {
  if (reason === "idle") return connect();
  await sleep(500);   // máy vừa khoá thì cần chút thời gian mới báo là đã khoá
  try { const st = await api("state"); if (st.locked) showLocked(st); else showGate("closed"); } catch (err) { handle(err); }
}
document.addEventListener("visibilitychange", () => {
  if (solo) return;     // chat tự nối lại
  if (gate) { if (!document.hidden && ["offline", "error", "locked"].includes(gate) && !$("gate-pw").value) connect(); return; }
  if (document.hidden) stopFrames(); else connect();
});

// ---------- Vùng nhìn ----------
const view = { z: 1, x: 0, y: 0, fit: 1, w: 0, h: 0 };   // z: số điểm iPhone cho mỗi điểm hình
const pointer = { x: 0.5, y: 0.5 };                        // vị trí con trỏ, từ 0 đến 1
function draw(bmp, w, h) {
  // Khung vẽ luôn theo cỡ thật của màn hình, nên đổi độ nét giữa chừng không làm vùng nhìn nhảy.
  if (view.w !== w || view.h !== h) {
    const near = view.w && zoomed();     // đang phóng to thì sang màn kia vẫn phóng to
    canvas.width = view.w = w; canvas.height = view.h = h;
    measure(); if (near) closeUp(); else { view.z = view.fit; place(); }
  }
  ctx.drawImage(bmp, 0, 0, w, h); bmp.close(); if (!$("map").hidden) drawMap();
}
// Bản đồ nhỏ: hiện khi đang di chuyển vùng nhìn, để biết mình đang ở góc nào của màn hình.
let mapTimer;
function showMap() {
  if (!zoomed()) { $("map").hidden = true; return; }
  $("map").hidden = false; drawMap(); clearTimeout(mapTimer); mapTimer = setTimeout(() => { $("map").hidden = true; }, 1200);
}
function drawMap() {
  const m = $("map"), w = 128, h = Math.round((w * view.h) / view.w), k = w / view.w, c = m.getContext("2d");
  if (m.width !== w * 2 || m.height !== h * 2) { m.width = w * 2; m.height = h * 2; m.style.width = w + "px"; m.style.height = h + "px"; }
  c.setTransform(2, 0, 0, 2, 0, 0); c.drawImage(canvas, 0, 0, w, h); c.fillStyle = "#00000099"; c.fillRect(0, 0, w, h);
  const x = Math.max(0, -view.x / view.z) * k, y = Math.max(0, -view.y / view.z) * k;
  const vw = Math.min(w - x, (stage.clientWidth / view.z) * k), vh = Math.min(h - y, (stage.clientHeight / view.z) * k);
  c.drawImage(canvas, x / k, y / k, vw / k, vh / k, x, y, vw, vh);
  c.strokeStyle = "#fbe122"; c.lineWidth = 2; c.strokeRect(x + 1, y + 1, vw - 2, vh - 2);
}
/** Mức phóng đủ để đọc chữ và bấm trúng bằng ngón tay. */
const closeZ = () => Math.min(Math.max(0.6, view.fit * 1.6), view.fit * 4);
/** Đổi mức phóng mà điểm p trên khung nhìn đứng yên tại chỗ. */
function zoomAt(p, z) {
  const k = z / view.z; view.x = p.x - (p.x - view.x) * k; view.y = p.y - (p.y - view.y) * k; view.z = z; place();
}
/** Phóng to và đưa con trỏ vào giữa khung nhìn. */
function closeUp() {
  view.z = closeZ(); view.x = stage.clientWidth / 2 - pointer.x * view.w * view.z; view.y = stage.clientHeight / 2 - pointer.y * view.h * view.z;
  place(); showMap();
}
let glideTimer;
function glide() { stage.classList.add("glide"); clearTimeout(glideTimer); glideTimer = setTimeout(() => stage.classList.remove("glide"), 220); }
$("b-zoom").addEventListener("click", () => {
  glide(); if (zoomed()) { view.z = view.fit; place(); } else closeUp();
});
function measure() { view.fit = Math.min(stage.clientWidth / view.w, stage.clientHeight / view.h) || 1; }
const clampAxis = (pos, size, room) => (size <= room ? (room - size) / 2 : Math.min(0, Math.max(room - size, pos)));
function place() {
  view.z = Math.min(Math.max(view.z, view.fit), view.fit * 8);
  view.x = clampAxis(view.x, view.w * view.z, stage.clientWidth);
  view.y = clampAxis(view.y, view.h * view.z, stage.clientHeight);
  canvas.style.transform = `translate(${view.x}px,${view.y}px) scale(${view.z})`;
  const z = zoomed(); $("b-zoom").firstElementChild.firstElementChild.setAttribute("href", z ? "#i-out" : "#i-in");
  $("b-zoom").setAttribute("aria-label", z ? "Thu về cả màn hình" : "Phóng to"); if (!z) $("map").hidden = true;
  $("cursor").hidden = !view.w || !(tall.matches ? padTall : padWide);
  $("cursor").style.transform =
    `translate(${view.x + pointer.x * view.w * view.z}px,${view.y + pointer.y * view.h * view.z}px)`;
}
const typing = () => $("app").classList.contains("typing");
function relayout() {
  if (!view.w) return;
  const wasFit = view.z <= view.fit * 1.01;
  measure(); if (wasFit) view.z = view.fit;
  if (typing() || !$("cursor").hidden) follow(); else place();
}
new ResizeObserver(relayout).observe(stage);
/** Kéo vùng nhìn theo để con trỏ luôn thấy được. */
function follow() {
  // Chừa lề rộng để luôn thấy trước chỗ con trỏ sắp tới.
  const W = stage.clientWidth, H = stage.clientHeight, ex = Math.min(90, W / 4), ey = Math.min(90, H / 4);
  const px = pointer.x * view.w * view.z, py = pointer.y * view.h * view.z;
  view.x = Math.min(Math.max(view.x, ex - px), W - ex - px);
  view.y = Math.min(Math.max(view.y, ey - py), H - ey - py);
  place();
}
const zoomed = () => view.z > view.fit * 1.02;
const unit = (v) => Math.min(1, Math.max(0, v));
function toScreen(p) {
  return { x: unit((p.x - view.x) / (view.w * view.z)), y: unit((p.y - view.y) / (view.h * view.z)) };
}

// ---------- Gửi thao tác (đúng thứ tự, gom lại khi mạng chậm) ----------
// Tối đa 4 gói đi cùng lúc, nên mạng xa cũng không phải chờ gói trước về; máy Ubuntu xếp lại đúng thứ tự theo số n.
let queue = [], ackNext = null;
const fresh = () => ({ id: Math.random().toString(36).slice(2), n: 0 });
const wire = { turn: fresh(), busy: 0, acks: 0, text: 0 };
function send(...events) {
  for (const ev of events) {
    const last = queue[queue.length - 1];
    if (last && ev[0] === "m" && last[0] === "m") queue[queue.length - 1] = ev;
    else if (last && ev[0] === "s" && last[0] === "s" && !last[3]) queue[queue.length - 1] = ["s", last[1] + ev[1], last[2] + ev[2], ev[3]];
    else if (last && ev[0] === "t" && last[0] === "t" && ev[1] !== "\n" && last[1] !== "\n") last[1] += ev[1];
    else queue.push(ev);
  }
  flush();
}
function flush() {
  while (wire.busy < 4) {
    // Chữ đang gửi thì gom chữ gõ tiếp vào một gói: dán một lần cả cụm nhanh hơn dán từng chữ.
    const events = wire.text ? [] : queue, ack = ackNext;
    if (!events.length && (!ack || wire.acks > 1)) return;
    const body = {}, turn = wire.turn;
    if (events.length) { queue = []; Object.assign(body, { events, id: turn.id, n: ++turn.n }); }
    if (ack) { body.ack = ack; ackNext = null; }
    post(body, turn);
  }
}
async function post(body, turn) {
  const text = body.events?.some((e) => e[0] === "t") ? 1 : 0, ack = body.events ? 0 : 1;
  wire.busy++; wire.text += text; wire.acks += ack;
  try { await api("input", body); } catch (err) {
    if (body.events && turn === wire.turn) {     // luồng hình sẽ tự báo nếu mất hẳn kết nối
      queue = []; wire.turn = fresh();
      if (err.status === 401) showGate("login"); else if (!gate) toast(say(err));
    }
  }
  wire.busy--; wire.text -= text; wire.acks -= ack; flush();
}
function moveTo(p) { pointer.x = p.x; pointer.y = p.y; send(["m", p.x, p.y]); }
let pressing = [];   // Ctrl/Shift/Alt đang giữ cho thao tác chuột hiện tại
function holdMods() { pressing = takeMods(); if (pressing.length) send(["h", pressing, true]); }
function freeMods() { if (pressing.length) send(["h", pressing, false]); pressing = []; }
function click(button) { holdMods(); send(["b", button, true], ["b", button, false]); freeMods(); }

// ---------- Cử chỉ ----------
let g = null;   // cử chỉ đang diễn ra
const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
function ring(p) {
  const r = $("ring"); r.hidden = !p; if (!p) return;
  r.style.left = p.x + "px"; r.style.top = p.y + "px";
  // Giữ dòng nhắc nằm trọn trong màn hình khi tay ở sát mép.
  const half = r.firstElementChild.offsetWidth / 2 + 8, W = stage.clientWidth;
  r.style.setProperty("--nudge", Math.max(0, half - p.x) - Math.max(0, p.x + half - W) + "px");
}
/** Dấu chạm hiện ngay, không chờ hình từ Ubuntu về. */
function dot(p) {
  const d = document.createElement("div"); d.className = "dot"; d.style.left = p.x + "px"; d.style.top = p.y + "px";
  d.addEventListener("animationend", () => d.remove()); stage.append(d);
}
const pointerSpot = () => ({ x: view.x + pointer.x * view.w * view.z, y: view.y + pointer.y * view.h * view.z });
/** Con trỏ có đang nằm trong phần nhìn thấy không. */
function inSight() { const p = pointerSpot(); return p.x >= 0 && p.y >= 0 && p.x <= stage.clientWidth && p.y <= stage.clientHeight; }
/** Bấm tại con trỏ. Con trỏ đang khuất thì chỉ đưa vùng nhìn tới đó, không bấm vào chỗ người dùng không thấy. */
function aim() { if (inSight()) { moveTo(pointer); return true; } glide(); follow(); return false; }
const TINY = 0.4;    // hình nhỏ hơn mức này thì ngón tay không bấm trúng được gì

/** Gắn cử chỉ cho một vùng chạm. onPad: ô bàn di riêng; far(): tay điều khiển con trỏ từ xa thay vì chạm thẳng vào chỗ cần bấm. */
function touchArea(el, onPad, far) {
  const at = (t) => { const r = el.getBoundingClientRect(); return { x: t.clientX - r.left, y: t.clientY - r.top }; };
  const spot = () => (g.far ? pointerSpot() : g.start);
  /** Đưa chuột tới chỗ sắp bấm. Trả false nếu không nên bấm. */
  const reach = () => { if (g.far) return aim(); moveTo(toScreen(g.start)); return true; };

  el.addEventListener("touchstart", (e) => {
    e.preventDefault(); if (gate || !view.w || (g && g.el !== el)) return;
    if (e.targetTouches.length === 1) {
      const p = at(e.targetTouches[0]);
      g = { el, kind: "tap", start: p, last: p, far: far(), t: e.timeStamp, v: 0 };
      g.timer = setTimeout(() => { g.kind = "hold"; if (!g.far || inSight()) ring(onPad ? pointerSpot() : p); }, 450);
    } else if (e.targetTouches.length === 2 && g && g.kind !== "drag") {
      clearTimeout(g.timer); ring(null);
      const [a, b] = [at(e.targetTouches[0]), at(e.targetTouches[1])];
      if (g.kind === "scroll") { send(["s", 0, 0, true]); freeMods(); }
      g = { el, kind: "two", start: mid(a, b), last: mid(a, b), d0: dist(a, b), d: dist(a, b), far: g.far };
    }
  }, { passive: false });

  el.addEventListener("touchmove", (e) => {
    e.preventDefault(); if (!g || g.el !== el) return;
    const p = at(e.targetTouches[0]);
    if (e.targetTouches.length === 2) {
      const q = at(e.targetTouches[1]), m = mid(p, q), d = dist(p, q);
      if (g.kind === "two") {
        if (Math.abs(d - g.d0) > 24) { g.kind = "pinch"; g.d = d; g.last = m; }
        else if (dist(m, g.start) > 10) { g.kind = "scroll2"; if (!g.far) moveTo(toScreen(g.start)); holdMods(); }
      }
      if (g.kind === "pinch") {
        if (!onPad) { view.x += m.x - g.last.x; view.y += m.y - g.last.y; }
        zoomAt(onPad ? pointerSpot() : m, Math.min(Math.max(view.z * (d / g.d), view.fit), view.fit * 8)); showMap();
        g.d = d;
      } else if (g.kind === "scroll2") scrollBy(g.last, m, 1.5);
      if (g.kind !== "two") g.last = m;
      return;
    }
    if (g.kind === "tap" && dist(p, g.start) > (g.far ? 5 : 8)) {
      clearTimeout(g.timer);
      g.kind = g.far ? "point" : zoomed() ? "pan" : "scroll";
      if (g.kind === "scroll") { moveTo(toScreen(g.start)); holdMods(); }
      if (g.kind === "point") {
        g.last = p;     // bỏ quãng rung tay đầu tiên để con trỏ không giật
        // Vừa kéo hình đi chỗ khác thì con trỏ theo tới giữa chỗ đang xem.
        if (!inSight()) moveTo(toScreen({ x: stage.clientWidth / 2, y: stage.clientHeight / 2 }));
      }
    } else if (g.kind === "hold" && dist(p, g.start) > 8) {
      ring(null); if (!reach()) { g.kind = "none"; return; }
      g.kind = "drag"; g.last = p; g.t = e.timeStamp; holdMods(); send(["b", 0, true]);
    }
    if (g.kind === "pan") { view.x += p.x - g.last.x; view.y += p.y - g.last.y; place(); showMap(); }
    else if (g.kind === "scroll") scrollBy(g.last, p, 1.5);
    else if (g.kind === "point" || (g.kind === "drag" && g.far)) nudge(p, e.timeStamp);
    else if (g.kind === "drag") moveTo(toScreen(p));
    if (g.kind !== "tap" && g.kind !== "hold") g.last = p;
  }, { passive: false });

  const finish = (e) => {
    e.preventDefault(); if (!g || g.el !== el) return;
    clearTimeout(g.timer); ring(null);
    const cancelled = e.type === "touchcancel";
    if (g.kind === "drag") { send(["b", 0, false]); freeMods(); }
    else if (g.kind === "scroll" || g.kind === "scroll2") { send(["s", 0, 0, true]); freeMods(); }
    else if (!cancelled && g.kind === "tap" && !g.far && view.z < TINY) {
      moveTo(toScreen(g.start)); glide(); zoomAt(g.start, closeZ()); showMap();
      const n = +store.get("daphong", "0"); if (n < 3) { store.set("daphong", n + 1); toast("Đã phóng to. Chạm lần nữa để bấm"); }
    } else if (!cancelled && ["tap", "hold", "two"].includes(g.kind)) {
      if (reach()) { dot(spot()); click(g.kind === "tap" ? 0 : 1); }
    }
    if (g.kind === "point" && onPad) { store.set("quenban", "1"); $("pad-hint").hidden = true; }
    g = null;   // ngón còn lại (nếu có) phải nhấc lên rồi mới tính thao tác mới
  };
  el.addEventListener("touchend", finish, { passive: false });
  el.addEventListener("touchcancel", finish, { passive: false });
}
function scrollBy(a, b, k) { send(["s", (a.x - b.x) * k, (a.y - b.y) * k, false]); }
/** Kéo chậm thì con trỏ đi từng chút để bấm trúng chỗ nhỏ, kéo nhanh thì đi xa. */
function nudge(p, t) {
  const dx = p.x - g.last.x, dy = p.y - g.last.y;
  g.v = g.v * 0.6 + (Math.hypot(dx, dy) / Math.max(4, t - g.t)) * 0.4; g.t = t;
  const k = Math.min(3, 0.4 + g.v * 1.7) / view.z;
  moveTo({ x: unit(pointer.x + (dx * k) / view.w), y: unit(pointer.y + (dy * k) / view.h) });
  follow();
}
touchArea(stage, false, () => !tall.matches && padWide);
touchArea($("pad-area"), true, () => true);
$("pad-hint").hidden = store.get("quenban", "0") === "1";

// Hai nút chuột: giữ được, nên giữ Chuột trái rồi kéo trên bàn di là kéo thả.
for (const [id, button] of [["pad-l", 0], ["pad-r", 1]]) {
  const b = $(id); let down = false;
  const up = (e) => { e.preventDefault(); b.classList.remove("down"); if (down) { down = false; send(["b", button, false]); freeMods(); } };
  b.addEventListener("touchstart", (e) => {
    e.preventDefault(); if (gate || down || !aim()) return;
    down = true; b.classList.add("down"); holdMods(); send(["b", button, true]);
  }, { passive: false });
  b.addEventListener("touchend", up, { passive: false }); b.addEventListener("touchcancel", up, { passive: false });
  b.addEventListener("click", () => { if (aim()) click(button); });   // VoiceOver hoặc chuột gắn ngoài
}
{
  const roll = $("pad-roll"); let last = null;
  const y = (e) => ({ x: 0, y: e.targetTouches[0].clientY });
  const end = (e) => { e.preventDefault(); if (last) { send(["s", 0, 0, true]); freeMods(); } last = null; };
  roll.addEventListener("touchstart", (e) => { e.preventDefault(); if (gate || last || !aim()) return; last = y(e); holdMods(); }, { passive: false });
  roll.addEventListener("touchmove", (e) => { e.preventDefault(); if (!last) return; const p = y(e); scrollBy(last, p, 2.5); last = p; }, { passive: false });
  roll.addEventListener("touchend", end, { passive: false }); roll.addEventListener("touchcancel", end, { passive: false });
}

// Đang dùng thì iPhone không tự tắt màn hình. 5 phút không chạm thì thôi, để máy không mở mãi khi bỏ quên.
let wake = null, wakeTimer, waking = false;
async function awake(on) {
  clearTimeout(wakeTimer);
  if (!on) { wake?.release().catch(() => {}); wake = null; return; }
  wakeTimer = setTimeout(() => awake(false), 5 * 60e3);
  if (wake || waking || !navigator.wakeLock) return;
  waking = true;
  try { const w = await navigator.wakeLock.request("screen"); w.addEventListener("release", () => { if (wake === w) wake = null; }); wake = w; }
  catch { /* pin yếu hoặc Safari cũ: cứ để iPhone tự tắt như thường */ }
  waking = false; if (gate) awake(false);
}
document.addEventListener("touchend", () => { if (!gate && !solo) awake(true); }, { capture: true, passive: true });
document.addEventListener("gesturestart", (e) => e.preventDefault());

// ---------- Gõ chữ ----------
// iPhone sửa lại chữ vừa gõ khi bỏ dấu (a -> á), nên so nội dung ô trước và sau
// rồi gửi đúng phần khác: xoá mấy ký tự, thêm chữ gì.
const typer = $("typer"), PAD = "    ";   // khoảng trống có sẵn để nút xoá luôn có thứ mà xoá
let typed = PAD, composing = false;
const held = new Set(), locked = new Set();   // phím giữ cho một lần, và phím giữ luôn
function resetTyper() { typer.value = typed = PAD; typer.setSelectionRange(PAD.length, PAD.length); }
function syncTyper() {
  const a = Array.from(typed), b = Array.from(typer.value);
  let i = 0; while (i < a.length && i < b.length && a[i] === b[i]) i++;
  const text = b.slice(i).join("");
  typed = typer.value;
  if (held.size && text.length === 1 && /[ -~]/.test(text)) {
    send(["k", takeMods(), text.toLowerCase()]); return resetTyper();
  }
  for (let n = a.length - i; n > 0; n--) send(["k", [], "Backspace"]);
  for (const part of text.split(/(\n)/)) if (part) send(["t", part]);
  if (!composing && (text.includes("\n") || b.length < PAD.length || b.length > 300)) resetTyper();
}
typer.addEventListener("compositionstart", () => { composing = true; });
typer.addEventListener("compositionend", () => { composing = false; syncTyper(); });
typer.addEventListener("input", syncTyper);
typer.addEventListener("focus", () => { setTyping(true); resetTyper(); });
typer.addEventListener("blur", () => setTyping(false));
function setTyping(on) {
  document.body.classList.toggle("typing", on); $("app").classList.toggle("typing", on);
  $("b-kb").setAttribute("aria-pressed", on); panels(); if (!view.w || gate) return;
  // Bàn phím chiếm nửa màn hình: phóng to quanh con trỏ để thấy chữ đang gõ, gõ xong thì trả lại như cũ.
  if (on && view.z < TINY) { typeZoom = closeZ(); closeUp(); }
  else if (!on) { if (typeZoom && Math.abs(view.z - typeZoom) < 0.01) { view.z = view.fit; place(); } typeZoom = 0; }
}
let typeZoom = 0;
function closeKeyboard() { typer.blur(); }
// Bấm nút mà không làm mất bàn phím đang mở.
for (const id of ["bar", "keys", "pad"]) $(id).addEventListener("mousedown", (e) => e.preventDefault());
$("b-kb").addEventListener("click", () => {
  if (document.activeElement === typer) closeKeyboard(); else typer.focus({ preventScroll: true });
});
// Bàn phím iPhone che phần dưới trang: co khung lại đúng phần còn nhìn thấy.
if (window.visualViewport) {
  const vv = window.visualViewport;
  const root = document.documentElement.style;
  const fit = () => { root.setProperty("--vh", vv.height + "px"); root.setProperty("--vt", vv.offsetTop + "px"); };
  vv.addEventListener("resize", fit); vv.addEventListener("scroll", fit); fit();
}

// ---------- Phím tắt ----------
let keysOpen = false;
const KEYROW = [
  ["Esc", [], "Escape"], ["Tab", [], "Tab"], ["Ctrl", "ctrl"], ["Alt", "alt"], ["Shift", "shift"], ["Super", "super"],
  ["←", [], "Left"], ["↑", [], "Up"], ["↓", [], "Down"], ["→", [], "Right"], ["Enter", [], "Enter"], ["⌫", [], "Backspace"],
  ["Sao chép", ["ctrl"], "c"], ["Dán", ["ctrl"], "v"], ["Hoàn tác", ["ctrl"], "z"], ["Chọn hết", ["ctrl"], "a"],
  ["Đổi cửa sổ", ["alt"], "Tab"], ["Đóng cửa sổ", ["alt"], "F4"], ["Home", [], "Home"], ["End", [], "End"],
  ["PgUp", [], "PageUp"], ["PgDn", [], "PageDown"], ["Del", [], "Delete"], ["F5", [], "F5"], ["F11", [], "F11"], ["F12", [], "F12"],
];
// Giữ phím mũi tên hoặc phím xoá thì lặp lại, như bàn phím thật.
const REPEAT = new Set(["Left", "Up", "Down", "Right", "Backspace", "Delete", "PageUp", "PageDown"]);
let repeatTimer, repeated = false;
function stopRepeat() { clearTimeout(repeatTimer); }
function showMods() {
  for (const b of $("keys").querySelectorAll("[data-mod]")) {
    b.setAttribute("aria-pressed", held.has(b.dataset.mod));
    b.toggleAttribute("data-lock", locked.has(b.dataset.mod));
  }
}
function takeMods() {
  const mods = [...held];
  for (const m of mods) if (!locked.has(m)) held.delete(m);
  showMods(); return mods;
}
for (const [label, mods, key] of KEYROW) {
  const b = document.createElement("button"); b.textContent = label;
  if (!key) {
    b.dataset.mod = mods; b.setAttribute("aria-pressed", "false");
    b.addEventListener("click", () => {
      // Một lần: giữ cho thao tác kế tiếp. Hai lần: giữ luôn (riêng Super: mở bảng Activities). Ba lần: thả.
      if (!held.has(mods)) held.add(mods);
      else if (mods === "super") { held.delete(mods); send(["k", [], "super"]); }
      else if (!locked.has(mods)) locked.add(mods);
      else { locked.delete(mods); held.delete(mods); }
      showMods();
    });
  } else {
    const press = () => send(["k", [...new Set([...takeMods(), ...mods])], key]);
    b.addEventListener("click", () => { if (!repeated) press(); });
    if (REPEAT.has(key)) b.addEventListener("pointerdown", () => { stopRepeat(); repeated = false; repeatTimer = setTimeout(function again() {
      if (gate || document.hidden || !b.offsetParent) return; repeated = true; press(); repeatTimer = setTimeout(again, 70); }, 420); });
    else b.addEventListener("pointerdown", () => { repeated = false; });
  }
  $("keys").append(b);
}
for (const e of ["pointerup", "pointercancel", "blur"]) window.addEventListener(e, stopRepeat);
document.addEventListener("visibilitychange", stopRepeat);
/** Phần dưới hình: bàn di, bảng phím tắt, hoặc hàng phím phụ khi đang gõ (bàn phím iPhone không có Esc, Tab, Ctrl...). */
function panels() {
  const type = typing(), up = tall.matches;
  $("keys").hidden = !!gate || !(keysOpen || type); $("keys").classList.toggle("all", up && !type);
  $("pad").hidden = !!gate || !up || !padTall || type || keysOpen || !$("ask").hidden;
  $("b-keys").setAttribute("aria-pressed", keysOpen && !(up && type));
  $("b-mode").setAttribute("aria-pressed", up ? !$("pad").hidden : padWide);
  if (view.w) place();
}
$("b-keys").addEventListener("click", () => {
  if (tall.matches && typing()) { closeKeyboard(); keysOpen = true; } else keysOpen = !keysOpen;
  panels();
});
$("b-mode").addEventListener("click", () => {
  if (!tall.matches) {
    padWide = !padWide; store.set("bandi", +padWide);
    toast(padWide ? "Kéo một ngón trên hình để di chuyển con trỏ" : "Chạm đâu bấm ở đó");
  } else {
    padTall = $("pad").hidden; store.set("bandi-doc", +padTall); keysOpen = false; closeKeyboard();
  }
  panels();
});
tall.addEventListener("change", panels);

// ---------- Các nút khác ----------
$("b-mon").addEventListener("click", () => {
  const i = monitors.findIndex((m) => m.id === monitor);
  switchTo(monitors[(i + 1) % monitors.length].id);
});
$("b-more").addEventListener("click", () => { for (const calm of calms) calm(); openSheet("menu"); });
$("m-close").addEventListener("click", closeSheets);
/** Việc chạm nhầm thì phiền (phải nhập lại mật khẩu): chạm lần đầu để hỏi, lần hai mới làm. */
const calms = [];
function twice(id, sure, act) {
  const b = $(id), t = b.querySelector("b"); let timer, was = null, at = 0;
  const calm = () => { clearTimeout(timer); if (was !== null) t.textContent = was; was = null; b.classList.remove("sure"); };
  calms.push(calm);
  b.addEventListener("click", (e) => {
    if (was === null) { was = t.textContent; t.textContent = sure; at = e.timeStamp; b.classList.add("sure"); timer = setTimeout(calm, 4000); }
    else if (e.timeStamp - at > 400) { calm(); act(); }      // chạm đúp quá nhanh không tính là đồng ý
  });
}
for (const r of document.querySelectorAll("[name=q]")) {
  r.checked = r.value === quality;
  r.addEventListener("change", () => { quality = r.value; store.set("net", quality); startFrames(); });
}
$("m-help").addEventListener("click", () => openSheet("help"));
$("help-close").addEventListener("click", closeSheets);
$("m-hide").addEventListener("click", async () => {
  closeSheets(); stopFrames(); toast(hiding ? "Đang mở lại…" : "Đang khoá…", true);
  let why = ""; try { await api(hiding ? "show" : "hide", {}); } catch (err) { why = say(err); }
  toast(""); await connect(); if (why && !gate) toast(why);
});
twice("m-lock", "Chạm lần nữa để khoá máy", async () => {
  closeSheets(); try { await api("lock", {}); } catch (err) { toast(say(err)); }
});
twice("m-out", "Chạm lần nữa để đăng xuất", async () => {
  stopFrames(); try { await api("logout", {}); showGate("login"); } catch (err) { handle(err); }
});

$("m-move").addEventListener("click", async () => {
  // Cửa sổ ở màn đang xem; GNOME chuyển nó sang trái hoặc phải, rồi vùng nhìn đi theo.
  closeSheets();
  const i = monitors.findIndex((m) => m.id === monitor), last = i === monitors.length - 1;
  send(["k", ["super", "shift"], last ? "Left" : "Right"]);
  await sleep(150); switchTo(monitors[last ? i - 1 : i + 1].id);
});

// ---------- Chữ qua lại ----------
/** Chép chữ vào iPhone. from: ô đang chứa đúng chữ đó, nếu có. */
async function copyOut(text, from) {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* Safari không cho thì thử cách cũ */ }
  const t = from || document.createElement("textarea"); if (!from) { t.value = text; t.readOnly = true; t.style.cssText = "position:fixed;opacity:0"; document.body.append(t); }
  t.focus(); t.select(); const ok = document.execCommand("copy"); if (!from) t.remove(); return ok;
}
function note(id, text) { $(id).textContent = text; $(id).hidden = !text; }
$("m-text").addEventListener("click", () => { note("t-note", ""); openSheet("text"); });
$("t-close").addEventListener("click", closeSheets);
$("t-send").addEventListener("click", async () => {
  const text = $("t-box").value; if (!text) return note("t-note", "Chưa có chữ nào để dán.");
  try { await api("input", { events: [["p", text]] }); closeSheets(); toast("Đã dán sang Ubuntu"); }
  catch (err) { note("t-note", say(err)); }
});
$("t-get").addEventListener("click", async () => {
  try {
    const { text } = await api("copied"); if (text) $("t-box").value = text;
    note("t-note", text ? "Đã lấy chữ từ Ubuntu." : "Trên Ubuntu chưa có chữ nào được sao chép.");
  } catch (err) { note("t-note", say(err)); }
});
$("t-copy").addEventListener("click", async () => {
  const box = $("t-box"); if (!box.value) return note("t-note", "Chưa có chữ nào để sao chép.");
  note("t-note", await copyOut(box.value, box) ? "Đã sao chép vào iPhone." : "Safari không cho sao chép. Hãy giữ tay vào chữ rồi chọn Sao chép.");
});

// ---------- Ra lệnh bằng lời ----------
const Rec = window.SpeechRecognition || window.webkitSpeechRecognition;
const USE_KEYBOARD = "Bấm biểu tượng micro trên bàn phím iPhone để nói, hoặc gõ yêu cầu.";
voice.start = () => {
  if (!Rec) { vNote(USE_KEYBOARD); $("v-text").focus(); return; }
  voice.hush(); const r = voice.rec = new Rec(); let quiet, heard = "", failed = "";
  r.lang = "vi-VN"; r.interimResults = true; r.continuous = false;
  // Im lặng một lúc sau khi nói thì coi như nói xong; Safari không phải lúc nào cũng tự dừng.
  const wait = (ms) => { clearTimeout(quiet); quiet = setTimeout(() => r.stop(), ms); };
  r.onresult = (e) => {
    heard = [...e.results].map((x) => x[0].transcript).join(" ").trim(); $("v-text").value = heard; wait(1000);
  };
  r.onerror = (e) => { failed = e.error; };
  r.onend = () => {
    clearTimeout(quiet); if (voice.rec !== r) return;     // đã đóng tấm hoặc bấm nói lại
    voice.rec = null; $("v-mic").setAttribute("aria-pressed", "false"); if (sound.on) sound.run();
    if (heard) return vSend();
    if (["not-allowed", "service-not-allowed", "language-not-supported"].includes(failed)) vNote("Safari chưa cho dùng micro. " + USE_KEYBOARD);
    else if (failed === "network") vNote("Không nhận được giọng nói vì mạng. " + USE_KEYBOARD);
    else vNote("Chưa nghe thấy gì. Bấm micro để nói lại.");
  };
  sound.turn++;      // tạm ngừng tiếng Ubuntu để micro không nghe nhầm
  try { r.start(); } catch { voice.rec = null; return vNote(USE_KEYBOARD); }
  $("v-text").value = ""; vReset(); $("v-mic").setAttribute("aria-pressed", "true"); vNote("Đang nghe…"); wait(8000);
};
function vNote(text) { note("v-note", text); }
function vReset() { $("v-plan").hidden = $("v-out").hidden = $("v-yesno").hidden = $("v-stop").hidden = true; $("v-send").hidden = false; vNote(""); vBusy(false); }
function vBusy(on) { $("v-go").disabled = $("v-type").disabled = $("v-mic").disabled = on; }
let vTurn = 0, vJob = null;
async function vSend() {
  const text = $("v-text").value.trim(); if (!text) return vNote("Nói hoặc gõ yêu cầu trước đã.");
  const me = ++vTurn; $("v-text").blur(); vReset(); vBusy(true); vNote("Đang tìm cách làm…");
  try {
    const got = await api("command", { text }); if (me !== vTurn) return;
    vBusy(false);
    if (got.kind === "done") { $("v-text").value = ""; closeSheets(); toast(got.say); if (got.refresh) { stopFrames(); connect(); } return; }
    vNote(""); $("v-say").textContent = got.say; $("v-cmd").textContent = got.command || "";
    $("v-more").hidden = !got.command; $("v-more").open = !!got.danger; $("v-plan").hidden = false;
    $("v-plan").classList.toggle("danger", !!got.danger);
    if (got.kind === "confirm") { vJob = got.id; $("v-send").hidden = true; $("v-yesno").hidden = false; }
  } catch (err) { if (me === vTurn) { vBusy(false); vNote(say(err)); } }
}
async function vRun() {
  const me = ++vTurn, id = vJob; $("v-yesno").hidden = true; $("v-stop").hidden = false; vNote("Đang chạy…");
  try {
    await api("run", { id }); let have = 0;
    for (;;) {
      const r = await api(`job?id=${encodeURIComponent(id)}&have=${have}`); have = r.size; if (me !== vTurn) return;
      $("v-out").textContent = r.output; $("v-out").hidden = !r.output;
      if (!r.done) continue;
      $("v-stop").hidden = true; $("v-send").hidden = false;
      return vNote(r.stopped || (r.ok ? "Đã xong." : "Lệnh chạy bị lỗi."));
    }
  } catch (err) { if (me === vTurn) { $("v-stop").hidden = true; $("v-send").hidden = false; vNote(say(err)); } }
}
$("b-voice").addEventListener("click", () => { openSheet("voice"); vTurn++; vReset(); $("v-text").value = ""; voice.start(); });
$("v-mic").addEventListener("click", () => { if (voice.rec) voice.rec.stop(); else { vTurn++; voice.start(); } });
$("v-text").addEventListener("focus", () => { if (voice.rec) { voice.hush(); vNote(""); } });
$("v-form").addEventListener("submit", (e) => { e.preventDefault(); voice.hush(); vSend(); });
$("v-close").addEventListener("click", closeSheets);
$("v-yes").addEventListener("click", vRun);
$("v-no").addEventListener("click", () => { vTurn++; vReset(); vNote("Đã bỏ, chưa chạy gì."); });
$("v-stop").addEventListener("click", () => api("cancel", { id: vJob }).catch((err) => vNote(say(err))));
$("v-type").addEventListener("click", () => {
  const text = $("v-text").value.trim(); if (!text) return vNote("Nói hoặc gõ chữ trước đã.");
  voice.hush(); send(["t", text]); $("v-text").value = ""; closeSheets(); toast("Đã gõ vào Ubuntu");
});

// ---------- Chat Claude Code ----------
const STATE = { run: "Đang chạy", wait: "Chờ bạn trả lời", done: "Đã xong", cut: "Dừng giữa chừng", new: "Vừa xong" };
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
const pill = (state) => el("span", "st " + state, STATE[state]);
function ago(now, at) {
  const s = Math.max(0, now - at), n = (v, u) => `${Math.round(v)} ${u}`;
  return s < 60 ? "vài giây trước" : s < 3600 ? n(s / 60, "phút trước") : s < 86400 ? n(s / 3600, "giờ trước") : n(s / 86400, "ngày trước");
}
const lasted = (s) => (s < 60 ? `${Math.max(1, s)} giây` : s < 3600 ? `${Math.floor(s / 60)} phút` : `${Math.floor(s / 3600)} giờ ${Math.floor((s % 3600) / 60)} phút`);
Object.assign(chat, {
  rows: [], mark: "", id: null, drafts: new Map(), was: null, unseen: new Set(),
  /** Nhận danh sách mới: báo chat vừa xong hoặc đang chờ, kể cả khi đang xem màn hình. */
  news(got) {
    this.rows = got.chats; this.mark = got.mark; this.now = got.now;
    const before = this.was; this.was = new Map(got.chats.map((c) => [c.id, c.state]));
    for (const c of got.chats) {
      const old = before?.get(c.id);
      if (c.state === "run" || c.id === this.watching()) this.unseen.delete(c.id);
      else if (c.open && old && old !== c.state && (old === "run" || c.state === "wait")) {
        this.unseen.add(c.id); toast(c.state === "wait" ? `${c.name}: đang chờ bạn trả lời` : `${c.name}: đã xong`);
      }
    }
    const n = got.chats.filter((c) => c.state === "wait" || this.unseen.has(c.id)).length;
    $("b-chat-n").textContent = n; $("b-chat-n").hidden = !n;
    $("b-chat").setAttribute("aria-label", n ? `Claude, ${n} chat cần xem` : "Claude");
  },
  watching() { return $("chat").hidden ? null : this.id; },
  drawList() {
    const part = (title, rows) => (rows.length ? [el("h3", "", title), ...rows.map((c) => this.row(c))] : []);
    const top = $("c-list").scrollTop, q = plain($("c-find").value.trim()), rows = q ? this.rows.filter((c) => plain(`${c.name} ${c.folder} ${c.say}`).includes(q)) : this.rows;
    $("c-find").hidden = this.rows.length < 6 && !q;
    $("c-list").replaceChildren(...part("Đang mở", rows.filter((c) => c.open)), ...part("Đã đóng gần đây", rows.filter((c) => !c.open)));
    $("c-list").scrollTop = top;
    if (this.mark && !rows.length) {
      const d = el("div", "empty"); d.append(icon("chat"), el("b", "", q ? "Không có chat nào khớp" : "Chưa có chat nào"),
        el("p", "", q ? "Thử tìm bằng tên chat hoặc tên thư mục." : "Bấm Chat mới để giao việc cho Claude. Chat mở trong VS Code cũng hiện ở đây.")); $("c-list").append(d);
    }
    if (!this.rows.length || q) return note("c-note", "");
    const run = this.rows.filter((c) => c.state === "run").length, wait = this.rows.filter((c) => c.state === "wait").length;
    note("c-note", [run ? `${run} chat đang chạy` : "Không có chat nào đang chạy", wait ? `${wait} chat chờ bạn trả lời` : ""].filter(Boolean).join(", "));
  },
  row(c) {
    const b = el("button"), said = c.state === "run" && c.doing ? c.doing : c.say, foot = el("span", "foot"), state = c.open && this.unseen.has(c.id) && c.state === "done" ? "new" : c.state;
    b.append(el("b", "", c.name)); if (said) b.append(el("span", "say", said));
    if (state !== "done") foot.append(pill(state));      // xong rồi là chuyện thường, chỉ gắn nhãn cho chat cần để ý
    foot.append(el("small", "", `${c.folder}, ${c.state === "run" ? "chạy được " + lasted(this.now - c.since) : ago(this.now, c.at)}`)); b.append(foot);
    b.addEventListener("click", () => this.open(c.id)); return b;
  },
  /** Đang mở danh sách thì máy báo ngay khi có thay đổi. */
  async list() {
    openSheet("chats"); $("c-find").value = ""; this.drawList(); if (!this.mark) note("c-note", "Đang tìm các chat…");
    const ctl = this.ctl = new AbortController(); let mark = "";
    while (this.ctl === ctl) {
      const got = await this.ask(ctl, `chats?wait=1&mark=${mark}`, "c-note"); if (!got) continue;
      mark = got.mark; this.news(got); this.drawList();
    }
  },
  async ask(ctl, path, where) {
    try {
      const res = await fetch("/api/" + path, { signal: ctl.signal }), body = await res.json().catch(() => ({}));
      if (this.ctl !== ctl) return null;
      if (res.ok) return body;
      if (res.status === 401) { showGate("login"); return null; }
      note(where, body.error || "Máy Ubuntu trả lời lỗi.");
      if (res.status === 409 && solo) { claudeOk = false; connect(); }    // công cụ vừa khởi động lại nên phải nhập lại mật khẩu
    } catch { if (this.ctl !== ctl) return null; note(where, "Đang nối lại…"); }
    await sleep(1500); return null;
  },
  /** Mở một chat; không có id là chat mới. */
  async open(id) {
    openSheet("chat"); this.id = id; this.unseen.delete(id);
    const row = this.rows.find((c) => c.id === id), box = $("c-log"), live = el("div"); live.id = "c-live"; box.replaceChildren(live);
    this.last = {}; this.asked = null; $("c-ask").hidden = true; $("c-ask").replaceChildren(); if (this.kept !== id) { this.pics = []; this.docs = []; } this.kept = id; this.showPics();
    $("h-chat").textContent = id ? row?.name || "" : "Chat mới"; $("c-state").textContent = id ? "Đang đọc…" : ""; $("c-where").hidden = !!id;
    $("c-text").value = this.drafts.get(id) || ""; grow(); this.head({ state: row?.state || "done", where: row?.phone ? "phone" : "" }, true);
    const ctl = this.ctl = new AbortController(); this.loadOptions(ctl);
    if (!id) return;
    let have = 0, mark = "", steps = null;
    while (this.ctl === ctl) {
      const got = await this.ask(ctl, `chat?id=${id}&have=${have}&mark=${encodeURIComponent(mark)}`, "c-state"); if (!got) continue;
      const fresh = !have, low = fresh || this.stick || box.scrollHeight - box.scrollTop - box.clientHeight < 80;
      if (got.size - got.items.length !== have) { box.replaceChildren(live); steps = null; }
      if (box.childElementCount === 1 && got.cut) live.before(el("p", "note", "Phần cũ hơn chỉ xem được trên máy"));
      for (const i of got.items) {
        if (i.k !== "do") { steps = null; live.before(bubble(i)); continue; }
        if (!steps) live.before(steps = stepBox()); steps.add(id, i);
      }
      have = got.size; mark = got.mark; this.stick = false; this.head(got); this.drawLive(live, got); this.drawAuto(live, got.auto);
      if (low) box.scrollTop = box.scrollHeight; else if (have && got.items.length && !fresh) $("c-down").lastElementChild.hidden = false;
      this.jump();
    }
  },
  /** Nút về cuối chỉ hiện khi đã kéo lên xa. */
  jump() { const b = $("c-log"), far = b.scrollHeight - b.scrollTop - b.clientHeight > 160; $("c-down").hidden = !far; if (!far) $("c-down").lastElementChild.hidden = true; },
  /** Phần đang diễn ra: chữ Claude đang viết, tin vừa gửi, thông báo. */
  drawLive(live, c) {
    const l = c.live, out = [];
    if (l) {
      for (const t of l.texts) out.push(bubble({ k: "ai", t }));
      for (const t of l.mine) { const m = bubble({ k: "me", t }); m.classList.add("soon"); out.push(m); }
      if (l.notice) out.push(bubble({ k: "ai", t: l.notice }));
      if (l.tasks.length) out.push(el("p", "note", `Đang chạy nền: ${l.tasks.join("; ")}`));
    }
    if (c.state === "run") { const d = el("div", "dots"); d.setAttribute("aria-hidden", "true"); d.append(el("i"), el("i"), el("i")); out.push(d); }
    live.replaceChildren(...out); this.drawAsk(l?.asks[0], l?.asks.length || 0);
  },
  /** Lượt bị gián đoạn: nói rõ khi nào máy tự chạy tiếp. */
  drawAuto(live, a) {
    if (!a?.why) return; const d = new Date(a.at * 1000), today = d.toDateString() === new Date().toDateString();
    const at = d.toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit" }) + (today ? "" : ` ngày ${d.getDate()}/${d.getMonth() + 1}`);
    const why = { limit: "hết lượt dùng", net: "mất kết nối tới Claude", died: "Claude thoát giữa chừng", off: "máy hoặc công cụ bị tắt" }[a.why];
    live.append(el("p", "note", why ? `Bị gián đoạn vì ${why}. Máy sẽ tự chạy tiếp lúc ${at}.` : "Đã thử tự chạy tiếp nhiều lần nhưng không được. Hãy nhắn lại để làm tiếp."));
  },
  /** Claude hỏi quyền, hỏi ý kiến hoặc xin duyệt kế hoạch. Chỉ vẽ lại khi sang câu khác để không mất lựa chọn đang bấm. */
  drawAsk(a, count) {
    if (this.confirming) return; const box = $("c-ask");
    $("c-log").classList.toggle("answering", a?.kind === "ask");
    if ((a?.id || null) === this.asked) return; this.asked = a?.id || null; box.hidden = !a; box.replaceChildren(); if (!a) return;
    $("c-text").placeholder = a.kind === "ask" ? "Hoặc tự trả lời" : "Hoặc dặn thêm";
    const btn = (text, cls, act) => { const b = el("button", cls, text); b.type = "button"; b.addEventListener("click", () => act(b)); return b; };
    const reply = (doIt, answers) => this.reply(a, doIt, "", answers);
    if (a.kind === "ask") {
      const picked = new Map(a.questions.map((q) => [q.question, []])), many = a.questions.length > 1 || a.questions.some((q) => q.multiSelect);
      const all = () => a.questions.every((q) => picked.get(q.question).length), done = btn("Trả lời", "primary", () => finish()); done.disabled = true;
      const finish = () => reply("allow", Object.fromEntries([...picked].map(([q, v]) => [q, v.join(", ")])));
      for (const q of a.questions) {
        box.append(el("b", "", q.question));
        for (const o of q.options) {
          const b = btn("", "pick", () => {
            const v = picked.get(q.question), on = v.includes(o.label);
            picked.set(q.question, q.multiSelect ? (on ? v.filter((x) => x !== o.label) : [...v, o.label]) : [o.label]);
            if (!many) return finish();
            for (const x of box.querySelectorAll(".pick")) if (x.q === q.question) x.setAttribute("aria-pressed", picked.get(q.question).includes(x.label));
            done.disabled = !all();
          });
          b.q = q.question; b.label = o.label; if (many) b.setAttribute("aria-pressed", "false");
          b.append(el("span", "", o.label)); if (o.description) b.append(el("small", "", o.description)); box.append(b);
        }
      }
      if (many) box.append(done);
      box.append(btn("Bỏ qua câu hỏi", "", () => reply("deny")));
    } else {
      box.append(el("b", "", a.kind === "plan" ? a.name : `Cho Claude làm việc này? ${a.name}`));
      if (a.kind === "plan") { const d = el("div", "plan"); d.append(...rich(a.detail)); box.append(d); } else if (a.detail) box.append(code(a.detail));
      if (count > 1) box.append(el("small", "", `Còn ${count - 1} việc nữa đang chờ`));
      const two = el("div", "two"); two.append(btn(a.kind === "plan" ? "Chưa duyệt" : "Từ chối", "", () => reply("deny")),
        btn(a.kind === "plan" ? "Duyệt, hỏi khi sửa" : "Cho phép", "primary", () => reply("allow"))); box.append(two);
      if (a.always) box.append(btn(a.always, "", () => reply("always")));
    }
    box.scrollTop = 0;
  },
  async reply(a, act, text, answers) {
    for (const b of $("c-ask").querySelectorAll("button")) b.disabled = true;
    try { await api("chat_answer", { id: this.id, ask: a.id, do: act, text, answers }); return true; }
    catch (err) { if (!gate) toast(say(err)); this.asked = null; return false; }
  },
  head(c, quiet) {
    this.last = c;
    if (!quiet) {
      $("h-chat").textContent = c.name;
      $("c-state").replaceChildren(pill(c.state), c.state === "run" ? `${c.doing || "Đang suy nghĩ"}, ${lasted(Math.max(0, c.now - c.since))}`
        : c.state === "wait" && c.where !== "phone" ? `Chat này đang mở trong VS Code${solo ? ". Mở khoá máy để trả lời" : ""}` : c.folder);
    }
    this.name = $("h-chat").textContent; const far = c.state === "wait" && c.where !== "phone";
    $("c-send").hidden = $("c-set").hidden = far; $("c-far").hidden = !far || solo;
    $("c-show").hidden = far || solo || !this.id || c.where === "other";
    // Tab ở VS Code đứng yên trong lúc điện thoại giữ chat: phải nói ra, kẻo tưởng tin nhắn không tới.
    $("c-held").hidden = c.where !== "phone";
    $("c-held").textContent = c.shared ? "Dùng chung với VS Code, tin hiện ở cả hai nơi." : solo ? "Đang ở điện thoại. Mở khoá máy mới đưa về VS Code được."
      : c.state === "wait" ? "Bấm VS Code thì chat về máy, việc này bị từ chối."
      : "VS Code chưa hiện tin mới. " + (c.state === "run" ? "Xong mới đưa về được." : "Bấm VS Code để đưa về.");
    if (c.state !== "wait") $("c-text").placeholder = c.state === "run" ? "Nhắn thêm" : "Nhắn Claude";
    this.drawGo(); if (!quiet) this.drawPicks();
    if (c.where === "phone" && c.live?.ready && !this.options.commands.length && !this.loading) { this.loading = true; this.loadOptions(this.ctl).finally(() => { this.loading = false; }); }
  },
  /** Ô nhắn trống mà Claude đang chạy thì nút Gửi thành nút Dừng, như trong Claude Code. */
  drawGo() {
    const stop = this.last.state === "run" && !$("c-text").value.trim() && !this.pics.length && !this.docs.length;
    $("c-go").textContent = stop ? "Dừng" : "Gửi"; $("c-go").classList.toggle("stop", stop); return stop;
  },
  // --- Model, effort, quyền ---
  options: { modes: [], models: [], commands: [], efforts: [] }, picks: new Map(),
  async loadOptions(ctl) {
    try {
      const o = await api("chat_options?id=" + (this.id || "")); if (this.ctl !== ctl) return; this.options = { ...o, efforts: o.efforts || [] };     // công cụ chưa khởi động lại thì chưa có efforts
      $("c-folder").replaceChildren(...o.folders.map((f) => new Option(f.name, f.path)));
      const kept = store.get("chat-folder", ""); if (o.folders.some((f) => f.path === kept)) $("c-folder").value = kept;
      this.drawPicks();
    } catch (err) { if (!gate && this.ctl === ctl) toast(say(err)); }
  },
  /** Model trong danh sách ứng với tên Claude báo. Chưa có danh sách thật thì so theo dòng máy (opus, sonnet…). */
  modelOf(v, real) {
    const all = this.options.models.filter((m) => !real || m.value !== "default");
    return v ? all.find((m) => m.value === v || (m.full && m.full === v)) || all.find((m) => !m.full && v.split("-").includes(m.value)) : undefined;
  },
  /** Tên model để đọc: "claude-opus-5-6" thành "Opus 5.6". */
  modelName(v) {
    const m = this.modelOf(v, true); if (m && (m.full || m.value === v)) return m.name;
    const w = String(v || "").replace(/^claude-/, "").replace(/-\d{8}$/, "").split("-"); return w[0] ? w[0][0].toUpperCase() + w[0].slice(1) + (w[1] ? " " + w.slice(1).join(".") : "") : "";
  },
  /** Đang chọn gì. Thứ chưa ai chọn thì lấy theo lượt gần nhất. */
  chosen() {
    const p = this.picks.get(this.id) || {}, o = this.options, c = this.last, k = c.picked || {}, ran = c.ran || {};
    const model = p.model || k.model || this.modelOf(c.model)?.value || c.model || "default";
    return { model, effort: p.effort || k.effort || (k.effort === null && ran.effort) || "default", auto: p.auto ?? !!c.auto?.on,
      mode: p.mode || (o.modes.some((m) => m.value === c.mode && !m.off) ? c.mode : "default") };
  },
  drawPicks() {
    const o = this.options, c = this.last, now = this.chosen(), ran = c.ran || {}, held = c.where === "phone";
    const nameOf = (list, v) => list.find((x) => x.value === v)?.name || "", effort = nameOf(o.efforts, now.effort), first = o.models.find((m) => m.value === "default");
    const model = now.model === "default" ? this.modelName(first?.full) || "Model mặc định" : this.modelName(this.modelOf(c.model)?.value === now.model ? c.model : now.model);
    const how = [effort && `effort ${effort.toLowerCase()}`, nameOf(o.modes, now.mode).toLowerCase()].filter(Boolean).join(", ");
    $("c-now").textContent = model; $("c-how").textContent = how && how[0].toUpperCase() + how.slice(1);
    $("n-plan").setAttribute("aria-checked", now.mode === "plan");
    const key = JSON.stringify([o.models, o.efforts, o.modes, now, ran, c.where, c.shared, c.folder, this.id, this.setting]); if ($("o-set").key === key) return; $("o-set").key = key;
    note("s-when", held ? "Đổi ở đây có tác dụng ngay." : !this.id ? "Dùng cho chat mới này." : c.where ? "Chat đang ở VS Code. Lựa chọn có tác dụng khi bạn chuyển chat sang điện thoại." : "Có tác dụng từ tin nhắn kế tiếp.");
    note("s-ran", ran.model ? `Lượt gần nhất chạy bằng ${this.modelName(ran.model)}${ran.effort ? `, effort ${nameOf(o.efforts, ran.effort).toLowerCase()}` : ""}.` : "");
    const card = (kind, x, name, small, wide) => {
      const b = el("button", wide ? "wide" : ""); b.type = "button"; b.setAttribute("role", "radio"); b.setAttribute("aria-checked", now[kind] === x.value); b.disabled = !!x.off || this.setting;
      b.append(el("b", "", name)); if (small) b.append(el("small", "", small)); b.addEventListener("click", () => this.pick(kind, x.value, name)); return b;
    };
    const models = [...o.models]; if (!models.some((m) => m.value === now.model)) models.push({ value: now.model, name: this.modelName(now.model) });
    const main = models.filter((m) => !m.old || m.value === now.model), old = models.filter((m) => !main.includes(m));
    const modelCard = (m) => (m.value === "default" ? card("model", m, "Mặc định của máy", this.modelName(m.full), true) : card("model", m, m.name));
    $("s-model").replaceChildren(...main.map(modelCard)); $("s-model-old").replaceChildren(...old.map(modelCard)); $("s-old").hidden = !old.length;
    const levels = models.find((m) => m.value === now.model)?.levels;
    $("s-effort").replaceChildren(card("effort", { value: "default" }, "Mặc định"), ...o.efforts.map((e) => card("effort", { ...e, off: levels && !levels.includes(e.value) }, e.name, e.value)));
    $("s-mode").replaceChildren(...o.modes.map((m) => {
      const b = el("button", "item"), s = el("span"); b.type = "button"; b.setAttribute("role", "radio"); b.setAttribute("aria-checked", now.mode === m.value); b.disabled = m.off || this.setting;
      s.append(el("b", "", m.name), el("small", "", m.say)); if (m.off) s.append(el("small", "", "Đang tắt. Muốn dùng thì bật “Allow Dangerously Skip Permissions” trong cài đặt Claude Code của VS Code."));
      b.append(el("i", "radio"), s); b.addEventListener("click", () => this.pick("mode", m.value, m.name)); return b;
    }));
    $("s-auto").setAttribute("aria-checked", now.auto); $("s-auto").disabled = !!this.setting;
    note("s-where", this.id ? `Chạy trong thư mục ${c.folder || ""}.${c.shared ? " Chat dùng chung với VS Code nên làm tiếp ở máy được ngay." : held ? " Muốn làm tiếp ở máy thì bấm VS Code ở đầu chat." : ""}` : "");
  },
  setting: false,
  async pick(kind, value, name) {
    const id = this.id, live = id && (this.last.where === "phone" || kind === "auto");
    if (!live) { this.picks.set(id, { ...this.picks.get(id), [kind]: value }); return this.drawPicks(); }
    this.setting = true; this.drawPicks();
    try {
      const got = await api("chat_set", { id, [kind]: value }); if (this.id !== id) return;
      Object.assign(this.last, { picked: got.picked, auto: got.auto }, got.mode && { mode: got.mode }, got.model && { model: got.model });
      if (this.chosen()[kind] !== value) toast(`Claude không nhận ${name}`);
    } catch (err) { if (!gate) toast(say(err)); } finally { this.setting = false; if (this.id === id) this.drawPicks(); }
  },
  /** Bật thì sang chế độ lập kế hoạch, tắt thì về đúng chế độ trước đó. */
  planFirst() {
    const now = this.chosen().mode, modes = this.options.modes, to = now === "plan" ? this.before || "default" : "plan"; if (now !== "plan") this.before = now;
    const m = modes.find((x) => x.value === to && !x.off) || modes[0]; if (m) this.pick("mode", m.value, m.name);
  },
  // --- Tìm tệp dự án, skill, lệnh ---
  finding: null, findTurn: 0,
  find(what) {
    this.finding = what; $("h-find").textContent = { proj: "Tệp trong dự án", skill: "Skill", cmd: "Lệnh" }[what]; $("k-q").value = ""; $("k-list").replaceChildren(); note("k-note", "");
    openOver("o-find"); this.drawFind();
  },
  async drawFind() {
    const q = $("k-q").value.trim(), what = this.finding, turn = ++this.findTurn; let rows;
    if (what === "proj") {
      if (q) await sleep(200); if (turn !== this.findTurn) return;     // đợi gõ xong chữ rồi mới tìm
      try {
        const { files } = await api(`chat_find?id=${this.id || ""}&folder=${encodeURIComponent($("c-folder").value)}&q=${encodeURIComponent(q)}`); if (turn !== this.findTurn) return;
        rows = files.map((f) => [f.path.split("/").pop(), f.path.includes("/") ? f.path : "", f.put]);
      } catch (err) { if (!gate && turn === this.findTurn) note("k-note", say(err)); return; }
    } else {
      const low = q.toLowerCase(), all = this.options.commands.filter((c) => !!c.own === (what === "cmd"));
      const score = (c) => { const n = c.name.toLowerCase(); return n.startsWith(low) || n.includes(":" + low) ? 0 : n.includes(low) ? 1 : c.say.toLowerCase().includes(low) ? 2 : 3; };
      rows = all.map((c) => [score(c), c]).filter(([s]) => s < 3).sort((a, b) => a[0] - b[0]).map(([, c]) => ["/" + c.name, c.say, "/" + c.name]);
    }
    note("k-note", rows.length ? "" : q ? "Không có mục nào khớp." : what === "proj" ? "Thư mục này chưa có tệp nào." : "Chưa có danh sách. Nhắn Claude một tin trước, rồi mở lại.");
    $("k-list").replaceChildren(...rows.map(([name, small, put]) => {
      const b = el("button"); b.type = "button"; b.append(el("b", "", name)); if (small) b.append(el("small", "", small));
      b.addEventListener("click", () => this.insert(put, what !== "proj")); return b;
    })); $("k-list").scrollTop = 0;
  },
  /** Lệnh và skill phải đứng đầu tin, tệp thì nối vào cuối. */
  insert(put, front) {
    const t = $("c-text"), old = front ? t.value.replace(/^\/\S*\s*/, "") : t.value;
    t.value = front ? `${put} ${old}` : `${old}${old && !/\s$/.test(old) ? " " : ""}${put} `; closeOvers(); wrote(); $("c-cmds").hidden = true; t.focus(); t.setSelectionRange(t.value.length, t.value.length);
  },
  drawCommands() {
    const m = $("c-text").value.match(/^\/(\S*)$/), box = $("c-cmds"); box.hidden = true; if (!m) return;
    const q = m[1].toLowerCase(), all = this.options.commands;
    const hit = [...all.filter((c) => c.name.toLowerCase().startsWith(q)), ...all.filter((c) => !c.name.toLowerCase().startsWith(q) && c.name.toLowerCase().includes(q))].slice(0, 30);
    box.replaceChildren(...hit.map((c) => {
      const b = el("button"); b.type = "button"; b.append(el("b", "", "/" + c.name), el("small", "", c.say));
      b.addEventListener("click", () => { $("c-text").value = `/${c.name} `; wrote(); $("c-text").focus(); }); return b;
    })); box.hidden = !hit.length; box.scrollTop = 0;
  },
  // --- Ảnh và tệp ---
  pics: [], docs: [],
  showDocs() {
    $("c-docs").hidden = !this.docs.length;
    $("c-docs").replaceChildren(...this.docs.map((d) => {
      const b = doc(d.file, "button"); b.type = "button"; b.setAttribute("aria-label", `Bỏ tệp ${d.file}`); b.append(d.name ? icon("x") : el("small", "", d.part + "%"));
      b.addEventListener("click", () => { d.gone = true; d.stop?.(); this.docs = this.docs.filter((x) => x !== d); this.showDocs(); }); return b;
    })); this.drawGo();
  },
  async addDocs(list) {
    if (list.length > 10 - this.docs.length) toast("Mỗi tin kèm tối đa 10 tệp");
    const mine = [...list].slice(0, 10 - this.docs.length).filter((f) => f.size <= 25 * 1048576 || toast(`${f.name} lớn hơn 25 MB nên không gửi được`)).map((f) => ({ file: f.name, f, part: 0 }));
    this.docs.push(...mine); this.showDocs();
    for (const d of mine) {
      if (d.gone) continue;
      try { const got = await upload(d.f, (n) => { d.part = n; this.showDocs(); }, "chat_file", d); d.name = got.name; }
      catch (err) { if (!d.gone) { this.docs = this.docs.filter((x) => x !== d); if (err.status === 401) showGate("login"); else if (!gate) toast(`Chưa gửi được ${d.file}. ${say(err)}`); } }
      this.showDocs();
    }
  },
  showPics() {
    $("c-pics").hidden = !this.pics.length;
    $("c-pics").replaceChildren(...this.pics.map((p, n) => {
      const b = el("button"), i = el("img"); b.type = "button"; b.setAttribute("aria-label", `Bỏ ảnh ${n + 1}`); i.src = "data:image/jpeg;base64," + p; i.alt = "";
      b.append(i); b.addEventListener("click", () => { this.pics.splice(n, 1); this.showPics(); }); return b;
    })); this.showDocs();
  },
  async addPics(list) {
    if (list.length > 4 - this.pics.length) toast("Mỗi tin kèm tối đa 4 ảnh");
    for (const f of [...list].slice(0, 4 - this.pics.length)) {
      const url = URL.createObjectURL(f);
      try {
        const i = new Image(); i.src = url; await i.decode();
        const k = Math.min(1, 1568 / Math.max(i.naturalWidth, i.naturalHeight)), c = document.createElement("canvas");
        c.width = Math.round(i.naturalWidth * k); c.height = Math.round(i.naturalHeight * k); c.getContext("2d").drawImage(i, 0, 0, c.width, c.height);
        this.pics.push(c.toDataURL("image/jpeg", 0.85).split(",")[1]);
      } catch { toast("Không đọc được ảnh này"); } finally { URL.revokeObjectURL(url); }
    }
    this.showPics();
  },
  // --- Gửi và dừng ---
  sending: false,
  async send(take) {
    const id = this.id, text = $("c-text").value.trim(), pictures = this.pics, docs = this.docs, more = pictures.length || docs.length, a = this.last.live?.asks[0];
    if (this.sending || (!text && !more)) return;
    if (docs.some((d) => !d.name)) return toast("Tệp đang được gửi lên máy. Chờ xong rồi bấm Gửi.");
    if (a && this.last.where === "phone" && more) return toast("Trả lời Claude trước, rồi mới gửi ảnh hoặc tệp được.");
    this.sending = true; $("c-go").disabled = true;
    const sent = () => { this.stick = true; this.drafts.delete(id); this.picks.delete(id); if (this.id === id) { $("c-text").value = ""; this.pics = []; this.docs = []; this.showPics(); wrote(); } };
    try {
      if (a && this.last.where === "phone" && text) {
        // Đang có câu hỏi: chữ gõ vào là câu trả lời khác, hoặc lời dặn làm khác đi.
        const answers = a.kind === "ask" ? Object.fromEntries(a.questions.map((q) => [q.question, text])) : null;
        if (await this.reply(a, answers ? "allow" : "deny", text, answers)) sent(); return;
      }
      const p = this.picks.get(id) || {}, how = { text, pictures, files: docs.map((d) => d.name), mode: this.chosen().mode, model: p.model || "", effort: p.effort || "" };
      if (!id) {
        const folder = $("c-folder").value; if (!folder) return toast("Hãy chọn thư mục trước"); store.set("chat-folder", folder);
        const got = await api("chat_new", { folder, ...how, auto: !!p.auto }); if (gate) return; sent();
        if (!$("chat").hidden && !this.id) this.open(got.id); return;
      }
      const { need } = await api("chat_say", { id, ...how, take: take === true });
      if (gate) return; if (!need) return sent();
      if (need === "take") return this.askTake();
      if (more) return toast("Claude đang chạy trong VS Code. Chờ xong mới gửi ảnh hoặc tệp được.");
      this.sending = false; this.bring("send");
    } catch (err) { if (!gate) toast(say(err)); } finally { this.sending = false; $("c-go").disabled = false; }
  },
  confirming: false,
  askTake() {
    const box = $("c-ask"), two = el("div", "two"), no = el("button", "", "Để sau"), yes = el("button", "primary", "Chuyển và gửi"); no.type = yes.type = "button";
    const end = () => { this.confirming = false; this.asked = null; box.hidden = true; box.replaceChildren(); };
    this.confirming = true; no.addEventListener("click", end); yes.addEventListener("click", () => { end(); this.send(true); }); two.append(no, yes);
    box.replaceChildren(el("b", "", "Chuyển chat này sang điện thoại?"),
      el("small", "", "Chat đang mở trong VS Code. Chuyển rồi, tab ở đó sẽ báo “Claude Code stopped unexpectedly”. Nội dung không mất: khi điện thoại chạy xong, bấm VS Code để làm tiếp ở máy. Lệnh chạy nền trong chat này, nếu có, sẽ dừng."), two);
    box.hidden = false;
  },
  async stop() {
    if (this.last.where !== "phone") return this.bring("stop");
    try { await api("chat_halt", { id: this.id }); } catch (err) { if (!gate) toast(say(err)); }
  },
  /** Đưa tab ra trước rồi cho nhìn màn hình thật. Chỉ gõ sau khi người dùng thấy đúng chat và bấm đồng ý. */
  async bring(act) {
    if (solo) return toast("Chat này đang chạy trong VS Code. Muốn nhắn hoặc dừng thì mở khoá máy trước.");
    if (this.last.where === "phone" && this.last.state === "run" && !this.last.shared) return toast("Claude đang chạy. Chờ xong, hoặc bấm Dừng rồi thử lại.");
    const id = this.id, name = this.name; closeSheets(); toast("Đang mở chat trong VS Code…", true);
    try {
      const { monitor: at, many } = await api("chat_open", { id }); if (gate) return;
      if (at && at !== monitor && monitors.some((m) => m.id === at)) switchTo(at);
      toast(""); askShow(id, name, act, many);
    } catch (err) { if (!gate) { toast(""); this.open(id).catch(() => {}); note("c-state", say(err)); toast(say(err)); } }
  },
  /** Đang xem màn hình thì 3 giây hỏi một lần, để không giữ mất đường truyền của chuột và bàn phím. */
  async watch() {
    for (;;) {
      await sleep(3000); if (gate || document.hidden || this.ctl) continue;
      try { this.news(await api("chats?mark=" + this.mark)); } catch { /* phần nhận hình sẽ báo nếu mất kết nối */ }
    }
  },
});
let asking = null;
const ASK = {
  send: ["Gửi", "Đúng chat này thì bấm Gửi. Nếu ô nhắn chưa sáng, chạm vào ô đó trước."],
  stop: ["Dừng Claude", "Đúng chat này thì bấm Dừng Claude."],
  show: ["Xong", "Bạn thao tác ngay trên hình."],
};
function askShow(id, name, act, many) {
  $("a-next").hidden = !many;
  asking = { id, act }; const [yes, hint] = ASK[act];
  $("a-what").textContent = name; $("a-hint").textContent = hint; $("a-yes").textContent = yes; $("a-yes").disabled = false;
  $("a-text").textContent = chat.drafts.get(id) || ""; $("a-text").hidden = act !== "send"; $("ask").hidden = false; panels();
}
function askDone() { asking = null; $("ask").hidden = true; }
// Nhiều cửa sổ VS Code: GNOME chỉ đưa cửa sổ dùng gần nhất ra trước, nên để người dùng tự lật tới đúng cái.
$("a-next").addEventListener("click", () => send(["k", ["alt"], "`"]));
$("a-no").addEventListener("click", () => { const { id } = asking; askDone(); panels(); chat.open(id); });
$("a-yes").addEventListener("click", async () => {
  const { id, act } = asking; if (act === "show") { askDone(); return panels(); }
  $("a-yes").disabled = true; $("a-yes").textContent = act === "send" ? "Đang gửi…" : "Đang dừng…";
  try {
    const { ok } = act === "send" ? await api("chat_send", { id, text: chat.drafts.get(id) }) : await api("chat_stop", { id });
    if (gate) return; askDone(); panels();
    if (!ok) return toast(act === "send" ? "Chưa thấy chat nhận được. Nếu chữ đã nằm trong ô nhắn, bấm nút gửi trên hình." : "Claude vẫn đang chạy. Bấm nút dừng trên hình.", true);
    if (act === "send") chat.drafts.delete(id);
    chat.open(id);
  } catch (err) { if (!gate) { askDone(); panels(); toast(say(err)); } }
});
/** Lệnh, chỗ sửa hoặc kết quả: dòng thêm và dòng bỏ khác màu, vẫn có dấu + và - để phân biệt. */
function code(text) {
  const p = el("pre");
  for (const l of text.split("\n")) p.append(el("span", l.startsWith("+ ") ? "add" : l.startsWith("- ") ? "cut" : "", l + "\n"));
  return p;
}
/** Nhóm việc Claude làm liền nhau. Hiện 3 việc mới nhất, chạm vào một việc để xem đã chạy gì và ra sao. */
function stepBox() {
  const box = el("div", "steps"), more = el("button", "more"); more.type = "button"; more.hidden = true; box.append(more);
  more.addEventListener("click", () => { box.classList.toggle("all"); label(); });
  const label = () => { const n = box.querySelectorAll(".do").length - 3; more.hidden = n < 1; more.textContent = box.classList.contains("all") ? "Thu gọn" : `Xem ${n} việc trước đó`; };
  box.add = (id, i) => {
    const d = el("div", "do"), b = el("button"); b.type = "button"; b.append(el("span", "", i.t), icon("down")); b.setAttribute("aria-expanded", "false"); d.append(b); box.append(d); label();
    b.addEventListener("click", async () => {
      if (b.getAttribute("aria-expanded") === "true") { b.setAttribute("aria-expanded", "false"); return b.nextSibling?.remove(); }
      b.setAttribute("aria-expanded", "true");
      try {
        const got = await api(`chat_step?id=${id}&step=${encodeURIComponent(i.id)}`), v = el("div"); if (b.getAttribute("aria-expanded") !== "true") return;
        b.nextSibling?.remove(); if (got.in) v.append(code(got.in));
        v.append(el("small", got.bad ? "bad" : "", got.out ? (got.bad ? "Báo lỗi" : "Kết quả") : "Chưa có kết quả")); if (got.out) v.append(el("pre", "", got.out)); d.append(v);
      } catch (err) { b.setAttribute("aria-expanded", "false"); if (!gate) toast(say(err)); }
    });
  };
  return box;
}
/** Bỏ dấu để gõ "bao cao" cũng tìm ra "Báo cáo". */
const plain = (s) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/gi, "d").toLowerCase();
/** Khối mã trong câu trả lời, có nút chép. */
function codeBox(text) {
  const d = el("div", "code"), b = el("button", "", "Chép"); b.type = "button"; d.append(el("pre", "", text), b);
  b.addEventListener("click", async () => { b.textContent = (await copyOut(text)) ? "Đã chép" : "Không chép được"; setTimeout(() => { b.textContent = "Chép"; }, 1500); }); return d;
}
function icon(name) { const s = document.createElementNS("http://www.w3.org/2000/svg", "svg"), u = document.createElementNS("http://www.w3.org/2000/svg", "use"); u.setAttribute("href", "#i-" + name); s.append(u); return s; }
function doc(name, tag = "span") { const d = el(tag, "doc"); d.append(icon("clip"), el("span", "", name)); return d; }
/** Tin của người dùng. Tệp gửi kèm nằm ở cuối tin dưới dạng đường dẫn: chỉ hiện tên cho dễ đọc. */
function mineBox(text) {
  const d = el("div", "me"), lines = text.split("\n"), names = [];
  for (let m; (m = lines.at(-1)?.match(/^@"?\/.*\/tep-gui-claude\/([^"/]+)"?$/)); lines.pop()) names.unshift(m[1]);
  const said = lines.join("\n").trim(); if (said) d.append(el("span", "", said));
  if (names.length) { const box = el("div", "docs"); box.append(...names.map((n) => doc(n))); d.append(box); } return d;
}
/** Một mục trong chat. Chỉ dùng textContent nên nội dung chat không thể chèn mã vào trang. */
function bubble(i) {
  if (i.k === "note") return el("p", "note", i.t);
  if (i.k === "me") return mineBox(i.t);
  if (i.k === "ask") { const d = el("div", "ask"); d.append(el("b", "", i.t)); const u = el("ul"); for (const o of i.options) u.append(el("li", "", o)); d.append(u); return d; }
  const d = el("div", "ai"); d.append(...rich(i.t)); return d;
}
/** Chữ đậm, mã và liên kết trong một dòng. */
function inline(node, text) {
  for (const p of text.split(/(`[^`\n]+`|\*\*[^\n]+?\*\*|\*[^*\s](?:[^*\n]*[^*\s])?\*(?!\w)|\[[^\]\n]+\]\([^)\s]+\)|https?:\/\/[^\s)<>]+)/)) {
    if (!p) continue; const link = p.match(/^\[(.+)\]\((.+)\)$/) || (/^https?:/.test(p) && [p, p, p]);
    if (/^`.+`$/.test(p)) node.append(el("code", "", p.slice(1, -1)));
    else if (/^\*\*.+\*\*$/.test(p)) { const b = el("b"); inline(b, p.slice(2, -2)); node.append(b); }
    else if (/^\*[^*]+\*$/.test(p)) node.append(el("i", "", p.slice(1, -1)));
    else if (link && /^https?:/.test(link[2])) { const a = el("a", "", link[1]); a.href = link[2]; a.target = "_blank"; a.rel = "noopener noreferrer"; node.append(a); }
    else node.append(link ? link[1] : p);
  }
  return node;
}
function rich(text) {
  const out = [], lines = text.split("\n"); let para = [];
  const flushPara = () => { if (para.length) out.push(inline(el("p"), para.join("\n"))); para = []; };
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i], m = l.match(/^(\s*)(?:[-*]|(\d+)\.)\s+(.*)/);
    if (/^\s*```/.test(l)) {
      flushPara(); const code = []; while (++i < lines.length && !/^\s*```/.test(lines[i])) code.push(lines[i]);
      out.push(codeBox(code.join("\n")));
    } else if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(l)) { flushPara(); out.push(el("hr")); }
    else if (/^#{1,6} /.test(l)) { flushPara(); out.push(inline(el("h4"), l.replace(/^#+ /, ""))); }
    else if (/^\s*\|.*\|\s*$/.test(l)) {
      flushPara(); const t = el("table"), w = el("div", "wide"); let head = true; i--;
      while (++i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) {
        if (/^[\s|:-]+$/.test(lines[i])) { head = false; continue; }
        const r = el("tr"); for (const c of lines[i].trim().slice(1, -1).split("|")) r.append(inline(el(head ? "th" : "td"), c.trim())); t.append(r); head = false;
      }
      i--; w.append(t); out.push(w);
    } else if (m) {
      flushPara(); const tag = m[2] ? "ol" : "ul"; let u = out[out.length - 1]; if (u?.tagName !== tag.toUpperCase()) out.push(u = el(tag));
      const li = inline(el("li", m[1].length > 1 ? "in" : ""), m[3]); if (m[2]) li.value = +m[2]; u.append(li);
    } else if (!l.trim()) flushPara(); else para.push(l);
  }
  flushPara(); return out;
}
function grow() { const t = $("c-text"); t.style.height = "auto"; t.style.height = t.scrollHeight + 2 + "px"; }
function wrote() { chat.drafts.set(chat.id, $("c-text").value); grow(); chat.drawCommands(); chat.drawGo(); }
$("c-text").addEventListener("input", wrote);
$("c-text").addEventListener("focus", () => document.body.classList.add("typing-chat"));
$("c-text").addEventListener("blur", () => setTimeout(() => document.body.classList.remove("typing-chat"), 150));
$("c-form").addEventListener("submit", (e) => {
  e.preventDefault(); if (chat.drawGo()) return chat.stop();
  if ($("c-text").value.trim() || chat.pics.length || chat.docs.length) { $("c-text").blur(); chat.send(); } else $("c-text").focus();
});
$("c-add").addEventListener("click", () => openOver("o-add"));
$("c-set").addEventListener("click", () => { openOver("o-set"); $("o-set").querySelector(".scroll").scrollTop = 0; });
for (const k of ["pic", "cam", "file"]) {
  const box = $("c-" + k); $("n-" + k).addEventListener("click", () => { closeOvers(); box.click(); });
  box.addEventListener("change", () => { const list = [...box.files]; box.value = ""; if (k === "file") chat.addDocs(list); else chat.addPics(list); });
}
for (const k of ["proj", "skill", "cmd"]) $("n-" + k).addEventListener("click", () => chat.find(k));
$("k-back").addEventListener("click", () => openOver("o-add"));
$("k-q").addEventListener("input", () => chat.drawFind());
$("n-plan").addEventListener("click", () => chat.planFirst());
$("s-auto").addEventListener("click", () => chat.pick("auto", !chat.chosen().auto));
$("c-new").addEventListener("click", () => chat.open(null));
$("c-find").addEventListener("input", () => chat.drawList());
$("c-log").addEventListener("scroll", () => chat.jump(), { passive: true });
$("c-down").addEventListener("click", () => { const b = $("c-log"); b.scrollTo({ top: b.scrollHeight, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" }); });
for (const k of ["c-show", "c-far"]) $(k).addEventListener("click", () => chat.bring("show"));
$("c-back").addEventListener("click", () => chat.list());
$("c-close").addEventListener("click", closeSheets);
$("b-chat").addEventListener("click", () => { askDone(); panels(); chat.list(); });
chat.watch();

// ---------- Đổi mật khẩu ----------
const HINT = $("p-note").textContent;
function passNote(text, bad) { $("p-note").textContent = text; $("p-note").classList.toggle("bad", !!bad); }
function passShow(on) { $("p-show").checked = on; $("p-old").type = $("p-new").type = on ? "text" : "password"; }
$("m-pass").addEventListener("click", () => { $("p-old").value = $("p-new").value = ""; passShow(false); passNote(HINT); openSheet("pass"); });
$("p-close").addEventListener("click", closeSheets);
$("p-show").addEventListener("change", () => passShow($("p-show").checked));
$("p-form").addEventListener("submit", async (e) => {
  e.preventDefault(); stopFrames();   // phiên cũ hết hiệu lực giữa chừng, nên nối lại sau khi có phiên mới
  try {
    await api("password", { old: $("p-old").value, new: $("p-new").value });
    $("p-old").value = $("p-new").value = ""; closeSheets(); toast("Đã đổi mật khẩu");
  } catch (err) { if (err.status === 401) return showGate("login"); passNote(say(err), true); }
  startFrames(); if (sound.on) sound.run();
});

// ---------- Tệp ----------
const MAX_GET = 300e6;   // Safari phải giữ cả tệp trong bộ nhớ trước khi lưu
let folder = [], saveUrl = null, saveFile = null, busy = false;
const mb = (n) => (n < 1e6 ? Math.max(1, Math.round(n / 1e3)) + " KB" : (n / 1e6).toFixed(n < 1e7 ? 1 : 0) + " MB");
const say2 = (text) => { $("f-note").textContent = text; };
$("m-files").addEventListener("click", () => { openSheet("files"); openFolder(folder); });
$("f-close").addEventListener("click", closeSheets);
$("f-back").addEventListener("click", () => openFolder(folder.slice(0, -1)));
async function openFolder(to) {
  try {
    const { files } = await api("files?path=" + encodeURIComponent(to.join("/")));
    folder = to; $("f-path").textContent = to.length ? to.join(" / ") : "Thư mục cá nhân"; $("f-back").disabled = !to.length;
    $("f-list").replaceChildren(...files.map((f) => {
      const li = document.createElement("li"), b = document.createElement("button");
      const name = document.createElement("b"), info = document.createElement("small");
      name.textContent = f.name; info.textContent = f.dir ? "" : mb(f.size); b.append(icon(f.dir ? "file" : "doc"), name, f.dir ? icon("go") : info); li.append(b); if (f.dir) b.className = "dir";
      b.addEventListener("click", () => (f.dir ? openFolder([...to, f.name]) : getFile([...to, f.name].join("/"), f)));
      return li;
    }));
    if (!files.length) { const d = el("li", "empty"); d.append(icon("file"), el("b", "", "Thư mục trống")); $("f-list").append(d); }
    $("f-list").scrollTop = 0;
  } catch (err) { say2(say(err)); }
}
async function getFile(path, f) {
  if (busy) return;
  if (f.size > MAX_GET) return say2(`${f.name} quá lớn để lấy về iPhone (tối đa ${mb(MAX_GET)}).`);
  busy = true; $("f-save").hidden = true; say2(`Đang lấy ${f.name}…`);
  try {
    const res = await fetch("/api/download?path=" + encodeURIComponent(path));
    if (!res.ok) throw new ApiError(res.status, await res.json().catch(() => ({})));
    const blob = await res.blob();
    if (saveUrl) URL.revokeObjectURL(saveUrl);
    saveFile = new File([blob], f.name, { type: TYPES[f.name.split(".").pop().toLowerCase()] || "application/octet-stream" });
    saveUrl = URL.createObjectURL(saveFile);
    $("f-save").href = saveUrl; $("f-save").download = f.name; $("f-save").hidden = false;
    say2(`Đã lấy xong ${f.name}. Bấm nút dưới để lưu.`);
  } catch (err) { say2(say(err)); }
  busy = false;
}
const TYPES = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", gif: "image/gif", heic: "image/heic", pdf: "application/pdf",
  mp4: "video/mp4", mov: "video/quicktime", mp3: "audio/mpeg", txt: "text/plain" };
$("f-save").addEventListener("click", (e) => {
  // Bảng chia sẻ của iPhone cho lưu vào Ảnh hoặc Tệp; không có thì tải về như thường.
  if (navigator.canShare?.({ files: [saveFile] })) { e.preventDefault(); navigator.share({ files: [saveFile] }).catch(() => {}); }
});
$("f-up").addEventListener("click", () => { if (!busy) $("f-pick").click(); });
$("f-pick").addEventListener("change", async () => {
  const list = [...$("f-pick").files]; $("f-pick").value = ""; if (!list.length) return;
  busy = true; let last = "";
  try {
    for (const [i, f] of list.entries()) {
      last = f.name;
      const got = await upload(f, (part) => say2(`Đang gửi ${list.length > 1 ? `${i + 1}/${list.length}: ` : ""}${f.name} (${part}%)`));
      last = got.name;
    }
    say2(list.length > 1 ? `Đã gửi ${list.length} tệp vào Downloads.` : `Đã gửi vào Downloads: ${last}`);
    openFolder(folder);
  } catch (err) { say2(`Chưa gửi được ${last}. ${say(err)}`); }
  busy = false;
});
function upload(file, progress, to = "upload", hold = {}) {
  return new Promise((done, fail) => {
    const x = new XMLHttpRequest(); hold.stop = () => { x.abort(); fail(new Error("đã bỏ")); };
    x.open("POST", `/api/${to}?name=` + encodeURIComponent(file.name));
    x.setRequestHeader("Content-Type", "application/octet-stream");
    x.upload.onprogress = (e) => progress(Math.round((e.loaded / e.total) * 100) || 0);
    x.onload = () => {
      let body = {}; try { body = JSON.parse(x.responseText); } catch { /* không phải JSON */ }
      if (x.status === 200) done(body); else fail(new ApiError(x.status, body));
    };
    x.onerror = () => fail(new Error("mất kết nối")); x.send(file);
  });
}

panels();
connect();
