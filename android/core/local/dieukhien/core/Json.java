package local.dieukhien.core;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** Đọc và viết JSON. Đối tượng thành Map, mảng thành List, số thành Double. */
public final class Json {
    private final String s;
    private int i;

    private Json(String s) { this.s = s; }

    /** Trả về null nếu không đúng dạng. */
    public static Object parse(String text) {
        try {
            Json j = new Json(text);
            Object v = j.value(0);
            j.blank();
            return j.i == text.length() ? v : null;
        } catch (RuntimeException err) { return null; }
    }

    @SuppressWarnings("unchecked")
    public static Map<String, Object> object(String text) { return parse(text) instanceof Map<?, ?> m ? (Map<String, Object>) m : null; }

    public static Map<String, Object> map(Object... pairs) {
        Map<String, Object> m = new LinkedHashMap<>();
        for (int k = 0; k < pairs.length; k += 2) m.put((String) pairs[k], pairs[k + 1]);
        return m;
    }

    private void blank() { while (i < s.length() && " \t\r\n".indexOf(s.charAt(i)) >= 0) i++; }

    private Object value(int depth) {
        if (depth > 40) throw new IllegalArgumentException();
        blank();
        char c = s.charAt(i);
        if (c == '{') {
            Map<String, Object> m = new LinkedHashMap<>();
            i++;
            blank();
            if (s.charAt(i) == '}') { i++; return m; }
            while (true) {
                blank();
                String k = string();
                blank();
                want(':');
                m.put(k, value(depth + 1));
                blank();
                if (s.charAt(i) == ',') { i++; continue; }
                want('}');
                return m;
            }
        }
        if (c == '[') {
            List<Object> l = new ArrayList<>();
            i++;
            blank();
            if (s.charAt(i) == ']') { i++; return l; }
            while (true) {
                l.add(value(depth + 1));
                blank();
                if (s.charAt(i) == ',') { i++; continue; }
                want(']');
                return l;
            }
        }
        if (c == '"') return string();
        if (word("true")) return true;
        if (word("false")) return false;
        if (word("null")) return null;
        int from = i;
        while (i < s.length() && "+-0123456789.eE".indexOf(s.charAt(i)) >= 0) i++;
        return Double.valueOf(s.substring(from, i));
    }

    private boolean word(String w) {
        if (!s.startsWith(w, i)) return false;
        i += w.length();
        return true;
    }

    private void want(char c) { if (s.charAt(i++) != c) throw new IllegalArgumentException(); }

    private String string() {
        want('"');
        StringBuilder b = new StringBuilder();
        while (true) {
            char c = s.charAt(i++);
            if (c == '"') return b.toString();
            if (c < 0x20) throw new IllegalArgumentException();
            if (c != '\\') { b.append(c); continue; }
            char e = s.charAt(i++);
            switch (e) {
                case 'n' -> b.append('\n');
                case 't' -> b.append('\t');
                case 'r' -> b.append('\r');
                case 'b' -> b.append('\b');
                case 'f' -> b.append('\f');
                case 'u' -> { b.append((char) Integer.parseInt(s.substring(i, i + 4), 16)); i += 4; }
                case '"', '\\', '/' -> b.append(e);
                default -> throw new IllegalArgumentException();
            }
        }
    }

    public static String write(Object v) {
        StringBuilder b = new StringBuilder();
        write(b, v);
        return b.toString();
    }

    private static void write(StringBuilder b, Object v) {
        if (v == null) b.append("null");
        else if (v instanceof Boolean) b.append(v);
        else if (v instanceof Number n) {
            double d = n.doubleValue();
            if (Double.isNaN(d) || Double.isInfinite(d)) b.append("null");
            else if (d == Math.rint(d) && Math.abs(d) < 9e15) b.append(n.longValue());
            else b.append(d);
        } else if (v instanceof Map<?, ?> m) {
            b.append('{');
            String sep = "";
            for (Map.Entry<?, ?> e : m.entrySet()) {
                b.append(sep);
                write(b, String.valueOf(e.getKey()));
                b.append(':');
                write(b, e.getValue());
                sep = ",";
            }
            b.append('}');
        } else if (v instanceof Iterable<?> l) {
            b.append('[');
            String sep = "";
            for (Object o : l) { b.append(sep); write(b, o); sep = ","; }
            b.append(']');
        } else {
            b.append('"');
            for (char c : v.toString().toCharArray()) {
                if (c == '"' || c == '\\') b.append('\\').append(c);
                else if (c == '\n') b.append("\\n");
                else if (c < 0x20 || c == 0x2028 || c == 0x2029) b.append(String.format("\\u%04x", (int) c));
                else b.append(c);
            }
            b.append('"');
        }
    }
}
