package local.dieukhien.core;

import java.util.Map;

/** Những gì máy chủ cần ở chiếc điện thoại. Bản thật nằm trong app/, bản giả nằm trong thu/. */
public interface Device {
    /** Giống tin status của phần Mac: front, displays, locked, perms, help. */
    Map<String, Object> status();
    /** cpu, mem, disk, uptime, heavy như server/machine.mjs. */
    Map<String, Object> machine();
    /** Có ai đang xem hay không. Không ai xem thì khỏi nén hình. */
    void viewing(boolean on);
    /** Một thao tác đã kiểm tra. */
    void input(Map<String, Object> event);
}
