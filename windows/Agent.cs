// Phần nền trên Windows: quay màn hình, làm thao tác từ iPhone, hiện biểu tượng cạnh đồng hồ, và mở kèm máy chủ.
// Nói chuyện với máy chủ giống hệt phần trên Mac và Ubuntu: gửi khung [loại][độ dài][nội dung] vào stdin, đọc từng dòng JSON ở stdout.
// Chạy kèm tham số thì làm một việc nhỏ rồi thoát (xem Tools.cs).
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Text;
using System.Threading;
using System.Windows.Forms;

namespace DieuKhien
{
    static class Program
    {
        static readonly DateTime began = DateTime.Now;

        [STAThread]
        static int Main(string[] args)
        {
            if (args.Length > 0 && args[0] != "lai") return Tools.Run(args);
            using (var only = new Mutex(false, @"Local\DieuKhienWindows"))
            {
                try { if (!only.WaitOne(args.Length > 0 ? 15000 : 0)) return 0; } // đang chạy sẵn rồi
                catch (AbandonedMutexException) { } // bản trước vừa tắt đột ngột
                AppDomain.CurrentDomain.UnhandledException += delegate(object s, UnhandledExceptionEventArgs e)
                {
                    Log.Line("Lỗi, tự mở lại: " + e.ExceptionObject);
                    if (DateTime.Now - began < TimeSpan.FromSeconds(20)) Thread.Sleep(20000); // hỏng ngay từ đầu thì thử lại thưa thôi
                    Again();
                    Environment.Exit(1);
                };
                Application.SetUnhandledExceptionMode(UnhandledExceptionMode.ThrowException);
                Application.EnableVisualStyles();
                Application.Run(new Agent());
                only.ReleaseMutex();
            }
            return 0;
        }

        public static void Again() { Process.Start(new ProcessStartInfo(Application.ExecutablePath, "lai") { UseShellExecute = false }); }
    }

    /// <summary>Máy chủ Node chạy kèm. Tắt thì tự mở lại sau vài giây.</summary>
    class Server
    {
        readonly Action<Dictionary<string, object>> onMessage;
        readonly object gate = new object();
        Stream input;
        Process process;
        volatile bool closing;

        public Server(Action<Dictionary<string, object>> onMessage)
        {
            this.onMessage = onMessage;
            new Thread(Run) { IsBackground = true, Name = "server" }.Start();
        }

        void Run()
        {
            while (!closing)
            {
                try { Once(); }
                catch (Exception e) { Log.Line("Không mở được máy chủ: " + e.Message); }
                lock (gate) input = null;
                onMessage(new Dictionary<string, object> { { "t", "up" } }); // máy chủ tắt giữa lúc kéo thì không còn ai nhắc nhả chuột
                if (!closing) Thread.Sleep(3000);
            }
        }

