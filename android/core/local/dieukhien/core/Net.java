package local.dieukhien.core;

import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.InterfaceAddress;
import java.net.NetworkInterface;
import java.net.SocketException;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.regex.Pattern;

/** Chỉ nhận kết nối từ mạng riêng, như server/net.mjs. */
public final class Net {
    /**
     * Mạng di động thì không nhận: nhà mạng cũng cấp địa chỉ dạng 10.x và 100.64.x, nên thuê bao lạ có thể trông như máy trong nhà.
     * Còn lại là Wi-Fi, phát Wi-Fi, dây mạng, chia sẻ qua USB hoặc Bluetooth, và Tailscale (tun).
     */
    private static final Pattern SAFE = Pattern.compile("(wlan|swlan|ap|softap|p2p|eth|en|rndis|usb|ncm|bt-pan|tun|utun|lo)[\\w-]*");
    private static final int[][] PRIVATE = { { 10, 0, 8 }, { 172, 16, 12 }, { 192, 168, 16 }, { 100, 64, 10 }, { 127, 0, 8 }, { 169, 254, 16 } };

    private Net() {}

    record Own(String name, Inet4Address ip, int bits, boolean loopback) {}

    private static int number(InetAddress ip) {
        byte[] b = ip.getAddress();
        return (b[0] & 255) << 24 | (b[1] & 255) << 16 | (b[2] & 255) << 8 | b[3] & 255;
    }

    private static boolean same(int a, int b, int bits) { return bits == 0 || (a ^ b) >>> 32 - bits == 0; }

    static boolean isPrivate(InetAddress ip) {
        if (!(ip instanceof Inet4Address)) return false;
        int n = number(ip);
        for (int[] p : PRIVATE) if (same(n, p[0] << 24 | p[1] << 16, p[2])) return true;
        return false;
    }

    static List<Own> own() {
        List<Own> out = new ArrayList<>();
        try {
            for (NetworkInterface n : Collections.list(NetworkInterface.getNetworkInterfaces())) {
                if (!n.isUp()) continue;
                for (InterfaceAddress a : n.getInterfaceAddresses()) if (a.getAddress() instanceof Inet4Address ip) out.add(new Own(n.getName(), ip, a.getNetworkPrefixLength(), n.isLoopback()));
            }
        } catch (SocketException err) { /* vừa mất mạng: coi như chưa có địa chỉ nào */ }
        return out;
    }

    static boolean safeName(String name) { return SAFE.matcher(name).matches(); }

    static boolean allowed(InetAddress peer, InetAddress local, List<Own> own) {
        if (!(peer instanceof Inet4Address)) return false;
        Own door = null;
        for (Own o : own) if (o.ip.equals(local)) door = o;
        if (door == null || !safeName(door.name)) return false;
        return isPrivate(peer) || !door.loopback && door.bits >= 16 && same(number(peer), number(door.ip), door.bits);
    }

    /** Địa chỉ để mở trên iPhone. Tailscale đứng đầu vì dùng được cả ở nhà lẫn khi ra ngoài. */
    public static List<String> addresses() {
        List<String> out = new ArrayList<>();
        String tail = tailscale();
        if (tail != null) out.add(tail);
        for (Own o : own()) if (!o.loopback && safeName(o.name) && isPrivate(o.ip) && !out.contains(o.ip.getHostAddress())) out.add(o.ip.getHostAddress());
        return out;
    }

    public static String tailscale() {
        for (Own o : own()) if (o.name.matches("u?tun\\d*") && same(number(o.ip), 100 << 24 | 64 << 16, 10)) return o.ip.getHostAddress();
        return null;
    }
}
