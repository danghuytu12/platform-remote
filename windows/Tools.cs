// Công cụ nhỏ cho mục Ra lệnh trên Windows: ứng dụng, âm thanh, giao diện, màn hình, bộ nhớ tạm, mở file.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;

namespace DieuKhien
{
    /// <summary>Một ứng dụng trong Start. Path là địa chỉ để mở, Target là file chương trình nếu biết.</summary>
    public class App { public string Name { get; set; } public string Path { get; set; } public string Target { get; set; } }

    static class Tools
    {
        const string FOLDER = @"shell:AppsFolder\";
        const string THEME = @"Software\Microsoft\Windows\CurrentVersion\Themes\Personalize";
        /// <summary>Chỉ mở những loại file để xem. Loại nào không có ở đây, nhất là file chạy được, thì từ chối.</summary>
        static readonly HashSet<string> safe = new HashSet<string>(("pdf doc docx xls xlsx ppt pptx odt ods odp rtf txt md csv tsv log json xml html htm epub "
            + "jpg jpeg png gif webp bmp heic heif avif tif tiff svg mp4 mov mkv avi webm m4v mp3 m4a wav flac ogg aac zip rar 7z srt vtt psd ai fig").Split(' ').Select(e => "." + e), StringComparer.OrdinalIgnoreCase);

        public static int Run(string[] a)
        {
            try
            {
                switch (a[0] + " " + (a.Length - 1))
                {
                    case "apps 0": return Apps();
                    case "quit 1": return Close(uint.Parse(a[1]), false);
                    case "kill 1": return Close(uint.Parse(a[1]), true);
                    case "hide 1": return Hide(uint.Parse(a[1]));
                    case "open 1": return Open(a[1]);
                    case "reveal 1": if (!File.Exists(a[1])) return 1; Process.Start("explorer.exe", "/select,\"" + Path.GetFullPath(a[1]) + "\""); return 0;
                    case "dark 0": case "dark 1": return Dark(a.Length > 1 ? a[1] : null);
                    case "volume 0": return Volume(null);
                    case "volume 1": return Volume(int.Parse(a[1]));
                    case "mute 1": var none = Guid.Empty; Speaker().SetMute(a[1] == "on", ref none); return 0;
                    case "wifi 0": Out(Wifi.Describe()); return 0;
                    case "wifi 1": return Wifi.Set(a[1] == "on");
                    case "screen 1": return Screen(a[1] == "on");
                    case "clip 1": return Clip(a[1] == "set");
                    case "notify 1": return Notify(a[1]);
                    default: return 2;
                }
            }
            catch (Exception e) { Out(Console.OpenStandardError(), e.Message); return 1; }
        }

        static void Out(Stream to, string s) { var b = new UTF8Encoding(false).GetBytes(s); to.Write(b, 0, b.Length); to.Flush(); }
        static void Out(string s) { Out(Console.OpenStandardOutput(), s); }
        static int Fail(string why) { Out(Console.OpenStandardError(), why); return 1; }

        // --- Ứng dụng ---

        static List<App> Installed()
        {
            var cache = Path.Combine(Home.Base, "ung-dung.json"); // đọc hết Start mất cả giây, nên nhớ lại vài phút
            try { if (DateTime.UtcNow - File.GetLastWriteTimeUtc(cache) < TimeSpan.FromMinutes(5)) return Json.Read<List<App>>(File.ReadAllText(cache)); }
            catch (IOException) { }
            catch (ArgumentException) { }
            var found = new List<App>();
            dynamic shell = Activator.CreateInstance(Type.GetTypeFromProgID("Shell.Application"));
            foreach (dynamic item in shell.NameSpace("shell:AppsFolder").Items())
            {
                string name = item.Name, id = item.Path;
                if (string.IsNullOrEmpty(name) || Regex.IsMatch(id, @"^https?:|\.(txt|chm|html?|url|pdf|rtf|bat|cmd|ps1)$", RegexOptions.IgnoreCase)
                    || Regex.IsMatch(name, @"\b(uninstall|readme|release notes)\b|^gỡ cài đặt", RegexOptions.IgnoreCase)) continue;
                var target = item.ExtendedProperty("System.Link.TargetParsingPath") as string;
                found.Add(new App { Name = name, Path = FOLDER + id, Target = target ?? "" });
            }
            try { File.WriteAllText(cache, Json.Write(found)); } catch (IOException) { } catch (UnauthorizedAccessException) { }
            return found;
        }