        void Once()
        {
            var node = Environment.GetEnvironmentVariable("DKM_NODE") ?? Path.Combine(Home.Base, @"node\node.exe");
            var info = new ProcessStartInfo(node, "\"" + Path.Combine(Home.App, @"server\main.mjs") + "\"")
            {
                UseShellExecute = false, CreateNoWindow = true, WorkingDirectory = Home.App,
                RedirectStandardInput = true, RedirectStandardOutput = true, RedirectStandardError = true,
                StandardOutputEncoding = new UTF8Encoding(false), StandardErrorEncoding = new UTF8Encoding(false),
            };
            info.EnvironmentVariables["DKM_FOLDERS"] = Json.Write(new[] {
                Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory), Home.Downloads(), Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments) });
            var p = Process.Start(info);
            {
                process = p;
                p.ErrorDataReceived += delegate(object s, DataReceivedEventArgs e) { if (e.Data != null) Log.Line(e.Data); };
                p.BeginErrorReadLine();
                lock (gate) input = p.StandardInput.BaseStream;
                string line;
                while ((line = p.StandardOutput.ReadLine()) != null)
                {
                    Dictionary<string, object> m;
                    try { m = Json.Read(line); } catch (ArgumentException) { Log.Line("Dòng lạ từ máy chủ: " + line); continue; }
                    if (m != null) onMessage(m);
                }
                p.WaitForExit();
                Log.Line("Máy chủ đã dừng, mã " + p.ExitCode);
            }
        }

        public void Send(byte kind, byte[] head, byte[] body)
        {
            lock (gate)
            {
                if (input == null) return;
                var n = head.Length + body.Length;
                try
                {
                    input.Write(new[] { kind, (byte)(n >> 24), (byte)(n >> 16), (byte)(n >> 8), (byte)n }, 0, 5);
                    input.Write(head, 0, head.Length);
                    input.Write(body, 0, body.Length);
                    input.Flush();
                }
                catch (IOException) { input = null; }
                catch (ObjectDisposedException) { input = null; }
            }
        }

        public void Send(object json) { Send(2, new byte[0], Encoding.UTF8.GetBytes(Json.Write(json))); }

        public void Close()
        {
            closing = true;
            lock (gate) { if (input != null) input.Close(); input = null; } // máy chủ thấy ống dẫn đóng thì tự ghi nốt rồi thoát
            try { if (process != null && !process.WaitForExit(7000)) process.Kill(); }
            catch (InvalidOperationException) { }
            catch (System.ComponentModel.Win32Exception) { }
        }
    }

    class Agent : ApplicationContext
    {
        const string LOCKED = "Máy đang khóa, bạn cần mở khóa tại máy. Muốn mở từ điện thoại thì chạy lại bộ cài trên máy này và đồng ý ở bước Mở khóa.";
        const string ASKING = "Windows đang hiện bảng hỏi quyền quản trị. Bảng này chỉ bấm được tại máy.";
        readonly Control ui = new Control();
        readonly NotifyIcon icon = new NotifyIcon();
        readonly Controller controller;
        readonly Sound sound;
        readonly Dictionary<long, Capture> captures = new Dictionary<long, Capture>();
        readonly Server server;
        string url = "", ca = "";
        volatile bool viewing;

        public Agent()
        {
            var handle = ui.Handle; // tạo ngay ở luồng này, để luồng khác chuyển việc về được
            Native.SetThreadExecutionState(0x80000000 | 0x00000001); // giữ máy thức để điện thoại luôn nối được, màn hình vẫn tắt bình thường
            Redraw();
            icon.Visible = true;
            icon.MouseClick += delegate(object s, MouseEventArgs e)
            {
                if (e.Button == MouseButtons.Left) // bấm trái cũng mở danh sách, như bấm phải
                    typeof(NotifyIcon).GetMethod("ShowContextMenu", System.Reflection.BindingFlags.Instance | System.Reflection.BindingFlags.NonPublic).Invoke(icon, null);
            };
            controller = new Controller((id, x, y) => server.Send(new Dictionary<string, object> { { "t", "cursor" }, { "display", id }, { "x", x }, { "y", y } }));
            sound = new Sound(pcm => server.Send(3, new byte[0], pcm));
            server = new Server(m => ui.BeginInvoke(new Action(() => Receive(m))));
            new Thread(StatusLoop) { IsBackground = true, Name = "status" }.Start();
            new Thread(BusyLoop) { IsBackground = true, Name = "busy" }.Start();
        }

        // --- Trạng thái ---

        void StatusLoop()
        {
            var last = IntPtr.Zero;
            for (var n = 0; ; n++)
            {
                try
                {
                    var front = Native.GetForegroundWindow();
                    if (n % 5 == 0 || front != last) { last = front; server.Send(Status()); }
                }
                catch (Exception e) { Log.Line("Không đọc được trạng thái: " + e.Message); }
                Thread.Sleep(400);
            }
        }

        static Dictionary<string, object> Status()
        {
            bool locked = Desk.Locked(), hidden = locked || Desk.Hidden(), unlock = locked && Unlock.Ready();
            var all = locked ? new List<Win>() : Win.All();
            var top = locked ? null : Win.From(Native.GetForegroundWindow());
            var front = new Dictionary<string, object> { { "name", "" }, { "pid", 0 } };
            if (top != null && top.Name != "")
            {
                front["name"] = top.Name;
                front["pid"] = top.Pid;
                if (top.Title != "" && top.Class != "Progman") front["title"] = top.Title;
                front["terminal"] = top.RunsCommands;
            }
            var out_ = new Dictionary<string, object> {
                { "t", "status" }, { "front", front }, { "idle", Desk.IdleSeconds() }, { "locked", locked }, { "unlock", unlock }, { "pad", true }, { "sound", Speakers.Current() != "" },
                { "apps", all.GroupBy(w => w.Key).Select(g => new Dictionary<string, object> {
                    { "name", g.First().Name }, { "pid", g.First().Pid }, { "active", top != null && g.Key == top.Key }, { "hidden", g.All(w => w.Small) } })
                    .OrderBy(a => (string)a["name"], StringComparer.CurrentCultureIgnoreCase).ToArray() },
                // Rộng, cao tính theo cỡ Windows đang phóng, để quãng kéo trên điện thoại giống nhau ở mọi máy.
                { "displays", Display.All().Select((d, i) => new Dictionary<string, object> {
                    { "id", d.Id }, { "name", "Màn hình " + (i + 1) }, { "w", (int)Math.Round(d.Width / d.Scale) }, { "h", (int)Math.Round(d.Height / d.Scale) } }).ToArray() },
                { "perms", new Dictionary<string, object> { { "screen", !hidden }, { "control", true } } } };
            if (hidden) out_["help"] = unlock ? "Máy đang khóa" : locked ? LOCKED : ASKING;
            return out_;
        }

        /// <summary>Chương trình nào đang chạy nặng: so hai lần đo, viết giống kết quả của lệnh ps để máy chủ đọc chung một kiểu.</summary>
        void BusyLoop()
        {
            var before = new Dictionary<int, long>();
            var at = Stopwatch.StartNew();
            for (var first = true; ; first = false)
            {
                try
                {
                    var now = new Dictionary<int, long>();
                    var ms = Math.Max(1, at.ElapsedMilliseconds);
                    at.Restart();
                    var text = new StringBuilder("cpu ten\n");
                    foreach (var p in Process.GetProcesses())
                    {
                        using (p)
                        {
                            var h = p.Id == 0 ? IntPtr.Zero : Native.OpenProcess(0x1000, false, (uint)p.Id);
                            if (h == IntPtr.Zero) continue;
                            long a, b, kernel, user;
                            var ok = Native.GetProcessTimes(h, out a, out b, out kernel, out user);
                            Native.CloseHandle(h);
                            if (!ok) continue;
                            var used = (kernel + user) / 10000;
                            now[p.Id] = used;
                            long old;
                            if (before.TryGetValue(p.Id, out old) && used > old) text.Append(((used - old) * 100.0 / ms).ToString("0.0", System.Globalization.CultureInfo.InvariantCulture)).Append(' ').Append(p.ProcessName).Append('\n');
                        }
                    }
                    before = now;
                    if (!first) server.Send(new Dictionary<string, object> { { "t", "busy" }, { "ps", text.ToString() } });
                }
                catch (Exception e) { Log.Line("Không đo được chương trình đang chạy: " + e.Message); }
                for (var i = 0; i < (viewing || first ? 4 : 30); i++) Thread.Sleep(1000);
            }
        }

        // --- Lệnh từ máy chủ ---

        void Receive(Dictionary<string, object> m)
        {
            switch (m["t"] as string)
            {
                case "ready":
                    url = m["url"] as string;
                    ca = m["ca"] as string;
                    Redraw();
                    break;
                case "viewing":
                    viewing = (bool)m["on"];
                    if (viewing) Desk.Wake();
                    controller.Follow(viewing);
                    Redraw();
                    break;
                case "watch":
                    Watch(Ids(m, "displays"), Ids(m, "light"));
                    break;
                case "sound": sound.Set((bool)m["on"]); break;
                case "code":
                    var c = (string)m["code"];
                    Say("Mã ghép: " + c.Substring(0, 4) + " " + c.Substring(4), "Trên iPhone, mở " + url + " rồi nhập mã này.\nMã dùng một lần và hết hạn sau 5 phút.");
                    break;
                case "revoked": Say("Đã gỡ mọi điện thoại", "Mật khẩu cũng đã xóa. Muốn dùng lại thì đặt mật khẩu mới hoặc ghép từng máy từ đầu."); break;
                default: controller.Add(m); break;
            }
        }

        static List<long> Ids(Dictionary<string, object> m, string name)
        {
            object list;
            return m.TryGetValue(name, out list) && list != null ? ((System.Collections.IEnumerable)list).Cast<object>().Select(Convert.ToInt64).ToList() : new List<long>();
        }

        void Watch(List<long> wanted, List<long> light)
        {
            foreach (var id in captures.Keys.Where(k => !wanted.Contains(k) || !captures[k].Alive).ToList()) { captures[id].Stop(); captures.Remove(id); }
            if (wanted.Count == 0) return;
            Native.SetThreadExecutionState(0x00000002); // đang có người xem thì màn hình chưa tắt
            foreach (var id in wanted)
            {
                if (captures.ContainsKey(id)) captures[id].Light = light.Contains(id);
                else captures[id] = new Capture(id, light.Contains(id), Frame);
            }
        }

        void Frame(long id, byte[] jpeg) { server.Send(1, new[] { (byte)(id >> 24), (byte)(id >> 16), (byte)(id >> 8), (byte)id }, jpeg); }

        // --- Biểu tượng cạnh đồng hồ ---

        void Redraw()
        {
            var old = icon.Icon;
            using (var b = new Bitmap(32, 32))
            using (var g = Graphics.FromImage(b))
            using (var body = new SolidBrush(viewing ? Color.FromArgb(251, 209, 29) : Color.White))
            using (var glass = new SolidBrush(Color.FromArgb(200, 16, 46)))
            {
                g.FillRectangle(body, 7, 1, 18, 30);
                g.FillRectangle(glass, 9, 4, 14, 21);
                g.FillRectangle(glass, 14, 27, 4, 2);
                var h = b.GetHicon();
                using (var temp = Icon.FromHandle(h)) icon.Icon = (Icon)temp.Clone();
                Native.DestroyIcon(h);
            }
            if (old != null) old.Dispose();
            icon.Text = viewing ? "Điện thoại đang xem máy này" : "Điều Khiển Windows";
            var menu = new ContextMenuStrip();
            menu.Items.Add(viewing ? "Điện thoại đang xem máy này" : "Đang chờ điện thoại").Enabled = false;
            if (url != "") menu.Items.Add(url).Enabled = false;
            menu.Items.Add(new ToolStripSeparator());
            menu.Items.Add("Ghép điện thoại mới…", null, delegate { server.Send(new Dictionary<string, object> { { "t", "pair" } }); });
            menu.Items.Add("Lấy chứng chỉ cho iPhone…", null, delegate { Certificate(); });
            menu.Items.Add("Đặt mật khẩu…", null, delegate { Password(); });
            menu.Items.Add("Gỡ mọi điện thoại…", null, delegate { Revoke(); });
            menu.Items.Add(new ToolStripSeparator());
            menu.Items.Add("Xem nhật ký", null, delegate { if (File.Exists(Log.File)) Process.Start("notepad.exe", "\"" + Log.File + "\""); });
            menu.Items.Add("Khởi động lại", null, delegate { Program.Again(); Quit(); });
            menu.Items.Add("Thoát", null, delegate { Quit(); });
            var before = icon.ContextMenuStrip;
            icon.ContextMenuStrip = menu;
            if (before != null && !before.Visible) before.Dispose();
        }

        /// <summary>Hộp thoại ở luồng riêng, để hình và thao tác từ điện thoại không bị dừng theo.</summary>
        static void Say(string title, string text)
        {
            var t = new Thread(() => MessageBox.Show(title + "\n\n" + text, "Điều Khiển Windows", MessageBoxButtons.OK, MessageBoxIcon.Information, MessageBoxDefaultButton.Button1, (MessageBoxOptions)0x40000));
            t.SetApartmentState(ApartmentState.STA);
            t.IsBackground = true;
            t.Start();
        }

        void Certificate()
        {
            try
            {
                var copy = Path.Combine(Home.Downloads(), "Dieu-Khien-Windows.crt");
                File.Copy(ca, copy, true);
                Process.Start("explorer.exe", "/select,\"" + copy + "\"");
            }
            catch (Exception e) { Say("Chưa lấy được chứng chỉ", e.Message); }
        }

        void Password()
        {
            var node = Path.Combine(Home.Base, @"node\node.exe");
            Process.Start(new ProcessStartInfo(node, "\"" + Path.Combine(Home.App, "password.mjs") + "\" cho") { UseShellExecute = false });
        }

        void Revoke()
        {
            if (MessageBox.Show("Các điện thoại đã ghép sẽ không vào được nữa. Mật khẩu cũng bị xóa.", "Gỡ mọi điện thoại?", MessageBoxButtons.OKCancel, MessageBoxIcon.Warning) == DialogResult.OK)
                server.Send(new Dictionary<string, object> { { "t", "revoke" } });
        }

        void Quit()
        {
            foreach (var c in captures.Values) c.Stop();
            sound.Set(false);
            controller.Add(new Dictionary<string, object> { { "t", "up" } });
            icon.Visible = false;
            server.Close();
            ExitThread();
        }
    }
}
