package local.dieukhien.core;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.IOException;
import java.math.BigInteger;
import java.net.Inet4Address;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.KeyFactory;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.KeyStore;
import java.security.MessageDigest;
import java.security.PrivateKey;
import java.security.PublicKey;
import java.security.SecureRandom;
import java.security.Signature;
import java.security.cert.Certificate;
import java.security.cert.CertificateFactory;
import java.security.cert.X509Certificate;
import java.security.spec.PKCS8EncodedKeySpec;
import java.time.Instant;
import java.time.ZoneOffset;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.List;
import javax.net.ssl.KeyManagerFactory;
import javax.net.ssl.SSLContext;

/**
 * Tạo chứng chỉ riêng cho máy này. Chứng chỉ gốc bị giới hạn như server/tls.mjs: chỉ dùng được cho tên miền .local
 * và địa chỉ mạng riêng, nên không thể giả các trang web khác. Tự viết theo dạng DER vì Android không có sẵn công cụ tạo.
 */
public final class Certs {
    private static final long DAY = 86_400;
    private static final byte[] SHA256_RSA = seq(oid(1, 2, 840, 113549, 1, 1, 11), tag(5));
    private final File dir;
    private final String hostname;
    private String madeFor;
    private SSLContext context;

    public Certs(File data, String hostname) throws IOException, GeneralSecurityException {
        dir = new File(data, "tls");
        this.hostname = hostname;
        if (!file("ca.crt").exists()) createCA();
    }

    private File file(String name) { return new File(dir, name); }

    /** Chứng chỉ gốc dạng chữ, để đưa sang iPhone. */
    public byte[] ca() throws IOException { return Store.read(file("ca.crt")); }

    private void createCA() throws IOException, GeneralSecurityException {
        KeyPair pair = newKey();
        List<byte[]> allowed = new ArrayList<>();
        allowed.add(seq(tag(0x82, ascii("local"))));
        int[][] nets = { { 10, 0, 0, 0, 255, 0, 0, 0 }, { 172, 16, 0, 0, 255, 240, 0, 0 }, { 192, 168, 0, 0, 255, 255, 0, 0 }, { 100, 64, 0, 0, 255, 192, 0, 0 }, { 127, 0, 0, 0, 255, 0, 0, 0 } };
        for (int[] n : nets) {
            byte[] b = new byte[8];
            for (int k = 0; k < 8; k++) b[k] = (byte) n[k];
            allowed.add(seq(tag(0x87, b)));
        }
        byte[] name = name("Dieu Khien Android (" + hostname + ")");
        byte[] crt = certificate(name, name, pair.getPublic(), pair.getPrivate(), 3650,
            extension(true, seq(tag(1, new byte[] { -1 }), number(BigInteger.ZERO)), 2, 5, 29, 19),
            extension(true, tag(3, new byte[] { 1, 6 }), 2, 5, 29, 15),
            extension(false, tag(4, keyId(pair.getPublic())), 2, 5, 29, 14),
            extension(true, seq(tag(0xa0, allowed.toArray(new byte[0][]))), 2, 5, 29, 30));
        Store.write(file("ca.key"), pem("PRIVATE KEY", pair.getPrivate().getEncoded()));
        Store.write(file("ca.crt"), pem("CERTIFICATE", crt));
    }

    /** Bộ khóa của máy chủ; tạo lại khi địa chỉ mạng đổi hoặc sắp hết hạn. */
    public synchronized SSLContext context(List<String> ips) throws IOException, GeneralSecurityException {
        String wanted = hostname + " " + String.join(" ", ips);
        if (context != null && wanted.equals(madeFor) && !expiring()) return context;
        if (!wanted.equals(Store.text(file("leaf.for"))) || expiring()) createLeaf(ips, wanted);
        KeyStore keys = KeyStore.getInstance("PKCS12");
        keys.load(null, null);
        keys.setKeyEntry("may", readKey("leaf.key"), new char[0], new Certificate[] { readCert("leaf.crt") });
        KeyManagerFactory factory = KeyManagerFactory.getInstance(KeyManagerFactory.getDefaultAlgorithm());
        factory.init(keys, new char[0]);
        SSLContext c = SSLContext.getInstance("TLS");
        c.init(factory.getKeyManagers(), null, null);
        context = c;
        madeFor = wanted;
        return c;
    }

    private boolean expiring() throws IOException, GeneralSecurityException {
        return !file("leaf.crt").exists() || readCert("leaf.crt").getNotAfter().getTime() - System.currentTimeMillis() < 30 * DAY * 1000;
    }

