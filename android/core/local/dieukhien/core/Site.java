package local.dieukhien.core;

import java.io.Closeable;
import java.io.File;
import java.io.IOException;
import java.net.InetAddress;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Deque;
import java.util.List;
import java.util.Map;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.TimeUnit;
import java.util.regex.Pattern;

/** Máy chủ cho iPhone: cùng địa chỉ và cùng rào an toàn như server/app.mjs, chỉ gồm phần Android làm được. */
public final class Site implements Closeable {
    /** Đọc một tệp của trang web, null nếu không có. */
    public interface Pages { byte[] read(String path) throws IOException; }

    private static final String COOKIE = "__Host-dkm";
    private static final Pattern FILE = Pattern.compile("/(?:fonts/)?[a-z0-9-]+\\.(html|js|css|png|webp|woff2|webmanifest)");
    private static final Map<String, String> TYPES = Map.of("html", "text/html; charset=utf-8", "js", "text/javascript; charset=utf-8", "css", "text/css; charset=utf-8",
        "png", "image/png", "webp", "image/webp", "woff2", "font/woff2", "webmanifest", "application/manifest+json");
    private static final Map<String, Object> CAN = Json.map("pad", false, "chat", false, "command", false, "files", false);

    private record Frame(long seq, byte[] jpeg) {}

    private final Device device;
    private final Pages pages;
    private final Certs certs;
    private final Auth auth;
    private final PasswordGate password;
    private final Http web;
    private final ScheduledExecutorService clock = Executors.newSingleThreadScheduledExecutor((r) -> { Thread t = new Thread(r, "dieu-khien-nhip"); t.setDaemon(true); return t; });
    private final Deque<Map<String, Object>> history = new ArrayDeque<>();
    private final Object frames = new Object();
    private final int certPort;
    private final long frameWaitMs, idleMs, dragMs;
    private Frame frame;
    private long seq = System.currentTimeMillis(); // mở lại máy chủ thì số vẫn lớn hơn lần trước, iPhone không bỏ sót hình
    private int waiting;
    private long lastWanted;
    private boolean viewing;
    private ScheduledFuture<?> letGo;
    private Http certPage;
    private String certAt;
    private String certFailed;

    public Site(File data, Device device, Pages pages, Auth auth, PasswordGate password, Certs certs, int port) throws IOException {
        this(data, device, pages, auth, password, certs, port, 8442, 20_000, 8_000, 4_000);
    }

    /** certPort 0: không mở trang chứng chỉ, để bộ thử không chiếm cổng thật của máy đang chạy nó. */
    Site(File data, Device device, Pages pages, Auth auth, PasswordGate password, Certs certs, int port, int certPort, long frameWaitMs, long idleMs, long dragMs) throws IOException {
        this.device = device;
        this.pages = pages;
        this.auth = auth;
        this.password = password;
        this.certs = certs;
        this.certPort = certPort;
        this.frameWaitMs = frameWaitMs;
        this.idleMs = idleMs;
        this.dragMs = dragMs;
        web = new Http(InetAddress.getByAddress(new byte[4]), port, () -> certs.context(Net.addresses()), true, this::handle);
        clock.scheduleWithFixedDelay(this::tick, 0, Math.min(2000, idleMs / 2), TimeUnit.MILLISECONDS);
    }

    public int port() { return web.port(); }

    private void tick() {
        try {
            note(device.status());
            boolean on;
            synchronized (frames) {
                on = waiting > 0 || System.currentTimeMillis() - lastWanted < idleMs;
                if (!on) frame = null; // không giữ hình cũ trong bộ nhớ
            }
            if (on != viewing) device.viewing(viewing = on);
            serveCertificate();
        } catch (Exception err) { System.err.println("Lỗi nhịp đều: " + err); }
    }

    /** Có hình mới. */
    public void onFrame(byte[] jpeg) {
        synchronized (frames) {
            frame = new Frame(++seq, jpeg);
            frames.notifyAll();
        }
    }

    /** Hình cũ không còn đúng: vừa dừng chia sẻ. */
    public void forgetFrame() { synchronized (frames) { frame = null; } }

