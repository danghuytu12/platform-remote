#!/bin/bash
# Cài vào ~/Applications và cho chạy cùng máy.
set -euo pipefail
cd "$(dirname "$0")/.."
bash scripts/build.sh
ID=local.dieukhienmac
DEST="$HOME/Applications/Điều Khiển Mac.app"
PLIST="$HOME/Library/LaunchAgents/$ID.plist"
LOG="$HOME/Library/Logs/DieuKhienMac.log"
mkdir -p "$HOME/Applications" "$HOME/Library/LaunchAgents" "$HOME/Library/Logs"
launchctl bootout "gui/$UID/$ID" 2>/dev/null || true
pkill -x DieuKhienMac || true
for _ in $(seq 20); do launchctl print "gui/$UID/$ID" >/dev/null 2>&1 || break; sleep 0.25; done
rm -rf "$DEST"
ditto "build/Điều Khiển Mac.app" "$DEST"
# Mỗi lần dựng lại, macOS coi đây là ứng dụng mới: xóa quyền cũ của riêng ứng dụng này để hỏi lại cho đúng.
tccutil reset ScreenCapture "$ID" >/dev/null 2>&1 || true
tccutil reset Accessibility "$ID" >/dev/null 2>&1 || true
cat > "$PLIST" <<P
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>Label</key><string>$ID</string>
<key>ProgramArguments</key><array><string>$DEST/Contents/MacOS/DieuKhienMac</string></array>
<key>RunAtLoad</key><true/>
<key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict>
<key>LimitLoadToSessionType</key><string>Aqua</string>
<key>ProcessType</key><string>Interactive</string>
<key>StandardErrorPath</key><string>$LOG</string>
</dict></plist>
P
launchctl bootstrap "gui/$UID" "$PLIST"
echo "Đã cài. Biểu tượng điện thoại nằm trên thanh menu. Nhật ký: $LOG"
