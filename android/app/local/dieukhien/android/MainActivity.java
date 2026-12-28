package local.dieukhien.android;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.ClipData;
import android.content.ContentValues;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.graphics.Typeface;
import android.media.projection.MediaProjectionConfig;
import android.media.projection.MediaProjectionManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.provider.MediaStore;
import android.provider.Settings;
import android.text.InputType;
import android.widget.Button;
import android.widget.CheckBox;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;
import java.io.IOException;
import java.io.OutputStream;
import java.util.List;
import local.dieukhien.core.Net;
import local.dieukhien.core.PasswordGate;

/** Màn hình của ứng dụng: bốn bước từ trên xuống, bước nào xong thì hiện dấu. */
public final class MainActivity extends Activity {
    private static final int SHARE = 1, NOTIFY = 2;
    private final Handler clock = new Handler(Looper.getMainLooper());
    private Phone phone;
    private LinearLayout page;
    private TextView passwordState, touchState, shareState, address;
    private Button share;

    private final Runnable beat = new Runnable() {
        @Override public void run() { draw(); clock.postDelayed(this, 1500); }
    };

    @Override protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        phone = Phone.get(this);
        page = new LinearLayout(this);
        page.setOrientation(LinearLayout.VERTICAL);
        page.setPadding(dp(20), dp(12), dp(20), dp(40));
        ScrollView all = new ScrollView(this);
        all.setFitsSystemWindows(true);
        all.addView(page);
        setContentView(all);

        title("1. Đặt mật khẩu");
        passwordState = say("");
        button("Đặt hoặc đổi mật khẩu", this::askPassword);

