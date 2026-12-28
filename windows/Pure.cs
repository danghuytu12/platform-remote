// Những phép tính không đụng tới Windows, để thử được trên máy khác (xem test/windows.test.mjs).
using System;
using System.Collections.Generic;
using System.Text;

namespace DieuKhien
{
    struct Box
    {
        public double X, Y, W, H;
        public Box(double x, double y, double w, double h) { X = x; Y = y; W = w; H = h; }
    }

    static class Pure
    {
        /// <summary>Chỗ của cửa sổ khi sang màn khác: cùng vị trí tương đối, không to hơn vùng làm việc. zoom là tỉ lệ độ phóng giữa hai màn.</summary>
        public static Box Place(Box w, Box from, Box to, double zoom)
        {
            double width = Math.Min(w.W * zoom, to.W), height = Math.Min(w.H * zoom, to.H);
            return new Box(to.X + Part(w.X - from.X, from.W - w.W) * (to.W - width), to.Y + Part(w.Y - from.Y, from.H - w.H) * (to.H - height), width, height);
        }

        static double Part(double at, double room) { return room <= 0 ? 0 : Math.Max(0, Math.Min(1, at / room)); }

        /// <summary>Phần tham số trong dòng lệnh, giữ nguyên từng ký tự. Tách ra rồi ghép lại thì dễ sai dấu ngoặc và dấu \ ở cuối.</summary>
        public static string Tail(string line)
        {
            var i = 0;
            if (line.StartsWith("\"")) { i = line.IndexOf('"', 1); i = i < 0 ? line.Length : i + 1; }
            else while (i < line.Length && line[i] != ' ' && line[i] != '\t') i++;
            return line.Substring(i).TrimStart(' ', '\t');
        }

        /// <summary>Windows ghi tên ứng dụng hay dùng bằng cách đẩy mỗi chữ cái đi 13 bậc.</summary>
        public static string Rot13(string s)
        {
            var b = new StringBuilder(s.Length);
            foreach (var c in s)
            {
                if (c >= 'a' && c <= 'z') b.Append((char)((c - 'a' + 13) % 26 + 'a'));
                else if (c >= 'A' && c <= 'Z') b.Append((char)((c - 'A' + 13) % 26 + 'A'));
                else b.Append(c);
            }
            return b.ToString();
        }

        /// <summary>Một mục trong sổ ghi của Windows: đã mở mấy lần, lần cuối cách đây mấy ngày. Mục lạ hoặc chưa mở lần nào thì false.</summary>
        public static bool Used(byte[] data, DateTime nowUtc, out int runs, out int days)
        {
            runs = days = 0;
            if (data == null || data.Length < 68) return false;
            runs = BitConverter.ToInt32(data, 4);
            var last = BitConverter.ToInt64(data, 60);
            if (runs <= 0 || last <= 0 || last > DateTime.MaxValue.ToFileTimeUtc()) return false;
            days = Math.Max(0, (int)(nowUtc - DateTime.FromFileTimeUtc(last)).TotalDays);
            return true;
        }
    }

    /// <summary>Đổi tiếng từ định dạng của loa sang 48000 Hz, 2 kênh, số nguyên 16 bit, cắt thành mẩu 20 ms.</summary>
    class Pcm
    {
        public const int RATE = 48000, CHUNK = RATE / 50 * 4;
        readonly int channels, width;
        readonly bool real;
        readonly double step;
        readonly double[] left, right;
        readonly Action<byte[]> send;
        byte[] chunk = new byte[CHUNK];
        int filled;
        double pos, lastL, lastR, sumL, sumR, got;

        /// <summary>format là WAVEFORMATEX của Windows, kèm phần mở rộng nếu có.</summary>
        public Pcm(byte[] format, Action<byte[]> send)
        {
            this.send = send;
            int tag = BitConverter.ToUInt16(format, 0), rate = (int)BitConverter.ToUInt32(format, 4), block = BitConverter.ToUInt16(format, 12);
            channels = BitConverter.ToUInt16(format, 2);
            uint mask = 0;
            if (tag == 0xFFFE && format.Length >= 26) { mask = BitConverter.ToUInt32(format, 20); tag = BitConverter.ToUInt16(format, 24); }
            real = tag == 3;
            width = channels == 0 ? 0 : block / channels;
            if ((tag != 1 && tag != 3) || rate < 8000 || (real ? width != 4 && width != 8 : width < 2 || width > 4)) throw new NotSupportedException("loa dùng định dạng lạ: " + BitConverter.ToString(format));
            step = rate / (double)RATE;
            left = new double[channels]; right = new double[channels];
            Mix(mask);
        }