    private void note(Map<String, Object> mac) {
        boolean locked = Boolean.TRUE.equals(mac.get("locked"));
        Map<?, ?> front = (Map<?, ?>) mac.get("front");
        Object name = locked || front == null ? null : front.get("name");
        if (!locked && (name == null || "".equals(name))) return;
        Object title = locked ? null : front.get("title");
        long now = System.currentTimeMillis();
        synchronized (history) {
            Map<String, Object> top = history.peekFirst();
            if (top != null && java.util.Objects.equals(top.get("name"), name)) {
                if (title != null) top.put("title", title);
                top.put("last", now);
                return;
            }
            history.addFirst(Json.map("name", name, "title", title, "start", now, "last", now));
            while (history.size() > 40) history.removeLast();
        }
    }

    // --- Trang chứng chỉ: chỉ mở ở địa chỉ Tailscale, vì đường đó đã được mã hóa. Trong Wi-Fi thường, người khác có thể tráo chứng chỉ giữa đường. ---

    private void serveCertificate() {
        if (certPort == 0) return;
        String ip = Net.tailscale();
        if (java.util.Objects.equals(ip, certAt)) return;
        if (certPage != null) certPage.close();
        certPage = null;
        certAt = null;
        if (ip == null) return;
        try {
            certPage = new Http(InetAddress.getByName(ip), certPort, null, true, (ask) -> certificatePage(ask, "https://" + ip + ":" + port()));
            certAt = ip;
            certFailed = null;
        } catch (IOException err) { // nhịp sau thử lại, nhưng chỉ báo một lần
            if (!ip.equals(certFailed)) System.err.println("Không mở được trang chứng chỉ: " + err.getMessage());
            certFailed = ip;
        }
    }

    Http.Answer certificatePage(Http.Ask ask, String home) throws IOException {
        boolean crt = ask.path.equals("/chung-chi.crt");
        if (!ask.method.equals("GET") || !crt && !ask.path.equals("/")) return new Http.Answer(404, new byte[0], null);
        String page = """
            <!DOCTYPE html><html lang="vi"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Nối iPhone với điện thoại Android</title>
            <style>body{font:17px/1.5 -apple-system,sans-serif;max-width:34rem;margin:0 auto;padding:2rem 1.25rem;color:#101013}a.b{display:block;background:#c8102e;color:#fff;text-align:center;padding:.9rem;border-radius:.6rem;text-decoration:none;font-weight:600}li{margin:.8rem 0}</style>
            <h1>Nối iPhone với điện thoại Android</h1>
            <ol><li><a class="b" href="/chung-chi.crt">Tải chứng chỉ</a>Safari hỏi thì chọn Cho phép.</li>
            <li>Mở Cài đặt, bấm <b>Đã tải về hồ sơ</b> ở trên cùng, chọn Cài đặt.</li>
            <li>Vào Cài đặt chung, Giới thiệu, Cài đặt tin cậy chứng nhận, bật <b>Dieu Khien Android</b>.</li>
            <li>Quay lại đây, <a href="HOME">mở điện thoại Android</a>. Bấm Chia sẻ, chọn Thêm vào MH chính.</li></ol></html>""".replace("HOME", home);
        return new Http.Answer(200, crt ? certs.ca() : page.getBytes(StandardCharsets.UTF_8), crt ? "application/x-x509-ca-cert" : "text/html; charset=utf-8")
            .with("Cache-Control", "no-store").with("X-Content-Type-Options", "nosniff");
    }

    // --- Trả lời ---

    private static Http.Answer safe(Http.Answer a) {
        return a.with("Content-Security-Policy", "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' blob:; font-src 'self'; connect-src 'self'; manifest-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'")
            .with("X-Content-Type-Options", "nosniff").with("Referrer-Policy", "no-referrer").with("Cache-Control", "no-store");
    }

    private static Http.Answer reply(int status, Object... pairs) { return safe(new Http.Answer(status, Json.write(Json.map(pairs)).getBytes(StandardCharsets.UTF_8), "application/json")); }
    private static Http.Answer nothing() { return safe(new Http.Answer(204, new byte[0], null)); }
    private static Http.Answer error(int status, String why) { return reply(status, "error", why); }
    private static Http.Answer signed(Http.Answer a, String token) {
        return a.with("Set-Cookie", COOKIE + "=" + token + "; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=34560000");
    }

    private static String token(Http.Ask ask) {
        for (String c : ask.header("cookie").split(";\\s*")) if (c.startsWith(COOKIE + "=")) return c.substring(COOKIE.length() + 1);
        return null;
    }

