// Thử Pure.cs ngoài Windows. test/windows.test.mjs biên dịch và chạy file này; nó không nằm trong bộ cài.
using System;
using System.Collections.Generic;
using System.Linq;

namespace DieuKhien
{
    static class Thu
    {
        static int count;
        static void Same(object got, object want, string what)
        {
            count++;
            if (!Equals(got, want)) throw new Exception(what + ": được [" + got + "], cần [" + want + "]");
        }
        static void Near(double got, double want, double off, string what)
        {
            count++;
            if (!(Math.Abs(got - want) <= off)) throw new Exception(what + ": được " + got + ", cần " + want);
        }

        static byte[] Format(int tag, int channels, int rate, int bits, uint mask)
        {
            var b = new List<byte>();
            var wide = mask != 0;
            b.AddRange(BitConverter.GetBytes((ushort)(wide ? 0xFFFE : tag))); b.AddRange(BitConverter.GetBytes((ushort)channels));
            b.AddRange(BitConverter.GetBytes(rate)); b.AddRange(BitConverter.GetBytes(rate * channels * bits / 8));
            b.AddRange(BitConverter.GetBytes((ushort)(channels * bits / 8))); b.AddRange(BitConverter.GetBytes((ushort)bits)); b.AddRange(BitConverter.GetBytes((ushort)(wide ? 22 : 0)));
            if (wide) { b.AddRange(BitConverter.GetBytes((ushort)bits)); b.AddRange(BitConverter.GetBytes(mask)); b.AddRange(BitConverter.GetBytes((ushort)tag)); b.AddRange(new byte[14]); }
            return b.ToArray();
        }

        static byte[] Floats(params float[] v) { return v.SelectMany(BitConverter.GetBytes).ToArray(); }

        /// <summary>Đưa tiếng vào theo từng gói lẻ như Windows vẫn đưa, trả về các mẫu 16 bit.</summary>
        static short[] Run(byte[] format, byte[] data, int packet)
        {
            var got = new List<byte>();
            var pcm = new Pcm(format, delegate(byte[] c) { Same(c.Length, 3840, "cỡ mẩu"); got.AddRange(c); });
            for (var at = 0; at < data.Length; at += packet * pcm.Frame)
            {
                var part = data.Skip(at).Take(packet * pcm.Frame).ToArray();
                pcm.Feed(part, part.Length / pcm.Frame);
            }
            pcm.Flush();
            pcm.Flush(); // gọi lại khi không còn gì thì không gửi thêm
            var all = got.ToArray();
            return Enumerable.Range(0, all.Length / 2).Select(i => BitConverter.ToInt16(all, i * 2)).ToArray();
        }

        /// <summary>Một giây tiếng 440 Hz ở tần số cho trước, sau khi đổi phải vẫn dài một giây, đúng 440 Hz và to như cũ.</summary>
        static void Tone(int rate)
        {
            var data = Floats(Enumerable.Range(0, rate).SelectMany(i => { var v = (float)(0.5 * Math.Sin(2 * Math.PI * 440 * i / rate)); return new[] { v, -v }; }).ToArray());
            var o = Run(Format(3, 2, rate, 32, 3), data, 441);
            Near(o.Length / 2, 48000, 960, rate + " Hz: độ dài");
            int crossed = 0, top = 0;
            for (var i = 2; i < o.Length; i += 2) { if (o[i - 2] < 0 && o[i] >= 0) crossed++; top = Math.Max(top, o[i]); }
            Near(crossed, 440, 1, rate + " Hz: cao độ");
            Near(top, 16383, 60, rate + " Hz: độ to");
            for (var i = 2000; i < 4000; i += 2) Near(o[i] + o[i + 1], 0, 1, rate + " Hz: hai bên ngược nhau");
        }

        static void Place(string what, Box w, Box from, Box to, double zoom, Box want)
        {
            var p = Pure.Place(w, from, to, zoom);
            Near(p.X, want.X, 0.01, what + " X"); Near(p.Y, want.Y, 0.01, what + " Y"); Near(p.W, want.W, 0.01, what + " rộng"); Near(p.H, want.H, 0.01, what + " cao");
        }

        static int Main()
        {
            try { All(); } catch (Exception e) { Console.WriteLine(e.Message); return 1; }
            Console.WriteLine("đủ " + count + " phép thử");
            return 0;
        }

