package local.dieukhien.core;

import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Deque;
import java.util.List;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.TimeUnit;
import java.util.function.Consumer;

/**
 * Đổi thao tác từ iPhone thành ngón tay trên màn hình Android. Android chỉ cho một cử chỉ mỗi lúc, cử chỉ mới sẽ hủy cử chỉ đang dở,
 * nên mọi việc xếp hàng và làm lần lượt. Cuộn và kéo là một ngón giữ nguyên trên màn hình, đi từng đoạn ngắn.
 */
public final class Hands {
    public interface Finger {
        /** Đi một đoạn. more: đoạn trước còn giữ ngón; hold: xong đoạn này vẫn giữ. Phải gọi done đúng một lần: true là trọn vẹn. */
        void go(int x0, int y0, int x1, int y1, int ms, boolean more, boolean hold, Consumer<Boolean> done);
        void tap(int x, int y, int count, int ms, Consumer<Boolean> done);
        int width();
        int height();
        /** Giữ bao lâu thì Android coi là nhấn giữ. */
        int longPressMs();
        /** Gõ cả loạt vào ô đang chọn. null là xóa một chữ. */
        void edit(List<String> steps);
    }

    private enum Kind { TAP, DOWN, MOVE, UP, SCROLL, RUN }

    private static final class Op {
        final Kind kind;
        double x, y, dx, dy;
        int count;
        boolean hold;
        Runnable run;
        List<String> steps;
        Op(Kind kind) { this.kind = kind; }
    }

    private static final int STEP_MS = 30;
    private static final int LIFT_MS = 60;   // đứng yên một chút rồi mới nhấc, để trang không tự trôi thêm: iPhone đã tự gửi phần trôi
    private static final int REST_MS = 150;

    private final Finger finger;
    private final ScheduledExecutorService clock;
    private final Deque<Op> line = new ArrayDeque<>();
    private boolean busy, dragging, scrolling;
    private int x, y;
    private ScheduledFuture<?> rest;

    public Hands(Finger finger, ScheduledExecutorService clock) { this.finger = finger; this.clock = clock; }

    private Op at(Kind kind, double px, double py) {
        Op o = new Op(kind);
        o.x = Math.min(finger.width() - 1, px * finger.width());
        o.y = Math.min(finger.height() - 1, py * finger.height());
        return o;
    }

    public synchronized void tap(double px, double py, int count, boolean hold) {
        Op o = at(Kind.TAP, px, py);
        o.count = count;
        o.hold = hold;
        add(o);
    }

    public synchronized void down(double px, double py) { add(at(Kind.DOWN, px, py)); }
    public synchronized void up() { add(new Op(Kind.UP)); }

    public synchronized void move(double px, double py) {
        Op o = at(Kind.MOVE, px, py), last = line.peekLast();
        if (last != null && last.kind == Kind.MOVE) { last.x = o.x; last.y = o.y; } else add(o);
    }

    public synchronized void scroll(double px, double py, double dx, double dy) {
        Op last = line.peekLast();
        if (last != null && last.kind == Kind.SCROLL) { last.dx += dx; last.dy += dy; return; }
        Op o = at(Kind.SCROLL, px, py);
        o.dx = dx;
        o.dy = dy;
        add(o);
    }

    /** Việc khác (gõ chữ, bấm phím) cũng phải chờ tới lượt: chạm vào ô xong rồi mới gõ. */
    public synchronized void run(Runnable r) {
        Op o = new Op(Kind.RUN);
        o.run = r;
        add(o);
    }

    /** Gõ s, hoặc xóa một chữ nếu s là null. Các lần gõ liền nhau được gộp lại, vì mỗi lần đưa chữ vào ô đều tốn thời gian. */
    public synchronized void edit(String s) {
        Op last = line.peekLast();
        if (last != null && last.steps != null) { last.steps.add(s); return; }
        Op o = new Op(Kind.RUN);
        List<String> steps = new ArrayList<>();
        steps.add(s);
        o.steps = steps;
        o.run = () -> finger.edit(steps);
        add(o);
    }

