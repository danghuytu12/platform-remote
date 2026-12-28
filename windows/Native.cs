// Các hàm của Windows và những việc nhiều phần cùng cần: màn hình, cửa sổ, nhật ký.
// Chỉ dùng cú pháp C# 5, vì máy người dùng biên dịch bằng csc.exe có sẵn trong .NET Framework 4.
using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text;
using System.Web.Script.Serialization;

namespace DieuKhien
{
    [StructLayout(LayoutKind.Sequential)] struct POINT { public int X, Y; }
    [StructLayout(LayoutKind.Sequential)] struct RECT { public int Left, Top, Right, Bottom; }
    [StructLayout(LayoutKind.Sequential)] struct MOUSEINPUT { public int dx, dy; public int mouseData; public uint dwFlags, time; public IntPtr dwExtraInfo; }
    [StructLayout(LayoutKind.Sequential)] struct KEYBDINPUT { public ushort wVk, wScan; public uint dwFlags, time; public IntPtr dwExtraInfo; }
    [StructLayout(LayoutKind.Explicit)] struct INPUTUNION { [FieldOffset(0)] public MOUSEINPUT mi; [FieldOffset(0)] public KEYBDINPUT ki; }
    [StructLayout(LayoutKind.Sequential)] struct INPUT { public uint type; public INPUTUNION u; }
    [StructLayout(LayoutKind.Sequential)] struct LASTINPUTINFO { public uint cbSize, dwTime; }
    [StructLayout(LayoutKind.Sequential)] struct CURSORINFO { public int cbSize, flags; public IntPtr hCursor; public POINT pt; }
    [StructLayout(LayoutKind.Sequential)] struct ICONINFO { public bool fIcon; public int xHotspot, yHotspot; public IntPtr hbmMask, hbmColor; }
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct MONITORINFOEX
    {
        public int cbSize; public RECT rcMonitor, rcWork; public uint dwFlags;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string szDevice;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct BITMAPINFOHEADER { public uint biSize; public int biWidth, biHeight; public ushort biPlanes, biBitCount; public uint biCompression, biSizeImage; public int biXPels, biYPels; public uint biClrUsed, biClrImportant; }

    static class Native
    {
        public delegate bool EnumWindowsProc(IntPtr hwnd, IntPtr l);
        public delegate bool MonitorProc(IntPtr monitor, IntPtr dc, ref RECT r, IntPtr l);

        [DllImport("user32.dll", SetLastError = true)] public static extern uint SendInput(uint n, INPUT[] inputs, int size);
        [DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT p);
        [DllImport("user32.dll")] public static extern bool GetCursorInfo(ref CURSORINFO c);
        [DllImport("user32.dll")] public static extern bool GetIconInfo(IntPtr icon, out ICONINFO info);
        [DllImport("user32.dll")] public static extern bool DrawIconEx(IntPtr dc, int x, int y, IntPtr icon, int w, int h, uint step, IntPtr brush, uint flags);
        [DllImport("user32.dll")] public static extern bool DestroyIcon(IntPtr icon);
        [DllImport("user32.dll")] public static extern int GetSystemMetrics(int i);
        [DllImport("user32.dll")] public static extern uint MapVirtualKey(uint code, uint type);
        [DllImport("user32.dll")] public static extern bool GetLastInputInfo(ref LASTINPUTINFO i);
        [DllImport("user32.dll")] public static extern bool LockWorkStation();
        [DllImport("user32.dll")] public static extern uint GetDoubleClickTime();
        [DllImport("user32.dll")] public static extern IntPtr GetDC(IntPtr hwnd);
        [DllImport("user32.dll")] public static extern int ReleaseDC(IntPtr hwnd, IntPtr dc);
        [DllImport("user32.dll")] public static extern bool EnumDisplayMonitors(IntPtr dc, IntPtr clip, MonitorProc fn, IntPtr l);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern bool GetMonitorInfo(IntPtr monitor, ref MONITORINFOEX info);
        [DllImport("user32.dll")] public static extern IntPtr MonitorFromPoint(POINT p, uint flags);
        [DllImport("user32.dll")] public static extern IntPtr MonitorFromWindow(IntPtr hwnd, uint flags);
        [DllImport("user32.dll")] public static extern IntPtr GetAncestor(IntPtr hwnd, uint what);
        [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hwnd, out RECT r);
        [DllImport("user32.dll")] public static extern bool IsZoomed(IntPtr hwnd);
        [DllImport("user32.dll")] public static extern bool IsHungAppWindow(IntPtr hwnd);
        [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hwnd, int cmd);
        [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr hwnd, IntPtr after, int x, int y, int w, int h, uint flags);
        [DllImport("winmm.dll")] public static extern uint timeBeginPeriod(uint ms);
        [DllImport("winmm.dll")] public static extern uint timeEndPeriod(uint ms);
        [DllImport("shcore.dll")] public static extern int GetDpiForMonitor(IntPtr monitor, int type, out uint x, out uint y);
        [DllImport("user32.dll", SetLastError = true)] public static extern IntPtr OpenInputDesktop(uint flags, bool inherit, uint access);
        [DllImport("user32.dll")] public static extern bool CloseDesktop(IntPtr desk);
        [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc fn, IntPtr l);
        [DllImport("user32.dll")] public static extern bool EnumChildWindows(IntPtr parent, EnumWindowsProc fn, IntPtr l);
        [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hwnd);
        [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hwnd);
        [DllImport("user32.dll")] public static extern IntPtr GetWindow(IntPtr hwnd, uint cmd);
        [DllImport("user32.dll")] public static extern int GetWindowLong(IntPtr hwnd, int index);
        [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
        [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hwnd);
        [DllImport("user32.dll")] public static extern void SwitchToThisWindow(IntPtr hwnd, bool alt);
        [DllImport("user32.dll")] public static extern bool AllowSetForegroundWindow(int pid);
        [DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr hwnd, int cmd);
        [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr hwnd, StringBuilder s, int max);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetClassName(IntPtr hwnd, StringBuilder s, int max);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern bool PostMessage(IntPtr hwnd, uint msg, IntPtr w, IntPtr l);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        public static extern IntPtr SendMessageTimeout(IntPtr hwnd, uint msg, IntPtr w, string l, uint flags, uint ms, out IntPtr result);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        public static extern IntPtr SendMessageTimeout(IntPtr hwnd, uint msg, IntPtr w, IntPtr l, uint flags, uint ms, out IntPtr result);
        [DllImport("dwmapi.dll")] public static extern int DwmGetWindowAttribute(IntPtr hwnd, int attr, out int value, int size);

        [DllImport("gdi32.dll")] public static extern bool BitBlt(IntPtr to, int x, int y, int w, int h, IntPtr from, int sx, int sy, uint op);
        [DllImport("gdi32.dll")] public static extern bool StretchBlt(IntPtr to, int x, int y, int w, int h, IntPtr from, int sx, int sy, int sw, int sh, uint op);
        [DllImport("gdi32.dll")] public static extern int SetStretchBltMode(IntPtr dc, int mode);
        [DllImport("gdi32.dll")] public static extern bool SetBrushOrgEx(IntPtr dc, int x, int y, IntPtr old);
        [DllImport("gdi32.dll")] public static extern bool DeleteObject(IntPtr o);
        [DllImport("gdi32.dll")] public static extern IntPtr SelectObject(IntPtr dc, IntPtr o);
        [DllImport("gdi32.dll")] public static extern IntPtr CreateCompatibleDC(IntPtr dc);
        [DllImport("gdi32.dll")] public static extern bool DeleteDC(IntPtr dc);
        [DllImport("gdi32.dll")] public static extern bool GdiFlush();
        [DllImport("gdi32.dll")] public static extern IntPtr CreateDIBSection(IntPtr dc, ref BITMAPINFOHEADER info, uint usage, out IntPtr bits, IntPtr section, uint offset);
        [DllImport("msvcrt.dll", CallingConvention = CallingConvention.Cdecl)] public static extern int memcmp(IntPtr a, IntPtr b, UIntPtr n);

        [DllImport("kernel32.dll")] public static extern uint SetThreadExecutionState(uint flags);
        [DllImport("kernel32.dll", SetLastError = true)] public static extern IntPtr OpenProcess(uint access, bool inherit, uint pid);
        [DllImport("kernel32.dll")] public static extern bool CloseHandle(IntPtr h);
        [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] public static extern bool QueryFullProcessImageName(IntPtr p, uint flags, StringBuilder s, ref uint size);
        [DllImport("kernel32.dll")] public static extern bool GetProcessTimes(IntPtr p, out long created, out long exited, out long kernel, out long user);
        [DllImport("wtsapi32.dll")] public static extern bool WTSQuerySessionInformation(IntPtr server, int session, int what, out IntPtr buffer, out int bytes);
        [DllImport("wtsapi32.dll")] public static extern void WTSFreeMemory(IntPtr p);
        [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] public static extern bool WaitNamedPipeW(string name, uint ms);
        [DllImport("kernel32.dll", SetLastError = true)] public static extern bool GetNamedPipeServerSessionId(SafeHandle pipe, out int session);
        [DllImport("shell32.dll", CharSet = CharSet.Unicode)] public static extern int SHGetKnownFolderPath([MarshalAs(UnmanagedType.LPStruct)] Guid id, uint flags, IntPtr token, out IntPtr path);
    }

    static class Json
    {
        static JavaScriptSerializer Tool() { return new JavaScriptSerializer { MaxJsonLength = 50000000 }; }
        public static string Write(object o) { return Tool().Serialize(o); }
        public static Dictionary<string, object> Read(string s) { return Tool().Deserialize<Dictionary<string, object>>(s); }
        public static T Read<T>(string s) { return Tool().Deserialize<T>(s); }
    }

    static class Log
    {
        static readonly object gate = new object();
        public static string File { get { return Path.Combine(Home.Base, "nhat-ky.txt"); } }
        public static void Line(string s)
        {
            lock (gate)
            {
                try
                {
                    var f = new FileInfo(File);
                    if (f.Exists && f.Length > 1000000) { var old = File + ".cu"; System.IO.File.Delete(old); f.MoveTo(old); }
                    System.IO.File.AppendAllText(File, DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss ") + s + "\r\n", new UTF8Encoding(false));
                }
                catch (IOException) { }
                catch (UnauthorizedAccessException) { }
            }
        }
    }

    /// <summary>Chương trình nằm ở (gốc)\app, Node ở (gốc)\node, dữ liệu ở (gốc)\data.</summary>
    static class Home
    {
        public static readonly string App = AppDomain.CurrentDomain.BaseDirectory.TrimEnd('\\');
        public static readonly string Base = Path.GetDirectoryName(App);
        public static string Downloads()
        {
            IntPtr p;
            if (Native.SHGetKnownFolderPath(new Guid("374DE290-123F-4565-9164-39C4925E467B"), 0, IntPtr.Zero, out p) != 0)
                return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), "Downloads");
            try { return Marshal.PtrToStringUni(p); } finally { Marshal.FreeCoTaskMem(p); }
        }
    }

    /// <summary>Một màn hình. Tọa độ là điểm ảnh thật, Scale là độ phóng của Windows (1,5 nghĩa là 150%).</summary>
    class Display
    {
        public long Id; public string Device; public int Left, Top, Width, Height; public Box Work; public double Scale; public bool Primary;

        /// <summary>Số ổn định theo tên cổng, để điện thoại nhớ được màn hình xem lần trước.</summary>
        static long Number(string s)
        {
            uint h = 0x811c9dc5;
            foreach (var c in Encoding.UTF8.GetBytes(s)) h = unchecked((h ^ c) * 0x01000193);
            return (h >> 1) == 0 ? 1 : h >> 1;
        }

        static Display From(IntPtr monitor)
        {
            var i = new MONITORINFOEX { cbSize = Marshal.SizeOf(typeof(MONITORINFOEX)) };
            if (!Native.GetMonitorInfo(monitor, ref i)) return null;
            uint x, y;
            if (Native.GetDpiForMonitor(monitor, 0, out x, out y) != 0) x = 96;
            RECT r = i.rcMonitor, k = i.rcWork;
            return new Display { Id = Number(i.szDevice), Device = i.szDevice, Left = r.Left, Top = r.Top, Width = r.Right - r.Left, Height = r.Bottom - r.Top, Work = new Box(k.Left, k.Top, k.Right - k.Left, k.Bottom - k.Top), Scale = x / 96.0, Primary = (i.dwFlags & 1) != 0 };
        }

        public static List<Display> All()
        {
            var found = new List<Display>();
            Native.EnumDisplayMonitors(IntPtr.Zero, IntPtr.Zero, delegate(IntPtr m, IntPtr dc, ref RECT r, IntPtr l)
            {
                var d = From(m);
                if (d != null && d.Width > 0) found.Add(d);
                return true;
            }, IntPtr.Zero);
            return found.OrderByDescending(d => d.Primary).ThenBy(d => d.Left).ThenBy(d => d.Top).ToList();
        }

        public static Display Find(long id) { return All().FirstOrDefault(d => d.Id == id); }
        public static Display At(POINT p) { return From(Native.MonitorFromPoint(p, 2)); }
        public static Display Of(IntPtr hwnd) { return From(Native.MonitorFromWindow(hwnd, 2)); }
    }

    /// <summary>Máy đang khóa, hoặc đang hiện bảng của riêng Windows (hỏi quyền quản trị) mà ứng dụng thường không xem và không bấm được.</summary>
    static class Desk
    {
        public static bool Hidden()
        {
            var d = Native.OpenInputDesktop(0, false, 0x0001);
            if (d == IntPtr.Zero) return true;
            Native.CloseDesktop(d);
            return false;
        }

        public static bool Locked()
        {
            IntPtr p; int n;
            if (!Native.WTSQuerySessionInformation(IntPtr.Zero, -1, 25, out p, out n)) return false;
            // WTSINFOEX: Level ở 0, rồi SessionId ở 8, SessionState ở 12, SessionFlags ở 16 (0 là đang khóa).
            try { return n >= 20 && Marshal.ReadInt32(p, 0) == 1 && Marshal.ReadInt32(p, 16) == 0; }
            finally { Native.WTSFreeMemory(p); }
        }

        public static int IdleSeconds()
        {
            var i = new LASTINPUTINFO { cbSize = 8 };
            return Native.GetLastInputInfo(ref i) ? (int)(unchecked((uint)Environment.TickCount - i.dwTime) / 1000) : 0;
        }

        /// <summary>Nhích chuột một điểm rồi trả lại, để bật màn hình đang tắt.</summary>
        public static void Wake()
        {
            Hand.Mouse(1, 0, 0, 0x0001);
            Hand.Mouse(-1, 0, 0, 0x0001);
        }
    }

    /// <summary>Nhờ dịch vụ mở khóa (MoKhoa.cs) gõ mật khẩu. Chủ máy không cài dịch vụ thì không có gì để nhờ.</summary>
    static class Unlock
    {
        const string NAME = "DieuKhienMoKhoa";
        static readonly string[] said = { "đã mở", "lỗi", "máy không khóa", "không thấy ô mật khẩu", "mật khẩu không đúng hoặc Windows chưa nhận" };

        /// <summary>Đang bận thì vẫn là có, chỉ khi không thấy tên (lỗi 2) mới là không có.</summary>
        public static bool Ready() { return Native.WaitNamedPipeW(@"\\.\pipe\" + NAME, 1) || Marshal.GetLastWin32Error() != 2; }

        public static void Try(string password)
        {
            if (!Desk.Locked()) return;
            new System.Threading.Thread(() =>
            {
                try
                {
                    using (var pipe = new System.IO.Pipes.NamedPipeClientStream(".", NAME, System.IO.Pipes.PipeAccessRights.ReadWrite | System.IO.Pipes.PipeAccessRights.Synchronize, // đúng bằng quyền dịch vụ cho
                        System.IO.Pipes.PipeOptions.None, System.Security.Principal.TokenImpersonationLevel.Anonymous, System.IO.HandleInheritability.None))
                    {
                        pipe.Connect(3000);
                        int session;
                        // Dịch vụ thật luôn ở phiên 0. Chương trình thường mạo tên thì không ở đó, không đưa mật khẩu.
                        if (!Native.GetNamedPipeServerSessionId(pipe.SafePipeHandle, out session) || session != 0) { Log.Line("Mở khóa: dịch vụ lạ, không gửi mật khẩu"); return; }
                        var b = Encoding.UTF8.GetBytes(password);
                        var all = new[] { (byte)b.Length, (byte)(b.Length >> 8) }.Concat(b).ToArray();
                        pipe.Write(all, 0, all.Length);
                        pipe.Flush();
                        var r = pipe.ReadByte();
                        Log.Line("Mở khóa từ điện thoại: " + (r >= 0 && r < said.Length ? said[r] : "không có trả lời"));
                    }
                }
                catch (Exception e) { Log.Line("Không mở khóa được: " + e.Message); }
            }) { IsBackground = true, Name = "unlock" }.Start();
        }
    }

    /// <summary>Một cửa sổ đang mở. Các cửa sổ cùng Key là của cùng một ứng dụng.</summary>
    class Win
    {
        public IntPtr Hwnd; public uint Pid; public string Exe, Name, Title, Class, Key; public bool Small;

        static readonly Dictionary<string, string> names = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);

        public static string ExeOf(uint pid)
        {
            var h = Native.OpenProcess(0x1000, false, pid);
            if (h == IntPtr.Zero) return "";
            try
            {
                var s = new StringBuilder(2048);
                uint n = 2048;
                return Native.QueryFullProcessImageName(h, 0, s, ref n) ? s.ToString() : "";
            }
            finally { Native.CloseHandle(h); }
        }

        static string NameOf(string exe)
        {
            lock (names)
            {
                string name;
                if (names.TryGetValue(exe, out name)) return name;
                if (Path.GetFileName(exe).Equals("explorer.exe", StringComparison.OrdinalIgnoreCase)) name = "File Explorer";
                else
                {
                    try { name = (FileVersionInfo.GetVersionInfo(exe).FileDescription ?? "").Trim(); } catch (Exception) { name = ""; } // không đọc được thì lấy tên file
                    if (name == "") name = Path.GetFileNameWithoutExtension(exe);
                }
                return names[exe] = name;
            }
        }

        static string Text(IntPtr h) { var s = new StringBuilder(512); Native.GetWindowText(h, s, 512); return s.ToString(); }
        static string ClassOf(IntPtr h) { var s = new StringBuilder(256); Native.GetClassName(h, s, 256); return s.ToString(); }

        public static Win From(IntPtr hwnd)
        {
            uint pid;
            Native.GetWindowThreadProcessId(hwnd, out pid);
            if (pid == 0) return null;
            var w = new Win { Hwnd = hwnd, Pid = pid, Title = Text(hwnd), Class = ClassOf(hwnd), Small = Native.IsIconic(hwnd) };
            if (w.Class == "ApplicationFrameWindow")
            {
                // Ứng dụng từ Microsoft Store nằm trong một khung chung, ứng dụng thật ở cửa sổ con.
                Native.EnumChildWindows(hwnd, delegate(IntPtr c, IntPtr l)
                {
                    uint p;
                    Native.GetWindowThreadProcessId(c, out p);
                    if (p == pid) return true;
                    w.Pid = p;
                    return false;
                }, IntPtr.Zero);
                w.Exe = ExeOf(w.Pid);
                w.Name = w.Title;
                w.Key = w.Pid == pid ? "khung:" + w.Title : w.Exe.ToLowerInvariant();
                return w;
            }
            w.Exe = ExeOf(pid);
            w.Name = w.Exe == "" ? w.Title : NameOf(w.Exe);
            w.Key = w.Exe == "" ? "pid:" + pid : w.Exe.ToLowerInvariant();
            return w;
        }

        /// <summary>Các cửa sổ người dùng thấy trên thanh tác vụ, cái vừa dùng đứng trước.</summary>
        public static List<Win> All()
        {
            var me = (uint)Process.GetCurrentProcess().Id;
            var found = new List<Win>();
            Native.EnumWindows(delegate(IntPtr h, IntPtr l)
            {
                if (!Native.IsWindowVisible(h)) return true;
                var style = Native.GetWindowLong(h, -20);
                var forced = (style & 0x40000) != 0;
                if (!forced && (Native.GetWindow(h, 4) != IntPtr.Zero || (style & 0x80) != 0)) return true;
                int cloaked;
                if (Native.DwmGetWindowAttribute(h, 14, out cloaked, 4) == 0 && cloaked != 0) return true;
                var w = From(h);
                if (w != null && w.Pid != me && w.Title != "" && w.Class != "Progman" && w.Class != "WorkerW"
                    && !Path.GetFileName(w.Exe).Equals(Path.GetFileName(System.Reflection.Assembly.GetExecutingAssembly().Location), StringComparison.OrdinalIgnoreCase)) found.Add(w);
                return true;
            }, IntPtr.Zero);
            return found;
        }

        /// <summary>Mọi cửa sổ của ứng dụng có tiến trình này.</summary>
        public static List<Win> Of(uint pid)
        {
            var all = All();
            var one = all.FirstOrDefault(w => w.Pid == pid);
            return one == null ? new List<Win>() : all.Where(w => w.Key == one.Key).ToList();
        }

        /// <summary>Đưa cửa sổ lên trước. Windows chỉ cho làm việc này ngay sau khi có thao tác, nên gửi trước một thao tác rỗng.</summary>
        public void Raise()
        {
            if (Native.IsIconic(Hwnd)) Native.ShowWindowAsync(Hwnd, 9);
            Hand.Mouse(0, 0, 0, 0);
            Native.SetForegroundWindow(Hwnd);
            System.Threading.Thread.Sleep(60);
            if (Native.GetForegroundWindow() != Hwnd) Native.SwitchToThisWindow(Hwnd, true);
        }

        /// <summary>Đưa cửa sổ sang màn hình khác, giữ chỗ tương đối. Đang phóng to thì sang bên kia vẫn phóng to.</summary>
        public static void Carry(IntPtr hwnd, Display to)
        {
            hwnd = Native.GetAncestor(hwnd, 2);
            if (hwnd == IntPtr.Zero || to == null || shell.Contains(ClassOf(hwnd)) || Native.IsIconic(hwnd) || Native.IsHungAppWindow(hwnd)) return;
            var from = Display.Of(hwnd);
            if (from == null || from.Id == to.Id) return;
            var full = Native.IsZoomed(hwnd);
            if (full) Native.ShowWindow(hwnd, 9);
            RECT r;
            if (!Native.GetWindowRect(hwnd, out r)) return;
            var fixedSize = (Native.GetWindowLong(hwnd, -16) & 0x40000) == 0; // cửa sổ không cho kéo cỡ thì để nó tự lo cỡ
            var p = Pure.Place(new Box(r.Left, r.Top, r.Right - r.Left, r.Bottom - r.Top), from.Work, to.Work, to.Scale / from.Scale);
            int x = (int)Math.Round(p.X), y = (int)Math.Round(p.Y), w = (int)Math.Round(p.W), h = (int)Math.Round(p.H);
            // Dời trước: sang màn có độ phóng khác thì ứng dụng tự đổi cỡ. Rồi mới chỉnh lại cho đúng.
            const uint KEEP = 0x0001, NO_ORDER = 0x0004, NO_FOCUS = 0x0010;
            Native.SetWindowPos(hwnd, IntPtr.Zero, x, y, 0, 0, KEEP | NO_ORDER | NO_FOCUS);
            if (!fixedSize) Native.SetWindowPos(hwnd, IntPtr.Zero, x, y, w, h, NO_ORDER | NO_FOCUS);
            if (full) Native.ShowWindow(hwnd, 3);
        }

        /// <summary>Nền máy, thanh tác vụ, Start: không phải cửa sổ để dời.</summary>
        static readonly HashSet<string> shell = new HashSet<string> { "Progman", "WorkerW", "Shell_TrayWnd", "Shell_SecondaryTrayWnd", "NotifyIconOverflowWindow", "TopLevelWindowForOverflowXamlIsland",
            "Windows.UI.Core.CoreWindow", "XamlExplorerHostIslandWindow", "MultitaskingViewFrame", "ForegroundStaging" };

        static readonly HashSet<string> consoles = new HashSet<string>(StringComparer.OrdinalIgnoreCase) {
            "WindowsTerminal.exe", "OpenConsole.exe", "conhost.exe", "cmd.exe", "powershell.exe", "pwsh.exe", "powershell_ise.exe", "wsl.exe", "ubuntu.exe", "mintty.exe", "putty.exe", "alacritty.exe", "wezterm-gui.exe" };
        public bool Console { get { return Class == "ConsoleWindowClass" || consoles.Contains(Path.GetFileName(Exe)); } }

        /// <summary>Gõ chữ vào đây là chạy được lệnh: cửa sổ lệnh, ô Run và ô tìm của Start, trình soạn mã có sẵn cửa sổ lệnh.</summary>
        public bool RunsCommands
        {
            get
            {
                var f = Path.GetFileName(Exe).ToLowerInvariant();
                return Console || (f == "explorer.exe" && Class == "#32770") || f == "searchhost.exe" || f == "searchapp.exe" || f == "startmenuexperiencehost.exe"
                    || f == "searchui.exe" || f == "code.exe" || f == "cursor.exe" || f == "regedit.exe" || f == "powertoys.powerlauncher.exe";
            }
        }
    }
}
