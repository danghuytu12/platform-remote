// Phần nằm trong màn hình Ubuntu (GNOME): biết cửa sổ nào đang mở, thực hiện chuột và bàn phím, giữ bộ nhớ tạm.
// Chương trình nền (agent.py) gọi qua D-Bus của riêng người dùng này, không mở ra mạng.
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import St from 'gi://St';
import { Extension } from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import { getInputSourceManager } from 'resource:///org/gnome/shell/ui/status/keyboard.js';

const NAME = 'local.dieukhien.Shell';
const IFACE = `<node><interface name="${NAME}">
<method name="Status"><arg type="s" direction="out"/></method>
<method name="Input"><arg type="s" direction="in"/></method>
<method name="Apps"><arg type="s" direction="out"/></method>
<method name="App"><arg type="s" direction="in"/><arg type="s" direction="in"/><arg type="b" direction="out"/></method>
<method name="SetClip"><arg type="s" direction="in"/></method>
<method name="GetClip"><arg type="s" direction="out"/></method>
<method name="Menu"><arg type="s" direction="in"/></method>
<signal name="Chosen"><arg type="s"/></signal>
<signal name="Pointer"><arg type="i"/><arg type="d"/><arg type="d"/></signal>
</interface></node>`;

const TERMINAL = /terminal|ptyxis|kgx|console|konsole|tilix|kitty|alacritty|ghostty|wezterm|xterm/i;
/** Gõ vào đây là chạy được lệnh, nên Claude phải hỏi trước. */
const TYPES_COMMANDS = new RegExp(`${TERMINAL.source}|^(code|cursor|codium)`, 'i');
const KEYS = { return: 'Return', escape: 'Escape', tab: 'Tab', delete: 'BackSpace', space: 'space', left: 'Left', right: 'Right', up: 'Up', down: 'Down',
  pageup: 'Page_Up', pagedown: 'Page_Down', home: 'Home', end: 'End', forwarddelete: 'Delete',
  ...Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`f${i + 1}`, `F${i + 1}`])) };
const MODS = { cmd: 'Control_L', ctrl: 'Control_L', shift: 'Shift_L', alt: 'Alt_L' };

const wait = (ms) => new Promise((r) => GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => { r(); return GLib.SOURCE_REMOVE; }));
const now = () => GLib.get_monotonic_time();
/** Số ổn định cho mỗi ứng dụng: trên Ubuntu nhiều ứng dụng có thể chung một tiến trình. */
export const idOf = (s) => { let h = 0x811c9dc5; for (const c of s) h = Math.imul(h ^ c.codePointAt(0), 0x01000193); return (h >>> 1) || 1; };

class Bridge {
  constructor() {
    const seat = (Clutter.get_default_backend?.() ?? global.stage.context.get_backend()).get_default_seat(); // GNOME mới đã bỏ cách đầu
    this.pointer = seat.create_virtual_device(Clutter.InputDeviceType.POINTER_DEVICE);
    this.keyboard = seat.create_virtual_device(Clutter.InputDeviceType.KEYBOARD_DEVICE);
    this.work = Promise.resolve(); // mọi thao tác xếp hàng, để chữ không chạy lộn thứ tự
    this.last = { t: 0, x: 0, y: 0 };
    this.dragging = false;
    this.held = []; // phím đang giữ kèm lúc bấm chuột
    this.changed = 0;
    // Vừa mở file hay trang web theo lệnh thì đưa cửa sổ đó lên trên. Bình thường Ubuntu chỉ hiện thông báo "đã sẵn sàng".
    this.raiseUntil = 0;
    this.raise = ['window-demands-attention', 'window-marked-urgent'].map((s) => global.display.connect(s, (_d, w) => { if (now() < this.raiseUntil) Main.activateWindow(w); }));
    // GNOME 42 chưa có tín hiệu này. Không có thì settle() chờ một khoảng cố định.
    try { this.watch = Main.inputMethod.connect('surrounding-text-set', () => { this.changed = now(); }); } catch { this.watch = 0; }
  }

