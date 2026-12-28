"use strict";
const $ = (id) => document.getElementById(id);
const stage = $("stage"), canvas = $("screen"), ctx = canvas.getContext("2d", { alpha: false });
const QUALITY = { net: [1920, 75], vua: [1440, 60], nhe: [960, 45] };
const store = {
  get(k, d) { try { return localStorage.getItem(k) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* chế độ riêng tư */ } },
};

let quality = QUALITY[store.get("net", "vua")] ? store.get("net", "vua") : "vua";
let trackpad = store.get("bandi", "0") === "1";
let monitors = [], monitor = null;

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
const OFFLINE = "Không liên lạc được với máy Ubuntu. Kiểm tra Wi-Fi và công cụ còn đang chạy không.";
const say = (e) => (e instanceof ApiError ? e.message : OFFLINE);

let toastTimer;
function toast(text) {
  $("toast").textContent = text; $("toast").hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { $("toast").hidden = true; }, 2500);
}

// ---------- Màn chờ: đăng nhập, mở khoá, kết nối lại ----------
const GATES = {
  wait: { text: "Đang kết nối…" },
  login: { text: "Nhập mật khẩu hiện trên máy Ubuntu lúc chạy công cụ lần đầu.", go: "Đăng nhập", pw: true },
  locked: { text: "Máy đang khoá. Nhập mật khẩu bạn dùng để đăng nhập Ubuntu.", go: "Mở khoá", pw: true },
  closed: { text: "Việc chia sẻ màn hình đã bị dừng tại máy Ubuntu.", go: "Kết nối lại" },
  offline: { text: OFFLINE, go: "Thử lại" },
  error: { text: "Chưa xem được màn hình.", go: "Thử lại" },
};
let gate = "wait";
function showGate(kind, error) {
  const g = GATES[kind], changed = gate !== kind;
  gate = kind; stopFrames(); closeKeyboard(); $("menu").hidden = true;
  $("gate").hidden = false; $("bar").hidden = $("keys").hidden = true;
  $("gate-text").textContent = g.text;
  $("gate-pw").hidden = !g.pw; if (changed) $("gate-pw").value = "";
  $("gate-pw").autocomplete = kind === "login" ? "current-password" : "off";
  $("gate-go").hidden = !g.go; $("gate-go").textContent = g.go || ""; $("gate-go").disabled = false;
  $("gate-err").hidden = !error; $("gate-err").textContent = error || "";
}
$("gate-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const password = $("gate-pw").value, kind = gate;
  $("gate-go").disabled = true; $("gate-err").hidden = true;
  try {
    if (kind === "login" || kind === "locked") await api(kind === "login" ? "login" : "unlock", { password });
    $("gate-pw").value = ""; $("gate-pw").blur();
    await connect();
  } catch (err) {
    if (err.status === 401) showGate("login"); else showGate(kind, say(err));
  }
});

async function connect(want) {
  try {
    let st = await api("state");
    if (st.locked) return showGate("locked");
    st = await api("start", { monitor: want ?? monitor });
    monitors = st.monitors; monitor = st.monitor;
    const i = monitors.findIndex((m) => m.id === monitor);
    $("b-mon").hidden = monitors.length < 2; $("b-mon").textContent = `Màn ${i + 1}/${monitors.length}`;
    gate = null; $("gate").hidden = true; $("bar").hidden = false; $("keys").hidden = !keysOpen;
    startFrames();
    if (store.get("daxem", "0") === "0") $("help").hidden = false;
  } catch (err) { handle(err); }
}
function handle(err) {
  if (!(err instanceof ApiError)) return showGate("offline");
  if (err.status === 401) return showGate("login");
  showGate("error", err.message);
}

