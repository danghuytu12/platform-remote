#!/bin/bash
# Tạo ứng dụng "Điều Khiển Mac.app" trong thư mục build.
set -euo pipefail
cd "$(dirname "$0")/.."
NODE="$(node -p 'process.execPath')"
APP="build/Điều Khiển Mac.app"
rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
swiftc -O -swift-version 5 -target arm64-apple-macos14.0 mac/main.swift -o "$APP/Contents/MacOS/DieuKhienMac"
cp -R server public "$APP/Contents/Resources/"
mkdir -p "$APP/Contents/Resources/bin"
for t in keyboard tools; do swiftc -O "mac/$t.swift" -o "$APP/Contents/Resources/bin/$t"; done
cat > "$APP/Contents/Info.plist" <<P
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>local.dieukhienmac</string>
<key>CFBundleName</key><string>Điều Khiển Mac</string>
<key>CFBundleExecutable</key><string>DieuKhienMac</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleShortVersionString</key><string>1.0</string>
<key>LSMinimumSystemVersion</key><string>14.0</string>
<key>LSUIElement</key><true/>
<key>DKMNodePath</key><string>$NODE</string>
</dict></plist>
P
codesign --force --sign - "$APP" 2>/dev/null
echo "Đã tạo: $APP"
