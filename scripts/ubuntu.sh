#!/bin/bash
# Gói phần Ubuntu thành một file cài duy nhất: build/cai-ubuntu.sh. Chữ "Mac" trên giao diện được đổi thành "Ubuntu".
set -euo pipefail
cd "$(dirname "$0")/.."
G=build/ubuntu
rm -rf "$G"; mkdir -p "$G"
cp -R server public ubuntu/tien-ich "$G/"
cp ubuntu/*.py ubuntu/password.mjs "$G/"
rm -f "$G/public/cai-ubuntu.sh"
node scripts/tien-ich-cu.mjs ubuntu/tien-ich "$G/tien-ich-42"
perl -CSD -Mutf8 -pi -e 's/\bMac\b/Ubuntu/g; s/thanh menu/thanh trên cùng/g' "$G"/server/{app,auth,certificate,commands,machine,push,tls,transfer,brain,chats}.mjs "$G"/public/{index.html,app.js,chat.js,sw.js,app.webmanifest}
# tar của Mac và của Linux đặt tên khác nhau cho cùng một việc: không ghi tên người dùng của máy đóng gói.
if tar --version | grep -q GNU; then OWNER=(--owner=0 --group=0); else OWNER=(--uid 0 --gid 0); fi
COPYFILE_DISABLE=1 tar --no-xattrs "${OWNER[@]}" -czf build/goi.tgz -C "$G" .
{ cat ubuntu/cai-dat.sh; base64 -i build/goi.tgz; } > build/cai-ubuntu.sh
rm build/goi.tgz
echo "Đã tạo: build/cai-ubuntu.sh"