// ---------- Nhận hình ----------
let run = 0;
function stopFrames() { run++; }
async function startFrames() {
  const me = ++run; let seq = -1, misses = 0;
  while (me === run) {
    const t0 = performance.now(), [w, q] = QUALITY[quality];
    try {
      const res = await fetch(`/api/frame?seq=${seq}&w=${w}&q=${q}`);
      if (me !== run) return;
      misses = 0;
      if (res.status === 200) {
        const next = Number(res.headers.get("X-Seq"));
        const bmp = await createImageBitmap(await res.blob());
        if (me !== run) return bmp.close();
        draw(bmp); seq = next;
      } else if (res.status === 409) {
        return ended((await res.json()).reason);
      } else if (res.status !== 204) {
        return handle(new ApiError(res.status, await res.json().catch(() => ({}))));
      }
    } catch {
      if (me !== run) return;
      if (++misses > 3) return showGate("offline");
      await sleep(500 * misses);
    }
    await sleep(Math.max(0, 33 - (performance.now() - t0)));
  }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function ended(reason) {
  if (reason === "idle") return connect();
  await sleep(500);   // máy vừa khoá thì cần chút thời gian mới báo là đã khoá
  try { showGate((await api("state")).locked ? "locked" : "closed"); } catch (err) { handle(err); }
}
document.addEventListener("visibilitychange", () => {
  if (gate) { if (!document.hidden && ["offline", "error", "locked"].includes(gate) && !$("gate-pw").value) connect(); return; }
  if (document.hidden) stopFrames(); else connect();
});

// ---------- Vùng nhìn ----------
const view = { z: 1, x: 0, y: 0, fit: 1, w: 0, h: 0 };   // z: số điểm iPhone cho mỗi điểm hình
const pointer = { x: 0.5, y: 0.5 };                        // vị trí con trỏ, từ 0 đến 1
function draw(bmp) {
  if (canvas.width !== bmp.width || canvas.height !== bmp.height) {
    const zoom = view.w ? view.z / view.fit : 1;
    const cx = view.w ? (stage.clientWidth / 2 - view.x) / (view.w * view.z) : 0.5;
    const cy = view.w ? (stage.clientHeight / 2 - view.y) / (view.h * view.z) : 0.5;
    canvas.width = view.w = bmp.width; canvas.height = view.h = bmp.height;
    measure(); view.z = view.fit * zoom;
    view.x = stage.clientWidth / 2 - cx * view.w * view.z; view.y = stage.clientHeight / 2 - cy * view.h * view.z;
    place();
  }
  ctx.drawImage(bmp, 0, 0); bmp.close();
}
function measure() { view.fit = Math.min(stage.clientWidth / view.w, stage.clientHeight / view.h) || 1; }
const clampAxis = (pos, size, room) => (size <= room ? (room - size) / 2 : Math.min(0, Math.max(room - size, pos)));
function place() {
  view.z = Math.min(Math.max(view.z, view.fit), view.fit * 8);
  view.x = clampAxis(view.x, view.w * view.z, stage.clientWidth);
  view.y = clampAxis(view.y, view.h * view.z, stage.clientHeight);
  canvas.style.transform = `translate(${view.x}px,${view.y}px) scale(${view.z})`;
  $("cursor").hidden = !trackpad || !view.w;
  $("cursor").style.transform =
    `translate(${view.x + pointer.x * view.w * view.z}px,${view.y + pointer.y * view.h * view.z}px)`;
}
function relayout() {
  if (!view.w) return;
  const wasFit = view.z <= view.fit * 1.01;
  measure(); if (wasFit) view.z = view.fit;
  if (trackpad || document.body.classList.contains("typing")) follow(); else place();
}
new ResizeObserver(relayout).observe(stage);
/** Kéo vùng nhìn theo để con trỏ luôn thấy được. */
function follow() {
  const px = pointer.x * view.w * view.z, py = pointer.y * view.h * view.z, edge = 40;
  view.x = Math.min(Math.max(view.x, edge - px), stage.clientWidth - edge - px);
  view.y = Math.min(Math.max(view.y, edge - py), stage.clientHeight - edge - py);
  place();
}
const zoomed = () => view.z > view.fit * 1.02;
const unit = (v) => Math.min(1, Math.max(0, v));
function toScreen(p) {
  return { x: unit((p.x - view.x) / (view.w * view.z)), y: unit((p.y - view.y) / (view.h * view.z)) };
}

// ---------- Gửi thao tác (đúng thứ tự, gom lại khi mạng chậm) ----------
let queue = [], sending = false;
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
async function flush() {
  if (sending) return;
  sending = true;
  while (queue.length) {
    const events = queue; queue = [];
    try { await api("input", { events }); } catch (err) {
      queue = [];
      if (err.status === 401) showGate("login"); else toast(say(err));
    }
  }
  sending = false;
}
function moveTo(p) { pointer.x = p.x; pointer.y = p.y; send(["m", p.x, p.y]); }
function click(button) { send(["b", button, true], ["b", button, false]); }

// ---------- Cử chỉ ----------
let g = null;   // cử chỉ đang diễn ra
const at = (t) => { const r = stage.getBoundingClientRect(); return { x: t.clientX - r.left, y: t.clientY - r.top }; };
const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
function ring(p) { $("ring").hidden = !p; if (p) { $("ring").style.left = p.x + "px"; $("ring").style.top = p.y + "px"; } }

stage.addEventListener("touchstart", (e) => {
  e.preventDefault(); $("menu").hidden = true; $("b-more").setAttribute("aria-expanded", "false");
  if (gate || !view.w) return;
  if (e.targetTouches.length === 1) {
    const p = at(e.targetTouches[0]);
    g = { kind: "tap", start: p, last: p };
    g.timer = setTimeout(() => { g.kind = "hold"; ring(p); }, 450);
  } else if (e.targetTouches.length === 2 && g && g.kind !== "drag") {
    clearTimeout(g.timer); ring(null);
    const [a, b] = [at(e.targetTouches[0]), at(e.targetTouches[1])];
    if (g.kind === "scroll") send(["s", 0, 0, true]);
    g = { kind: "two", start: mid(a, b), last: mid(a, b), d0: dist(a, b), d: dist(a, b) };
  }
}, { passive: false });

stage.addEventListener("touchmove", (e) => {
  e.preventDefault(); if (!g) return;
  const p = at(e.targetTouches[0]);
  if (e.targetTouches.length === 2) {
    const q = at(e.targetTouches[1]), m = mid(p, q), d = dist(p, q);
    if (g.kind === "two") {
      if (Math.abs(d - g.d0) > 24) { g.kind = "pinch"; g.d = d; }
      else if (dist(m, g.start) > 10) { g.kind = "scroll2"; if (!trackpad) moveTo(toScreen(g.start)); }
    }
    if (g.kind === "pinch") {
      const z = Math.min(Math.max(view.z * (d / g.d), view.fit), view.fit * 8), k = z / view.z;
      view.x = m.x - (g.last.x - view.x) * k; view.y = m.y - (g.last.y - view.y) * k; view.z = z; place();
      g.d = d;
    } else if (g.kind === "scroll2") scrollBy(m);
    if (g.kind !== "two") g.last = m;
    return;
  }
  if (g.kind === "tap" && dist(p, g.start) > 8) {
    clearTimeout(g.timer);
    g.kind = trackpad ? "point" : zoomed() ? "pan" : "scroll";
    if (g.kind === "scroll") moveTo(toScreen(g.start));
  } else if (g.kind === "hold" && dist(p, g.start) > 8) {
    g.kind = "drag"; ring(null);
    if (!trackpad) moveTo(toScreen(g.start));
    send(["b", 0, true]);
  }
  if (g.kind === "pan") { view.x += p.x - g.last.x; view.y += p.y - g.last.y; place(); }
  else if (g.kind === "scroll") scrollBy(p);
  else if (g.kind === "point" || (g.kind === "drag" && trackpad)) nudge(p);
  else if (g.kind === "drag") moveTo(toScreen(p));
  if (g.kind !== "tap" && g.kind !== "hold") g.last = p;
}, { passive: false });

function scrollBy(p) { send(["s", (g.last.x - p.x) * 1.5, (g.last.y - p.y) * 1.5, false]); }
function nudge(p) {
  const k = 1.3 / view.z;
  moveTo({ x: unit(pointer.x + ((p.x - g.last.x) * k) / view.w), y: unit(pointer.y + ((p.y - g.last.y) * k) / view.h) });
  follow();
}
function finish(e) {
  e.preventDefault(); if (!g) return;
  clearTimeout(g.timer); ring(null);
  const cancelled = e.type === "touchcancel";
  if (g.kind === "drag") send(["b", 0, false]);
  else if (g.kind === "scroll" || g.kind === "scroll2") send(["s", 0, 0, true]);
  else if (!cancelled && (g.kind === "tap" || g.kind === "hold")) {
    if (!trackpad) moveTo(toScreen(g.start));
    click(g.kind === "tap" ? 0 : 1);
  } else if (!cancelled && g.kind === "two") {
    if (!trackpad) moveTo(toScreen(g.start));
    click(1);
  }
  g = null;   // ngón còn lại (nếu có) phải nhấc lên rồi mới tính thao tác mới
}
stage.addEventListener("touchend", finish, { passive: false });
stage.addEventListener("touchcancel", finish, { passive: false });
document.addEventListener("gesturestart", (e) => e.preventDefault());

// ---------- Gõ chữ ----------
// iPhone sửa lại chữ vừa gõ khi bỏ dấu (a -> á), nên so nội dung ô trước và sau
// rồi gửi đúng phần khác: xoá mấy ký tự, thêm chữ gì.
const typer = $("typer"), PAD = "    ";   // khoảng trống có sẵn để nút xoá luôn có thứ mà xoá
let typed = PAD, composing = false;
const held = new Set();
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
  $("b-kb").setAttribute("aria-pressed", on);
}
function closeKeyboard() { typer.blur(); }
// Bấm nút mà không làm mất bàn phím đang mở.
for (const id of ["bar", "keys"]) $(id).addEventListener("mousedown", (e) => e.preventDefault());
$("b-kb").addEventListener("click", () => {
  if (document.activeElement === typer) closeKeyboard(); else typer.focus({ preventScroll: true });
});
// Bàn phím iPhone che phần dưới trang: co khung lại đúng phần còn nhìn thấy.
if (window.visualViewport) {
  const vv = window.visualViewport;
  const fit = () => { $("app").style.height = vv.height + "px"; $("app").style.top = vv.offsetTop + "px"; };
  vv.addEventListener("resize", fit); vv.addEventListener("scroll", fit); fit();
}