        public int Frame { get { return channels * width; } }

        /// <summary>Loa nhiều kênh: kênh giữa và kênh sau chia vào hai bên, bỏ kênh trầm.</summary>
        void Mix(uint mask)
        {
            if (channels == 1) { left[0] = right[0] = 1; return; }
            var places = new List<uint>();
            for (var bit = 0; bit < 32; bit++) if ((mask >> bit & 1) != 0) places.Add(1u << bit);
            for (var c = 0; c < channels; c++)
            {
                switch (c < places.Count ? places[c] : c < 2 ? 1u << c : 0)
                {
                    case 0x1: case 0x40: left[c] = 1; break;
                    case 0x2: case 0x80: right[c] = 1; break;
                    case 0x4: left[c] = right[c] = 0.7; break;
                    case 0x10: case 0x200: left[c] = 0.7; break;
                    case 0x20: case 0x400: right[c] = 0.7; break;
                    case 0x100: left[c] = right[c] = 0.5; break;
                }
            }
        }

        double Read(byte[] d, int at)
        {
            if (real)
            {
                var v = width == 4 ? BitConverter.ToSingle(d, at) : BitConverter.ToDouble(d, at);
                return double.IsNaN(v) ? 0 : v;
            }
            if (width == 2) return BitConverter.ToInt16(d, at) / 32768.0;
            if (width == 3) return ((d[at] << 8 | d[at + 1] << 16 | d[at + 2] << 24) >> 8) / 8388608.0;
            return BitConverter.ToInt32(d, at) / 2147483648.0;
        }

        /// <summary>data là null khi Windows báo đoạn này im lặng.</summary>
        public void Feed(byte[] data, int frames)
        {
            for (var f = 0; f < frames; f++)
            {
                double l = 0, r = 0;
                if (data != null)
                    for (var c = 0; c < channels; c++)
                    {
                        if (left[c] == 0 && right[c] == 0) continue;
                        var v = Read(data, (f * channels + c) * width);
                        l += v * left[c]; r += v * right[c];
                    }
                if (step == 1) Write(l, r);
                else if (step < 1) Stretch(l, r);
                else Shrink(l, r);
            }
        }

        /// <summary>Loa chậm hơn 48000: nối thẳng giữa hai điểm.</summary>
        void Stretch(double l, double r)
        {
            for (; pos < 1; pos += step) Write(lastL + (l - lastL) * pos, lastR + (r - lastR) * pos);
            pos -= 1; lastL = l; lastR = r;
        }

        /// <summary>Loa nhanh hơn 48000: lấy trung bình của các điểm nằm trong một bước.</summary>
        void Shrink(double l, double r)
        {
            for (double rest = 1; rest > 1e-9; )
            {
                var take = Math.Min(rest, step - got);
                sumL += l * take; sumR += r * take; got += take; rest -= take;
                if (got < step - 1e-9) continue;
                Write(sumL / step, sumR / step);
                sumL = sumR = got = 0;
            }
        }

        static short Whole(double v) { return (short)Math.Round(Math.Max(-1, Math.Min(1, v)) * 32767); }

        void Write(double l, double r)
        {
            short a = Whole(l), b = Whole(r);
            chunk[filled] = (byte)a; chunk[filled + 1] = (byte)(a >> 8); chunk[filled + 2] = (byte)b; chunk[filled + 3] = (byte)(b >> 8);
            if ((filled += 4) == CHUNK) Flush();
        }

        /// <summary>Gửi nốt mẩu đang dở, phần còn thiếu để im lặng.</summary>
        public void Flush()
        {
            if (filled == 0) return;
            var full = chunk;
            chunk = new byte[CHUNK];
            filled = 0;
            send(full);
        }
    }
}