    private void add(Op o) {
        line.add(o);
        next();
    }

    private void go(int nx, int ny, int ms, boolean more, boolean hold) {
        busy = true;
        int ox = more ? x : nx, oy = more ? y : ny;
        x = nx;
        y = ny;
        finger.go(ox, oy, nx, ny, ms, more, hold, this::done);
    }

    private synchronized void done(boolean ok) {
        busy = false;
        if (!ok) dragging = scrolling = false; // người cầm máy vừa chạm vào màn hình: Android bỏ ngón của ta ra
        next();
    }

    private void lift() {
        scrolling = dragging = false;
        go(x, y, LIFT_MS, true, false);
    }

    private static int clamp(double v, double min, double max) { return (int) Math.round(Math.max(min, Math.min(max, v))); }

    private synchronized void next() {
        if (rest != null) { rest.cancel(false); rest = null; }
        while (!busy) {
            Op o = line.peek();
            if (o == null) {
                if (scrolling) rest = clock.schedule(this::settle, REST_MS, TimeUnit.MILLISECONDS);
                return;
            }
            if (scrolling && o.kind != Kind.SCROLL || dragging && o.kind != Kind.MOVE && o.kind != Kind.UP) { lift(); return; }
            line.poll();
            switch (o.kind) {
                case TAP -> {
                    busy = true;
                    finger.tap(clamp(o.x, 0, 1e5), clamp(o.y, 0, 1e5), o.count, o.hold ? finger.longPressMs() + 200 : 50, this::done);
                }
                case DOWN -> { // giữ đủ lâu rồi mới kéo, nhờ vậy nhấc được biểu tượng và bôi đen được chữ
                    dragging = true;
                    go(clamp(o.x, 0, 1e5), clamp(o.y, 0, 1e5), finger.longPressMs() + 100, false, true);
                }
                case MOVE -> { if (dragging) go(clamp(o.x, 0, 1e5), clamp(o.y, 0, 1e5), STEP_MS, true, true); }
                case UP -> { if (dragging) lift(); }
                case RUN -> {
                    busy = true;
                    clock.execute(() -> {
                        try { o.run.run(); } catch (RuntimeException err) { System.err.println("Thao tác lỗi: " + err); }
                        done(true);
                    });
                }
                case SCROLL -> scroll(o);
            }
        }
    }

    private synchronized void settle() { if (!busy && scrolling && line.isEmpty()) lift(); }

    /** Tránh sát mép: vuốt từ mép là mở thanh thông báo, quay lại hoặc về màn hình chính. */
    private void scroll(Op o) {
        if (Math.abs(o.dx) < 1 && Math.abs(o.dy) < 1) return;
        int w = finger.width(), h = finger.height();
        double left = w * 0.08, right = w * 0.92, top = h * 0.1, bottom = h * 0.9;
        if (!scrolling) {
            // Đặt ngón ở phía còn nhiều chỗ để đi.
            double room = 0.3;
            int sx = clamp(o.x, o.dx < 0 ? w * room : left, o.dx > 0 ? w * (1 - room) : right);
            int sy = clamp(o.y, o.dy < 0 ? h * room : top, o.dy > 0 ? h * (1 - room) : bottom);
            scrolling = true;
            line.addFirst(o);
            go(sx, sy, 10, false, true);
            return;
        }
        int tx = clamp(x + o.dx, left, right), ty = clamp(y + o.dy, top, bottom);
        double restX = x + o.dx - tx, restY = y + o.dy - ty;
        if (Math.abs(restX) >= 1 || Math.abs(restY) >= 1) { // hết chỗ: nhấc lên, đặt lại rồi đi tiếp phần còn thiếu
            if (tx == x && ty == y) { line.addFirst(o); lift(); return; }
            o.dx = restX;
            o.dy = restY;
            line.addFirst(o);
        }
        go(tx, ty, STEP_MS, true, true);
    }
}
