package local.dieukhien.android;

import android.accessibilityservice.AccessibilityService;
import android.accessibilityservice.AccessibilityServiceInfo;
import android.accessibilityservice.GestureDescription;
import android.accessibilityservice.GestureDescription.StrokeDescription;
import android.accessibilityservice.InputMethod;
import android.annotation.TargetApi;
import android.content.pm.PackageManager;
import android.graphics.Path;
import android.graphics.Point;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.view.KeyEvent;
import android.view.ViewConfiguration;
import android.view.accessibility.AccessibilityEvent;
import android.view.accessibility.AccessibilityNodeInfo;
import android.view.accessibility.AccessibilityNodeInfo.AccessibilityAction;
import android.view.inputmethod.SurroundingText;
import java.util.List;
import java.util.Map;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.function.Consumer;
import local.dieukhien.core.Hands;
import local.dieukhien.core.TextEdit;

/** Chạm, vuốt, gõ thay người dùng, qua quyền Trợ năng. Chỉ làm theo iPhone đã đăng nhập, mà máy chủ thì chỉ mở khi đang chia sẻ. */
public final class TouchService extends AccessibilityService implements Hands.Finger {
    static volatile TouchService now;
    volatile String front = "";

    private final Handler main = new Handler(Looper.getMainLooper());
    private final ScheduledExecutorService clock = Executors.newSingleThreadScheduledExecutor();
    private final Hands hands = new Hands(this, clock);
    private StrokeDescription stroke;
    private String secret = ""; // chữ vừa gõ vào ô mật khẩu: Android chỉ cho đọc lại dấu chấm

    @Override protected void onServiceConnected() {
        if (Build.VERSION.SDK_INT >= 33) { // từ Android 13, gõ được như một bàn phím thật
            AccessibilityServiceInfo info = getServiceInfo();
            info.flags |= AccessibilityServiceInfo.FLAG_INPUT_METHOD_EDITOR;
            setServiceInfo(info);
        }
        now = this;
    }

    @Override public void onInterrupt() {}

    @Override public void onDestroy() {
        if (now == this) now = null;
        clock.shutdownNow();
    }

    /** Chỉ ghi tên ứng dụng đang mở, không đọc nội dung. */
    @Override public void onAccessibilityEvent(AccessibilityEvent e) {
        if (e.getPackageName() == null) return;
        String id = e.getPackageName().toString();
        PackageManager pm = getPackageManager();
        try {
            if (pm.getLaunchIntentForPackage(id) != null) front = pm.getApplicationLabel(pm.getApplicationInfo(id, 0)).toString();
        } catch (PackageManager.NameNotFoundException gone) { /* vừa gỡ */ }
    }

    void input(Map<String, Object> e) {
        double x = e.get("x") instanceof Double d ? d : 0, y = e.get("y") instanceof Double d ? d : 0;
        switch ((String) e.get("t")) {
            case "tap" -> hands.tap(x, y, ((Double) e.get("count")).intValue(), "right".equals(e.get("button")));
            case "down" -> hands.down(x, y);
            case "drag" -> hands.move(x, y);
            case "up" -> hands.up();
            case "scroll" -> hands.scroll(x, y, (Double) e.get("dx"), (Double) e.get("dy"));
            case "text" -> hands.edit((String) e.get("s"));
            case "key" -> key((String) e.get("key"), (List<?>) e.get("mods"));
            case "lock" -> hands.run(() -> performGlobalAction(GLOBAL_ACTION_LOCK_SCREEN));
            default -> { }
        }
    }

    // --- Ngón tay ---

    @Override public int width() { return Phone.size(this).x; }
    @Override public int height() { return Phone.size(this).y; }
    @Override public int longPressMs() { return ViewConfiguration.getLongPressTimeout(); }

    private void send(GestureDescription g, Consumer<Boolean> done) {
        boolean sent = dispatchGesture(g, new GestureResultCallback() {
            @Override public void onCompleted(GestureDescription d) { done.accept(true); }
            @Override public void onCancelled(GestureDescription d) { done.accept(false); }
        }, main);
        if (!sent) done.accept(false);
    }

    @Override public void go(int x0, int y0, int x1, int y1, int ms, boolean more, boolean hold, Consumer<Boolean> done) {
        Path p = new Path();
        p.moveTo(x0, y0);
        if (x0 != x1 || y0 != y1) p.lineTo(x1, y1);
        if (more && stroke == null) { done.accept(false); return; }
        StrokeDescription s = more ? stroke.continueStroke(p, 0, ms, hold) : new StrokeDescription(p, 0, ms, hold);
        stroke = hold ? s : null;
        send(new GestureDescription.Builder().addStroke(s).build(), done);
    }