        static bool Matches(App a, Win w)
        {
            if (a.Target != "" && a.Target.Equals(w.Exe, StringComparison.OrdinalIgnoreCase)) return true;
            return a.Name.Equals(w.Name, StringComparison.CurrentCultureIgnoreCase);
        }

        static string IdOf(string exe, string otherwise) { return exe == "" ? otherwise : Path.GetFileName(exe).ToLowerInvariant(); }

        const string BOOK = @"Software\Microsoft\Windows\CurrentVersion\Explorer\UserAssist\";

        /// <summary>Windows tự ghi mỗi ứng dụng đã mở mấy lần và lần cuối khi nào. Trả về [số lần, số ngày] theo mã trong Start, theo file chương trình và theo tên lối tắt.</summary>
        static Dictionary<string, int[]> Usage()
        {
            var found = new Dictionary<string, int[]>(StringComparer.OrdinalIgnoreCase);
            foreach (var part in new[] { "{CEBFF5CD-ACE2-4F4F-9178-9926F41749EA}", "{F4E57C4B-2036-45F0-A9AB-443BCFE33D9F}" })
                using (var k = Registry.CurrentUser.OpenSubKey(BOOK + part + @"\Count"))
                {
                    if (k == null) continue;
                    foreach (var value in k.GetValueNames())
                    {
                        int runs, days;
                        if (!Pure.Used(k.GetValue(value) as byte[], DateTime.UtcNow, out runs, out days)) continue;
                        var name = Pure.Rot13(value);
                        Note(found, name, runs, days);
                        if (name.EndsWith(".lnk", StringComparison.OrdinalIgnoreCase)) Note(found, "lnk:" + name.Substring(name.LastIndexOf('\\') + 1, name.Length - name.LastIndexOf('\\') - 5), runs, days);
                        else if (name.StartsWith("{")) Note(found, Whole(name), runs, days);
                    }
                }
            return found;
        }

        static void Note(Dictionary<string, int[]> found, string key, int runs, int days)
        {
            int[] old;
            found[key] = found.TryGetValue(key, out old) ? new[] { Math.Max(old[0], runs), Math.Min(old[1], days) } : new[] { runs, days };
        }

        /// <summary>{mã thư mục}\phần còn lại thành đường dẫn đầy đủ.</summary>
        static string Whole(string name)
        {
            var end = name.IndexOf('}');
            Guid id;
            IntPtr p;
            if (end < 0 || !Guid.TryParse(name.Substring(0, end + 1), out id) || Native.SHGetKnownFolderPath(id, 0, IntPtr.Zero, out p) != 0) return name;
            try { return Marshal.PtrToStringUni(p) + name.Substring(end + 1); } finally { Marshal.FreeCoTaskMem(p); }
        }

        static int Apps()
        {
            var usage = Usage();
            var open = Win.All().GroupBy(w => w.Key).Select(g => g.First()).ToList();
            var known = new HashSet<string>();
            var list = new List<object>();
            var me = Path.GetFileName(Application.ExecutablePath);
            foreach (var a in Installed())
            {
                if (Path.GetFileName(a.Target).Equals(me, StringComparison.OrdinalIgnoreCase)) continue;
                var row = new Dictionary<string, object> { { "name", a.Name }, { "path", a.Path }, { "id", IdOf(a.Target, a.Path) } };
                var w = open.FirstOrDefault(o => !known.Contains(o.Key) && Matches(a, o)); // một cửa sổ chỉ tính cho một ứng dụng
                if (w != null) { row["pid"] = w.Pid; known.Add(w.Key); }
                var used = new[] { a.Path.Substring(FOLDER.Length), a.Target, "lnk:" + a.Name }.Where(k => k != "" && usage.ContainsKey(k)).Select(k => usage[k]).ToList();
                if (used.Count > 0) { row["runs"] = used.Max(u => u[0]); row["days"] = used.Min(u => u[1]); }
                list.Add(row);
            }
            foreach (var w in open.Where(w => !known.Contains(w.Key) && w.Name != ""))
                list.Add(new Dictionary<string, object> { { "name", w.Name }, { "path", w.Exe == "" ? w.Key : w.Exe }, { "id", IdOf(w.Exe, w.Key) }, { "pid", w.Pid } });
            Out(Json.Write(list));
            return 0;
        }

