// Phần chạy trên Mac: chụp màn hình, đọc trạng thái, thực hiện thao tác chuột và bàn phím,
// hiện biểu tượng trên thanh menu. Mở kèm máy chủ và nói chuyện với nó qua stdin/stdout.
import AppKit
import ApplicationServices
import Carbon.HIToolbox
import CoreImage
import IOKit.pwr_mgt
import ScreenCaptureKit

setvbuf(stdout, nil, _IOLBF, 0)
signal(SIGPIPE, SIG_IGN)
func log(_ s: String) { FileHandle.standardError.write(Data("\(Date()) \(s)\n".utf8)) }

let quiet = ProcessInfo.processInfo.environment["DKM_NO_PROMPT"] != nil

// MARK: - Máy chủ đi kèm

final class Server {
    private let process = Process()
    private let input = Pipe()
    private let output = Pipe()
    private let queue = DispatchQueue(label: "server.write")
    private var buffer = Data()
    var onMessage: ([String: Any]) -> Void = { _ in }

    func start() throws {
        let info = Bundle.main.infoDictionary ?? [:]
        guard let node = info["DKMNodePath"] as? String, let res = Bundle.main.resourcePath else {
            throw NSError(domain: "DKM", code: 1, userInfo: [NSLocalizedDescriptionKey: "Thiếu cấu hình trong ứng dụng"])
        }
        process.executableURL = URL(fileURLWithPath: node)
        process.arguments = ["\(res)/server/main.mjs"]
        process.standardInput = input
        process.standardOutput = output
        process.standardError = FileHandle.standardError
        // Máy chủ tắt thì thoát với mã lỗi, để macOS tự mở lại cả hai.
        process.terminationHandler = { p in log("Máy chủ đã dừng (\(p.terminationStatus))"); exit(1) }
        output.fileHandleForReading.readabilityHandler = { [weak self] h in
            let data = h.availableData
            if data.isEmpty { h.readabilityHandler = nil } else { self?.receive(data) }
        }
        try process.run()
    }

    private func receive(_ data: Data) {
        buffer.append(data)
        while let nl = buffer.firstIndex(of: 10) {
            let line = Data(buffer[buffer.startIndex..<nl])
            buffer = Data(buffer[buffer.index(after: nl)...])
            if let msg = (try? JSONSerialization.jsonObject(with: line)) as? [String: Any] { onMessage(msg) }
        }
    }

    func send(type: UInt8, _ body: Data) {
        queue.async { [input] in
            var packet = Data([type])
            withUnsafeBytes(of: UInt32(body.count).bigEndian) { packet.append(contentsOf: $0) }
            packet.append(body)
            try? input.fileHandleForWriting.write(contentsOf: packet)
        }
    }

    func send(_ json: [String: Any]) {
        if let body = try? JSONSerialization.data(withJSONObject: json) { send(type: 2, body) }
    }

    func stop() {
        process.terminationHandler = nil
        if process.isRunning { process.terminate() }
    }
}

// MARK: - Chụp màn hình

final class Capture: NSObject, SCStreamOutput, SCStreamDelegate {
    private let display: UInt32
    private let context = CIContext(options: [.cacheIntermediates: false])
    private let queue = DispatchQueue(label: "capture")
    private let onFrame: (UInt32, Data) -> Void
    private let onStop: () -> Void
    private var stream: SCStream?

    init(display: UInt32, onFrame: @escaping (UInt32, Data) -> Void, onStop: @escaping () -> Void) {
        self.display = display
        self.onFrame = onFrame
        self.onStop = onStop
    }

