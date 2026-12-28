#!/bin/bash
# Gói phần Windows thành build/cai-windows.zip. Chữ "Mac" trên giao diện được đổi thành "Windows".
set -euo pipefail
cd "$(dirname "$0")/.."
T=build/windows
Z=build/cai-windows.zip
D="$T/Dieu Khien Windows"
G="$D/goi"
rm -rf "$T" "$Z"; mkdir -p "$G"
cp -R server public "$G/"
cp windows/*.cs windows/app.manifest windows/password.mjs "$G/"
rm -f "$G"/public/cai-* "$G/server/cau-noi" # Windows dùng cau-noi.exe, dựng lúc cài
perl -CSD -Mutf8 -pi -e 's/\bMac\b/Windows/g; s/ở thanh menu/cạnh đồng hồ/g; s/thanh menu/khay cạnh đồng hồ/g' "$G"/server/{app,auth,certificate,commands,machine,push,tls,transfer,brain,chats}.mjs "$G"/public/{index.html,app.js,chat.js,sw.js,app.webmanifest}
# PowerShell 5 chỉ đọc đúng chữ có dấu khi file có dấu UTF-8 ở đầu; cmd cần xuống dòng kiểu Windows.
{ printf '\xef\xbb\xbf'; perl -pe 's/\r?\n/\r\n/' windows/cai-dat.ps1; } > "$D/cai-dat.ps1"
perl -pe 's/\r?\n/\r\n/' windows/cai-dat.cmd > "$D/cai-dat.cmd"
find "$T" -name .DS_Store -delete
(cd "$T" && COPYFILE_DISABLE=1 zip -qrX ../cai-windows.zip "Dieu Khien Windows")
echo "Đã tạo: $Z"
