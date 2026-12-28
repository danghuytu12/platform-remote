package local.dieukhien.core;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;

/** Kiểm tra từng thao tác gửi từ iPhone, như server/events.mjs. Thêm ba phím riêng của Android: back, home, recents. */
final class Events {
    static final Set<String> KEYS = Set.of("return", "escape", "tab", "delete", "space", "left", "right", "up", "down", "pageup", "pagedown",
        "a", "c", "v", "x", "z", "s", "w", "q", "back", "home", "recents");
    private static final Set<String> MODS = Set.of("cmd", "shift", "alt", "ctrl");

    private Events() {}

    private static boolean between(Object o, double min, double max) { return o instanceof Double d && d >= min && d <= max; }
    private static boolean whole(Object o, double min, double max) { return between(o, min, max) && (Double) o == Math.rint((Double) o); }

    /** Danh sách đã làm sạch, hoặc null nếu có thao tác không hợp lệ. */
    static List<Map<String, Object>> clean(Object list) {
        if (!(list instanceof List<?> l) || l.isEmpty() || l.size() > 200) return null;
        List<Map<String, Object>> out = new ArrayList<>();
        for (Object o : l) {
            Map<String, Object> e = o instanceof Map<?, ?> m && m.get("t") instanceof String t ? one(t, m) : null;
            if (e == null) return null;
            out.add(e);
        }
        return out;
    }

    private static Map<String, Object> one(String t, Map<?, ?> e) {
        boolean at = whole(e.get("display"), 0, 4294967295.0) && between(e.get("x"), 0, 1) && between(e.get("y"), 0, 1);
        switch (t) {
            case "tap":
                return at && ("left".equals(e.get("button")) || "right".equals(e.get("button"))) && whole(e.get("count"), 1, 3)
                    ? Json.map("t", t, "x", e.get("x"), "y", e.get("y"), "button", e.get("button"), "count", e.get("count")) : null;
            case "down", "drag":
                return at ? Json.map("t", t, "x", e.get("x"), "y", e.get("y")) : null;
            case "scroll":
                return at && between(e.get("dx"), -5000, 5000) && between(e.get("dy"), -5000, 5000)
                    ? Json.map("t", t, "x", e.get("x"), "y", e.get("y"), "dx", e.get("dx"), "dy", e.get("dy")) : null;
            case "text":
                return e.get("s") instanceof String s && !s.isEmpty() && s.length() <= 5000 ? Json.map("t", t, "s", s) : null;
            case "key":
                return e.get("key") instanceof String k && KEYS.contains(k) && e.get("mods") instanceof List<?> m && m.stream().allMatch((x) -> x instanceof String w && MODS.contains(w)) ? Json.map("t", t, "key", k, "mods", m) : null;
            case "typing":
                return e.get("on") instanceof Boolean ? Json.map("t", t, "on", e.get("on")) : null;
            case "app":
                return whole(e.get("pid"), 0, 4294967295.0) ? Json.map("t", t, "pid", e.get("pid")) : null;
            case "up", "lock":
                return Json.map("t", t);
            default:
                return null;
        }
    }
}
