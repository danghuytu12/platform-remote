// Bật tắt Wi-Fi không cần quyền quản trị, và cho biết máy đang vào mạng bằng đường nào.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Linq;
using System.Net.NetworkInformation;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

namespace DieuKhien
{
    static class Wifi
    {
        [DllImport("wlanapi.dll")] static extern uint WlanOpenHandle(uint version, IntPtr p, out uint got, out IntPtr h);
        [DllImport("wlanapi.dll")] static extern uint WlanCloseHandle(IntPtr h, IntPtr p);
        [DllImport("wlanapi.dll")] static extern uint WlanEnumInterfaces(IntPtr h, IntPtr p, out IntPtr list);
        [DllImport("wlanapi.dll")] static extern uint WlanQueryInterface(IntPtr h, ref Guid id, int what, IntPtr p, out uint size, out IntPtr data, IntPtr type);
        [DllImport("wlanapi.dll")] static extern uint WlanSetInterface(IntPtr h, ref Guid id, int what, uint size, int[] data, IntPtr p);
        [DllImport("wlanapi.dll")] static extern void WlanFreeMemory(IntPtr p);
        [DllImport("iphlpapi.dll")] static extern uint GetBestInterface(uint address, out uint index);
        [DllImport("iphlpapi.dll")] static extern uint GetIfEntry2(byte[] row);

        const int RADIO = 4, ON = 1, OFF = 2, CARD = 532; // CARD: mã 16 byte, tên 512 byte, trạng thái 4 byte

        /// <summary>Gọi work cho từng card Wi-Fi. Máy không có Wi-Fi hoặc phần Wi-Fi của Windows đang tắt thì không gọi lần nào.</summary>
        static void Each(Action<IntPtr, Guid, int> work)
        {
            IntPtr h, list;
            uint got;
            try { if (WlanOpenHandle(2, IntPtr.Zero, out got, out h) != 0) return; }
            catch (DllNotFoundException) { return; }
            try
            {
                if (WlanEnumInterfaces(h, IntPtr.Zero, out list) != 0) return;
                try
                {
                    for (int i = 0, n = Marshal.ReadInt32(list); i < n; i++)
                    {
                        var at = IntPtr.Add(list, 8 + i * CARD);
                        work(h, (Guid)Marshal.PtrToStructure(at, typeof(Guid)), Marshal.ReadInt32(at, CARD - 4));
                    }
                }
                finally { WlanFreeMemory(list); }
            }
            finally { WlanCloseHandle(h, IntPtr.Zero); }
        }

        /// <summary>Từng bộ phát của card: số thứ tự, công tắc phần mềm, công tắc trên thân máy. Không đọc được thì null.</summary>
        static List<int[]> Radios(IntPtr h, Guid id)
        {
            uint size; IntPtr data;
            if (WlanQueryInterface(h, ref id, RADIO, IntPtr.Zero, out size, out data, IntPtr.Zero) != 0) return null;
            try
            {
                return Enumerable.Range(0, Math.Min(64, Marshal.ReadInt32(data)))
                    .Select(i => new[] { Marshal.ReadInt32(data, 4 + i * 12), Marshal.ReadInt32(data, 8 + i * 12), Marshal.ReadInt32(data, 12 + i * 12) }).ToList();
            }
            finally { WlanFreeMemory(data); }
        }

        static void State(out bool has, out bool on)
        {
            bool any = false, lit = false;
            Each(delegate(IntPtr h, Guid id, int state)
            {
                any = true;
                var radios = Radios(h, id);
                lit |= radios == null ? state == 1 : radios.Any(r => r[1] == ON && r[2] != OFF); // không đọc được thì xem có đang nối không
            });
            has = any; on = lit;
        }

