// Quay một màn hình thành từng ảnh JPEG, chỉ gửi khi hình có thay đổi.
using System;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Linq;
using System.Threading;

namespace DieuKhien
{
    class Capture
    {
        const int PACE = 33; // mỗi giây tối đa 30 hình
        readonly long id;
        readonly Action<long, byte[]> onFrame;
        readonly Thread thread;
        volatile bool stop, light;

        public Capture(long id, bool light, Action<long, byte[]> onFrame)
        {
            this.light = light;
            this.id = id;
            this.onFrame = onFrame;
            thread = new Thread(Run) { IsBackground = true, Name = "capture" };
            thread.Start();
        }

        public bool Alive { get { return thread.IsAlive; } }
        public void Stop() { stop = true; }
        /// <summary>Mạng yếu: hình nhỏ hơn, nén nhiều hơn. Đổi được ngay giữa chừng.</summary>
        public bool Light { set { light = value; } }

        void Run()
        {
            Picture now = null, before = null;
            bool known = false, small = light; // known: before có phải là hình điện thoại đang thấy không
            var still = 0;
            Native.timeBeginPeriod(1); // để nghỉ được đúng vài phần nghìn giây, không thì Windows làm tròn lên 16
            try
            {
                while (!stop)
                {
                    var time = Stopwatch.StartNew();
                    if (Desk.Hidden()) { known = false; Thread.Sleep(400); continue; }
                    var d = Display.Find(id);
                    if (d == null) return; // màn hình vừa rút ra
                    if (small != light) { small = !small; known = false; } // điện thoại cần ngay một hình mới dù màn hình đứng yên
                    var scale = Math.Min(1, (small ? 1280.0 : 1920.0) / d.Width);
                    int w = Math.Max(2, (int)(d.Width * scale) / 2 * 2), h = Math.Max(2, (int)(d.Height * scale) / 2 * 2);
                    if (now == null || now.Width != w || now.Height != h)
                    {
                        if (now != null) { now.Dispose(); before.Dispose(); }
                        now = new Picture(w, h);
                        before = new Picture(w, h);
                        known = false;
                    }
                    if (!Grab(d, now)) { Thread.Sleep(300); continue; }
                    if (!known || !now.Same(before))
                    {
                        if (stop) return;
                        onFrame(id, now.Jpeg(small ? 45 : 65));
                        var t = now; now = before; before = t;
                        known = true;
                        still = 0;
                    }
                    else still++;
                    // Máy yếu thì quay thưa lại, luôn để trống ít nhất nửa thời gian.
                    var took = (int)time.ElapsedMilliseconds;
                    Thread.Sleep(Math.Max((still > 60 ? PACE * 2 : PACE) - took, Math.Min(took, 500))); // màn hình đứng yên vài giây thì xem thưa đi một nửa
                }
            }
            catch (Exception e) { Log.Line("Không quay được màn hình: " + e.Message); Thread.Sleep(1000); }
            finally
            {
                Native.timeEndPeriod(1);
                if (now != null) now.Dispose();
                if (before != null) before.Dispose();
            }
        }

        static bool Grab(Display d, Picture to)
        {
            var screen = Native.GetDC(IntPtr.Zero);
            if (screen == IntPtr.Zero) return false;
            try
            {
                bool ok;
                if (to.Width == d.Width && to.Height == d.Height) ok = Native.BitBlt(to.Dc, 0, 0, d.Width, d.Height, screen, d.Left, d.Top, 0x00CC0020);
                else
                {
                    Native.SetStretchBltMode(to.Dc, 4); // thu nhỏ mịn, chữ vẫn đọc được
                    Native.SetBrushOrgEx(to.Dc, 0, 0, IntPtr.Zero);
                    ok = Native.StretchBlt(to.Dc, 0, 0, to.Width, to.Height, screen, d.Left, d.Top, d.Width, d.Height, 0x00CC0020);
                }
                if (ok) Cursor(to.Dc, d, (double)to.Width / d.Width);
                Native.GdiFlush();
                return ok;
            }
            finally { Native.ReleaseDC(IntPtr.Zero, screen); }
        }

