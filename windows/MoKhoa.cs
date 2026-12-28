// Dịch vụ nhỏ để mở khóa Windows từ điện thoại. Chỉ được cài khi chủ máy đồng ý ở bộ cài.
// Ứng dụng thường không gõ được vào màn hình khóa, nên phần này chạy bằng quyền hệ thống. Vì vậy nó chỉ làm đúng một việc:
// nhận mật khẩu từ phần nền của đúng tài khoản đã cài, rồi gõ vào màn hình khóa. Mật khẩu không ghi ra đâu và không nằm trong dòng lệnh.
// File này đứng riêng, không dùng chung mã với phần khác: bộ cài kiểm mã của đúng một file rồi mới dựng trong Program Files.
using System;
using System.ComponentModel;
using System.IO;
using System.IO.Pipes;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Security.AccessControl;
using System.Security.Principal;
using System.ServiceProcess;
using System.Text;
using System.Threading;

namespace MoKhoa
{
    [StructLayout(LayoutKind.Sequential)] struct MOUSEINPUT { public int dx, dy, data; public uint flags, time; public IntPtr extra; }
    [StructLayout(LayoutKind.Sequential)] struct KEYBDINPUT { public ushort vk, scan; public uint flags, time; public IntPtr extra; }
    [StructLayout(LayoutKind.Explicit)] struct INPUTUNION { [FieldOffset(0)] public MOUSEINPUT mouse; [FieldOffset(0)] public KEYBDINPUT key; }
    [StructLayout(LayoutKind.Sequential)] struct INPUT { public uint type; public INPUTUNION u; }
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct STARTUPINFO { public int cb; public string reserved, desktop, title; public int x, y, w, h, cw, ch, fill, flags; public short show, more; public IntPtr moreData, input, output, error; }
    [StructLayout(LayoutKind.Sequential)] struct PROCESS { public IntPtr process, thread; public int pid, tid; }

