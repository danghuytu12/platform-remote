#!/bin/bash
# Dựng ứng dụng cho điện thoại Android: build/dieu-khien-android.apk. Không cần Android Studio hay Android SDK.
# Lần đầu tải khoảng 400 MB công cụ vào build/cong-cu (đặt DKM_CONG_CU để dùng chỗ khác), không cài gì vào máy.
set -euo pipefail
cd "$(dirname "$0")/.."
[ "$(uname -sm)" = "Darwin arm64" ] || { echo "Cần máy Mac chip Apple để dựng."; exit 1; }
T="${DKM_CONG_CU:-$PWD/build/cong-cu}"
KHOA="${DKM_KHOA:-$HOME/Library/Application Support/DieuKhienMac/android}"
G=build/android
mkdir -p "$T"

lay() { # tên, mã SHA-256, địa chỉ. Tải dở hoặc sai mã thì không dùng.
  local f="$T/$1"
  if [ -f "$f" ] && echo "$2  $f" | shasum -a 256 -c --status; then return; fi
  echo "Đang tải $1"
  curl -fsSL --retry 3 -o "$f.dang-tai" "$3"
  echo "$2  $f.dang-tai" | shasum -a 256 -c --status || { rm -f "$f.dang-tai"; echo "Tệp $1 tải về không đúng bản đã chọn, nên dừng lại."; exit 1; }
  mv "$f.dang-tai" "$f"
}
GOOGLE=https://dl.google.com/dl/android/maven2/com/android/tools
lay jdk.tgz 48067f2b7c958ed104a9d8a5749be7d25220b0a356b4d2d1bcfaab3e16ad0b14 "https://github.com/adoptium/temurin21-binaries/releases/download/jdk-21.0.13.1%2B2/OpenJDK21U-jdk_aarch64_mac_hotspot_21.0.13.1_2.tar.gz"
lay android.jar 34ffc4b2ab328bb255d5e4752a20d50f815a739dbe4340b6819057b2f56cc132 "https://repo1.maven.org/maven2/org/robolectric/android-all/15-robolectric-14663667-2/android-all-15-robolectric-14663667-2.jar"
lay r8.jar 1b6a1ae2e088c7821256c71e1e5df7b0d0b1e4ed397bede779bfe116754895ac "$GOOGLE/r8/9.6.3/r8-9.6.3.jar"
lay aapt2.jar a43df4c45549e8a877a8d61b130ee255669eec8a36064f2fc8cd58206457f2a3 "$GOOGLE/build/aapt2/9.5.3-16666295/aapt2-9.5.3-16666295-osx.jar"
lay apksig.jar 7ae2e5980c77d853e3513074ee7c822bbdcdcde1668889d17faa7fe8bc8aa821 "$GOOGLE/build/apksig/9.5.3/apksig-9.5.3.jar"
MAVEN=https://repo1.maven.org/maven2
lay soat.jar bd19663ec67458643b4a739f346ae1847945c5bc10bacb31d5c50820472e831d "$MAVEN/org/codehaus/mojo/animal-sniffer/1.30.0/animal-sniffer-1.30.0.jar"
lay asm.jar 8cadd43ac5eb6d09de05faecca38b917a040bb9139c7edeb4cc81c740b713281 "$MAVEN/org/ow2/asm/asm/9.7.1/asm-9.7.1.jar"
lay android-30.signature 9439ccf0ba6c7b0a932c61482054681f1c5fd17f8f638004e110b48b1bbd9284 "$MAVEN/com/toasttab/android/gummy-bears-api-30/0.17.0/gummy-bears-api-30-0.17.0.signature"
[ -x "$T/jdk/Contents/Home/bin/javac" ] || { rm -rf "$T/jdk"; mkdir "$T/jdk"; tar xzf "$T/jdk.tgz" -C "$T/jdk" --strip-components=1; }
[ -x "$T/aapt2" ] || { unzip -oq "$T/aapt2.jar" aapt2 -d "$T"; chmod +x "$T/aapt2"; }
J="$T/jdk/Contents/Home/bin"