        static void All()
        {
            // Tham số
            Same(Pure.Tail("\"C:\\có cách\\cau-noi.exe\" \"C:\\a b\\claude.exe\" --x \"một \\\"hai\\\"\" \"C:\\d\\\\\""), "\"C:\\a b\\claude.exe\" --x \"một \\\"hai\\\"\" \"C:\\d\\\\\"", "tên có dấu cách");
            Same(Pure.Tail("cau-noi.exe\t claude  --a  \"\" "), "claude  --a  \"\" ", "tên trần, tham số rỗng");
            Same(Pure.Tail("\"C:\\cau-noi.exe\""), "", "không tham số");
            Same(Pure.Tail("cau-noi.exe"), "", "không tham số, tên trần");
            Same(Pure.Tail("\"hỏng"), "", "thiếu ngoặc đóng");

            // Chỗ cửa sổ
            Box a = new Box(0, 0, 1920, 1040), b = new Box(1920, 0, 1280, 680);
            Place("nằm giữa", new Box(560, 270, 800, 500), a, b, 1, new Box(2160, 90, 800, 500));
            Place("to hơn màn mới", new Box(0, 0, 1900, 1000), a, b, 1, new Box(1920, 0, 1280, 680));
            Place("góc dưới phải", new Box(1520, 740, 400, 300), a, b, 1, new Box(2800, 380, 400, 300));
            Place("thò ra ngoài", new Box(-300, -50, 800, 500), a, b, 1, new Box(1920, 0, 800, 500));
            Place("màn mới phóng 200%", new Box(0, 0, 400, 300), a, new Box(-3840, -200, 3840, 2080), 2, new Box(-3840, -200, 800, 600));

            // Sổ ứng dụng
            Same(Pure.Rot13("Zvpebfbsg.JvaqbjfPnyphyngbe_8jrxlo3q8oojr!Ncc"), "Microsoft.WindowsCalculator_8wekyb3d8bbwe!App", "đọc tên");
            var now = new DateTime(2026, 12, 28, 0, 0, 0, DateTimeKind.Utc);
            var entry = new byte[72];
            int runs, days;
            Same(Pure.Used(entry, now, out runs, out days), false, "chưa mở lần nào");
            BitConverter.GetBytes(12).CopyTo(entry, 4);
            BitConverter.GetBytes(now.AddDays(-3).AddHours(-1).ToFileTimeUtc()).CopyTo(entry, 60);
            Same(Pure.Used(entry, now, out runs, out days), true, "có mở");
            Same(runs + " " + days, "12 3", "số lần, số ngày");
            Same(Pure.Used(new byte[16], now, out runs, out days), false, "mục ngắn");
            Same(Pure.Used(null, now, out runs, out days), false, "không có gì");
            BitConverter.GetBytes(long.MaxValue).CopyTo(entry, 60);
            Same(Pure.Used(entry, now, out runs, out days), false, "ngày vô lý");

            // Tiếng
            foreach (var rate in new[] { 44100, 48000, 96000, 192000, 16000 }) Tone(rate);
            var o = Run(Format(3, 2, 48000, 32, 0), Floats(0.5f, -1f, 3f, float.NaN), 1);
            Same(o.Length, 1920, "mẩu lẻ được bù im lặng cho đủ 20 ms");
            Same(string.Join(" ", o.Take(6)), "16384 -32767 32767 0 0 0", "quá to thì chặn, số hỏng thì bỏ");
            Same(string.Join(" ", Run(Format(3, 1, 48000, 32, 0), Floats(0.5f), 1).Take(2)), "16384 16384", "một kênh ra hai bên");
            Same(string.Join(" ", Run(Format(3, 6, 48000, 32, 0x3F), Floats(0, 0, 0.5f, 1f, 0.5f, 0), 1).Take(2)), "22937 11468", "5.1: giữa vào hai bên, bỏ kênh trầm");
            Same(string.Join(" ", Run(Format(1, 2, 48000, 16, 0), new byte[] { 0, 0x40, 0, 0xC0 }, 1).Take(2)), "16384 -16384", "số nguyên 16 bit");
            Same(string.Join(" ", Run(Format(1, 2, 48000, 24, 0), new byte[] { 0, 0, 0x40, 0, 0, 0xC0 }, 1).Take(2)), "16384 -16384", "số nguyên 24 bit");
            Same(string.Join(" ", Run(Format(1, 2, 48000, 32, 3), new byte[] { 0, 0, 0, 0x40, 0, 0, 0, 0xC0 }, 1).Take(2)), "16384 -16384", "số nguyên 32 bit");
            var sent = 0;
            var quiet = new Pcm(Format(3, 2, 48000, 32, 3), delegate(byte[] c) { sent++; Same(c.All(x => x == 0), true, "đoạn im lặng"); });
            quiet.Feed(null, 1000);
            Same(sent, 1, "đoạn im lặng vẫn cắt đúng mẩu");
            foreach (var bad in new[] { Format(2, 2, 48000, 16, 0), Format(3, 0, 48000, 32, 0), Format(1, 2, 0, 16, 0) })
            {
                var refused = false;
                try { new Pcm(bad, delegate { }); } catch (NotSupportedException) { refused = true; }
                Same(refused, true, "định dạng lạ phải bị từ chối");
            }
        }
    }
}
