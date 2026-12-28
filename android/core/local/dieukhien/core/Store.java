package local.dieukhien.core;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.StandardCopyOption;

/** Đọc, ghi file nhỏ. Chỉ chủ máy đọc được, ghi xong mới thay file cũ. */
final class Store {
    private Store() {}

    static byte[] read(File f) throws IOException { return f.exists() ? Files.readAllBytes(f.toPath()) : null; }

    static String text(File f) throws IOException {
        byte[] b = read(f);
        return b == null ? null : new String(b, StandardCharsets.UTF_8);
    }

    static void write(File f, byte[] body) throws IOException {
        File dir = f.getParentFile();
        if (!dir.isDirectory() && !dir.mkdirs()) throw new IOException("Không tạo được thư mục " + dir);
        File tmp = new File(dir, f.getName() + ".tmp");
        tmp.delete();
        tmp.createNewFile();
        tmp.setReadable(false, false);
        tmp.setWritable(false, false);
        tmp.setReadable(true, true);
        tmp.setWritable(true, true);
        try (FileOutputStream out = new FileOutputStream(tmp)) { out.write(body); }
        Files.move(tmp.toPath(), f.toPath(), StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE);
    }

    static void write(File f, Object json) throws IOException { write(f, Json.write(json).getBytes(StandardCharsets.UTF_8)); }
}