    static class Api
    {
        [DllImport("user32.dll", SetLastError = true)] public static extern uint SendInput(uint n, INPUT[] list, int size);
        [DllImport("user32.dll", SetLastError = true)] public static extern IntPtr OpenInputDesktop(uint flags, bool inherit, uint access);
        [DllImport("user32.dll", SetLastError = true)] public static extern bool SetThreadDesktop(IntPtr desk);
        [DllImport("user32.dll")] public static extern bool CloseDesktop(IntPtr desk);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern bool GetUserObjectInformationW(IntPtr o, int what, StringBuilder s, int bytes, out int need);
        [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
        [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hwnd, IntPtr pid);
        [DllImport("user32.dll")] public static extern IntPtr GetKeyboardLayout(uint thread);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern short VkKeyScanExW(char c, IntPtr layout);
        [DllImport("user32.dll")] public static extern uint MapVirtualKeyExW(uint code, uint type, IntPtr layout);
        [DllImport("user32.dll")] public static extern short GetKeyState(int vk);
        [DllImport("wtsapi32.dll")] public static extern bool WTSQuerySessionInformationW(IntPtr server, int session, int what, out IntPtr buffer, out int bytes);
        [DllImport("wtsapi32.dll")] public static extern void WTSFreeMemory(IntPtr p);
        [DllImport("kernel32.dll", SetLastError = true)] public static extern bool GetNamedPipeClientSessionId(SafeHandle pipe, out int session);
        [DllImport("kernel32.dll")] public static extern IntPtr GetCurrentProcess();
        [DllImport("kernel32.dll")] public static extern bool CloseHandle(IntPtr h);
        [DllImport("kernel32.dll")] public static extern uint WaitForSingleObject(IntPtr h, uint ms);
        [DllImport("kernel32.dll")] public static extern bool TerminateProcess(IntPtr h, uint code);
        [DllImport("advapi32.dll", SetLastError = true)] public static extern bool OpenProcessToken(IntPtr process, uint access, out IntPtr token);
        [DllImport("advapi32.dll", SetLastError = true)] public static extern bool DuplicateTokenEx(IntPtr token, uint access, IntPtr security, int level, int type, out IntPtr copy);
        [DllImport("advapi32.dll", SetLastError = true)] public static extern bool SetTokenInformation(IntPtr token, int what, ref int value, int bytes);
        [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        public static extern bool CreateProcessAsUserW(IntPtr token, string app, StringBuilder line, IntPtr a, IntPtr b, bool inherit, uint flags, IntPtr env, string folder, ref STARTUPINFO s, out PROCESS p);

        /// <summary>Phiên đăng nhập này đang khóa. Không hỏi được thì coi như không khóa, để không gõ gì.</summary>
        public static bool Locked(int session)
        {
            IntPtr p; int n;
            if (!WTSQuerySessionInformationW(IntPtr.Zero, session, 25, out p, out n)) return false;
            // WTSINFOEX: Level ở 0, SessionFlags ở 16 (0 là đang khóa).
            try { return n >= 20 && Marshal.ReadInt32(p, 0) == 1 && Marshal.ReadInt32(p, 16) == 0; }
            finally { WTSFreeMemory(p); }
        }
    }

    /// <summary>Kết quả gửi lại cho phần nền, để ghi nhật ký.</summary>
    static class Result { public const byte Done = 0, Failed = 1, NotLocked = 2, NoScreen = 3, Refused = 4; }

    static class Program
    {
        public const string NAME = "DieuKhienMoKhoa";

        static int Main(string[] args)
        {
            if (args.Length == 2 && args[0] == "go") return Typist.Run(args[1]);
            if (args.Length != 1) return 2;
            ServiceBase.Run(new Door(new SecurityIdentifier(args[0])));
            return 0;
        }

        /// <summary>Mật khẩu đi qua ống dẫn: hai byte độ dài rồi tới nội dung.</summary>
        public static string Read(Stream s)
        {
            var r = new BinaryReader(s);
            var n = r.ReadUInt16();
            var b = r.ReadBytes(n);
            if (n == 0 || n > 800 || b.Length != n) throw new InvalidDataException();
            var text = Encoding.UTF8.GetString(b);
            foreach (var c in text) if (char.IsControl(c)) throw new InvalidDataException();
            return text;
        }

        public static void Write(Stream s, string text)
        {
            var b = Encoding.UTF8.GetBytes(text);
            var all = new byte[b.Length + 2];
            all[0] = (byte)b.Length; all[1] = (byte)(b.Length >> 8);
            b.CopyTo(all, 2);
            s.Write(all, 0, all.Length);
            s.Flush();
        }
    }

    /// <summary>Phần chạy nền: chờ phần nền của chủ máy gửi mật khẩu.</summary>
    class Door : ServiceBase
    {
        readonly SecurityIdentifier owner;
        public Door(SecurityIdentifier owner) { this.owner = owner; ServiceName = Program.NAME; }

        protected override void OnStart(string[] args) { new Thread(Listen) { IsBackground = true }.Start(); }

        static PipeSecurity Only(SecurityIdentifier who)
        {
            var s = new PipeSecurity();
            s.AddAccessRule(new PipeAccessRule(new SecurityIdentifier(WellKnownSidType.NetworkSid, null), PipeAccessRights.FullControl, AccessControlType.Deny));
            s.AddAccessRule(new PipeAccessRule(new SecurityIdentifier(WellKnownSidType.LocalSystemSid, null), PipeAccessRights.FullControl, AccessControlType.Allow));
            if (who != null) s.AddAccessRule(new PipeAccessRule(who, PipeAccessRights.ReadWrite | PipeAccessRights.Synchronize, AccessControlType.Allow));
            return s;
        }

        void Listen()
        {
            for (; ; )
            {
                try
                {
                    using (var pipe = new NamedPipeServerStream(Program.NAME, PipeDirection.InOut, 1, PipeTransmissionMode.Byte, PipeOptions.None, 1024, 1024, Only(owner)))
                        for (; ; )
                        {
                            pipe.WaitForConnection();
                            try { Serve(pipe); }
                            catch (IOException) { }
                            pipe.Disconnect();
                            Thread.Sleep(1500); // không cho thử mật khẩu dồn dập
                        }
                }
                catch (Exception) { Thread.Sleep(5000); } // tên đang bị chương trình khác giữ thì chờ, không dùng chung
            }
        }

        static void Serve(NamedPipeServerStream pipe)
        {
            var password = Program.Read(pipe);
            int session;
            byte result = Result.Failed;
            if (Api.GetNamedPipeClientSessionId(pipe.SafePipeHandle, out session))
            {
                if (!Api.Locked(session)) result = Result.NotLocked;
                else try { result = Send(session, password); } catch (Win32Exception) { }
            }
            pipe.WriteByte(result);
            pipe.Flush();
            pipe.WaitForPipeDrain();
        }

        /// <summary>Dịch vụ nằm ngoài màn hình của người dùng, nên mở thêm một bản của chính nó ở đúng phiên đang khóa để gõ.</summary>
        static byte Send(int session, string password)
        {
            var name = Program.NAME + "-" + Guid.NewGuid().ToString("N");
            using (var pipe = new NamedPipeServerStream(name, PipeDirection.InOut, 1, PipeTransmissionMode.Byte, PipeOptions.Asynchronous, 1024, 1024, Only(null)))
            {
                var child = Open(session, name);
                try
                {
                    var came = pipe.BeginWaitForConnection(null, null);
                    if (!came.AsyncWaitHandle.WaitOne(8000)) return Result.Failed;
                    pipe.EndWaitForConnection(came);
                    Program.Write(pipe, password);
                    var one = new byte[1];
                    var answer = pipe.BeginRead(one, 0, 1, null, null);
                    if (!answer.AsyncWaitHandle.WaitOne(20000)) return Result.Failed;
                    return pipe.EndRead(answer) == 1 ? one[0] : Result.Failed;
                }
                finally
                {
                    if (Api.WaitForSingleObject(child, 1000) != 0) Api.TerminateProcess(child, 1);
                    Api.CloseHandle(child);
                }
            }
        }

        static IntPtr Open(int session, string pipe)
        {
            IntPtr mine, copy;
            const uint ALL = 0xF01FF;
            if (!Api.OpenProcessToken(Api.GetCurrentProcess(), ALL, out mine)) throw new Win32Exception();
            try { if (!Api.DuplicateTokenEx(mine, ALL, IntPtr.Zero, 2, 1, out copy)) throw new Win32Exception(); }
            finally { Api.CloseHandle(mine); }
            try
            {
                if (!Api.SetTokenInformation(copy, 12, ref session, 4)) throw new Win32Exception(); // 12: phiên đăng nhập
                var exe = Assembly.GetExecutingAssembly().Location;
                var s = new STARTUPINFO { desktop = @"winsta0\Winlogon" };
                s.cb = Marshal.SizeOf(typeof(STARTUPINFO));
                PROCESS p;
                if (!Api.CreateProcessAsUserW(copy, exe, new StringBuilder("\"" + exe + "\" go " + pipe), IntPtr.Zero, IntPtr.Zero, false, 0x08000000, IntPtr.Zero, null, ref s, out p)) throw new Win32Exception();
                Api.CloseHandle(p.thread);
                return p.process;
            }
            finally { Api.CloseHandle(copy); }
        }
    }

    /// <summary>Bản chạy trong phiên đang khóa: gõ mật khẩu rồi thoát.</summary>
    static class Typist
    {
        const int SHIFT = 0x10, CTRL = 0x11, ALT = 0x12, CAPS = 0x14, BACK = 0x08, ENTER = 0x0D, SPACE = 0x20;

        public static int Run(string name)
        {
            using (var pipe = new NamedPipeClientStream(".", name, PipeDirection.InOut))
            {
                pipe.Connect(5000);
                var password = Program.Read(pipe);
                pipe.WriteByte(Work(password));
                pipe.Flush();
                pipe.WaitForPipeDrain();
            }
            return 0;
        }

        static byte Work(string password)
        {
            if (!Here()) return Result.NotLocked;
            Desk();
            Mouse(1); Mouse(-1); // bật màn hình đang tắt
            Thread.Sleep(400);
            Desk();
            Press(SPACE); // cất tấm hình khóa để hiện ô mật khẩu
            var ready = false;
            for (var i = 0; i < 25 && !ready; i++) { Thread.Sleep(200); ready = i >= 4 && Desk() == "Winlogon"; }
            if (!ready) return Result.NoScreen;
            if ((Api.GetKeyState(CAPS) & 1) != 0) Press(CAPS);
            Press(CTRL, 'A'); // bỏ phần gõ dở lần trước, và dấu cách nếu ô đã hiện sẵn
            Press(BACK);
            Thread.Sleep(80);
            foreach (var c in password)
            {
                // Vừa mở khóa tại chỗ thì dừng ngay, để mật khẩu không rơi vào ứng dụng nào.
                if (!Here()) return Result.NotLocked;
                if (Desk() != "Winlogon") return Result.NoScreen;
                Letter(c);
                Thread.Sleep(12);
            }
            Thread.Sleep(80);
            if (Desk() != "Winlogon") return Result.NoScreen;
            Press(ENTER);
            for (var i = 0; i < 40; i++) { Thread.Sleep(200); if (!Here()) return Result.Done; }
            return Result.Refused;
        }

        static bool Here() { return Api.Locked(-1); }

        static IntPtr now;
        /// <summary>Chuyển sang đúng màn đang nhận phím và trả về tên của nó. Màn đăng nhập của Windows tên là Winlogon.</summary>
        static string Desk()
        {
            var d = Api.OpenInputDesktop(0, false, 0x10000000);
            if (d == IntPtr.Zero) return "";
            var s = new StringBuilder(64);
            int need;
            if (!Api.SetThreadDesktop(d) || !Api.GetUserObjectInformationW(d, 2, s, 128, out need)) { Api.CloseDesktop(d); return ""; }
            if (now != IntPtr.Zero) Api.CloseDesktop(now);
            now = d;
            return s.ToString();
        }

        static void Send(INPUT i) { Api.SendInput(1, new[] { i }, Marshal.SizeOf(typeof(INPUT))); }

        static void Mouse(int dx) { var i = new INPUT(); i.u.mouse = new MOUSEINPUT { dx = dx, flags = 1 }; Send(i); }

        static void Key(int vk, bool up)
        {
            var i = new INPUT { type = 1 };
            i.u.key = new KEYBDINPUT { vk = (ushort)vk, scan = (ushort)Api.MapVirtualKeyExW((uint)vk, 0, IntPtr.Zero), flags = up ? 2u : 0u };
            Send(i);
        }

        static void Press(params int[] keys)
        {
            foreach (var k in keys) Key(k, false);
            Thread.Sleep(10);
            for (var i = keys.Length - 1; i >= 0; i--) Key(keys[i], true);
            Thread.Sleep(10);
        }

        /// <summary>Gõ bằng phím thật theo bàn phím đang dùng. Chữ không có phím riêng thì gửi thẳng chữ đó.</summary>
        static void Letter(char c)
        {
            var layout = Api.GetKeyboardLayout(Api.GetWindowThreadProcessId(Api.GetForegroundWindow(), IntPtr.Zero));
            var found = Api.VkKeyScanExW(c, layout);
            int vk = found & 0xFF, with = (found >> 8) & 0xFF;
            var plain = found != -1 && (with & ~7) == 0 && (Api.MapVirtualKeyExW((uint)vk, 2, layout) & 0x80000000) == 0; // phím dấu chờ chữ sau thì không dùng được
            if (!plain)
            {
                var i = new INPUT { type = 1 };
                i.u.key = new KEYBDINPUT { scan = c, flags = 4 };
                Send(i);
                i.u.key.flags = 4 | 2;
                Send(i);
                return;
            }
            var keys = new System.Collections.Generic.List<int>();
            if ((with & 1) != 0) keys.Add(SHIFT);
            if ((with & 2) != 0) keys.Add(CTRL);
            if ((with & 4) != 0) keys.Add(ALT);
            keys.Add(vk);
            Press(keys.ToArray());
        }
    }
}
