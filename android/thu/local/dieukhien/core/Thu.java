package local.dieukhien.core;

import java.io.BufferedReader;
import java.io.File;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import java.util.function.Consumer;

/** Chạy phần máy chủ Android trên máy tính với một chiếc điện thoại giả. test/android.test.mjs điều khiển nó qua stdin và stdout. */
public final class Thu {
    static volatile boolean screen = true, control = true, locked = false;

    static void say(Object... pairs) { synchronized (System.out) { System.out.println(Json.write(Json.map(pairs))); System.out.flush(); } }

    public static void main(String[] a) throws Exception {
        File data = new File(a[0]), pages = new File(a[1]);
        Auth auth = new Auth(data);
        PasswordGate gate = new PasswordGate(data);
        Certs certs = new Certs(data, "android-thu.local");
        Device phone = new Device() {
            @Override public Map<String, Object> status() {
                return Json.map("front", Json.map("name", "Chrome", "pid", 0), "displays", List.of(Json.map("id", 1, "name", "Pixel", "w", 1080, "h", 2400)),
                    "locked", locked, "perms", Json.map("screen", screen, "control", control));
            }
            @Override public Map<String, Object> machine() {
                return Json.map("cpu", null, "mem", Json.map("used", 3e9, "total", 8e9), "disk", Json.map("free", 5e10, "total", 1e11), "uptime", 60, "heavy", List.of());
            }
            @Override public void viewing(boolean on) { say("viewing", on); }
            @Override public void input(Map<String, Object> e) { say("input", e); }
        };
        Site site = new Site(data, phone, (p) -> { File f = new File(pages, p); return f.isFile() ? Files.readAllBytes(f.toPath()) : null; }, auth, gate, certs, 0, 0, 400, 700, 150);
        say("port", site.port(), "ca", new String(certs.ca(), StandardCharsets.US_ASCII));
        BufferedReader in = new BufferedReader(new InputStreamReader(System.in, StandardCharsets.UTF_8));
        for (String l; (l = in.readLine()) != null;) {
            Map<String, Object> m = Json.object(l);
            switch ((String) m.get("do")) {
                case "code" -> say("code", auth.startPairing());
                case "password" -> {
                    try { gate.save((String) m.get("pw")); say("saved", true); } catch (IllegalArgumentException err) { say("saved", false, "why", err.getMessage()); }
                }
                case "frame" -> { site.onFrame(java.util.Base64.getDecoder().decode((String) m.get("body"))); say("ok", true); }
                case "set" -> { control = (Boolean) m.get("control"); locked = (Boolean) m.get("locked"); say("ok", true); }
                case "revoke" -> { auth.revokeAll(); gate.clear(); say("ok", true); }
                case "peer" -> {
                    List<Net.Own> own = new ArrayList<>();
                    own.add(new Net.Own((String) m.get("door"), (java.net.Inet4Address) java.net.InetAddress.getByName((String) m.get("ip")), 24, false));
                    say("allowed", Net.allowed(java.net.InetAddress.getByName((String) m.get("peer")), own.get(0).ip(), own));
                }
                case "certpage" -> {
                    Http.Ask ask = new Http.Ask();
                    ask.method = "GET";
                    ask.path = (String) m.get("path");
                    Http.Answer r = site.certificatePage(ask, "https://100.64.0.9:8443");
                    say("status", r.status, "type", r.headers.get("Content-Type"), "body", new String(r.body, StandardCharsets.UTF_8));
                }
                case "edit" -> {
                    TextEdit t = new TextEdit((String) m.get("text"), ((Double) m.get("a")).intValue(), ((Double) m.get("b")).intValue());
                    for (Object s : (List<?>) m.get("steps")) {
                        if (s == null) t.delete(); else if ("<".equals(s)) t.move(-1); else if (">".equals(s)) t.move(1); else t.insert((String) s);
                    }
                    say("text", t.text, "at", t.from);
                }
                case "hands" -> say("log", hands((List<?>) m.get("acts")));
                default -> say("lạ", l);
            }
        }
        site.close();
        System.exit(0);
    }

    /** Chạy một loạt thao tác trên màn hình giả 1000 x 2000 và ghi lại ngón tay đã đi đâu. */
    private static List<Object> hands(List<?> acts) throws InterruptedException {
        ScheduledExecutorService clock = Executors.newSingleThreadScheduledExecutor(), robot = Executors.newSingleThreadScheduledExecutor();
        List<Object> log = new CopyOnWriteArrayList<>();
        Hands h = new Hands(new Hands.Finger() {
            @Override public void go(int x0, int y0, int x1, int y1, int ms, boolean more, boolean hold, Consumer<Boolean> done) {
                log.add(Json.map("go", List.of(x0, y0, x1, y1), "ms", ms, "more", more, "hold", hold));
                robot.schedule(() -> done.accept(true), Math.min(ms, 20), TimeUnit.MILLISECONDS);
            }
            @Override public void tap(int x, int y, int count, int ms, Consumer<Boolean> done) {
                log.add(Json.map("tap", List.of(x, y), "count", count, "ms", ms));
                robot.schedule(() -> done.accept(true), 10, TimeUnit.MILLISECONDS);
            }
            @Override public int width() { return 1000; }
            @Override public int height() { return 2000; }
            @Override public int longPressMs() { return 400; }
            @Override public void edit(List<String> steps) { log.add(Json.map("edit", new ArrayList<>(steps))); }
        }, clock);
        for (Object o : acts) {
            Map<?, ?> e = (Map<?, ?>) o;
            double x = e.get("x") instanceof Double d ? d : 0, y = e.get("y") instanceof Double d ? d : 0;
            switch ((String) e.get("t")) {
                case "tap" -> h.tap(x, y, 1, "right".equals(e.get("button")));
                case "down" -> h.down(x, y);
                case "drag" -> h.move(x, y);
                case "up" -> h.up();
                case "scroll" -> h.scroll(x, y, 0, (Double) e.get("dy"));
                case "text" -> h.edit((String) e.get("s"));
                case "wait" -> Thread.sleep(((Double) e.get("ms")).longValue());
                default -> { }
            }
        }
        Thread.sleep(900);
        clock.shutdownNow();
        robot.shutdownNow();
        return new ArrayList<>(log);
    }
}