        title("2. Cho phép chạm từ xa");
        touchState = say("");
        button("Mở cài đặt Trợ năng", () -> startActivity(new Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS)));
        say("Nếu máy báo chế độ cài đặt bị hạn chế: bấm nút dưới, bấm dấu ba chấm ở góc trên, chọn cho phép chế độ cài đặt bị hạn chế, rồi làm lại bước này.");
        button("Mở thông tin ứng dụng", () -> startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + getPackageName()))));

        title("3. Chia sẻ màn hình");
        shareState = say("");
        share = button("", this::toggleShare);
        CheckBox bright = new CheckBox(this);
        bright.setText("Giữ màn hình luôn sáng khi đang chia sẻ");
        bright.setChecked(phone.choices.getBoolean("luon-sang", false));
        bright.setOnCheckedChangeListener((b, on) -> {
            phone.choices.edit().putBoolean("luon-sang", on).apply();
            ShareService s = ShareService.now;
            if (s != null) s.hold();
        });
        page.addView(bright);
        say("Android bắt bạn đồng ý lại trên chính máy này sau mỗi lần dừng chia sẻ, kể cả khi máy khởi động lại. Nhiều máy đời mới còn tự dừng khi màn hình khóa. "
            + "Bật ô trên thì máy không tự khóa, nhưng tốn pin hơn và ai cầm máy cũng dùng được, nên chỉ bật khi máy ở chỗ an toàn.");
        say("Ô nhập mật khẩu và ứng dụng chặn chụp màn hình, như ngân hàng, sẽ hiện màu đen trên iPhone.");

        title("4. Mở trên iPhone");
        address = say("");
        address.setTextIsSelectable(true);
        button("Gửi chứng chỉ sang iPhone", this::sendCertificate);
        button("Lấy mã 8 số", () -> {
            String c = phone.auth.startPairing();
            alert("Mã ghép: " + c.substring(0, 4) + " " + c.substring(4), "Nhập mã này trên iPhone. Mã dùng một lần và hết hạn sau 5 phút.");
        });
        button("Gỡ mọi iPhone", () -> new AlertDialog.Builder(this).setTitle("Gỡ mọi iPhone?").setMessage("Các iPhone đã vào sẽ bị thoát, và mật khẩu cũng bị xóa.")
            .setPositiveButton("Gỡ", (d, w) -> {
                try { phone.auth.revokeAll(); phone.password.clear(); draw(); } catch (IOException err) { alert("Chưa gỡ được", err.getMessage()); }
            }).setNegativeButton("Giữ lại", null).show());
    }

    @Override protected void onResume() { super.onResume(); beat.run(); }
    @Override protected void onPause() { super.onPause(); clock.removeCallbacks(beat); }

    private void draw() {
        ShareService s = ShareService.now;
        boolean on = s != null && s.sharing();
        passwordState.setText(phone.password.isSet() ? "✓ Đã có mật khẩu." : "Chưa có. Mật khẩu này để vào từ iPhone.");
        touchState.setText(TouchService.now != null ? "✓ Đã bật." : "Chưa bật. Trong Trợ năng, tìm Điều Khiển Android (có thể nằm trong mục ứng dụng đã tải xuống) rồi bật lên.");
        shareState.setText(s != null && s.problem() != null ? s.problem() : !on ? "Chưa chia sẻ." : s.ready() ? "✓ Đang chia sẻ." : "Đang chuẩn bị, lần đầu mất vài giây.");
        share.setText(on ? "Dừng chia sẻ" : "Bắt đầu chia sẻ");
        String tail = Net.tailscale();
        List<String> ips = Net.addresses();
        StringBuilder b = new StringBuilder();
        if (tail != null) b.append("Lần đầu, mở Safari và vào địa chỉ này để lấy chứng chỉ:\nhttp://").append(tail).append(":8442\n\nCác lần sau, dùng được cả khi ra ngoài:\nhttps://").append(tail).append(":").append(Phone.PORT);
        for (String ip : ips) if (!ip.equals(tail)) b.append(b.length() > 0 ? "\n\n" : "").append("Khi hai máy cùng Wi-Fi:\nhttps://").append(ip).append(":").append(Phone.PORT);
        if (ips.isEmpty()) b.append("Máy chưa vào Wi-Fi hoặc Tailscale nên chưa có địa chỉ.");
        else if (tail == null) b.append("\n\nChưa bật Tailscale. Cài Tailscale trên cả hai máy thì lấy chứng chỉ dễ hơn và dùng được khi ra ngoài.");
        if (!address.getText().toString().contentEquals(b)) address.setText(b);
    }

    private void askPassword() {
        EditText box = new EditText(this);
        box.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD);
        box.setHint("Ít nhất 8 ký tự, có chữ cái");
        LinearLayout room = new LinearLayout(this);
        room.setPadding(dp(20), dp(8), dp(20), 0);
        room.addView(box, new LinearLayout.LayoutParams(-1, -2));
        new AlertDialog.Builder(this).setTitle("Mật khẩu để vào từ iPhone").setView(room).setNegativeButton("Thôi", null).setPositiveButton("Lưu", (d, w) -> {
            String pw = box.getText().toString(), wrong = PasswordGate.problemWith(pw);
            if (wrong != null) { alert("Chưa lưu", wrong); return; }
            new Thread(() -> {
                try { phone.password.save(pw); toast("Đã lưu mật khẩu."); } catch (IOException err) { toast("Chưa lưu được: " + err.getMessage()); }
            }).start();
        }).show();
    }

    private void toggleShare() {
        ShareService s = ShareService.now;
        if (s != null && s.sharing()) startService(new Intent(this, ShareService.class).setAction(ShareService.STOP));
        else if (!phone.password.isSet() && phone.auth.count() == 0) alert("Đặt mật khẩu trước", "Làm bước 1 rồi quay lại đây.");
        else if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
            && !phone.choices.getBoolean("da-hoi-thong-bao", false)) {
            phone.choices.edit().putBoolean("da-hoi-thong-bao", true).apply();
            requestPermissions(new String[] { Manifest.permission.POST_NOTIFICATIONS }, NOTIFY);
        } else askShare();
    }

    @Override public void onRequestPermissionsResult(int code, String[] names, int[] results) { if (code == NOTIFY) askShare(); }

    @SuppressWarnings("deprecation")
    private void askShare() {
        MediaProjectionManager m = getSystemService(MediaProjectionManager.class);
        // Từ Android 14 có thể chọn chia sẻ một ứng dụng. Ở đây cần cả màn hình, không thì chỗ chạm sẽ lệch.
        startActivityForResult(Build.VERSION.SDK_INT >= 34 ? m.createScreenCaptureIntent(MediaProjectionConfig.createConfigForDefaultDisplay()) : m.createScreenCaptureIntent(), SHARE);
    }

    @Override protected void onActivityResult(int request, int result, Intent data) {
        if (request != SHARE || result != RESULT_OK || data == null) return;
        startForegroundService(new Intent(this, ShareService.class).putExtra(ShareService.CODE, result).putExtra(ShareService.CONSENT, data));
    }

    /** Để chứng chỉ vào Tải xuống rồi mở bảng chia sẻ, dành cho lúc không dùng Tailscale. */
    private void sendCertificate() {
        new Thread(() -> {
            try {
                ContentValues v = new ContentValues();
                v.put(MediaStore.MediaColumns.DISPLAY_NAME, "Dieu-Khien-Android.crt");
                v.put(MediaStore.MediaColumns.MIME_TYPE, "application/x-x509-ca-cert");
                Uri at = getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v);
                if (at == null) throw new IOException("không ghi được vào Tải xuống");
                try (OutputStream out = getContentResolver().openOutputStream(at)) { out.write(phone.certs().ca()); }
                Intent send = new Intent(Intent.ACTION_SEND).setType("application/x-x509-ca-cert").putExtra(Intent.EXTRA_STREAM, at).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                send.setClipData(ClipData.newRawUri("", at));
                runOnUiThread(() -> startActivity(Intent.createChooser(send, "Gửi chứng chỉ sang iPhone")));
            } catch (Exception err) { toast("Chưa lấy được chứng chỉ: " + err.getMessage()); }
        }).start();
    }

    // --- Mảnh giao diện ---

    private int dp(int n) { return Math.round(n * getResources().getDisplayMetrics().density); }

    private TextView say(String text) {
        TextView t = new TextView(this);
        t.setText(text);
        t.setTextSize(16);
        t.setPadding(0, dp(4), 0, dp(4));
        page.addView(t);
        return t;
    }

    private void title(String text) {
        TextView t = say(text);
        t.setTextSize(20);
        t.setTypeface(Typeface.DEFAULT_BOLD);
        t.setPadding(0, dp(24), 0, dp(4));
        t.setAccessibilityHeading(true);
    }

    private Button button(String text, Runnable run) {
        Button b = new Button(this);
        b.setText(text);
        b.setAllCaps(false);
        b.setTextColor(Color.WHITE);
        b.setBackgroundTintList(getColorStateList(R.color.red));
        b.setOnClickListener((v) -> run.run());
        page.addView(b, new LinearLayout.LayoutParams(-1, -2));
        return b;
    }

    private void alert(String title, String text) { new AlertDialog.Builder(this).setTitle(title).setMessage(text).setPositiveButton("Xong", null).show(); }
    private void toast(String text) { runOnUiThread(() -> { Toast.makeText(this, text, Toast.LENGTH_LONG).show(); draw(); }); }
}
