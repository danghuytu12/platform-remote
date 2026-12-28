package local.dieukhien.android;

import android.app.ActivityManager;
import android.app.KeyguardManager;
import android.content.Context;
import android.content.SharedPreferences;
import android.graphics.Point;
import android.hardware.display.DisplayManager;
import android.os.BatteryManager;
import android.os.Build;
import android.os.Environment;
import android.os.StatFs;
import android.os.SystemClock;
import android.view.Display;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileNotFoundException;
import java.io.IOException;
import java.io.InputStream;
import java.security.GeneralSecurityException;
import java.security.SecureRandom;
import java.util.List;
import java.util.Map;
import local.dieukhien.core.Auth;
import local.dieukhien.core.Certs;
import local.dieukhien.core.Device;
import local.dieukhien.core.Json;
import local.dieukhien.core.PasswordGate;
import local.dieukhien.core.Site;

/** Chiếc điện thoại này, nhìn từ phía máy chủ. Nối máy chủ với phần chia sẻ màn hình và phần chạm. */
final class Phone implements Device {
    static final int PORT = 8443;
    private static Phone only;

    final Context app;
    final SharedPreferences choices;
    final Auth auth;
    final PasswordGate password;
    private final File data;
    private Certs certs;

    private Phone(Context app) throws IOException {
        this.app = app;
        data = new File(app.getFilesDir(), "data");
        choices = app.getSharedPreferences("lua-chon", Context.MODE_PRIVATE);
        auth = new Auth(data);
        password = new PasswordGate(data);
    }

    static synchronized Phone get(Context c) {
        try {
            if (only == null) only = new Phone(c.getApplicationContext());
            return only;
        } catch (IOException err) { throw new IllegalStateException(err); }
    }

    /** Lần đầu phải tạo khóa, mất vài giây, nên không gọi ở luồng giao diện. */
    synchronized Certs certs() throws IOException, GeneralSecurityException {
        if (certs == null) {
            String name = choices.getString("ten", null);
            if (name == null) {
                name = String.format("android-%04x.local", new SecureRandom().nextInt(65_536));
                choices.edit().putString("ten", name).apply();
            }
            certs = new Certs(data, name);
        }
        return certs;
    }

    Site open() throws IOException, GeneralSecurityException { return new Site(data, this, this::page, auth, password, certs(), PORT); }

    private byte[] page(String path) throws IOException {
        try (InputStream in = app.getAssets().open(path)) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] b = new byte[16_384];
            for (int n; (n = in.read(b)) > 0;) out.write(b, 0, n);
            return out.toByteArray();
        } catch (FileNotFoundException err) { return null; }
    }

    /** Cỡ thật của màn hình theo chiều đang cầm. */
    @SuppressWarnings("deprecation")
    static Point size(Context c) {
        Point p = new Point(1, 1);
        Display d = c.getSystemService(DisplayManager.class).getDisplay(Display.DEFAULT_DISPLAY);
        if (d != null) d.getRealSize(p);
        return p;
    }

    private boolean locked() { return app.getSystemService(KeyguardManager.class).isKeyguardLocked(); }

    @Override public Map<String, Object> status() {
        ShareService share = ShareService.now;
        TouchService touch = TouchService.now;
        boolean screen = share != null && share.sharing();
        Point p = size(app);
        Map<String, Object> s = Json.map("front", Json.map("name", touch == null ? "" : touch.front, "pid", 0),
            "displays", List.of(Json.map("id", 1, "name", Build.MODEL, "w", p.x, "h", p.y)), "locked", locked(), "perms", Json.map("screen", screen, "control", touch != null));
        if (!screen) s.put("help", "Điện thoại Android đã ngừng chia sẻ màn hình. Trên máy đó, mở ứng dụng Điều Khiển Android, bấm Bắt đầu chia sẻ rồi đồng ý.");
        return s;
    }

    /** Android không cho ứng dụng thường xem bộ xử lý và các chương trình khác, nên cpu để trống chứ không bịa số. */
    @Override public Map<String, Object> machine() {
        ActivityManager.MemoryInfo m = new ActivityManager.MemoryInfo();
        app.getSystemService(ActivityManager.class).getMemoryInfo(m);
        StatFs disk = new StatFs(Environment.getDataDirectory().getPath());
        return Json.map("cpu", null, "mem", Json.map("used", m.totalMem - m.availMem, "total", m.totalMem), "disk", Json.map("free", disk.getAvailableBytes(), "total", disk.getTotalBytes()),
            "uptime", SystemClock.elapsedRealtime() / 1000, "heavy", List.of(), "battery", app.getSystemService(BatteryManager.class).getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY));
    }

    @Override public void viewing(boolean on) {
        ShareService share = ShareService.now;
        if (share != null) share.viewing(on);
    }

    @Override public void input(Map<String, Object> event) {
        TouchService touch = TouchService.now;
        if (touch != null) touch.input(event);
    }
}