        /// <summary>Card thật gắn trong máy, không phải card do VPN hay máy ảo tạo ra. Không chắc thì coi như không phải.</summary>
        static bool Hardware(int index)
        {
            var row = new byte[1352]; // MIB_IF_ROW2: số của card ở byte 8, các dấu hiệu ở byte 1152
            BitConverter.GetBytes(index).CopyTo(row, 8);
            return GetIfEntry2(row) == 0 && (row[1152] & 1) != 0;
        }

        public static string Describe()
        {
            bool has, on;
            State(out has, out on);
            uint best;
            if (GetBestInterface(0x01010101, out best) != 0) best = 0;
            var links = new List<object>();
            var used = "";
            foreach (var n in NetworkInterface.GetAllNetworkInterfaces())
            {
                if (n.OperationalStatus != OperationalStatus.Up) continue;
                try
                {
                    var p = n.GetIPProperties();
                    var index = p.GetIPv4Properties().Index;
                    if (index == best) used = n.Id;
                    if (!p.GatewayAddresses.Any(g => g.Address.ToString() != "0.0.0.0")) continue;
                    links.Add(new Dictionary<string, object> { { "id", n.Id }, { "wifi", n.NetworkInterfaceType == NetworkInterfaceType.Wireless80211 }, { "real", Hardware(index) } });
                }
                catch (NetworkInformationException) { } // card này không dùng IPv4
            }
            return Json.Write(new Dictionary<string, object> { { "wifi", has }, { "on", on }, { "best", used }, { "links", links } });
        }

        public static int Set(bool want)
        {
            uint wrong = 0;
            Each(delegate(IntPtr h, Guid id, int state)
            {
                foreach (var r in Radios(h, id) ?? new List<int[]>())
                {
                    var code = WlanSetInterface(h, ref id, RADIO, 12, new[] { r[0], want ? ON : OFF, 0 }, IntPtr.Zero);
                    if (code != 0) wrong = code;
                }
            });
            if (Settled(want, 2000)) return 0;
            Log.Line("Cách thường không đổi được Wi-Fi (mã " + wrong + "), thử cách của phần Cài đặt.");
            Settings(want);
            return Settled(want, 2000) ? 0 : 1;
        }

        static bool Settled(bool want, int ms)
        {
            for (var t = Stopwatch.StartNew(); ; Thread.Sleep(150))
            {
                bool has, on;
                State(out has, out on);
                if (has && on == want) return true;
                if (t.ElapsedMilliseconds > ms) return false;
            }
        }

        /// <summary>Cách dự phòng: đúng công tắc mà phần Cài đặt của Windows dùng, chỉ gọi được qua PowerShell có sẵn.</summary>
        static void Settings(bool want)
        {
            const string script = @"$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$task = ([WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' })[0]
function Await($what, $type) { $t = $task.MakeGenericMethod($type).Invoke($null, @($what)); if (-not $t.Wait(4000)) { exit 1 }; $t.Result }
[void][Windows.Devices.Radios.Radio, Windows.System.Devices, ContentType = WindowsRuntime]
$answer = [Windows.Devices.Radios.RadioAccessStatus]
[void](Await ([Windows.Devices.Radios.Radio]::RequestAccessAsync()) $answer)
$radios = Await ([Windows.Devices.Radios.Radio]::GetRadiosAsync()) ([Collections.Generic.IReadOnlyList[Windows.Devices.Radios.Radio]])
foreach ($r in $radios) { if ($r.Kind -eq 'WiFi') { [void](Await ($r.SetStateAsync('STATE')) $answer) } }";
            var code = Convert.ToBase64String(Encoding.Unicode.GetBytes(script.Replace("STATE", want ? "On" : "Off")));
            var file = Environment.ExpandEnvironmentVariables(@"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe");
            using (var p = Process.Start(new ProcessStartInfo(file, "-NoProfile -NonInteractive -EncodedCommand " + code) { UseShellExecute = false, CreateNoWindow = true }))
                if (!p.WaitForExit(5000)) p.Kill();
        }
    }
}
