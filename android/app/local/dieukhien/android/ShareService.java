package local.dieukhien.android;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.PixelFormat;
import android.graphics.Point;
import android.graphics.drawable.Icon;
import android.hardware.display.DisplayManager;
import android.hardware.display.VirtualDisplay;
import android.media.Image;
import android.media.ImageReader;
import android.media.projection.MediaProjection;
import android.media.projection.MediaProjectionManager;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.IBinder;
import android.os.PowerManager;
import android.os.SystemClock;
import android.util.Log;
import android.view.Display;
import java.io.ByteArrayOutputStream;
import java.nio.Buffer;
import java.nio.ByteBuffer;
import local.dieukhien.core.Site;

/**
 * Chia sẻ màn hình và giữ máy chủ chạy, luôn kèm một thông báo để người cầm máy biết và dừng được.
 * Mỗi lần dừng (tự bấm, hoặc Android tự ngừng khi khóa máy) thì phải có người đồng ý lại ngay trên máy. Đó là quy định của Android.
 */
public final class ShareService extends Service {
    static final String STOP = "dung", CONSENT = "dong-y", CODE = "ma";
    static volatile ShareService now;
    private static final String TAG = "DieuKhien";
    private static final int LONG_SIDE = 1600, QUALITY = 60, GAP_MS = 50; // tối đa 20 hình mỗi giây, để điện thoại không nóng máy

    private HandlerThread painter;
    private Handler paint;
    private volatile Site site;
    private volatile MediaProjection projection;
    private volatile String problem;
    private volatile boolean watched;
    private PowerManager.WakeLock awake;

    // Từ đây chỉ dùng trong luồng paint.
    private VirtualDisplay mirror;
    private ImageReader reader;
    private Image held;
    private Bitmap raw, clean;
    private boolean fresh, planned;
    private long last;
    private int width, height;

    private final MediaProjection.Callback ended = new MediaProjection.Callback() {
        @Override public void onStop() { stopSharing(); }
    };
    private final DisplayManager.DisplayListener turned = new DisplayManager.DisplayListener() {
        @Override public void onDisplayAdded(int id) {}
        @Override public void onDisplayRemoved(int id) {}
        @Override public void onDisplayChanged(int id) { if (id == Display.DEFAULT_DISPLAY) measure(); }
    };

    boolean sharing() { return projection != null; }
    String problem() { return problem; }
    boolean ready() { return site != null; }

    @Override public IBinder onBind(Intent intent) { return null; }

    @Override @SuppressWarnings("deprecation") public void onCreate() {
        now = this;
        painter = new HandlerThread("dieu-khien-hinh");
        painter.start();
        paint = new Handler(painter.getLooper());
        awake = getSystemService(PowerManager.class).newWakeLock(PowerManager.SCREEN_DIM_WAKE_LOCK | PowerManager.ACQUIRE_CAUSES_WAKEUP, "DieuKhien:dang-xem");
        awake.setReferenceCounted(false);
        getSystemService(NotificationManager.class).createNotificationChannel(new NotificationChannel("chia-se", "Đang chia sẻ màn hình", NotificationManager.IMPORTANCE_LOW));
        getSystemService(DisplayManager.class).registerDisplayListener(turned, paint);
    }

    @Override @SuppressWarnings("deprecation") public int onStartCommand(Intent intent, int flags, int id) {
        Intent consent = intent == null || STOP.equals(intent.getAction()) ? null : intent.getParcelableExtra(CONSENT);
        if (consent == null) { stopSelf(); return START_NOT_STICKY; }
        startForeground(1, notice(), ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION);
        MediaProjection old = projection;
        if (old != null) { old.unregisterCallback(ended); old.stop(); }
        MediaProjection p = getSystemService(MediaProjectionManager.class).getMediaProjection(intent.getIntExtra(CODE, 0), consent);
        if (p == null) { stopSelf(); return START_NOT_STICKY; }
        p.registerCallback(ended, paint);
        projection = p;
        paint.post(() -> {
            dropPicture();
            try { measure(); } catch (RuntimeException err) { Log.e(TAG, "Không chụp được màn hình", err); stopSharing(); }
        });
        if (site == null) new Thread(this::serve, "dieu-khien-mo").start();
        hold();
        tell();
        return START_NOT_STICKY;
    }

    private void serve() {
        try {
            Site s = Phone.get(this).open();
            if (now != this) { s.close(); return; } // vừa bấm dừng trong lúc đang mở
            site = s;
            problem = null;
        } catch (Exception err) {
            Log.e(TAG, "Không mở được máy chủ", err);
            problem = "Chưa mở được kết nối cho iPhone: " + err.getMessage();
        }
        tell();
    }

    // --- Hình ---

    /** Cỡ hình theo chiều đang cầm. Máy xoay thì đổi khung chụp cho khớp, không phải xin đồng ý lại. */
    private void measure() {
        MediaProjection p = projection;
        if (p == null) return;
        Point s = Phone.size(this);
        double k = Math.min(1, (double) LONG_SIDE / Math.max(s.x, s.y));
        int w = Math.max(2, (int) (s.x * k) / 2 * 2), h = Math.max(2, (int) (s.y * k) / 2 * 2);
        if (mirror != null && w == width && h == height) return;
        width = w;
        height = h;
        ImageReader before = reader;
        letGo();
        reader = ImageReader.newInstance(w, h, PixelFormat.RGBA_8888, 3);
        reader.setOnImageAvailableListener(this::arrived, paint);
        int dpi = Math.max(1, (int) (getResources().getDisplayMetrics().densityDpi * k));
        if (mirror == null) mirror = p.createVirtualDisplay("dieu-khien", w, h, dpi, DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR, reader.getSurface(), null, paint);
        else { mirror.resize(w, h, dpi); mirror.setSurface(reader.getSurface()); }
        if (before != null) before.close();
        Site to = site;
        if (to != null) to.forgetFrame();
    }