  // --- Đang làm gì ---

  windows(app) { return app.get_windows().filter((w) => !w.skip_taskbar); }

  running() {
    return Shell.AppSystem.get_default().get_running().map((app) => ({ app, windows: this.windows(app) })).filter((a) => a.windows.length);
  }

  Status() {
    const focus = global.display.focus_window;
    const front = focus && !focus.skip_taskbar && Shell.WindowTracker.get_default().get_window_app(focus);
    const n = global.display.get_n_monitors();
    return JSON.stringify({
      locked: Main.sessionMode.isLocked,
      idle: Math.round(global.backend.get_core_idle_monitor().get_idletime() / 1000),
      front: front ? { name: front.get_name(), title: focus.title ?? '', pid: idOf(front.get_id()), terminal: TYPES_COMMANDS.test(focus.wm_class ?? '') } : { name: '', pid: 0 },
      apps: this.running().map(({ app, windows }) => ({ name: app.get_name(), pid: idOf(app.get_id()), active: app === front, hidden: windows.every((w) => w.minimized) }))
        .sort((a, b) => a.name.localeCompare(b.name)),
      monitors: Array.from({ length: n }, (_, i) => { const g = global.display.get_monitor_geometry(i); return { x: g.x, y: g.y, w: g.width, h: g.height }; }),
    });
  }

  Apps() {
    return JSON.stringify({
      running: this.running().map(({ app }) => ({ id: app.get_id(), pid: idOf(app.get_id()), name: app.get_name() })),
      used: Shell.AppUsage.get_default().get_most_used().map((a) => a.get_id()),
    });
  }

  /** what: open, hide, quit, kill, hoặc expect (sắp có cửa sổ mở theo lệnh). key là mã ứng dụng, hoặc số do idOf tính. */
  App(what, key) {
    if (what === 'expect') { this.raiseUntil = now() + 8_000_000; return true; }
    const system = Shell.AppSystem.get_default();
    const app = system.get_running().find((a) => a.get_id() === key || String(idOf(a.get_id())) === key) ?? system.lookup_app(key);
    if (!app) return false;
    const windows = this.windows(app);
    if (what === 'open') { if (windows.length) Main.activateWindow(windows[0]); else app.activate(); return true; }
    if (what === 'hide') { windows.forEach((w) => w.minimize()); return windows.length > 0 && windows.every((w) => w.minimized); }
    if (what === 'quit') { windows.forEach((w) => w.delete(global.get_current_time())); return true; }
    if (what === 'kill') { windows.forEach((w) => w.kill()); return true; }
    return false;
  }

  // --- Bộ nhớ tạm ---

  read(kind = St.ClipboardType.CLIPBOARD) { return new Promise((r) => St.Clipboard.get_default().get_text(kind, (_c, text) => r(text ?? ''))); }
  SetClip(text) { St.Clipboard.get_default().set_text(St.ClipboardType.CLIPBOARD, text); }
  GetClipAsync(_args, call) { this.read().then((t) => call.return_value(new GLib.Variant('(s)', [t]))); }

  // --- Chuột và bàn phím ---

  Input(json) {
    const e = JSON.parse(json);
    this.work = this.work.then(() => this.act(e)).catch((err) => console.error(`Điều khiển từ iPhone: ${err}`));
  }

  move(e) {
    const g = global.display.get_monitor_geometry(Math.min(e.monitor ?? 0, global.display.get_n_monitors() - 1));
    const x = g.x + Math.min(e.x * g.width, g.width - 1);
    const y = g.y + Math.min(e.y * g.height, g.height - 1);
    this.pointer.notify_absolute_motion(now(), x, y);
    return { x, y };
  }

  button(which, down) {
    this.pointer.notify_button(now(), which === 'right' ? Clutter.BUTTON_SECONDARY : Clutter.BUTTON_PRIMARY, down ? Clutter.ButtonState.PRESSED : Clutter.ButtonState.RELEASED);
  }

