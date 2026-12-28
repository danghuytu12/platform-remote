package local.dieukhien.core;

import java.io.BufferedInputStream;
import java.io.BufferedOutputStream;
import java.io.Closeable;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import javax.net.ssl.SSLContext;
import javax.net.ssl.SSLSocket;

/** Máy chủ web nhỏ, chỉ có phần cần dùng. Mỗi kết nối một luồng, có giới hạn số kết nối, thời gian chờ và cỡ nội dung. */
final class Http implements Closeable {
    interface Handler { Answer handle(Ask ask) throws Exception; }
    interface Tls { SSLContext get() throws IOException, GeneralSecurityException; }

    private static final int MAX_OPEN = 64;
    private static final int MAX_EACH = 16; // Safari mở tối đa 6 kết nối tới một nơi
    private static final int MAX_HEAD = 16_384;
    private static final int IDLE_MS = 30_000;

    static final class Ask {
        String method, path;
        final Map<String, String> query = new HashMap<>();
        final Map<String, String> headers = new HashMap<>();
        byte[] body = new byte[0];
        boolean tooBig;

        String header(String name) { return headers.getOrDefault(name, ""); }
        Map<String, Object> json() { return tooBig ? null : Json.object(new String(body, StandardCharsets.UTF_8)); }
    }

    static final class Answer {
        final int status;
        final byte[] body;
        final Map<String, String> headers = new LinkedHashMap<>();

        Answer(int status, byte[] body, String type) {
            this.status = status;
            this.body = body;
            if (type != null) headers.put("Content-Type", type);
        }

        Answer with(String name, String value) { headers.put(name, value); return this; }
    }

    private final ServerSocket door;
    private final Tls tls;
    private final Handler handler;
    private final boolean checkPeer;
    private final Set<Socket> open = ConcurrentHashMap.newKeySet();

    /** tls là null thì chạy không mã hóa, chỉ dành cho trang chứng chỉ. */
    Http(InetAddress ip, int port, Tls tls, boolean checkPeer, Handler handler) throws IOException {
        this.tls = tls;
        this.handler = handler;
        this.checkPeer = checkPeer;
        door = new ServerSocket();
        door.setReuseAddress(true);
        door.bind(new InetSocketAddress(ip, port), 50);
        Thread t = new Thread(this::welcome, "dieu-khien-cua-" + port);
        t.setDaemon(true);
        t.start();
    }

    int port() { return door.getLocalPort(); }

    private void welcome() {
        while (!door.isClosed()) {
            Socket s;
            try { s = door.accept(); } catch (IOException err) {
                if (!door.isClosed()) try { Thread.sleep(200); } catch (InterruptedException stop) { return; }
                continue;
            }
            int same = 0;
            for (Socket o : open) if (s.getInetAddress().equals(o.getInetAddress())) same++;
            if (open.size() >= MAX_OPEN || same >= MAX_EACH || checkPeer && !Net.allowed(s.getInetAddress(), s.getLocalAddress(), Net.own())) { shut(s); continue; }
            open.add(s);
            Thread t = new Thread(() -> serve(s), "dieu-khien-khach");
            t.setDaemon(true);
            t.start();
        }
    }

    private static void shut(Closeable c) { try { c.close(); } catch (IOException err) { /* đã đóng */ } }

    private void serve(Socket raw) {
        Socket s = raw;
        try {
            raw.setSoTimeout(IDLE_MS);
            raw.setTcpNoDelay(true);
            if (tls != null) {
                SSLSocket safe = (SSLSocket) tls.get().getSocketFactory().createSocket(raw, null, raw.getPort(), true);
                s = safe;
                safe.setUseClientMode(false);
                safe.setEnabledProtocols(new String[] { "TLSv1.2", "TLSv1.3" });
                safe.startHandshake();
            }
            InputStream in = new BufferedInputStream(s.getInputStream());
            OutputStream out = new BufferedOutputStream(s.getOutputStream(), 32_768);
            while (one(in, out)) { /* giữ kết nối cho yêu cầu sau */ }
        } catch (IOException | GeneralSecurityException err) {
            // iPhone ngắt giữa chừng là chuyện thường
        } finally {
            open.remove(raw);
            shut(s);
            shut(raw);
        }
    }