    /** Giữ hình mới nhất chưa nén. Chỉ nén khi có người xem, nên lúc không ai xem gần như không tốn pin. */
    private void arrived(ImageReader from) {
        if (from != reader) return;
        Image i = from.acquireLatestImage();
        if (i == null) return;
        letGo();
        held = i;
        fresh = true;
        plan();
    }

    private void letGo() {
        if (held != null) held.close();
        held = null;
    }

    private void plan() {
        if (planned || !watched || !fresh || held == null) return;
        planned = true;
        paint.postDelayed(this::press, Math.max(0, last + GAP_MS - SystemClock.uptimeMillis()));
    }

    private void press() {
        planned = false;
        Site to = site;
        if (!watched || held == null || to == null) return;
        fresh = false;
        last = SystemClock.uptimeMillis();
        try {
            Image.Plane plane = held.getPlanes()[0];
            int w = held.getWidth(), h = held.getHeight(), across = plane.getRowStride() / plane.getPixelStride();
            if (raw == null || raw.getWidth() != across || raw.getHeight() != h) raw = Bitmap.createBitmap(across, h, Bitmap.Config.ARGB_8888);
            ByteBuffer b = plane.getBuffer();
            ((Buffer) b).rewind(); // rewind() trả về ByteBuffer chỉ có ở Android mới
            if (b.remaining() < raw.getByteCount()) { // vài máy cắt phần thừa ở dòng cuối
                ByteBuffer whole = ByteBuffer.allocate(raw.getByteCount());
                whole.put(b);
                ((Buffer) whole).rewind();
                b = whole;
            }
            raw.copyPixelsFromBuffer(b);
            Bitmap picture = raw;
            if (across != w) {
                if (clean == null || clean.getWidth() != w || clean.getHeight() != h) clean = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888);
                new Canvas(clean).drawBitmap(raw, 0, 0, null);
                picture = clean;
            }
            ByteArrayOutputStream out = new ByteArrayOutputStream(200_000);
            picture.compress(Bitmap.CompressFormat.JPEG, QUALITY, out);
            to.onFrame(out.toByteArray());
        } catch (RuntimeException err) { Log.e(TAG, "Không nén được hình", err); }
        plan();
    }

    private void dropPicture() {
        letGo();
        if (mirror != null) mirror.release();
        mirror = null;
        if (reader != null) reader.close();
        reader = null;
        fresh = false;
    }

    void viewing(boolean on) {
        paint.post(() -> {
            watched = on;
            fresh |= on; // người mới vào thì gửi ngay hình đang có, dù màn hình đứng yên
            plan();
            hold();
            tell();
        });
    }

    /** Sáng màn hình khi có người xem, hoặc suốt lúc chia sẻ nếu người dùng đã chọn. */
    void hold() {
        boolean always = Phone.get(this).choices.getBoolean("luon-sang", false);
        paint.post(() -> {
            if (projection != null && (watched || always)) { if (!awake.isHeld()) awake.acquire(); }
            else if (awake.isHeld()) awake.release();
        });
    }

    // --- Dừng và thông báo ---

    /** Hết chia sẻ nhưng máy chủ vẫn mở, để iPhone nói rõ vì sao mất hình thay vì chỉ báo mất kết nối. */
    private void stopSharing() {
        projection = null;
        dropPicture();
        Site to = site;
        if (to != null) to.forgetFrame();
        hold();
        tell();
    }

    private Notification notice() {
        PendingIntent open = PendingIntent.getActivity(this, 0, new Intent(this, MainActivity.class), PendingIntent.FLAG_IMMUTABLE);
        PendingIntent stop = PendingIntent.getService(this, 1, new Intent(this, ShareService.class).setAction(STOP), PendingIntent.FLAG_IMMUTABLE);
        boolean on = projection != null;
        return new Notification.Builder(this, "chia-se").setSmallIcon(R.drawable.bao).setOngoing(true).setOnlyAlertOnce(true).setContentIntent(open)
            .setContentTitle(!on ? "Đã ngừng chia sẻ màn hình" : watched ? "iPhone đang xem máy này" : "Đang chờ iPhone")
            .setContentText(problem != null ? problem : on ? "Chạm để mở, hoặc bấm Dừng." : "Chạm để mở ứng dụng rồi bật lại.")
            .addAction(new Notification.Action.Builder(Icon.createWithResource(this, R.drawable.bao), "Dừng", stop).build()).build();
    }

    private void tell() { paint.post(() -> { if (now == this) getSystemService(NotificationManager.class).notify(1, notice()); }); }

    @Override public void onDestroy() {
        now = null;
        getSystemService(DisplayManager.class).unregisterDisplayListener(turned);
        Site s = site;
        site = null;
        if (s != null) new Thread(s::close).start();
        MediaProjection p = projection;
        projection = null;
        if (p != null) { p.unregisterCallback(ended); p.stop(); }
        paint.post(() -> { dropPicture(); if (awake.isHeld()) awake.release(); });
        painter.quitSafely();
        stopForeground(STOP_FOREGROUND_REMOVE);
    }
}
