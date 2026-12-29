// Công cụ nhỏ cho mục Ra lệnh: liệt kê, tắt ứng dụng và đổi giao diện sáng tối. Là chương trình riêng, không cần quyền nào.
//   tools apps            danh sách ứng dụng dạng JSON
//   tools quit <pid>      tắt nhẹ nhàng, ứng dụng vẫn được hỏi lưu (mã 3: còn đang chạy)
//   tools kill <pid>      buộc tắt
//   tools hide <pid>      ẩn ứng dụng, không tắt (mã 3: chưa ẩn được)
//   tools dark [on|off]   xem hoặc đổi giao diện tối
//   tools check           mật khẩu đọc từ stdin có đúng là mật khẩu đăng nhập máy không (0: đúng, 1: sai). Không đi qua tham số, vì chương trình khác xem được tham số
//   tools cursor          báo chỗ con trỏ mỗi khi nó đổi: "màn x y", x và y từ 0 tới 1. Chạy tới khi đầu vào đóng
import AppKit
import OpenDirectory

let args = Array(CommandLine.arguments.dropFirst())

func apps() -> [[String: Any]] {
    let fm = FileManager.default
    let running = Dictionary(NSWorkspace.shared.runningApplications.filter { $0.activationPolicy != .prohibited }
        .compactMap { a in a.bundleURL.map { ($0.resolvingSymlinksInPath().path, a.processIdentifier) } }, uniquingKeysWith: { a, _ in a })
    var seen = Set<String>(), out: [[String: Any]] = []
    for dir in ["/Applications", "\(NSHomeDirectory())/Applications", "/System/Applications", "/System/Applications/Utilities"] {
        for file in ((try? fm.contentsOfDirectory(atPath: dir)) ?? []) where file.hasSuffix(".app") {
            let path = URL(fileURLWithPath: "\(dir)/\(file)").resolvingSymlinksInPath().path
            guard seen.insert(path).inserted else { continue }
            var app: [String: Any] = ["name": String(file.dropLast(4)).precomposedStringWithCanonicalMapping, "path": path, "id": Bundle(path: path)?.bundleIdentifier ?? ""]
            if let pid = running[path] { app["pid"] = pid }
            out.append(app)
        }
    }
    // Ứng dụng đang mở nhưng nằm chỗ khác. Bỏ Finder vì macOS cần nó.
    for a in NSWorkspace.shared.runningApplications where a.activationPolicy == .regular && a.bundleIdentifier != "com.apple.finder" {
        guard let path = a.bundleURL?.resolvingSymlinksInPath().path, seen.insert(path).inserted else { continue }
        out.append(["name": a.localizedName ?? "", "path": path, "id": a.bundleIdentifier ?? "", "pid": a.processIdentifier])
    }
    return out
}

func close(force: Bool) -> Int32 {
    guard args.count == 2, let pid = Int32(args[1]), let app = NSRunningApplication(processIdentifier: pid) else { return 0 }
    if ["io.tailscale.ipn.macsys", "local.dieukhienmac"].contains(app.bundleIdentifier) { print("Không tắt, vì iPhone sẽ mất kết nối."); return 4 }
    _ = force ? app.forceTerminate() : app.terminate()
    let end = Date().addingTimeInterval(4)
    while !app.isTerminated && Date() < end { RunLoop.current.run(until: Date().addingTimeInterval(0.1)) }
    return app.isTerminated ? 0 : 3
}

func hide() -> Int32 {
    guard args.count == 2, let pid = Int32(args[1]), let app = NSRunningApplication(processIdentifier: pid) else { return 2 }
    app.hide()
    let end = Date().addingTimeInterval(2)
    while !app.isHidden && Date() < end { RunLoop.current.run(until: Date().addingTimeInterval(0.05)) }
    return app.isHidden ? 0 : 3
}

func dark() -> Int32 {
    let lib = dlopen("/System/Library/PrivateFrameworks/SkyLight.framework/SkyLight", RTLD_LAZY)
    guard let get = dlsym(lib, "SLSGetAppearanceThemeLegacy"), let set = dlsym(lib, "SLSSetAppearanceThemeLegacy") else { return 1 }
    if args.count == 2 { unsafeBitCast(set, to: (@convention(c) (Bool) -> Void).self)(args[1] == "on") }
    print(unsafeBitCast(get, to: (@convention(c) () -> Bool).self)() ? "on" : "off")
    return 0
}

func check() -> Int32 {
    guard let pw = String(data: FileHandle.standardInput.readDataToEndOfFile(), encoding: .utf8), !pw.isEmpty else { return 1 }
    do {
        let node = try ODNode(session: ODSession.default(), type: ODNodeType(kODNodeTypeAuthentication))
        try node.record(withRecordType: kODRecordTypeUsers, name: NSUserName(), attributes: nil).verifyPassword(pw)
        return 0
    } catch { return 1 }
}

func cursor() -> Never {
    setlinebuf(stdout)
    DispatchQueue.global().async { while readLine() != nil {}; exit(0) }
    var before: CGPoint?
    while true {
        if let p = CGEvent(source: nil)?.location, p != before {
            before = p
            var id = CGDirectDisplayID(), n: UInt32 = 0
            if CGGetDisplaysWithPoint(p, 1, &id, &n) == .success, n > 0 {
                let b = CGDisplayBounds(id)
                print(id, (p.x - b.minX) / b.width, (p.y - b.minY) / b.height)
            }
        }
        usleep(40_000)
    }
}

switch args.first {
case "apps": print(String(data: try! JSONSerialization.data(withJSONObject: apps()), encoding: .utf8)!)
case "quit": exit(close(force: false))
case "kill": exit(close(force: true))
case "hide": exit(hide())
case "dark": exit(dark())
case "check": exit(check())
case "cursor": cursor()
default: exit(2)
}
