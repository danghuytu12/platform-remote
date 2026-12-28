// Chuột và bàn phím.
using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Diagnostics;
using System.Linq;
using System.Runtime.InteropServices;
using System.Threading;

namespace DieuKhien
{
    /// <summary>Gửi từng thao tác cho Windows.</summary>
    static class Hand
    {
        const uint UP = 0x0002, UNICODE = 0x0004, EXTENDED = 0x0001;
        static readonly HashSet<int> far = new HashSet<int> { 0x21, 0x22, 0x23, 0x24, 0x25, 0x26, 0x27, 0x28, 0x2D, 0x2E, 0x5B, 0x5C };

        static void Send(params INPUT[] list) { Native.SendInput((uint)list.Length, list, Marshal.SizeOf(typeof(INPUT))); }

        public static void Mouse(int dx, int dy, int data, uint flags)
        {
            var i = new INPUT { type = 0 };
            i.u.mi = new MOUSEINPUT { dx = dx, dy = dy, mouseData = data, dwFlags = flags };
            Send(i);
        }

        /// <summary>Đưa con trỏ tới một điểm, tính theo điểm ảnh thật trên toàn bộ các màn hình ghép lại.</summary>
        public static void MoveTo(double x, double y)
        {
            int left = Native.GetSystemMetrics(76), top = Native.GetSystemMetrics(77), w = Native.GetSystemMetrics(78), h = Native.GetSystemMetrics(79);
            // Mỗi điểm ảnh ứng với một khoảng trong 0..65535; lấy giữa khoảng để không lệch một điểm.
            var nx = (int)((Math.Floor(x) - left + 0.5) * 65536 / Math.Max(1, w));
            var ny = (int)((Math.Floor(y) - top + 0.5) * 65536 / Math.Max(1, h));
            Mouse(Math.Max(0, Math.Min(65535, nx)), Math.Max(0, Math.Min(65535, ny)), 0, 0x0001 | 0x8000 | 0x4000);
        }

        static INPUT Key(int vk, bool up)
        {
            var i = new INPUT { type = 1 };
            i.u.ki = new KEYBDINPUT { wVk = (ushort)vk, wScan = (ushort)Native.MapVirtualKey((uint)vk, 0), dwFlags = (up ? UP : 0) | (far.Contains(vk) ? EXTENDED : 0) };
            return i;
        }

        public static void Press(params int[] keys)
        {
            foreach (var k in keys) Send(Key(k, false));
            Thread.Sleep(8);
            foreach (var k in keys.Reverse()) Send(Key(k, true));
            Thread.Sleep(4);
        }

        /// <summary>Giữ các phím này, tới khi gọi Up.</summary>
        public static void Down(int[] keys)
        {
            if (keys.Length == 0) return;
            foreach (var k in keys) Send(Key(k, false));
            Thread.Sleep(8);
        }

        public static void Up(int[] keys) { foreach (var k in keys.Reverse()) Send(Key(k, true)); }

        /// <summary>Gõ một chữ đã có dấu sẵn, không qua bộ gõ của máy.</summary>
        public static void Letter(char c)
        {
            var down = new INPUT { type = 1 };
            down.u.ki = new KEYBDINPUT { wScan = c, dwFlags = UNICODE };
            var up = down;
            up.u.ki.dwFlags = UNICODE | UP;
            Send(down, up);
        }
    }

    /// <summary>Làm lần lượt các thao tác điện thoại gửi tới, đúng thứ tự.</summary>
    class Controller
    {
        static readonly Dictionary<string, int> keys = new Dictionary<string, int> {
            { "return", 0x0D }, { "escape", 0x1B }, { "tab", 0x09 }, { "delete", 0x08 }, { "space", 0x20 }, { "left", 0x25 }, { "up", 0x26 }, { "right", 0x27 }, { "down", 0x28 },
            { "pageup", 0x21 }, { "pagedown", 0x22 }, { "end", 0x23 }, { "home", 0x24 }, { "insert", 0x2D }, { "forwarddelete", 0x2E } };
        static readonly Dictionary<string, int> mods = new Dictionary<string, int> { { "cmd", 0x11 }, { "ctrl", 0x11 }, { "shift", 0x10 }, { "alt", 0x12 } };
        const int CTRL = 0x11, SHIFT = 0x10, INSERT = 0x2D, PACE = 70; // PACE: nghỉ giữa hai lần báo chỗ con trỏ
        static readonly int[] none = new int[0];

        readonly BlockingCollection<Dictionary<string, object>> work = new BlockingCollection<Dictionary<string, object>>();
        readonly Action<long, double, double> onCursor;
        bool dragging, owed; // owed: còn nợ một lần nhả chuột, vì máy khóa giữa lúc kéo
        int[] holding = none; // phím đang giữ kèm lúc kéo
        bool moved;
        volatile bool following; // điện thoại đang xem: báo chỗ con trỏ cả khi người ngồi ở máy tự di chuột
        POINT toldAt;
        readonly Stopwatch told = Stopwatch.StartNew();
        long lastAt; double lastX, lastY;
        double moreX, moreY, wheelX, wheelY;
        long wheelAt;