    Http.Answer handle(Http.Ask ask) throws Exception {
        String path = ask.path.equals("/") ? "/index.html" : ask.path;
        boolean get = ask.method.equals("GET"), post = ask.method.equals("POST");
        if (get && FILE.matcher(path).matches()) {
            byte[] body = pages.read(path.substring(1));
            return body == null ? error(404, "not_found") : safe(new Http.Answer(200, body, TYPES.get(path.substring(path.lastIndexOf('.') + 1))));
        }
        if (!path.startsWith("/api/")) return error(404, "not_found");
        // Trang web khác không gửi lệnh thay iPhone được.
        if (post && !ask.header("origin").equals("https://" + ask.header("host"))) return error(403, "bad_origin");
        if (post && path.equals("/api/pair")) return pair(ask.json());
        if (get && path.equals("/api/login")) return reply(200, "password", password.isSet());

        String token = token(ask);
        if (!auth.verify(token)) return error(401, "not_paired");
        if (get && path.equals("/api/frame")) return frame(ask);
        if (get && path.equals("/api/status")) {
            Map<String, Object> mac = Json.map("t", "status", "apps", List.of(), "idle", 0);
            mac.putAll(device.status());
            note(mac);
            List<Object> past = new ArrayList<>();
            synchronized (history) { for (Map<String, Object> h : history) past.add(Json.map("name", h.get("name"), "title", h.get("title"), "start", h.get("start"), "last", h.get("last"))); }
            return signed(reply(200, "mac", mac, "history", past, "machine", device.machine(), "now", System.currentTimeMillis(), "os", "android", "can", CAN), token);
        }
        if (post && path.equals("/api/input")) {
            Map<String, Object> body = ask.json();
            List<Map<String, Object>> events = body == null ? null : Events.clean(body.get("events"));
            if (events == null) return error(400, "bad_events");
            if (!(device.status().get("perms") instanceof Map<?, ?> p) || !Boolean.TRUE.equals(p.get("control"))) return error(409, "no_control_permission");
            input(events);
            return nothing();
        }
        return error(404, "not_found");
    }

    private Http.Answer pair(Map<String, Object> body) throws IOException {
        String name = body != null && body.get("name") instanceof String n ? n : null;
        if (body != null && body.get("password") instanceof String pw) {
            long wait = password.check(pw);
            if (wait == 0) return signed(reply(200, "ok", true), auth.addDevice(name));
            return wait > 0 ? reply(429, "error", "wait", "wait", wait) : reply(403, "error", "bad_password", "wait", 0);
        }
        String token = auth.pair(body != null && body.get("code") instanceof String c ? c : "", name);
        return token == null ? error(403, "bad_code") : signed(reply(200, "ok", true), token);
    }

    private Http.Answer frame(Http.Ask ask) throws InterruptedException {
        String after = ask.query.getOrDefault("after", "0"), display = ask.query.getOrDefault("display", "");
        if (!after.matches("\\d{1,15}") || !display.matches("\\d{1,10}")) return error(400, "bad_request");
        boolean known = false;
        for (Object d : (List<?>) device.status().get("displays")) known |= ((Number) ((Map<?, ?>) d).get("id")).longValue() == Long.parseLong(display);
        if (!known) return error(404, "no_display");
        long seen = Long.parseLong(after);
        synchronized (frames) {
            waiting++;
            lastWanted = System.currentTimeMillis();
        }
        if (!viewing) clock.execute(this::tick); // mở hình ngay, khỏi chờ nhịp sau
        synchronized (frames) {
            try {
                long end = System.currentTimeMillis() + frameWaitMs;
                for (long left; (frame == null || frame.seq <= seen) && (left = end - System.currentTimeMillis()) > 0;) frames.wait(left);
                Frame f = frame;
                return f == null || f.seq <= seen ? nothing() : safe(new Http.Answer(200, f.jpeg, "image/jpeg")).with("X-Seq", String.valueOf(f.seq));
            } finally {
                waiting--;
                lastWanted = System.currentTimeMillis();
            }
        }
    }

    private synchronized void input(List<Map<String, Object>> events) {
        for (Map<String, Object> e : events) {
            device.input(e);
            // Mất mạng giữa lúc kéo thả thì tự nhấc ngón tay.
            String t = (String) e.get("t");
            if (!t.equals("down") && !t.equals("drag") && !t.equals("up")) continue;
            if (letGo != null) letGo.cancel(false);
            letGo = t.equals("up") ? null : clock.schedule(() -> device.input(Json.map("t", "up")), dragMs, TimeUnit.MILLISECONDS);
        }
    }

    @Override public void close() {
        clock.shutdownNow();
        web.close();
        if (certPage != null) certPage.close();
    }
}
