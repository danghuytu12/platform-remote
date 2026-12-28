#!/bin/bash
# Đưa thay đổi trong server/ và public/ vào ứng dụng đã cài mà không phải cấp lại quyền.
# Sửa mac/main.swift thì phải chạy install.sh, và macOS sẽ hỏi lại quyền.
set -euo pipefail
cd "$(dirname "$0")/.."
ID=local.dieukhienmac
APP="$HOME/Applications/Điều Khiển Mac.app"
[ -d "$APP" ] || { echo "Chưa cài. Chạy: npm run cai-dat"; exit 1; }
mkdir -p build "$APP/Contents/Resources/bin"
for t in keyboard tools; do
  [ "build/$t" -nt "mac/$t.swift" ] || swiftc -O "mac/$t.swift" -o "build/$t"
  cp "build/$t" "$APP/Contents/Resources/bin/$t"
done
rsync -a --delete server public "$APP/Contents/Resources/"
# Máy Ubuntu lấy bộ cài từ địa chỉ của máy Mac này.
bash scripts/ubuntu.sh >/dev/null
cp build/cai-ubuntu.sh "$APP/Contents/Resources/public/"
# Ứng dụng có thể đang chạy ngoài sự quản lý của launchd (sau khi macOS tự mở lại), nên tắt hẳn rồi mở.
launchctl bootout "gui/$UID/$ID" 2>/dev/null || true
pkill -x DieuKhienMac || true
for _ in $(seq 20); do launchctl print "gui/$UID/$ID" >/dev/null 2>&1 || pgrep -x DieuKhienMac >/dev/null || break; sleep 0.25; done
sleep 1
launchctl bootstrap "gui/$UID" "$HOME/Library/LaunchAgents/$ID.plist"
echo "Đã cập nhật."
