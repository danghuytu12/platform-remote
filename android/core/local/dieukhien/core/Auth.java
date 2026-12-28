package local.dieukhien.core;

import java.io.File;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import java.util.function.LongSupplier;

/** Ghép đôi: mã 8 số dùng một lần, đổi lấy khóa dài lưu trong cookie. Trên máy chỉ có bản băm của khóa. Giống server/auth.mjs. */
public final class Auth {
    static final long CODE_MS = 5 * 60_000;
    private static final int MAX_WRONG = 5;
    private final SecureRandom random = new SecureRandom();
    private final File file;
    private final LongSupplier now;
    private final List<Object> devices = new ArrayList<>();
    private byte[] code;
    private long expires;
    private int wrong;

    public Auth(File dir) throws IOException { this(dir, System::currentTimeMillis); }

    Auth(File dir, LongSupplier now) throws IOException {
        this.now = now;
        file = new File(dir, "devices.json");
        String saved = Store.text(file);
        if (saved != null) {
            if (!(Json.parse(saved) instanceof List<?> l)) throw new IOException("devices.json bị hỏng");
            devices.addAll(l);
        }
    }

    static byte[] hash(String s) {
        try { return MessageDigest.getInstance("SHA-256").digest(s.getBytes(StandardCharsets.UTF_8)); } catch (GeneralSecurityException err) { throw new IllegalStateException(err); }
    }

    static String hex(byte[] b) {
        StringBuilder s = new StringBuilder();
        for (byte x : b) s.append(Character.forDigit(x >> 4 & 15, 16)).append(Character.forDigit(x & 15, 16));
        return s.toString();
    }

    public synchronized int count() { return devices.size(); }

    public synchronized String startPairing() {
        String c = String.format("%08d", random.nextInt(100_000_000));
        code = hash(c);
        expires = now.getAsLong() + CODE_MS;
        wrong = 0;
        return c;
    }

    /** Trả về khóa mới, hoặc null nếu mã sai, hết hạn hay đã dùng. */
    synchronized String pair(String given, String name) throws IOException {
        if (code == null) return null;
        if (now.getAsLong() > expires) { code = null; return null; }
        if (!MessageDigest.isEqual(hash(given), code)) {
            if (++wrong >= MAX_WRONG) code = null;
            return null;
        }
        code = null;
        return addDevice(name);
    }

    synchronized String addDevice(String name) throws IOException {
        byte[] raw = new byte[32];
        random.nextBytes(raw);
        String token = Base64.getUrlEncoder().withoutPadding().encodeToString(raw);
        String n = name == null || name.isEmpty() ? "iPhone" : name;
        devices.add(Json.map("name", n.substring(0, Math.min(60, n.length())), "hash", hex(hash(token)), "paired", Instant.ofEpochMilli(now.getAsLong()).toString()));
        Store.write(file, devices);
        return token;
    }

    synchronized boolean verify(String token) {
        if (token == null || token.isEmpty()) return false;
        byte[] h = hex(hash(token)).getBytes(StandardCharsets.US_ASCII);
        boolean ok = false;
        for (Object d : devices) ok |= MessageDigest.isEqual(String.valueOf(((Map<?, ?>) d).get("hash")).getBytes(StandardCharsets.US_ASCII), h);
        return ok;
    }

    public synchronized void revokeAll() throws IOException {
        devices.clear();
        code = null;
        Store.write(file, devices);
    }
}