        /// <summary>onCursor nhận màn hình và chỗ con trỏ trên đó (0 tới 1), để hình trên điện thoại đi theo.</summary>
        public Controller(Action<long, double, double> onCursor)
        {
            this.onCursor = onCursor;
            new Thread(Run) { IsBackground = true, Name = "input" }.Start();
        }

        void Run()
        {
            for (; ; )
            {
                Dictionary<string, object> m;
                var wait = moved || following ? Math.Max(0, PACE - (int)told.ElapsedMilliseconds) : dragging ? 500 : Timeout.Infinite;
                var got = work.TryTake(out m, wait);
                try
                {
                    var hidden = Desk.Hidden();
                    if (hidden) owed |= dragging;
                    else if (owed) Release();
                    if (got && Str(m, "t") == "unlock") Unlock.Try(Str(m, "s")); // lúc khóa thì màn hình luôn bị ẩn
                    else if (got && !hidden) Do(m);
                    if (following && !moved && told.ElapsedMilliseconds >= PACE) { moved = Strayed(); if (!moved) told.Restart(); }
                    if (moved && told.ElapsedMilliseconds >= PACE) Tell();
                }
                catch (Exception e) { Release(); Log.Line("Thao tác lỗi: " + e.Message); }
            }
        }

        void Tell()
        {
            moved = false;
            told.Restart();
            POINT p;
            if (!Native.GetCursorPos(out p)) return;
            toldAt = p;
            var d = Display.At(p);
            if (d != null) onCursor(d.Id, Math.Max(0, Math.Min(1, (p.X - d.Left + 0.5) / d.Width)), Math.Max(0, Math.Min(1, (p.Y - d.Top + 0.5) / d.Height)));
        }

        bool Strayed()
        {
            POINT p;
            return Native.GetCursorPos(out p) && (p.X != toldAt.X || p.Y != toldAt.Y);
        }

        public void Add(Dictionary<string, object> m) { work.Add(m); }
        public void Follow(bool on)
        {
            following = on;
            Add(new Dictionary<string, object> { { "t", "follow" } }); // đánh thức luồng này, và báo ngay chỗ đang đứng
        }

        static double Num(Dictionary<string, object> m, string k) { object v; return m.TryGetValue(k, out v) && v != null ? Convert.ToDouble(v) : 0; }
        static string Str(Dictionary<string, object> m, string k) { object v; return m.TryGetValue(k, out v) ? v as string ?? "" : ""; }
        static long Now() { return Environment.TickCount & int.MaxValue; }

        bool Go(Dictionary<string, object> m)
        {
            var d = Display.Find((long)Num(m, "display"));
            if (d == null) return false;
            var x = d.Left + Math.Min(Num(m, "x") * d.Width, d.Width - 1);
            var y = d.Top + Math.Min(Num(m, "y") * d.Height, d.Height - 1);
            Hand.MoveTo(x, y);
            return true;
        }

        static void Left(bool down) { Hand.Mouse(0, 0, 0, down ? 0x0002u : 0x0004u); }

        void Release()
        {
            owed = false;
            if (!dragging) return;
            dragging = false;
            Left(false);
            var keys = holding;
            holding = none;
            Hand.Up(keys);
        }

        static HashSet<string> Mods(Dictionary<string, object> m)
        {
            object list;
            m.TryGetValue("mods", out list);
            var held = new HashSet<string>();
            if (!(list is string) && list is System.Collections.IEnumerable) foreach (var x in (System.Collections.IEnumerable)list) held.Add(Convert.ToString(x));
            return held;
        }

        static int[] Keys(HashSet<string> held) { return held.Where(mods.ContainsKey).Select(m => mods[m]).Distinct().ToArray(); }

        /// <summary>Giữ chuột trái, kèm phím nếu có, tới lần Release kế tiếp.</summary>
        void Hold(Dictionary<string, object> m)
        {
            Release();
            var keys = Keys(Mods(m));
            Thread.Sleep(12);
            dragging = true; // ghi trước, để có lỗi giữa chừng thì vẫn được nhả
            holding = keys;
            Hand.Down(keys);
            Left(true);
            Thread.Sleep(12);
        }

        void Click(Dictionary<string, object> m)
        {
            var keys = Keys(Mods(m));
            Release();
            Thread.Sleep(12);
            try { Hand.Down(keys); Click(Str(m, "button") == "right", Math.Max(1, (int)Num(m, "count"))); }
            finally { Hand.Up(keys); }
        }