    func start() async throws {
        let content = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: false)
        guard let target = content.displays.first(where: { $0.displayID == display }) else {
            throw NSError(domain: "DKM", code: 2, userInfo: [NSLocalizedDescriptionKey: "Không thấy màn hình \(display)"])
        }
        let config = SCStreamConfiguration()
        let scale = min(1, 1920 / Double(target.width))
        config.width = Int(Double(target.width) * scale)
        config.height = Int(Double(target.height) * scale)
        config.minimumFrameInterval = CMTime(value: 1, timescale: 30)
        config.queueDepth = 3
        config.showsCursor = true
        config.pixelFormat = kCVPixelFormatType_32BGRA
        let s = SCStream(filter: SCContentFilter(display: target, excludingWindows: []), configuration: config, delegate: self)
        try s.addStreamOutput(self, type: .screen, sampleHandlerQueue: queue)
        try await s.startCapture()
        stream = s
    }

    func stop() { stream?.stopCapture(completionHandler: { _ in }) ; stream = nil }

    func stream(_ stream: SCStream, didStopWithError error: Error) {
        log("Luồng hình dừng: \(error.localizedDescription)")
        onStop()
    }

    func stream(_ stream: SCStream, didOutputSampleBuffer sample: CMSampleBuffer, of type: SCStreamOutputType) {
        guard type == .screen,
              let info = (CMSampleBufferGetSampleAttachmentsArray(sample, createIfNecessary: false) as? [[SCStreamFrameInfo: Any]])?.first,
              let raw = info[.status] as? Int, SCFrameStatus(rawValue: raw) == .complete,
              let pixels = CMSampleBufferGetImageBuffer(sample) else { return }
        let quality = CIImageRepresentationOption(rawValue: kCGImageDestinationLossyCompressionQuality as String)
        guard let jpeg = context.jpegRepresentation(of: CIImage(cvPixelBuffer: pixels),
                                                    colorSpace: CGColorSpace(name: CGColorSpace.sRGB)!,
                                                    options: [quality: 0.6]) else { return }
        onFrame(display, jpeg)
    }
}

// MARK: - Tiếng máy đang phát

/// Lấy tiếng của mọi ứng dụng (không phải micro), dùng chung quyền Ghi màn hình.
final class Sound: NSObject, SCStreamOutput, SCStreamDelegate {
    private let queue = DispatchQueue(label: "sound")
    private let onPiece: (Data) -> Void
    private let onStop: () -> Void
    private var stream: SCStream?

    init(onPiece: @escaping (Data) -> Void, onStop: @escaping () -> Void) {
        self.onPiece = onPiece
        self.onStop = onStop
    }

    func start() async throws {
        let content = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: false)
        guard let target = content.displays.first else {
            throw NSError(domain: "DKM", code: 3, userInfo: [NSLocalizedDescriptionKey: "Không có màn hình nào"])
        }
        let config = SCStreamConfiguration()
        config.capturesAudio = true
        config.excludesCurrentProcessAudio = true
        config.sampleRate = 48_000
        config.channelCount = 2
        // Luồng này luôn kèm hình: để hình nhỏ và thưa nhất có thể rồi bỏ đi.
        config.width = 16
        config.height = 16
        config.minimumFrameInterval = CMTime(value: 1, timescale: 1)
        let s = SCStream(filter: SCContentFilter(display: target, excludingWindows: []), configuration: config, delegate: self)
        try s.addStreamOutput(self, type: .screen, sampleHandlerQueue: queue)
        try s.addStreamOutput(self, type: .audio, sampleHandlerQueue: queue)
        try await s.startCapture()
        stream = s
    }

    func stop() { stream?.stopCapture(completionHandler: { _ in }); stream = nil }

    func stream(_ stream: SCStream, didStopWithError error: Error) {
        log("Luồng tiếng dừng: \(error.localizedDescription)")
        onStop()
    }

    func stream(_ stream: SCStream, didOutputSampleBuffer sample: CMSampleBuffer, of type: SCStreamOutputType) {
        guard type == .audio, sample.isValid else { return }
        try? sample.withAudioBufferList { list, _ in
            guard let first = list.first, let left = first.mData?.assumingMemoryBound(to: Float32.self) else { return }
            let step = Int(max(1, first.mNumberChannels)) // hai kênh có thể nằm riêng hoặc xen kẽ
            let count = Int(first.mDataByteSize) / 4 / step
            let right = list.count > 1 ? list[1].mData?.assumingMemoryBound(to: Float32.self) ?? left : left + (step > 1 ? 1 : 0)
            var out = [Int16](repeating: 0, count: count * 2)
            for i in 0..<count {
                out[2 * i] = Int16(max(-1, min(1, left[i * step])) * 32767)
                out[2 * i + 1] = Int16(max(-1, min(1, right[i * step])) * 32767)
            }
            onPiece(out.withUnsafeBytes { Data($0) })
        }
    }
}