    @Override public void tap(int x, int y, int count, int ms, Consumer<Boolean> done) {
        Path p = new Path();
        p.moveTo(x, y);
        GestureDescription.Builder g = new GestureDescription.Builder();
        for (int i = 0; i < count; i++) g.addStroke(new StrokeDescription(p, i * (ms + 100L), ms));
        send(g.build(), done);
    }

    // --- Chữ ---

    /** Ô đang gõ. Vừa chạm vào thì ứng dụng cần một lúc mới đưa con trỏ vào, nên chờ một chút. */
    private AccessibilityNodeInfo field(int waitMs) {
        for (long end = SystemClock.uptimeMillis() + waitMs;;) {
            AccessibilityNodeInfo n = findFocus(AccessibilityNodeInfo.FOCUS_INPUT);
            if (n != null && n.refresh() && n.isEditable()) return n;
            if (SystemClock.uptimeMillis() > end) return null;
            SystemClock.sleep(50);
        }
    }

    private static String textOf(AccessibilityNodeInfo n) { return n.isShowingHintText() || n.getText() == null ? "" : n.getText().toString(); }

    @Override public void edit(List<String> steps) {
        AccessibilityNodeInfo n = field(600);
        if (Build.VERSION.SDK_INT >= 33 && Keyboard.edit(this, steps)) return;
        if (n == null) return;
        String text = textOf(n);
        boolean hidden = n.isPassword();
        if (!hidden || secret.length() != text.length()) secret = "";
        TextEdit t = hidden ? new TextEdit(secret, -1, -1) : new TextEdit(text, n.getTextSelectionStart(), n.getTextSelectionEnd());
        for (String s : steps) if (s == null) t.delete(); else t.insert(s);
        if (hidden) secret = t.text;
        Bundle b = new Bundle();
        b.putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, t.text);
        if (n.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, b)) select(n, t.from, t.to);
    }

    private static void select(AccessibilityNodeInfo n, int from, int to) {
        Bundle b = new Bundle();
        b.putInt(AccessibilityNodeInfo.ACTION_ARGUMENT_SELECTION_START_INT, from);
        b.putInt(AccessibilityNodeInfo.ACTION_ARGUMENT_SELECTION_END_INT, to);
        n.performAction(AccessibilityNodeInfo.ACTION_SET_SELECTION, b);
    }

    // --- Phím ---

    private void key(String key, List<?> mods) {
        if (mods.isEmpty() && key.equals("delete")) hands.edit(null);
        else if (mods.isEmpty() && key.equals("space")) hands.edit(" ");
        else if (mods.isEmpty() && key.length() == 1) hands.edit(key);
        else if (key.startsWith("page")) hands.scroll(0.5, 0.5, 0, height() * (key.equals("pageup") ? 0.7 : -0.7));
        else hands.run(() -> press(key, mods.contains("cmd") || mods.contains("ctrl"), mods.contains("shift")));
    }

    private void press(String key, boolean ctrl, boolean shift) {
        switch (key) {
            case "back", "escape" -> { performGlobalAction(GLOBAL_ACTION_BACK); return; }
            case "home" -> { performGlobalAction(GLOBAL_ACTION_HOME); return; }
            case "recents" -> { performGlobalAction(GLOBAL_ACTION_RECENTS); return; }
            default -> { }
        }
        AccessibilityNodeInfo n = field(300);
        if (ctrl && n != null) {
            switch (key) {
                case "a" -> { select(n, 0, textOf(n).length()); return; }
                case "c" -> { n.performAction(AccessibilityNodeInfo.ACTION_COPY); return; }
                case "x" -> { n.performAction(AccessibilityNodeInfo.ACTION_CUT); return; }
                case "v" -> { n.performAction(AccessibilityNodeInfo.ACTION_PASTE); return; }
                default -> { }
            }
        }
        if (Build.VERSION.SDK_INT >= 33) {
            if (Keyboard.press(this, key, ctrl, shift)) return;
            int arrow = switch (key) {
                case "up" -> GLOBAL_ACTION_DPAD_UP;
                case "down" -> GLOBAL_ACTION_DPAD_DOWN;
                case "left" -> GLOBAL_ACTION_DPAD_LEFT;
                case "right" -> GLOBAL_ACTION_DPAD_RIGHT;
                default -> 0;
            };
            if (n == null && arrow != 0) performGlobalAction(arrow);
        }
        if (n == null) return;
        switch (key) {
            case "return" -> { if (n.isMultiLine()) edit(List.of("\n")); else n.performAction(AccessibilityAction.ACTION_IME_ENTER.getId()); }
            case "left", "right" -> {
                TextEdit t = new TextEdit(textOf(n), n.getTextSelectionStart(), n.getTextSelectionEnd());
                t.move(key.equals("left") ? -1 : 1);
                select(n, t.from, t.to);
            }
            case "up", "down" -> {
                Bundle b = new Bundle();
                b.putInt(AccessibilityNodeInfo.ACTION_ARGUMENT_MOVEMENT_GRANULARITY_INT, AccessibilityNodeInfo.MOVEMENT_GRANULARITY_LINE);
                n.performAction(key.equals("up") ? AccessibilityNodeInfo.ACTION_PREVIOUS_AT_MOVEMENT_GRANULARITY : AccessibilityNodeInfo.ACTION_NEXT_AT_MOVEMENT_GRANULARITY, b);
            }
            default -> { }
        }
    }

    /** Từ Android 13: nối thẳng vào ô chữ như một bàn phím. Chạy được cả ở những ô không cho đặt chữ, và không cần thay cả ô. */
    @TargetApi(33)
    private static final class Keyboard {
        private static InputMethod.AccessibilityInputConnection line(TouchService s) {
            InputMethod m = s.getInputMethod();
            return m == null || !m.getCurrentInputStarted() ? null : m.getCurrentInputConnection();
        }

        static boolean edit(TouchService service, List<String> steps) {
            InputMethod.AccessibilityInputConnection c = line(service);
            if (c == null) return false;
            SurroundingText around = c.getSurroundingText(4000, 0, 0);
            if (around == null) { // ô không cho đọc: gửi từng cái một
                for (String s : steps) if (s == null) press(service, "delete", false, false); else c.commitText(s, 1, null);
                return true;
            }
            int a = Math.min(around.getSelectionStart(), around.getSelectionEnd()), b = Math.max(around.getSelectionStart(), around.getSelectionEnd());
            String before = around.getText().subSequence(0, Math.max(0, Math.min(a, around.getText().length()))).toString();
            int i = 0;
            if (a != b) { // đang bôi đen: bước đầu tiên thay phần đó
                String first = steps.get(i++);
                c.commitText(first == null ? "" : first, 1, null);
                if (first != null) before += first;
            }
            TextEdit t = new TextEdit(before, -1, -1);
            for (; i < steps.size(); i++) if (steps.get(i) == null) t.delete(); else t.insert(steps.get(i));
            int same = TextEdit.same(before, t.text);
            if (before.length() > same) c.deleteSurroundingText(before.length() - same, 0);
            if (t.text.length() > same) c.commitText(t.text.substring(same), 1, null);
            return true;
        }

        static boolean press(TouchService service, String key, boolean ctrl, boolean shift) {
            InputMethod.AccessibilityInputConnection c = line(service);
            int code = switch (key) {
                case "return" -> KeyEvent.KEYCODE_ENTER;
                case "tab" -> KeyEvent.KEYCODE_TAB;
                case "delete" -> KeyEvent.KEYCODE_DEL;
                case "left" -> KeyEvent.KEYCODE_DPAD_LEFT;
                case "right" -> KeyEvent.KEYCODE_DPAD_RIGHT;
                case "up" -> KeyEvent.KEYCODE_DPAD_UP;
                case "down" -> KeyEvent.KEYCODE_DPAD_DOWN;
                case "z" -> KeyEvent.KEYCODE_Z;
                case "s" -> KeyEvent.KEYCODE_S;
                default -> 0;
            };
            if (c == null || code == 0) return false;
            int meta = (ctrl ? KeyEvent.META_CTRL_ON | KeyEvent.META_CTRL_LEFT_ON : 0) | (shift ? KeyEvent.META_SHIFT_ON | KeyEvent.META_SHIFT_LEFT_ON : 0);
            long t = SystemClock.uptimeMillis();
            c.sendKeyEvent(new KeyEvent(t, t, KeyEvent.ACTION_DOWN, code, 0, meta));
            c.sendKeyEvent(new KeyEvent(t, t, KeyEvent.ACTION_UP, code, 0, meta));
            return true;
        }
    }
}
