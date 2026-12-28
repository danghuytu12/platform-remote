// Đổi bộ gõ của Mac trong lúc điện thoại gõ chữ. Là chương trình riêng, không cần quyền nào,
// nên sửa file này không làm mất quyền của ứng dụng chính.
//   keyboard plain         chuyển sang bàn phím thường, in ra bộ gõ cũ (không in gì nếu đang là bàn phím thường)
//   keyboard restore <id>  trả lại bộ gõ cũ, trừ khi người dùng đã tự đổi sang bộ gõ khác
import Carbon.HIToolbox
import Foundation

func text(_ s: TISInputSource, _ key: CFString) -> String? {
    TISGetInputSourceProperty(s, key).map { Unmanaged<CFString>.fromOpaque($0).takeUnretainedValue() as String }
}
guard let now = TISCopyCurrentKeyboardInputSource()?.takeRetainedValue() else { exit(1) }
let isPlain = text(now, kTISPropertyInputSourceType) == (kTISTypeKeyboardLayout as String)
let args = CommandLine.arguments
switch args.dropFirst().first {
case "plain":
    if isPlain { exit(0) }
    guard let id = text(now, kTISPropertyInputSourceID),
          let plain = TISCopyCurrentASCIICapableKeyboardLayoutInputSource()?.takeRetainedValue(),
          TISSelectInputSource(plain) == noErr else { exit(1) }
    print(id)
case "restore" where args.count == 3:
    if !isPlain { exit(0) }
    let filter = [kTISPropertyInputSourceID as String: args[2]] as CFDictionary
    guard let old = (TISCreateInputSourceList(filter, false)?.takeRetainedValue() as? [TISInputSource])?.first,
          TISSelectInputSource(old) == noErr else { exit(1) }
case "current": print(text(now, kTISPropertyInputSourceID) ?? "")
default: exit(2)
}