// MARK: - Chuột và bàn phím

final class Controller {
    private let queue = DispatchQueue(label: "input")
    private let source = CGEventSource(stateID: .combinedSessionState)
    private var dragging = false
    private var last = CGPoint.zero

    private let codes: [String: CGKeyCode] = [
        "return": 36, "escape": 53, "tab": 48, "delete": 51, "space": 49, "left": 123, "right": 124, "down": 125, "up": 126,
        "pageup": 116, "pagedown": 121, "a": 0, "c": 8, "v": 9, "x": 7, "z": 6, "s": 1, "w": 13, "q": 12,
    ]
    private let flags: [String: CGEventFlags] = [
        "cmd": .maskCommand, "shift": .maskShift, "alt": .maskAlternate, "ctrl": .maskControl,
    ]

    func handle(_ m: [String: Any]) { queue.async { self.run(m) } }

    private func point(_ m: [String: Any]) -> CGPoint? {
        guard let d = (m["display"] as? NSNumber)?.uint32Value, let x = (m["x"] as? NSNumber)?.doubleValue,
              let y = (m["y"] as? NSNumber)?.doubleValue else { return nil }
        let b = CGDisplayBounds(d)
        guard b.width > 0 else { return nil }
        return CGPoint(x: b.minX + min(x * b.width, b.width - 1), y: b.minY + min(y * b.height, b.height - 1))
    }

    /// Bàn di: tính từ chỗ con trỏ đang đứng, không ra khỏi các màn hình.
    private func pointer(dx: Double = 0, dy: Double = 0) -> CGPoint {
        let now = CGEvent(source: nil)?.location ?? last
        let to = CGPoint(x: now.x + dx, y: now.y + dy)
        var ids = [CGDirectDisplayID](repeating: 0, count: 16), n: UInt32 = 0
        CGGetActiveDisplayList(16, &ids, &n)
        let screens = ids.prefix(Int(n)).map(CGDisplayBounds)
        if screens.contains(where: { $0.contains(to) }) { return to }
        guard let b = screens.first(where: { $0.contains(now) }) else { return now }
        return CGPoint(x: min(max(to.x, b.minX), b.maxX - 1), y: min(max(to.y, b.minY), b.maxY - 1))
    }

    private func wheel(_ m: [String: Any]) {
        let dx = (m["dx"] as? NSNumber)?.int32Value ?? 0, dy = (m["dy"] as? NSNumber)?.int32Value ?? 0
        CGEvent(scrollWheelEvent2Source: source, units: .pixel, wheelCount: 2, wheel1: dy, wheel2: dx, wheel3: 0)?
            .post(tap: .cghidEventTap)
    }

    private func mouse(_ type: CGEventType, _ p: CGPoint, _ button: CGMouseButton = .left, clicks: Int = 1) {
        guard let e = CGEvent(mouseEventSource: source, mouseType: type, mouseCursorPosition: p, mouseButton: button) else { return }
        e.setIntegerValueField(.mouseEventClickState, value: Int64(clicks))
        e.flags = []
        e.post(tap: .cghidEventTap)
        last = p
        usleep(12_000)
    }

    private func press(_ code: CGKeyCode, _ f: CGEventFlags = [], text: String? = nil) {
        for down in [true, false] {
            guard let e = CGEvent(keyboardEventSource: source, virtualKey: code, keyDown: down) else { return }
            e.flags = f
            if let text { let u = Array(text.utf16); e.keyboardSetUnicodeString(stringLength: u.count, unicodeString: u) }
            e.post(tap: .cghidEventTap)
            usleep(6_000)
        }
    }

    /// Chữ từ điện thoại đã có dấu sẵn. Nếu Mac đang bật Telex thì "test" sẽ thành "tét",
    /// nên tạm chuyển sang bàn phím thường rồi trả lại bộ gõ cũ.
    private func withPlainKeyboard(_ type: () -> Void) {
        let previous: TISInputSource? = DispatchQueue.main.sync {
            guard let now = TISCopyCurrentKeyboardInputSource()?.takeRetainedValue(),
                  let raw = TISGetInputSourceProperty(now, kTISPropertyInputSourceType),
                  let plain = TISCopyCurrentASCIICapableKeyboardLayoutInputSource()?.takeRetainedValue() else { return nil }
            let kind = Unmanaged<CFString>.fromOpaque(raw).takeUnretainedValue()
            if CFEqual(kind, kTISTypeKeyboardLayout) { return nil }
            return TISSelectInputSource(plain) == noErr ? now : nil
        }
        if previous != nil { usleep(120_000) }
        type()
        if let previous {
            usleep(150_000)
            DispatchQueue.main.sync { _ = TISSelectInputSource(previous) }
        }
    }

