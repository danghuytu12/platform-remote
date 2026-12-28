// VS Code gọi chương trình này thay cho claude (cài đặt claudeCode.claudeProcessWrapper) để điện thoại dùng chung được chat đang mở.
// Nó chỉ chạy bridge.mjs với nguyên tham số rồi trả lại đúng mã thoát. Thiếu node hay bridge.mjs thì chạy thẳng claude, VS Code vẫn dùng như thường.
using System;
using System.ComponentModel;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;

namespace DieuKhien
{
    static class CauNoi
    {
        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
        struct STARTUPINFO
        {
            public int cb; public string reserved, desktop, title; public int x, y, w, h, cw, ch, fill, flags; public short show, more; public IntPtr moreData, input, output, error;
        }
        [StructLayout(LayoutKind.Sequential)] struct PROCESS { public IntPtr process, thread; public int pid, tid; }
        [StructLayout(LayoutKind.Sequential)]
        struct LIMITS
        {
            public long processTime, jobTime; public uint flags; public UIntPtr min, max; public uint count; public UIntPtr affinity; public uint priority, scheduling;
            public ulong a, b, c, d, e, f; public UIntPtr processMemory, jobMemory, peakProcess, peakJob;
        }
        delegate bool Handler(uint what);

        [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        static extern bool CreateProcessW(string app, StringBuilder line, IntPtr a, IntPtr b, bool inherit, uint flags, IntPtr env, string folder, ref STARTUPINFO s, out PROCESS p);
        [DllImport("kernel32.dll")] static extern IntPtr GetStdHandle(int which);
        [DllImport("kernel32.dll")] static extern bool SetHandleInformation(IntPtr h, uint mask, uint flags);
        [DllImport("kernel32.dll")] static extern uint WaitForSingleObject(IntPtr h, uint ms);
        [DllImport("kernel32.dll")] static extern bool GetExitCodeProcess(IntPtr h, out uint code);
        [DllImport("kernel32.dll")] static extern uint ResumeThread(IntPtr h);
        [DllImport("kernel32.dll")] static extern bool SetConsoleCtrlHandler(Handler h, bool add);
        [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern IntPtr CreateJobObjectW(IntPtr a, string name);
        [DllImport("kernel32.dll")] static extern bool SetInformationJobObject(IntPtr job, int kind, ref LIMITS l, int size);
        [DllImport("kernel32.dll")] static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);

        static readonly Handler stay = what => what < 2; // Ctrl C là việc của claude, chương trình này chờ nó xong

        static int Main()
        {
            var rest = Pure.Tail(Environment.CommandLine);
            if (rest == "") { Console.Error.WriteLine("Chương trình này do VS Code tự gọi, không chạy tay."); return 2; }
            // Nằm ở (gốc)\cau-noi, còn node ở (gốc)\node và phần nối ở (gốc)\app\server.
            var home = Path.GetDirectoryName(AppDomain.CurrentDomain.BaseDirectory.TrimEnd('\\'));
            string node = Path.Combine(home, @"node\node.exe"), bridge = Path.Combine(home, @"app\server\bridge.mjs");
            SetConsoleCtrlHandler(stay, true);
            try
            {
                if (File.Exists(node) && File.Exists(bridge))
                {
                    try { return Start("\"" + node + "\" \"" + bridge + "\" " + rest); }
                    catch (Win32Exception) { } // node hỏng thì chạy thẳng claude
                }
                return Start(rest);
            }
            catch (Win32Exception e) { Console.Error.WriteLine(e.Message); return 127; }
        }

        static int Start(string line)
        {
            var s = new STARTUPINFO { flags = 0x100, input = GetStdHandle(-10), output = GetStdHandle(-11), error = GetStdHandle(-12) };
            s.cb = Marshal.SizeOf(typeof(STARTUPINFO));
            foreach (var h in new[] { s.input, s.output, s.error }) SetHandleInformation(h, 1, 1);
            PROCESS p;
            if (!CreateProcessW(null, new StringBuilder(line), IntPtr.Zero, IntPtr.Zero, true, 0x4, IntPtr.Zero, null, ref s, out p)) throw new Win32Exception();
            // VS Code buộc dừng chương trình này thì phần nối và claude cũng phải dừng theo, không được chạy ngầm.
            // Những gì claude tự mở thì để yên, như khi không có chương trình này.
            var job = CreateJobObjectW(IntPtr.Zero, null);
            var l = new LIMITS { flags = 0x2000 | 0x1000 };
            if (job != IntPtr.Zero && SetInformationJobObject(job, 9, ref l, Marshal.SizeOf(typeof(LIMITS)))) AssignProcessToJobObject(job, p.process);
            ResumeThread(p.thread);
            WaitForSingleObject(p.process, 0xFFFFFFFF);
            uint code;
            return GetExitCodeProcess(p.process, out code) ? unchecked((int)code) : 1;
        }
    }
}