    private static String line(InputStream in, int[] left) throws IOException {
        StringBuilder b = new StringBuilder();
        for (int c; (c = in.read()) != '\n';) {
            if (c < 0 || --left[0] < 0) return null;
            if (c != '\r') b.append((char) c);
        }
        return b.toString();
    }

    private boolean one(InputStream in, OutputStream out) throws IOException {
        int[] left = { MAX_HEAD };
        String first = line(in, left);
        if (first == null) return false;
        String[] p = first.split(" ");
        if (p.length != 3 || !p[2].startsWith("HTTP/1.") || !p[1].startsWith("/")) return refuse(out);
        Ask ask = new Ask();
        ask.method = p[0];
        while (true) {
            String l = line(in, left);
            if (l == null) return false;
            if (l.isEmpty()) break;
            int colon = l.indexOf(':');
            if (colon < 1 || ask.headers.put(l.substring(0, colon).toLowerCase(java.util.Locale.ROOT), l.substring(colon + 1).trim()) != null) return refuse(out);
        }
        if (ask.headers.containsKey("transfer-encoding") || !ask.headers.getOrDefault("content-length", "0").matches("\\d{1,12}")) return refuse(out);
        long size = Long.parseLong(ask.headers.getOrDefault("content-length", "0"));
        ask.tooBig = size > 65_536;
        if (!ask.tooBig) {
            byte[] body = new byte[(int) size];
            for (int at = 0; at < body.length;) {
                int n = in.read(body, at, body.length - at);
                if (n < 0) return false;
                at += n;
            }
            ask.body = body;
        }
        boolean stay = !ask.tooBig && p[2].equals("HTTP/1.1") && !ask.header("connection").equalsIgnoreCase("close");
        Answer a;
        try {
            int q = p[1].indexOf('?');
            ask.path = URLDecoder.decode(q < 0 ? p[1] : p[1].substring(0, q), "UTF-8");
            for (String pair : q < 0 ? new String[0] : p[1].substring(q + 1).split("&")) {
                int eq = pair.indexOf('=');
                if (eq > 0) ask.query.put(URLDecoder.decode(pair.substring(0, eq), "UTF-8"), URLDecoder.decode(pair.substring(eq + 1), "UTF-8"));
            }
            a = handler.handle(ask);
        } catch (IllegalArgumentException err) {
            return refuse(out);
        } catch (Exception err) {
            System.err.println("Lỗi khi trả lời " + ask.path + ": " + err);
            a = new Answer(500, "{\"error\":\"server_error\"}".getBytes(StandardCharsets.UTF_8), "application/json");
        }
        send(out, a, stay);
        return stay;
    }

    private boolean refuse(OutputStream out) throws IOException {
        send(out, new Answer(400, new byte[0], null), false);
        return false;
    }

    private static void send(OutputStream out, Answer a, boolean stay) throws IOException {
        StringBuilder h = new StringBuilder("HTTP/1.1 ").append(a.status).append(a.status < 300 ? " OK\r\n" : " Error\r\n");
        a.headers.forEach((k, v) -> h.append(k).append(": ").append(v).append("\r\n"));
        if (a.status != 204) h.append("Content-Length: ").append(a.body.length).append("\r\n");
        h.append("Connection: ").append(stay ? "keep-alive" : "close").append("\r\n\r\n");
        out.write(h.toString().getBytes(StandardCharsets.ISO_8859_1));
        if (a.status != 204) out.write(a.body);
        out.flush();
    }

    @Override public void close() {
        shut(door);
        for (Socket s : open) shut(s);
    }

}