    private func release() {
        guard dragging else { return }
        dragging = false
        mouse(.leftMouseUp, last)
    }

    private func run(_ m: [String: Any]) {
        switch m["t"] as? String {
        case "tap":
            guard let p = point(m) else { return }
            release()
            let right = m["button"] as? String == "right"
            let n = (m["count"] as? NSNumber)?.intValue ?? 1
            mouse(.mouseMoved, p)
            mouse(right ? .rightMouseDown : .leftMouseDown, p, right ? .right : .left, clicks: n)
            mouse(right ? .rightMouseUp : .leftMouseUp, p, right ? .right : .left, clicks: n)
        case "down":
            guard let p = point(m) else { return }
            release()
            mouse(.mouseMoved, p)
            mouse(.leftMouseDown, p)
            dragging = true
        case "drag":
            guard dragging, let p = point(m) else { return }
            mouse(.leftMouseDragged, p)
        case "up":
            release()
        case "scroll":
            guard let p = point(m) else { return }
            if hypot(p.x - last.x, p.y - last.y) > 2 { mouse(.mouseMoved, p) }
            wheel(m)
        case "move":
            let p = pointer(dx: (m["dx"] as? NSNumber)?.doubleValue ?? 0, dy: (m["dy"] as? NSNumber)?.doubleValue ?? 0)
            mouse(dragging ? .leftMouseDragged : .mouseMoved, p)
        case "press":
            release()
            let right = m["button"] as? String == "right", p = pointer()
            let n = (m["count"] as? NSNumber)?.intValue ?? 1
            mouse(right ? .rightMouseDown : .leftMouseDown, p, right ? .right : .left, clicks: n)
            mouse(right ? .rightMouseUp : .leftMouseUp, p, right ? .right : .left, clicks: n)
        case "grab":
            release()
            mouse(.leftMouseDown, pointer())
            dragging = true
        case "wheel":
            wheel(m)
        case "text":
            withPlainKeyboard {
                for ch in (m["s"] as? String ?? "") {
                    if ch.isNewline { press(36) } else if ch == "\t" { press(48) } else { press(0, text: String(ch)) }
                }
            }
        case "key":
            guard let code = codes[m["key"] as? String ?? ""] else { return }
            let f = (m["mods"] as? [String] ?? []).compactMap { flags[$0] }
            press(code, f.reduce(into: CGEventFlags()) { $0.insert($1) })
        case "app":
            guard let pid = (m["pid"] as? NSNumber)?.int32Value,
                  let app = NSRunningApplication(processIdentifier: pid), let url = app.bundleURL else { return }
            let c = NSWorkspace.OpenConfiguration()
            c.activates = true
            NSWorkspace.shared.openApplication(at: url, configuration: c)
        case "lock":
            press(12, [.maskCommand, .maskControl])
        default: break
        }
    }
}

// MARK: - Máy đang làm gì

