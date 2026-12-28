package local.dieukhien.core;

import java.io.File;
import java.io.IOException;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.Base64;
import java.util.Map;
import java.util.function.LongSupplier;
import javax.crypto.SecretKeyFactory;
import javax.crypto.spec.PBEKeySpec;

/** Mật khẩu cố định. Trên máy chỉ có bản băm PBKDF2 kèm muối ngẫu nhiên, vì Android không có sẵn scrypt. Sai nhiều thì khóa dần như server/password.mjs. */
public final class PasswordGate {
    private static final int FREE_TRIES = 5;
    private static final int ROUNDS = 600_000;
    private final File file;
    private final LongSupplier now;
    private int wrong;
    private long until;

    public PasswordGate(File dir) { this(dir, System::currentTimeMillis); }

    PasswordGate(File dir, LongSupplier now) { file = new File(dir, "password.json"); this.now = now; }

    /** Lời nhắc nếu mật khẩu chưa đạt, hoặc null nếu dùng được. */
    public static String problemWith(String pw) {
        if (pw.length() < 8) return "Mật khẩu cần ít nhất 8 ký tự.";
        if (pw.length() > 200) return "Mật khẩu dài quá 200 ký tự.";
        if (!pw.matches("[\\x20-\\x7e]+")) return "Dùng chữ không dấu, số và ký hiệu, để gõ trên iPhone không bị lệch.";
        if (pw.matches("[0-9 ]+")) return "Thêm ít nhất một chữ cái. Mật khẩu toàn số dễ bị đoán.";
        if (pw.toLowerCase().chars().distinct().count() < 4) return "Mật khẩu lặp quá ít ký tự, dễ bị đoán.";
        return null;
    }

    private static byte[] derive(String pw, byte[] salt, int rounds) {
        try {
            return SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256").generateSecret(new PBEKeySpec(pw.toCharArray(), salt, rounds, 256)).getEncoded();
        } catch (GeneralSecurityException err) { throw new IllegalStateException(err); }
    }

    public synchronized void save(String pw) throws IOException {
        String problem = problemWith(pw);
        if (problem != null) throw new IllegalArgumentException(problem);
        byte[] salt = new byte[16];
        new SecureRandom().nextBytes(salt);
        Base64.Encoder b = Base64.getEncoder();
        Store.write(file, Json.map("rounds", ROUNDS, "salt", b.encodeToString(salt), "hash", b.encodeToString(derive(pw, salt, ROUNDS))));
        wrong = 0;
        until = 0;
    }

    public synchronized void clear() { file.delete(); }

    public boolean isSet() { return file.exists(); }

    /** 0 là đúng, -1 là sai, lớn hơn 0 là sai và phải chờ chừng ấy giây. Mỗi lúc chỉ kiểm một mật khẩu, nên gửi dồn không lách được. */
    synchronized long check(String pw) throws IOException {
        long t = now.getAsLong();
        if (t < until) return (until - t + 999) / 1000;
        String text = Store.text(file);
        Map<String, Object> saved = text == null ? null : Json.object(text);
        if (saved == null || pw.length() > 200) return -1;
        wrong++;
        if (wrong >= FREE_TRIES) until = t + (long) Math.min(3600, 60 * Math.pow(2, wrong - FREE_TRIES)) * 1000;
        Base64.Decoder b = Base64.getDecoder();
        // Ký tự lạ thì PBKDF2 trên vài máy báo lỗi, mà mật khẩu đúng không bao giờ có chúng.
        boolean ok = pw.matches("[\\x20-\\x7e]+") && MessageDigest.isEqual(derive(pw, b.decode((String) saved.get("salt")), ((Number) saved.get("rounds")).intValue()), b.decode((String) saved.get("hash")));
        if (ok) { wrong = 0; until = 0; return 0; }
        return until > now.getAsLong() ? (until - now.getAsLong() + 999) / 1000 : -1;
    }
}
