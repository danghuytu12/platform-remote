import java.io.File;
import java.io.FileInputStream;
import java.util.List;
import java.util.Set;
import org.codehaus.mojo.animal_sniffer.SignatureChecker;
import org.codehaus.mojo.animal_sniffer.logging.PrintWriterLogger;

/** Mã được dịch bằng thư viện Java của máy tính, rộng hơn của Android. Soát lại: mọi thứ của Java mà mã gọi tới phải có thật trên Android 11. Dùng: Soat <bảng chữ ký> <jar>. */
public class Soat {
    public static void main(String[] a) throws Exception {
        // android.* đã được javac kiểm. java.lang.runtime và StringConcatFactory được D8 đổi thành mã thường.
        Set<String> skip = Set.of("android.*", "local.dieukhien.*", "java.lang.runtime.*", "java.lang.invoke.*", "java.lang.Record");
        try (FileInputStream in = new FileInputStream(a[0])) {
            SignatureChecker c = new SignatureChecker(in, skip, new PrintWriterLogger(System.err));
            c.setSourcePath(List.of());
            c.process(new File(a[1]));
            if (c.isSignatureBroken()) { System.err.println("Có chỗ dùng thứ Android 11 không có, nên dừng lại."); System.exit(1); }
        }
    }
}