func currentStatus() -> [String: Any] {
    let ws = NSWorkspace.shared
    let front = ws.frontmostApplication
    let session = CGSessionCopyCurrentDictionary() as? [String: Any]
    let any = CGEventType(rawValue: ~0)!
    var frontInfo: [String: Any] = ["name": front?.localizedName ?? "", "pid": front?.processIdentifier ?? 0]
    if let pid = front?.processIdentifier,
       let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]],
       let title = list.first(where: {
           ($0[kCGWindowOwnerPID as String] as? Int32) == pid && ($0[kCGWindowLayer as String] as? Int) == 0
               && !(($0[kCGWindowName as String] as? String) ?? "").isEmpty
       })?[kCGWindowName as String] as? String {
        frontInfo["title"] = title
    }
    return [
        "t": "status",
        "front": frontInfo,
        "apps": ws.runningApplications.filter { $0.activationPolicy == .regular }
            .map { ["name": $0.localizedName ?? "", "pid": $0.processIdentifier, "active": $0.isActive, "hidden": $0.isHidden] as [String: Any] }
            .sorted { ($0["name"] as! String).localizedCaseInsensitiveCompare($1["name"] as! String) == .orderedAscending },
        "displays": NSScreen.screens.compactMap { s -> [String: Any]? in
            guard let id = s.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? NSNumber else { return nil }
            return ["id": id.uint32Value, "name": s.localizedName, "w": s.frame.width, "h": s.frame.height]
        },
        "idle": Int(CGEventSource.secondsSinceLastEventType(.hidSystemState, eventType: any)),
        "locked": (session?["CGSSessionScreenIsLocked"] as? Bool) ?? false,
        "pad": true,
        "sound": CGPreflightScreenCaptureAccess(),
        "perms": ["screen": CGPreflightScreenCaptureAccess(), "control": AXIsProcessTrusted()],
    ]
}

// MARK: - Ứng dụng trên thanh menu

final class AppDelegate: NSObject, NSApplicationDelegate {
    private let server = Server()
    private let controller = Controller()
    private var captures: [UInt32: Capture] = [:]
    private var sound: Sound?
    private var item: NSStatusItem!
    private var viewing = false
    private var url = ""
    private var caPath = ""
    private var awake: IOPMAssertionID = 0
    private var activity: IOPMAssertionID = 0

    func applicationDidFinishLaunching(_ n: Notification) {
        if let id = Bundle.main.bundleIdentifier,
           NSRunningApplication.runningApplications(withBundleIdentifier: id).contains(where: { $0 != .current }) { exit(0) }

        item = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
        server.onMessage = { [weak self] m in DispatchQueue.main.async { self?.receive(m) } }
        do { try server.start() } catch { log("Không mở được máy chủ: \(error.localizedDescription)"); exit(1) }

        // Giữ máy thức để điện thoại luôn nối được. Màn hình vẫn tắt bình thường.
        IOPMAssertionCreateWithName(kIOPMAssertPreventUserIdleSystemSleep as CFString, IOPMAssertionLevel(kIOPMAssertionLevelOn),
                                    "Chờ điện thoại kết nối" as CFString, &awake)
        if !quiet {
            _ = CGRequestScreenCaptureAccess()
            _ = AXIsProcessTrustedWithOptions([kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String: true] as CFDictionary)
        }
        // Chế độ .common để vẫn báo trạng thái khi hộp thoại mã ghép đang mở.
        RunLoop.main.add(Timer(timeInterval: 2, repeats: true) { [weak self] _ in self?.server.send(currentStatus()) }, forMode: .common)
        NSWorkspace.shared.notificationCenter.addObserver(forName: NSWorkspace.didActivateApplicationNotification, object: nil, queue: .main) {
            [weak self] _ in self?.server.send(currentStatus())
        }
        server.send(currentStatus())
        redraw()
    }

    func applicationWillTerminate(_ n: Notification) { server.stop() }

    private func receive(_ m: [String: Any]) {
        switch m["t"] as? String {
        case "ready":
            url = m["url"] as? String ?? ""
            caPath = m["ca"] as? String ?? ""
            redraw()
            if (m["devices"] as? Int) == 0 && !quiet { askForCode() }
        case "viewing":
            viewing = m["on"] as? Bool ?? false
            redraw()
        case "code": show(code: m["code"] as? String ?? "")
        case "revoked": message("Đã gỡ mọi điện thoại", "Muốn dùng lại thì ghép từng máy từ đầu.")
        case "watch": watch(Set((m["displays"] as? [NSNumber] ?? []).map(\.uint32Value)))
        case "sound": listen(m["on"] as? Bool ?? false)
        default: controller.handle(m)
        }
    }

