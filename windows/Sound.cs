// Lấy tiếng máy đang phát ra loa (không phải micro) và gửi về điện thoại.
using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Threading;

namespace DieuKhien
{
    [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class DeviceEnumerator { }

    // Thứ tự các hàm trong mọi bảng dưới đây phải đúng như Windows quy định, kể cả những hàm không dùng tới.
    [ComImport, Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IDeviceEnumerator
    {
        void EnumAudioEndpoints(int flow, int state, out IntPtr devices);
        void GetDefaultAudioEndpoint(int flow, int role, out IDevice device);
    }

    [ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IDevice
    {
        void Activate(ref Guid id, int context, IntPtr p, [MarshalAs(UnmanagedType.IUnknown)] out object o);
        void OpenPropertyStore(int access, out IntPtr store);
        void GetId([MarshalAs(UnmanagedType.LPWStr)] out string id);
    }

    [ComImport, Guid("1CB9AD4C-DBFA-4C32-B178-C2F568A703B2"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IAudioClient
    {
        void Initialize(int share, uint flags, long buffer, long period, IntPtr format, IntPtr session);
        void GetBufferSize(out uint frames);
        void GetStreamLatency(out long latency);
        void GetCurrentPadding(out uint frames);
        void IsFormatSupported(int share, IntPtr format, out IntPtr closest);
        void GetMixFormat(out IntPtr format);
        void GetDevicePeriod(out long normal, out long least);
        void Start();
        void Stop();
        void Reset();
        void SetEventHandle(IntPtr handle);
        void GetService(ref Guid id, [MarshalAs(UnmanagedType.IUnknown)] out object o);
    }

    [ComImport, Guid("C8ADBD64-E71E-48A0-A4DE-185C395CD317"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface ICaptureClient
    {
        void GetBuffer(out IntPtr data, out uint frames, out uint flags, IntPtr place, IntPtr time);
        void ReleaseBuffer(uint frames);
        void GetNextPacketSize(out uint frames);
    }

    static class Speakers
    {
        public static IDevice Default()
        {
            var all = new DeviceEnumerator();
            try
            {
                IDevice d;
                ((IDeviceEnumerator)all).GetDefaultAudioEndpoint(0, 1, out d);
                return d;
            }
            finally { Marshal.ReleaseComObject(all); }
        }

        /// <summary>Tên riêng của loa đang dùng, rỗng nếu máy không có loa nào.</summary>
        public static string Current()
        {
            IDevice d = null;
            try { d = Default(); string id; d.GetId(out id); return id ?? ""; }
            catch (COMException) { return ""; }
            finally { if (d != null) Marshal.ReleaseComObject(d); }
        }

        public static T Open<T>(IDevice d)
        {
            var id = typeof(T).GUID;
            object o;
            d.Activate(ref id, 23, IntPtr.Zero, out o);
            return (T)o;
        }
    }

    class Sound
    {
        const int FORGET = 10000; // máy chủ nhắc lại mỗi 3 giây; lâu không nhắc nghĩa là không còn ai nghe
        readonly object gate = new object();
        readonly Action<byte[]> send;
        Thread thread;
        bool on;
        Stopwatch asked = Stopwatch.StartNew();
        string trouble = "";

        public Sound(Action<byte[]> send) { this.send = send; }

        /// <summary>Gọi lặp lại bao nhiêu lần cũng được. Luồng tiếng đã tắt thì mở lại.</summary>
        public void Set(bool want)
        {
            lock (gate)
            {
                on = want;
                asked.Restart();
                if (!want || thread != null) return;
                thread = new Thread(Run) { IsBackground = true, Name = "sound" };
                thread.Start();
            }
        }

        bool Wanted() { lock (gate) return on && asked.ElapsedMilliseconds < FORGET; }

        void Run()
        {
            for (; ; )
            {
                lock (gate) if (!on || asked.ElapsedMilliseconds >= FORGET) { thread = null; return; }
                try
                {
                    if (!Desk.Locked()) { Listen(); trouble = ""; }
                    else Thread.Sleep(500);
                }
                catch (Exception e)
                {
                    if (e.Message != trouble) Log.Line("Không lấy được tiếng, sẽ thử lại: " + (trouble = e.Message));
                    Thread.Sleep(1000);
                }
            }
        }

        /// <summary>Nghe loa đang dùng, tới khi không ai cần nữa, máy khóa, hoặc người dùng đổi sang loa khác.</summary>
        void Listen()
        {
            IDevice device = null; IAudioClient client = null; object service = null;
            var format = IntPtr.Zero;
            try
            {
                device = Speakers.Default();
                string id;
                device.GetId(out id);
                client = Speakers.Open<IAudioClient>(device);
                client.GetMixFormat(out format);
                var head = new byte[18 + (ushort)Marshal.ReadInt16(format, 16)];
                Marshal.Copy(format, head, 0, head.Length);
                var pcm = new Pcm(head, send);
                client.Initialize(0, 0x00020000, 2000000, 0, format, IntPtr.Zero); // nghe lại tiếng loa, giữ tối đa 200 ms
                var want = typeof(ICaptureClient).GUID;
                client.GetService(ref want, out service);
                var capture = (ICaptureClient)service;
                client.Start();
                Stopwatch check = Stopwatch.StartNew(), quiet = Stopwatch.StartNew();
                for (; ; )
                {
                    Thread.Sleep(10);
                    uint next;
                    for (capture.GetNextPacketSize(out next); next > 0; capture.GetNextPacketSize(out next))
                    {
                        IntPtr data; uint frames, flags;
                        capture.GetBuffer(out data, out frames, out flags, IntPtr.Zero, IntPtr.Zero);
                        byte[] copy = null;
                        if ((flags & 2) == 0) { copy = new byte[frames * pcm.Frame]; Marshal.Copy(data, copy, 0, copy.Length); }
                        capture.ReleaseBuffer(frames);
                        pcm.Feed(copy, (int)frames);
                        quiet.Restart();
                    }
                    if (quiet.ElapsedMilliseconds > 60) pcm.Flush(); // máy im lặng thì Windows ngừng đưa tiếng, đừng để mẩu cuối kẹt lại
                    if (check.ElapsedMilliseconds < 1000) { if (!Wanted()) break; continue; }
                    check.Restart();
                    if (Desk.Locked() || Speakers.Current() != id) break;
                }
                client.Stop();
            }
            finally
            {
                if (format != IntPtr.Zero) Marshal.FreeCoTaskMem(format);
                foreach (var o in new[] { service, client, device }) if (o != null) Marshal.ReleaseComObject(o);
            }
        }
    }
}
