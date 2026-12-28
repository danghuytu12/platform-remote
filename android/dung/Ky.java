import com.android.apksig.ApkSigner;
import com.android.apksig.ApkVerifier;
import java.io.File;
import java.io.FileInputStream;
import java.security.KeyStore;
import java.security.PrivateKey;
import java.security.cert.X509Certificate;
import java.util.List;

/** Ký tệp cài rồi tự kiểm lại. Dùng: Ky <vào> <ra> <kho khóa>, mật khẩu kho khóa ở biến DKM_KY. */
public class Ky {
    public static void main(String[] a) throws Exception {
        char[] pw = System.getenv("DKM_KY").toCharArray();
        KeyStore k = KeyStore.getInstance("PKCS12");
        try (FileInputStream in = new FileInputStream(a[2])) { k.load(in, pw); }
        ApkSigner.SignerConfig who = new ApkSigner.SignerConfig.Builder("dieukhien", (PrivateKey) k.getKey("dieukhien", pw), List.of((X509Certificate) k.getCertificate("dieukhien"))).build();
        new ApkSigner.Builder(List.of(who)).setInputApk(new File(a[0])).setOutputApk(new File(a[1])).setMinSdkVersion(30).setV1SigningEnabled(false).setV2SigningEnabled(true).setV3SigningEnabled(true).build().sign();
        ApkVerifier.Result r = new ApkVerifier.Builder(new File(a[1])).setMinCheckedPlatformVersion(30).build().verify();
        r.getErrors().forEach((e) -> System.err.println("Lỗi chữ ký: " + e));
        r.getWarnings().forEach((e) -> System.err.println("Nhắc: " + e));
        if (!r.isVerified()) System.exit(1);
        System.out.println("Chữ ký đúng (v2: " + r.isVerifiedUsingV2Scheme() + ", v3: " + r.isVerifiedUsingV3Scheme() + ")");
    }
}