        void Click(bool right, int count)
        {
            POINT p;
            Native.GetCursorPos(out p);
            // Windows tự nhận bấm đúp khi có hai lần bấm gần nhau. Điện thoại đã gửi lần đầu rồi thì chỉ bấm thêm một lần.
            var near = Now() - lastAt < Native.GetDoubleClickTime() && Math.Abs(p.X - lastX) < 4 && Math.Abs(p.Y - lastY) < 4;
            for (var i = near ? count : 1; i <= count; i++)
            {
                Hand.Mouse(0, 0, 0, right ? 0x0008u : 0x0002u);
                Thread.Sleep(12);
                Hand.Mouse(0, 0, 0, right ? 0x0010u : 0x0004u);
                Thread.Sleep(12);
            }
            lastAt = Now(); lastX = p.X; lastY = p.Y;
        }

        /// <summary>Đổi quãng vuốt thành nấc cuộn. Gom lại rồi gửi từng phần tư nấc, vì ứng dụng cũ bỏ qua các bước quá nhỏ.</summary>
        void Wheel(double dx, double dy)
        {
            if (Now() - wheelAt > 800) wheelX = wheelY = 0;
            wheelAt = Now();
            wheelY += dy * 1.2;
            wheelX -= dx * 1.2;
            var y = (int)(wheelY / 30) * 30;
            var x = (int)(wheelX / 30) * 30;
            if (y != 0) { wheelY -= y; Hand.Mouse(0, 0, y, 0x0800); }
            if (x != 0) { wheelX -= x; Hand.Mouse(0, 0, x, 0x1000); }
        }

        void Move(double dx, double dy)
        {
            POINT p;
            if (!Native.GetCursorPos(out p)) return;
            var d = Display.At(p);
            var scale = d == null ? 1 : d.Scale;
            moreX += dx * scale; moreY += dy * scale;
            int x = (int)moreX, y = (int)moreY; // phần lẻ để dành cho lần sau, kéo thật chậm con trỏ vẫn đi
            moreX -= x; moreY -= y;
            if (x != 0 || y != 0) Hand.MoveTo(p.X + x, p.Y + y);
        }

        void Key(string key, HashSet<string> held)
        {
            var front = Win.From(Native.GetForegroundWindow());
            if (held.Contains("cmd") && key == "space") { Hand.Press(0x5B); return; } // mở Start, gõ tiếp là tìm
            if (held.Contains("cmd") && key == "q") { if (front != null) Native.PostMessage(front.Hwnd, 0x0010, IntPtr.Zero, IntPtr.Zero); return; }
            if (held.Contains("cmd") && front != null && front.Console)
            {
                // Trong cửa sổ lệnh, Ctrl C là dừng lệnh, nên chép và dán bằng phím Insert.
                if (key == "c") { Hand.Press(CTRL, INSERT); return; }
                if (key == "v") { Hand.Press(SHIFT, INSERT); return; }
                if (key == "w") { Hand.Press(CTRL, SHIFT, 'W'); return; }
            }
            int vk;
            if (!keys.TryGetValue(key, out vk))
            {
                int f;
                if (key.Length == 1 && char.IsLetterOrDigit(key[0]) && key[0] < 128) vk = char.ToUpperInvariant(key[0]);
                else if (key.Length > 1 && key[0] == 'f' && int.TryParse(key.Substring(1), out f) && f >= 1 && f <= 12) vk = 0x6F + f;
                else return;
            }
            Hand.Press(Keys(held).Concat(new[] { vk }).ToArray());
        }

        void Type(string s)
        {
            s = s.Replace("\r\n", "\n").Replace('\r', '\n');
            for (var i = 0; i < s.Length; i++)
            {
                if (s[i] == '\n') Hand.Press(0x0D);
                else if (s[i] == '\t') Hand.Press(0x09);
                else Hand.Letter(s[i]);
                if (i % 8 == 7) Thread.Sleep(4); // gửi dồn quá nhanh thì vài ứng dụng làm rơi chữ
            }
        }

        void Do(Dictionary<string, object> m)
        {
            switch (Str(m, "t"))
            {
                case "tap": if (Go(m)) Click(m); break;
                case "press": Click(m); moved = true; break;
                case "down": Release(); if (Go(m)) Hold(m); break;
                case "grab": Hold(m); moved = true; break;
                case "drag": if (dragging) { Go(m); Thread.Sleep(8); } break;
                case "move": Move(Num(m, "dx"), Num(m, "dy")); moved = true; break;
                case "up": Release(); break;
                case "follow": moved = following; break;
                case "scroll": if (Go(m)) Wheel(Num(m, "dx"), Num(m, "dy")); break;
                case "wheel": Wheel(Num(m, "dx"), Num(m, "dy")); break;
                case "text": Type(Str(m, "s")); break;
                case "key":
                    Key(Str(m, "key"), Mods(m));
                    break;
                case "carry": Win.Carry(Native.GetForegroundWindow(), Display.Find((long)Num(m, "display"))); break;
                case "app":
                    var w = Win.Of((uint)Num(m, "pid")).FirstOrDefault();
                    if (w != null) w.Raise();
                    break;
                case "lock": Release(); Native.LockWorkStation(); break;
            }
        }
    }
}