        static int Close(uint pid, bool force)
        {
            var windows = Win.Of(pid);
            if (windows.Count == 0) return 0;
            var key = windows[0].Key;
            // File Explorer cũng là thanh tác vụ, nên chỉ đóng cửa sổ chứ không tắt chương trình.
            if (force && !Path.GetFileName(windows[0].Exe).Equals("explorer.exe", StringComparison.OrdinalIgnoreCase))
                foreach (var p in windows.Select(w => w.Pid).Distinct()) try { Process.GetProcessById((int)p).Kill(); } catch (ArgumentException) { }
            else foreach (var w in windows) Native.PostMessage(w.Hwnd, 0x0010, IntPtr.Zero, IntPtr.Zero);
            for (var i = 0; i < 40; i++)
            {
                if (Win.All().All(w => w.Key != key)) return 0;
                Thread.Sleep(100);
            }
            return 3;
        }

        static int Hide(uint pid)
        {
            var windows = Win.Of(pid);
            foreach (var w in windows) Native.ShowWindowAsync(w.Hwnd, 6);
            Thread.Sleep(250);
            return windows.Count > 0 && windows.All(w => Native.IsIconic(w.Hwnd)) ? 0 : 3;
        }

        /// <summary>Ứng dụng đã cài, file để xem, thư mục hoặc trang web. File chạy được thì không mở.</summary>
        static int Open(string what)
        {
            Hand.Mouse(0, 0, 0, 0);
            Native.AllowSetForegroundWindow(-1); // để ứng dụng vừa mở được hiện lên trước
            if (Regex.IsMatch(what, "^https?://", RegexOptions.IgnoreCase))
            {
                Uri uri;
                if (!Uri.TryCreate(what, UriKind.Absolute, out uri)) return Fail("Địa chỉ trang web không đúng.");
                Process.Start(new ProcessStartInfo(uri.AbsoluteUri) { UseShellExecute = true });
                return 0;
            }
            var app = Installed().FirstOrDefault(a => a.Path == what);
            var running = Win.All();
            if (app == null && !Regex.IsMatch(what, @"^[a-z]:[\\/]", RegexOptions.IgnoreCase)) // chỉ là tên
                app = Installed().FirstOrDefault(a => a.Name.Equals(what, StringComparison.CurrentCultureIgnoreCase));
            var shown = running.FirstOrDefault(w => app != null ? Matches(app, w) : w.Exe.Equals(what, StringComparison.OrdinalIgnoreCase) || w.Key == what);
            if (shown != null) { shown.Raise(); return 0; }
            if (app != null) { Process.Start("explorer.exe", "\"" + app.Path + "\""); return 0; }
            if (!Regex.IsMatch(what, @"^[a-z]:[\\/][^:]*$", RegexOptions.IgnoreCase)) return Fail("Không thấy ứng dụng hay file này.");
            var path = Path.GetFullPath(what);
            if (Directory.Exists(path)) { Process.Start("explorer.exe", "\"" + path.TrimEnd('\\') + (path.Length <= 3 ? "\\." : "") + "\""); return 0; }
            if (!File.Exists(path)) return Fail("Không thấy ứng dụng hay file này.");
            if (!safe.Contains(Path.GetExtension(path))) return Fail("Loại file này có thể chạy được chương trình nên không mở từ iPhone.");
            Process.Start(new ProcessStartInfo(path) { UseShellExecute = true });
            return 0;
        }