  wheel(e) { // ứng dụng GNOME nhân 2,5 lần, chia lại để nội dung đi đúng theo ngón tay
    this.pointer.notify_scroll_continuous(now(), -e.dx / 2.5, -e.dy / 2.5, Clutter.ScrollSource.FINGER, Clutter.ScrollFinishFlags.NONE);
  }

  release() {
    if (this.dragging) { this.dragging = false; this.button('left', false); }
    for (const k of this.held.splice(0).reverse()) this.keyboard.notify_keyval(now(), Clutter[`KEY_${k}`], Clutter.KeyState.RELEASED);
  }

  /** Giữ Ctrl, Shift, Alt trong lúc bấm chuột. release() sẽ nhả ra. */
  async hold(mods = []) {
    this.held = [...new Set(mods.map((m) => MODS[m]))];
    for (const k of this.held) this.keyboard.notify_keyval(now(), Clutter[`KEY_${k}`], Clutter.KeyState.PRESSED);
    if (this.held.length) await wait(15);
  }

  /** Báo chỗ con trỏ để hình trên điện thoại đi theo. Thưa thôi, nhưng chỗ dừng cuối cùng luôn được báo. */
  tellPointer() {
    this.telling ??= GLib.timeout_add(GLib.PRIORITY_DEFAULT, 70, () => {
      this.telling = null;
      this.sayPointer(global.get_pointer());
      return GLib.SOURCE_REMOVE;
    });
  }
  sayPointer([x, y]) {
    const n = global.display.get_n_monitors();
    for (let i = 0; i < n; i++) {
      const g = global.display.get_monitor_geometry(i);
      if (x >= g.x && y >= g.y && x < g.x + g.width && y < g.y + g.height) { this.onPointer?.(i, (x - g.x) / g.width, (y - g.y) / g.height); break; }
    }
  }
  /** Điện thoại đang xem thì báo cả khi người ngồi ở máy tự di chuột. */
  follow(on) {
    if (on === Boolean(this.following)) return;
    if (!on) { GLib.source_remove(this.following); this.following = null; return; }
    let before = '';
    this.following = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 50, () => {
      const at = global.get_pointer();
      if (`${at[0]} ${at[1]}` !== before) { before = `${at[0]} ${at[1]}`; this.sayPointer(at); }
      return GLib.SOURCE_CONTINUE;
    });
  }

  /** Cửa sổ mở toàn màn hình thì GNOME đưa thẳng ra màn, và phần quay chỉ nhận được khung rỗng. Đang quay thì bảo GNOME vẽ như thường. */
  record(on) {
    if (on === Boolean(this.recording)) return; // GNOME đếm số lần xin, nên phải xin và trả đúng một lần
    this.recording = on;
    const ask = on ? 'disable_unredirect' : 'enable_unredirect';
    if (global.compositor?.[ask]) global.compositor[ask](); else Meta[`${ask}_for_display`](global.display); // GNOME 48 đổi chỗ
  }

  async press(names) {
    const vals = names.map((n) => (typeof n === 'number' ? n : Clutter[`KEY_${n}`]));
    for (const v of vals) this.keyboard.notify_keyval(now(), v, Clutter.KeyState.PRESSED);
    await wait(8);
    for (const v of vals.reverse()) this.keyboard.notify_keyval(now(), v, Clutter.KeyState.RELEASED);
    this.keyed = now();
  }

  async act(e) {
    switch (e.t) {
      case 'tap': {
        this.release();
        const p = this.move(e);
        await wait(15);
        // Ubuntu tự nhận bấm đúp khi có hai lần bấm gần nhau. Điện thoại đã gửi lần đầu rồi thì chỉ bấm thêm một lần.
        await this.hold(e.mods);
        const near = now() - this.last.t < 900_000 && Math.hypot(p.x - this.last.x, p.y - this.last.y) < 8;
        for (let i = near ? e.count : 1; i <= e.count; i++) {
          this.button(e.button, true);
          await wait(12);
          this.button(e.button, false);
          await wait(12);
        }
        this.release();
        this.last = { t: now(), ...p };
        break;
      }
      case 'down': this.release(); this.move(e); await this.hold(e.mods); await wait(15); this.button('left', true); this.dragging = true; await wait(15); break;
      case 'drag': if (this.dragging) { this.move(e); await wait(8); } break;
      case 'up': this.release(); break;
      case 'scroll':
        this.move(e);
        this.wheel(e);
        break;
      // Bàn di: tính từ chỗ con trỏ đang đứng. GNOME tự giữ con trỏ trong các màn hình.
      case 'move': this.pointer.notify_relative_motion(now(), e.dx, e.dy); this.tellPointer(); await wait(4); break;
      case 'wheel': this.wheel(e); break;
      case 'grab': this.release(); await this.hold(e.mods); this.tellPointer(); this.button('left', true); this.dragging = true; await wait(15); break;
      case 'press':
        this.release();
        await this.hold(e.mods);
        this.tellPointer();
        this.button(e.button, true); // điện thoại gửi từng lần bấm, Ubuntu tự nhận ra bấm đúp
        await wait(12);
        this.button(e.button, false);
        await wait(12);
        this.release();
        break;
      case 'key': await this.key(e); break;
      case 'text': await this.text(e.s); break;
      case 'app': this.App('open', String(e.pid)); break;
      case 'carry': { // đưa cửa sổ đang dùng sang màn hình khác
        const w = global.display.focus_window;
        if (w && !w.skip_taskbar && e.monitor < global.display.get_n_monitors() && w.get_monitor() !== e.monitor) w.move_to_monitor(e.monitor);
        break;
      }
      case 'record': this.record(Boolean(e.on)); break;
      case 'lock': Main.screenShield?.lock(true); break;
      case 'wake': this.pointer.notify_relative_motion(now(), 1, 0); this.pointer.notify_relative_motion(now(), -1, 0); break;
      default:
    }
  }

  /**
   * Phím "cmd" trên điện thoại là Ctrl của Ubuntu. Trong Terminal, Ctrl C là dừng lệnh, nên chép thì lấy thẳng phần đang bôi đen,
   * còn dán và đóng thẻ thì thêm Shift.
   */
  async key({ key, mods }) {
    if (key === 'space' && mods.includes('cmd')) { Main.overview.toggle(); return; }
    if (key === 'q' && mods.includes('cmd')) { global.display.focus_window?.delete(global.get_current_time()); return; }
    const all = new Set(mods.map((m) => MODS[m]));
    if (mods.includes('cmd') && TERMINAL.test(global.display.focus_window?.wm_class ?? '')) {
      if (key === 'c') { const picked = await this.read(St.ClipboardType.PRIMARY); if (picked) this.SetClip(picked); return; }
      if ('vw'.includes(key)) all.add('Shift_L');
    }
    const name = KEYS[key] ?? key;
    await this.press([...all, all.has('Shift_L') && name.length === 1 ? name.toUpperCase() : name]);
  }

  /**
   * Ứng dụng nhận chữ ngay, còn phím thì để tới khung hình sau. Vừa xóa xong mà đưa chữ liền thì chữ chen lên trước.
   * Nên chờ ứng dụng báo nội dung ô đã đổi xong. Ứng dụng không báo thì chờ một khoảng cố định.
   */
  async settle() {
    const age = (t) => (now() - (t ?? 0)) / 1000;
    while (age(this.keyed) < 300) {
      const told = this.changed > this.keyed;
      if (told ? age(this.keyed) > 30 && age(this.changed) > 40 : age(this.keyed) > 130) return;
      await wait(5);
    }
  }

  async text(s) {
    for (const part of s.split(/(\r\n|\r|\n|\t)/)) {
      if (!part) continue;
      if (part === '\t') await this.press(['Tab']);
      else if (/^[\r\n]/.test(part)) await this.press(['Return']);
      else await this.write(part);
    }
  }

  /** Chữ đã có dấu sẵn, nên không cho đi qua bộ gõ Telex, VNI của máy. Ô chữ nào nhận thẳng thì đưa thẳng, không thì dán hộ. */
  async write(s) {
    if (Main.inputMethod.currentFocus) {
      await this.settle();
      Main.inputMethod.commit(s);
      await wait(20); // GNOME gom các đoạn chữ gửi sát nhau và chỉ giữ đoạn cuối, nên phải cách một nhịp
      return;
    }
    if (/^[\x20-\x7e]+$/.test(s) && getInputSourceManager().currentSource?.type === 'xkb') {
      for (const c of s) await this.press([c.codePointAt(0)]);
      return;
    }
    const board = St.Clipboard.get_default();
    if (this.restore) GLib.source_remove(this.restore.timer); else this.restore = { had: await this.read() }; // chỉ giữ chữ: giữ dữ liệu dạng khác qua get_content làm sập GNOME
    for (const kind of [St.ClipboardType.CLIPBOARD, St.ClipboardType.PRIMARY]) board.set_text(kind, s);
    await wait(30);
    await this.press(['Shift_L', 'Insert']);
    await wait(120);
    const { had } = this.restore;
    this.restore.timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 1500, () => {
      this.restore = null;
      if (had) this.read().then((t) => { if (t === s) this.SetClip(had); });
      return GLib.SOURCE_REMOVE;
    });
  }

  destroy() {
    if (this.watch) Main.inputMethod.disconnect(this.watch);
    this.raise.forEach((id) => global.display.disconnect(id));
    this.release();
    this.follow(false);
    this.record(false);
    if (this.telling) GLib.source_remove(this.telling);
    if (this.restore) GLib.source_remove(this.restore.timer);
  }
}