        /// <summary>Windows không vẽ con trỏ vào hình chụp, nên tự vẽ thêm.</summary>
        static void Cursor(IntPtr dc, Display d, double scale)
        {
            var c = new CURSORINFO { cbSize = System.Runtime.InteropServices.Marshal.SizeOf(typeof(CURSORINFO)) };
            if (!Native.GetCursorInfo(ref c) || (c.flags & 1) == 0 || c.hCursor == IntPtr.Zero) return;
            if (c.pt.X < d.Left || c.pt.Y < d.Top || c.pt.X >= d.Left + d.Width || c.pt.Y >= d.Top + d.Height) return;
            ICONINFO i;
            if (!Native.GetIconInfo(c.hCursor, out i)) return;
            try
            {
                int w = 32, h = 32;
                if (i.hbmColor != IntPtr.Zero) using (var b = Image.FromHbitmap(i.hbmColor)) { w = b.Width; h = b.Height; }
                else if (i.hbmMask != IntPtr.Zero) using (var b = Image.FromHbitmap(i.hbmMask)) { w = b.Width; h = b.Height / 2; }
                var x = (int)((c.pt.X - d.Left - i.xHotspot) * scale);
                var y = (int)((c.pt.Y - d.Top - i.yHotspot) * scale);
                Native.DrawIconEx(dc, x, y, c.hCursor, Math.Max(8, (int)(w * scale)), Math.Max(8, (int)(h * scale)), 0, IntPtr.Zero, 3);
            }
            finally
            {
                if (i.hbmMask != IntPtr.Zero) Native.DeleteObject(i.hbmMask);
                if (i.hbmColor != IntPtr.Zero) Native.DeleteObject(i.hbmColor);
            }
        }
    }

    /// <summary>Một tấm ảnh nằm trong bộ nhớ, vừa vẽ được bằng Windows vừa đọc thẳng được từng điểm.</summary>
    class Picture : IDisposable
    {
        static readonly ImageCodecInfo jpeg = ImageCodecInfo.GetImageEncoders().First(c => c.FormatID == ImageFormat.Jpeg.Guid);
        public readonly int Width, Height;
        public readonly IntPtr Dc;
        readonly IntPtr bits, bitmap, old;

        public Picture(int w, int h)
        {
            Width = w; Height = h;
            // Chiều cao âm: dòng đầu nằm trên cùng.
            var i = new BITMAPINFOHEADER { biSize = 40, biWidth = w, biHeight = -h, biPlanes = 1, biBitCount = 32 };
            Dc = Native.CreateCompatibleDC(IntPtr.Zero);
            bitmap = Native.CreateDIBSection(Dc, ref i, 0, out bits, IntPtr.Zero, 0);
            if (bitmap == IntPtr.Zero) { Native.DeleteDC(Dc); throw new OutOfMemoryException("không tạo được ảnh " + w + "x" + h); }
            old = Native.SelectObject(Dc, bitmap);
        }

        public bool Same(Picture other) { return Native.memcmp(bits, other.bits, (UIntPtr)(ulong)(4L * Width * Height)) == 0; }

        public byte[] Jpeg(long quality)
        {
            using (var b = new Bitmap(Width, Height, Width * 4, PixelFormat.Format32bppRgb, bits))
            using (var p = new EncoderParameters(1))
            using (var s = new MemoryStream())
            {
                p.Param[0] = new EncoderParameter(System.Drawing.Imaging.Encoder.Quality, quality);
                b.Save(s, jpeg, p);
                return s.ToArray();
            }
        }

        public void Dispose()
        {
            Native.SelectObject(Dc, old);
            Native.DeleteObject(bitmap);
            Native.DeleteDC(Dc);
        }
    }
}
