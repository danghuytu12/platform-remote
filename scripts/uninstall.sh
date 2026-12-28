#!/bin/bash
# Gỡ hoàn toàn: dừng chạy, xóa ứng dụng, xóa danh sách điện thoại và chứng chỉ.
set -euo pipefail
ID=local.dieukhienmac
launchctl bootout "gui/$UID/$ID" 2>/dev/null || true
pkill -x DieuKhienMac || true
rm -f "$HOME/Library/LaunchAgents/$ID.plist" "$HOME/Library/Logs/DieuKhienMac.log"
rm -rf "$HOME/Applications/Điều Khiển Mac.app"
DATA="$HOME/Library/Application Support/DieuKhienMac"
if [ -d "$DATA" ]; then
  # Chừa lại khóa ký ứng dụng Android: mất nó thì bản Android mới không cài đè lên bản cũ được.
  find "$DATA" -mindepth 1 -maxdepth 1 ! -name android -exec rm -rf {} +
  rmdir "$DATA" 2>/dev/null || echo "Còn giữ lại khóa ký ứng dụng Android ở: $DATA/android"
fi
echo "Đã gỡ. Trên iPhone, xóa chứng chỉ trong Cài đặt > Cài đặt chung > VPN & Quản lý thiết bị."
echo "Nếu VS Code đang dùng chung chat với iPhone, mở Settings của VS Code, tìm claude process wrapper và xóa dòng trong đó, nếu không Claude ở VS Code sẽ không mở được."