# Giao diện: chung với các máy khác, chỉ đổi lời cho đúng máy.
rm -rf "$G"; mkdir -p "$G/lop" "$G/dex" "$G/java"
cp -R public "$G/trang"
rm -f "$G/trang/cai-ubuntu.sh"
find "$G/trang" -name .DS_Store -delete
perl -CSD -Mutf8 -pi -e '
  s/Trên máy Mac, bấm biểu tượng điện thoại ở thanh menu, chọn Ghép điện thoại mới/Trên điện thoại Android, mở ứng dụng Điều Khiển Android, bấm Lấy mã 8 số/g;
  s/Lấy mã mới trên máy Mac/Lấy mã mới trong ứng dụng Điều Khiển Android/g;
  s/Trên máy, mở Cài đặt hệ thống, Quyền riêng tư & Bảo mật, Ghi màn hình, rồi bật Điều Khiển Mac/Trên máy đó, mở ứng dụng Điều Khiển Android rồi bấm Bắt đầu chia sẻ/g;
  s/Trên máy, mở Cài đặt hệ thống, Quyền riêng tư & Bảo mật, Trợ năng, rồi bật Điều Khiển Mac/Trên máy đó, mở ứng dụng Điều Khiển Android và làm bước 2/g;
  s/\bMac\b/Android/g' "$G"/trang/{index.html,app.js,chat.js,sw.js,app.webmanifest}
if grep -rnE 'thanh menu|Cài đặt hệ thống' "$G/trang" --include='*.js' --include='*.html'; then echo "Nhắc: các dòng trên còn lời dành cho máy Mac, xem lại phần đổi chữ trong scripts/android.sh."; fi

"$T/aapt2" compile --dir android/res -o "$G/res.zip"
"$T/aapt2" link -o "$G/tho.apk" -I "$T/android.jar" --manifest android/AndroidManifest.xml -A "$G/trang" --java "$G/java" \
  --min-sdk-version 30 --target-sdk-version 34 --version-code "$(date +%s | awk '{print int($1/60)}')" --version-name "$(date +%Y.%m.%d)" "$G/res.zip"
"$J/javac" -encoding UTF-8 --release 17 -nowarn -d "$G/lop" -cp "$T/android.jar" $(find android/core android/app "$G/java" -name '*.java')
"$J/jar" cf "$G/lop.jar" -C "$G/lop" .
"$J/java" -cp "$T/soat.jar:$T/asm.jar" android/dung/Soat.java "$T/android-30.signature" "$G/lop.jar"
"$J/java" -cp "$T/r8.jar" com.android.tools.r8.D8 --release --min-api 30 --lib "$T/android.jar" --lib "$T/jdk/Contents/Home" --output "$G/dex" "$G/lop.jar"
(cd "$G/dex" && zip -q ../tho.apk classes.dex)

# Khóa ký riêng của máy này. Mất khóa thì bản mới không cài đè lên bản cũ được, phải gỡ ra cài lại.
if [ ! -f "$KHOA/khoa.p12" ]; then
  mkdir -p "$KHOA"; chmod 700 "$KHOA"
  (umask 077; openssl rand -hex 24 > "$KHOA/mat-khau")
  DKM_KY="$(cat "$KHOA/mat-khau")" "$J/keytool" -genkeypair -keystore "$KHOA/khoa.p12" -storetype PKCS12 -alias dieukhien -keyalg RSA -keysize 3072 -validity 10950 \
    -dname "CN=Dieu Khien Android" -storepass:env DKM_KY 2>/dev/null
  chmod 600 "$KHOA/khoa.p12"
fi
DKM_KY="$(cat "$KHOA/mat-khau")" "$J/java" -cp "$T/apksig.jar" android/dung/Ky.java "$G/tho.apk" build/dieu-khien-android.apk "$KHOA/khoa.p12"
rm -rf "$G"
echo "Đã tạo: build/dieu-khien-android.apk"