// ---------- Phím tắt ----------
let keysOpen = store.get("phimtat", "0") === "1";
const KEYROW = [
  ["Esc", [], "Escape"], ["Tab", [], "Tab"], ["Ctrl", "ctrl"], ["Alt", "alt"], ["Shift", "shift"], ["Super", "super"],
  ["←", [], "Left"], ["↑", [], "Up"], ["↓", [], "Down"], ["→", [], "Right"], ["Enter", [], "Enter"], ["⌫", [], "Backspace"],
  ["Sao chép", ["ctrl"], "c"], ["Dán", ["ctrl"], "v"], ["Hoàn tác", ["ctrl"], "z"], ["Chọn hết", ["ctrl"], "a"],
  ["Đổi cửa sổ", ["alt"], "Tab"], ["Đóng cửa sổ", ["alt"], "F4"], ["Home", [], "Home"], ["End", [], "End"],
  ["PgUp", [], "PageUp"], ["PgDn", [], "PageDown"], ["Del", [], "Delete"], ["F5", [], "F5"], ["F11", [], "F11"], ["F12", [], "F12"],
];
function takeMods() {
  const mods = [...held]; held.clear();
  $("keys").querySelectorAll("[aria-pressed]").forEach((b) => b.setAttribute("aria-pressed", "false"));
  return mods;
}
for (const [label, mods, key] of KEYROW) {
  const b = document.createElement("button"); b.textContent = label;
  if (!key) {
    b.setAttribute("aria-pressed", "false");
    b.addEventListener("click", () => {
      // Bấm Super hai lần liền = mở bảng Activities.
      if (held.has(mods)) { held.delete(mods); if (mods === "super") send(["k", [], "super"]); } else held.add(mods);
      b.setAttribute("aria-pressed", held.has(mods));
    });
  } else b.addEventListener("click", () => send(["k", [...new Set([...takeMods(), ...mods])], key]));
  $("keys").append(b);
}
function showKeys() { $("keys").hidden = !keysOpen; $("b-keys").setAttribute("aria-pressed", keysOpen); }
$("b-keys").addEventListener("click", () => { keysOpen = !keysOpen; store.set("phimtat", +keysOpen); showKeys(); });