    private func watch(_ wanted: Set<UInt32>) {
        for (id, c) in captures where !wanted.contains(id) { c.stop(); captures[id] = nil }
        guard !wanted.isEmpty else { return }
        IOPMAssertionDeclareUserActivity("Điện thoại đang xem" as CFString, kIOPMUserActiveLocal, &activity)
        guard CGPreflightScreenCaptureAccess() else { return }
        for id in wanted where captures[id] == nil {
            let c = Capture(display: id, onFrame: { [server] d, jpeg in
                var body = Data()
                withUnsafeBytes(of: d.bigEndian) { body.append(contentsOf: $0) }
                body.append(jpeg)
                server.send(type: 1, body)
            }, onStop: { [weak self] in DispatchQueue.main.async { self?.captures[id] = nil } })
            captures[id] = c
            Task { @MainActor in
                do {
                    try await c.start()
                    if self.captures[id] !== c { c.stop() } // đã thôi xem trong lúc đang mở
                } catch {
                    log("Không chụp được màn hình: \(error.localizedDescription)")
                    if self.captures[id] === c { self.captures[id] = nil }
                }
            }
        }
    }

    private func listen(_ on: Bool) {
        guard on else { sound?.stop(); sound = nil; return }
        guard sound == nil, CGPreflightScreenCaptureAccess() else { return }
        let s = Sound(onPiece: { [server] in server.send(type: 3, $0) },
                      onStop: { [weak self] in DispatchQueue.main.async { self?.sound = nil } })
        sound = s
        Task { @MainActor in
            do {
                try await s.start()
                if self.sound !== s { s.stop() } // đã thôi nghe trong lúc đang mở
            } catch {
                log("Không lấy được tiếng: \(error.localizedDescription)")
                if self.sound === s { self.sound = nil }
            }
        }
    }

    private func redraw() {
        let name = viewing ? "iphone.radiowaves.left.and.right" : "iphone"
        let icon = NSImage(systemSymbolName: name, accessibilityDescription: "Điều Khiển Mac")
        icon?.isTemplate = true
        item.button?.image = icon
        let menu = NSMenu()
        menu.addItem(withTitle: viewing ? "Điện thoại đang xem máy này" : "Đang chờ điện thoại", action: nil, keyEquivalent: "")
        menu.addItem(withTitle: url, action: nil, keyEquivalent: "")
        menu.addItem(.separator())
        add(menu, "Ghép điện thoại mới…", #selector(askForCode))
        add(menu, "Lấy chứng chỉ cho iPhone…", #selector(showCertificate))
        add(menu, "Gỡ mọi điện thoại…", #selector(revoke))
        menu.addItem(.separator())
        add(menu, "Khởi động lại", #selector(restart))
        add(menu, "Thoát", #selector(quit))
        item.menu = menu
    }

    private func add(_ menu: NSMenu, _ title: String, _ action: Selector) {
        menu.addItem(withTitle: title, action: action, keyEquivalent: "").target = self
    }

    @discardableResult
    private func message(_ title: String, _ text: String, buttons: [String] = ["Xong"]) -> NSApplication.ModalResponse {
        let a = NSAlert()
        a.messageText = title
        a.informativeText = text
        buttons.forEach { a.addButton(withTitle: $0) }
        NSApp.activate(ignoringOtherApps: true)
        return a.runModal()
    }

    @objc private func askForCode() { server.send(["t": "pair"]) }

    private func show(code: String) {
        message("Mã ghép: \(code.prefix(4)) \(code.suffix(4))",
                "Trên iPhone, mở \(url) rồi nhập mã này.\nMã dùng một lần và hết hạn sau 5 phút.")
    }

    @objc private func showCertificate() {
        let copy = FileManager.default.temporaryDirectory.appendingPathComponent("Dieu-Khien-Mac.crt")
        try? FileManager.default.removeItem(at: copy)
        do {
            try FileManager.default.copyItem(atPath: caPath, toPath: copy.path)
            NSWorkspace.shared.activateFileViewerSelecting([copy])
        } catch { message("Chưa lấy được chứng chỉ", error.localizedDescription) }
    }

    @objc private func revoke() {
        if message("Gỡ mọi điện thoại?", "Các điện thoại đã ghép sẽ không vào được nữa.", buttons: ["Gỡ", "Giữ lại"]) == .alertFirstButtonReturn {
            server.send(["t": "revoke"])
        }
    }

    @objc private func restart() { server.stop(); exit(1) }
    @objc private func quit() { NSApp.terminate(nil) }
}

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.setActivationPolicy(.accessory)
app.run()