export default class DieuKhien extends Extension {
  enable() {
    this.bridge = new Bridge();
    this.bridge.Menu = (json) => this.menu(JSON.parse(json));
    this.object = Gio.DBusExportedObject.wrapJSObject(IFACE, this.bridge);
    this.bridge.onPointer = (i, x, y) => this.object?.emit_signal('Pointer', new GLib.Variant('(idd)', [i, x, y]));
    this.object.export(Gio.DBus.session, '/local/dieukhien/Shell');
    this.name = Gio.bus_own_name_on_connection(Gio.DBus.session, NAME, Gio.BusNameOwnerFlags.NONE, null, null);
    this.button = new PanelMenu.Button(0, 'Điều khiển từ iPhone');
    this.icon = new St.Icon({ icon_name: 'phone-symbolic', style_class: 'system-status-icon' });
    this.button.add_child(this.icon);
    this.menu({ url: '', viewing: false });
    Main.panel.addToStatusArea(this.uuid, this.button);
  }

  menu({ url, viewing }) {
    this.bridge.follow(Boolean(viewing));
    const { menu } = this.button;
    menu.removeAll();
    menu.addAction(viewing ? 'iPhone đang xem máy này' : 'Đang chờ iPhone', () => {}).setSensitive(false);
    if (url) menu.addAction(url, () => {}).setSensitive(false);
    this.icon.opacity = viewing ? 255 : 150;
    for (const [label, id] of [['Ghép điện thoại mới…', 'pair'], ['Gỡ mọi điện thoại…', 'revoke'], ['Khởi động lại', 'restart']]) {
      menu.addAction(label, () => this.object.emit_signal('Chosen', new GLib.Variant('(s)', [id])));
    }
  }

  // Vẫn chạy khi màn hình khóa, để iPhone biết máy đang khóa và hiện ô nhập mật khẩu.
  disable() {
    this.bridge.destroy();
    this.object.unexport();
    Gio.bus_unown_name(this.name);
    this.button.destroy();
    this.bridge = this.object = this.button = this.icon = null;
  }
}