        // --- Giao diện, màn hình, chữ đã chép ---

        static int Dark(string want)
        {
            using (var k = Registry.CurrentUser.CreateSubKey(THEME))
            {
                if (want != null)
                {
                    foreach (var name in new[] { "AppsUseLightTheme", "SystemUsesLightTheme" }) k.SetValue(name, want == "on" ? 0 : 1, RegistryValueKind.DWord);
                    IntPtr r;
                    Native.SendMessageTimeout((IntPtr)0xffff, 0x001A, IntPtr.Zero, "ImmersiveColorSet", 2, 500, out r);
                }
                Out(Convert.ToInt32(k.GetValue("AppsUseLightTheme", 1)) == 0 ? "on" : "off");
            }
            return 0;
        }

        static int Screen(bool on)
        {
            IntPtr r;
            if (on) Desk.Wake();
            else Native.SendMessageTimeout((IntPtr)0xffff, 0x0112, (IntPtr)0xF170, (IntPtr)2, 2, 500, out r);
            return 0;
        }

        static int Clip(bool set)
        {
            if (!set) { Out(Clipboard.ContainsText() ? Clipboard.GetText(TextDataFormat.UnicodeText) : ""); return 0; }
            using (var s = new StreamReader(Console.OpenStandardInput(), new UTF8Encoding(false)))
            {
                var text = s.ReadToEnd().Replace("\r\n", "\n").Replace("\n", "\r\n");
                if (text != "") Clipboard.SetDataObject(new DataObject(DataFormats.UnicodeText, text), true, 10, 100);
            }
            return 0;
        }

        static int Notify(string text)
        {
            using (var i = new NotifyIcon { Icon = System.Drawing.SystemIcons.Information, Visible = true, Text = "Điều Khiển Windows" })
            {
                i.ShowBalloonTip(5000, "Điều Khiển Windows", text, ToolTipIcon.None);
                for (var n = 0; n < 50; n++) { Application.DoEvents(); Thread.Sleep(100); }
            }
            return 0;
        }

        // --- Âm thanh ---

        // Thứ tự các hàm phải đúng như Windows quy định, kể cả những hàm không dùng tới.
        [ComImport, Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        interface IVolume
        {
            void RegisterControlChangeNotify(IntPtr p);
            void UnregisterControlChangeNotify(IntPtr p);
            void GetChannelCount(out uint n);
            void SetMasterVolumeLevel(float db, ref Guid context);
            void SetMasterVolumeLevelScalar(float level, ref Guid context);
            void GetMasterVolumeLevel(out float db);
            void GetMasterVolumeLevelScalar(out float level);
            void SetChannelVolumeLevel(uint n, float db, ref Guid context);
            void SetChannelVolumeLevelScalar(uint n, float level, ref Guid context);
            void GetChannelVolumeLevel(uint n, out float db);
            void GetChannelVolumeLevelScalar(uint n, out float level);
            void SetMute([MarshalAs(UnmanagedType.Bool)] bool on, ref Guid context);
            void GetMute([MarshalAs(UnmanagedType.Bool)] out bool on);
        }

        static IVolume Speaker() { return Speakers.Open<IVolume>(Speakers.Default()); }

        static int Volume(int? value)
        {
            if (value != null)
            {
                var none = Guid.Empty;
                var v = Speaker();
                v.SetMasterVolumeLevelScalar(Math.Max(0, Math.Min(100, value.Value)) / 100f, ref none);
                v.SetMute(false, ref none);
                return 0;
            }
            float level = 0;
            var muted = false;
            var has = true;
            try { var v = Speaker(); v.GetMasterVolumeLevelScalar(out level); v.GetMute(out muted); }
            catch (COMException) { has = false; } // máy không có loa
            Out(Json.Write(new Dictionary<string, object> { { "volume", has ? (object)(int)Math.Round(level * 100) : null }, { "muted", muted } }));
            return 0;
        }
    }
}