    private void createLeaf(List<String> ips, String wanted) throws IOException, GeneralSecurityException {
        KeyPair pair = newKey();
        X509Certificate ca = readCert("ca.crt");
        List<byte[]> names = new ArrayList<>();
        names.add(tag(0x82, ascii(hostname)));
        names.add(tag(0x87, new byte[] { 127, 0, 0, 1 }));
        for (String ip : ips) names.add(tag(0x87, Inet4Address.getByName(ip).getAddress()));
        byte[] crt = certificate(ca.getSubjectX500Principal().getEncoded(), name(hostname), pair.getPublic(), readKey("ca.key"), 397,
            extension(true, seq(), 2, 5, 29, 19),
            extension(true, tag(3, new byte[] { 5, (byte) 0xa0 }), 2, 5, 29, 15),
            extension(false, seq(oid(1, 3, 6, 1, 5, 5, 7, 3, 1)), 2, 5, 29, 37),
            extension(false, seq(tag(0x80, keyId(ca.getPublicKey()))), 2, 5, 29, 35),
            extension(false, seq(names.toArray(new byte[0][])), 2, 5, 29, 17));
        Store.write(file("leaf.key"), pem("PRIVATE KEY", pair.getPrivate().getEncoded()));
        Store.write(file("leaf.crt"), pem("CERTIFICATE", crt));
        Store.write(file("leaf.for"), wanted.getBytes(StandardCharsets.UTF_8));
    }

    private static KeyPair newKey() throws GeneralSecurityException {
        KeyPairGenerator g = KeyPairGenerator.getInstance("RSA");
        g.initialize(2048);
        return g.generateKeyPair();
    }

    private PrivateKey readKey(String name) throws IOException, GeneralSecurityException {
        String body = Store.text(file(name)).replaceAll("-----[A-Z ]+-----|\\s", "");
        return KeyFactory.getInstance("RSA").generatePrivate(new PKCS8EncodedKeySpec(java.util.Base64.getDecoder().decode(body)));
    }

    private X509Certificate readCert(String name) throws IOException, GeneralSecurityException {
        return (X509Certificate) CertificateFactory.getInstance("X.509").generateCertificate(new ByteArrayInputStream(Store.read(file(name))));
    }

    // --- DER ---

    private static byte[] certificate(byte[] issuer, byte[] subject, PublicKey key, PrivateKey signer, int days, byte[]... extensions) throws GeneralSecurityException {
        long now = System.currentTimeMillis() / 1000;
        byte[] serial = new byte[16];
        new SecureRandom().nextBytes(serial);
        byte[] body = seq(tag(0xa0, number(BigInteger.valueOf(2))), number(new BigInteger(1, serial).setBit(120)), SHA256_RSA, issuer,
            seq(time(now - DAY), time(now + (days - 1) * DAY)), subject, key.getEncoded(), tag(0xa3, seq(extensions)));
        Signature s = Signature.getInstance("SHA256withRSA");
        s.initSign(signer);
        s.update(body);
        return seq(body, SHA256_RSA, bits(s.sign()));
    }

    private static byte[] tag(int t, byte[]... parts) {
        ByteArrayOutputStream body = new ByteArrayOutputStream();
        for (byte[] p : parts) body.write(p, 0, p.length);
        int n = body.size();
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        out.write(t);
        if (n < 128) out.write(n);
        else {
            int size = n < 256 ? 1 : n < 65536 ? 2 : 3;
            out.write(0x80 | size);
            for (int k = size - 1; k >= 0; k--) out.write(n >> 8 * k);
        }
        out.write(body.toByteArray(), 0, n);
        return out.toByteArray();
    }

    private static byte[] seq(byte[]... parts) { return tag(0x30, parts); }
    private static byte[] number(BigInteger n) { return tag(2, n.toByteArray()); }
    private static byte[] ascii(String s) { return s.getBytes(StandardCharsets.US_ASCII); }
    private static byte[] bits(byte[] b) { return tag(3, new byte[1], b); }
    private static byte[] name(String cn) { return seq(tag(0x31, seq(oid(2, 5, 4, 3), tag(12, cn.getBytes(StandardCharsets.UTF_8))))); }
    private static byte[] time(long seconds) {
        return tag(23, ascii(DateTimeFormatter.ofPattern("yyMMddHHmmss'Z'", java.util.Locale.ROOT).withZone(ZoneOffset.UTC).format(Instant.ofEpochSecond(seconds))));
    }

    private static byte[] oid(int... n) {
        ByteArrayOutputStream b = new ByteArrayOutputStream();
        b.write(n[0] * 40 + n[1]);
        for (int k = 2; k < n.length; k++) {
            for (int shift = 28; shift > 0; shift -= 7) if (n[k] >> shift != 0) b.write(n[k] >> shift & 127 | 128);
            b.write(n[k] & 127);
        }
        return tag(6, b.toByteArray());
    }

    private static byte[] extension(boolean critical, byte[] value, int... id) {
        return critical ? seq(oid(id), tag(1, new byte[] { -1 }), tag(4, value)) : seq(oid(id), tag(4, value));
    }

    private static byte[] keyId(PublicKey key) throws GeneralSecurityException {
        return MessageDigest.getInstance("SHA-1").digest(key.getEncoded()); // chỉ là tên gọi của khóa, không dùng để bảo vệ gì
    }

    private static byte[] pem(String kind, byte[] der) {
        return ascii("-----BEGIN " + kind + "-----\n" + java.util.Base64.getMimeEncoder(64, new byte[] { '\n' }).encodeToString(der) + "\n-----END " + kind + "-----\n");
    }
}