// ---------- Các nút khác ----------
function showMode() { $("b-mode").textContent = trackpad ? "Bàn di" : "Chạm"; if (view.w) place(); }
$("b-mode").addEventListener("click", () => {
  trackpad = !trackpad; store.set("bandi", +trackpad); showMode();
  toast(trackpad ? "Bàn di: kéo một ngón để di chuyển con trỏ" : "Chạm: chạm đâu bấm ở đó");
});
$("b-mon").addEventListener("click", () => {
  const i = monitors.findIndex((m) => m.id === monitor);
  stopFrames(); connect(monitors[(i + 1) % monitors.length].id);
});
$("b-more").addEventListener("click", () => {
  $("menu").hidden = !$("menu").hidden; $("b-more").setAttribute("aria-expanded", !$("menu").hidden);
});
const closeMenu = () => { $("menu").hidden = true; $("b-more").setAttribute("aria-expanded", "false"); };
for (const r of document.querySelectorAll("[name=q]")) {
  r.checked = r.value === quality;
  r.addEventListener("change", () => { quality = r.value; store.set("net", quality); startFrames(); });
}
$("m-fit").addEventListener("click", () => { view.z = view.fit; place(); closeMenu(); });
$("m-help").addEventListener("click", () => { closeMenu(); $("help").hidden = false; });
$("help-close").addEventListener("click", () => { $("help").hidden = true; store.set("daxem", "1"); });
$("m-lock").addEventListener("click", async () => {
  closeMenu(); try { await api("lock", {}); } catch (err) { toast(say(err)); }
});
$("m-out").addEventListener("click", async () => {
  stopFrames(); try { await api("logout", {}); showGate("login"); } catch (err) { handle(err); }
});

showMode(); showKeys(); $("keys").hidden = true;
connect();
