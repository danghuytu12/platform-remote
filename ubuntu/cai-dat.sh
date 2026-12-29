#!/bin/bash
# Cài phần điều khiển từ iPhone vào Ubuntu. Chạy lại để cập nhật, giữ nguyên mật khẩu và iPhone đã ghép.
set -euo pipefail
NODE_VERSION=v22.24.0
NODE_X64=d97f6cf3dcda8aac8401ffc168b0e6b6debb387a10816752e40e4bc88de33fa2
NODE_ARM=2c80687029b236cb3db838be270e061391b6cee0bf32ac9aa303a3f15c405152
UUID=dieu-khien@local
BASE="$HOME/.local/share/dieu-khien"
EXT="$HOME/.local/share/gnome-shell/extensions/$UUID"
UNIT="$HOME/.config/systemd/user/dieu-khien.service"
BIN="$HOME/.local/bin/dieu-khien"

say() { printf '\n\033[1m%s\033[0m\n' "$*"; }
stop() { printf '\n%s\n' "$*" >&2; exit 1; }
yes() { local a; read -r -p "$1 [C/k] " a </dev/tty || return 1; [[ ! "$a" =~ ^[kKnN] ]]; }
# Danh sách tiện ích đang bật của GNOME, thêm hoặc bớt đúng một mục.
extension() {
  /usr/bin/python3 - "$1" "$UUID" <<'P'
import sys
from gi.repository import Gio
s = Gio.Settings.new('org.gnome.shell')
on = [u for u in s.get_strv('enabled-extensions') if u != sys.argv[2]]
s.set_strv('enabled-extensions', on + [sys.argv[2]] if sys.argv[1] == 'on' else on)
if sys.argv[1] == 'on':
    s.set_strv('disabled-extensions', [u for u in s.get_strv('disabled-extensions') if u != sys.argv[2]])
    s.set_boolean('disable-user-extensions', False)
Gio.Settings.sync()
P
}

[ "$(id -u)" != 0 ] || stop "Đừng chạy bằng sudo. Chạy bằng tài khoản bạn dùng hằng ngày, lúc cần quyền máy sẽ tự hỏi."

if [ "${1:-}" = bat-lai ]; then
  extension on
  systemctl --user restart dieu-khien.service
  echo "Đã bật lại. Nếu iPhone vẫn chưa thấy hình, đăng xuất rồi đăng nhập lại."
  exit 0
fi

if [ "${1:-}" = go-bo ]; then
  systemctl --user disable --now dieu-khien.service 2>/dev/null || true
  extension off || true
  rm -rf "$EXT" "$BASE"; rm -f "$UNIT" "$BIN"
  systemctl --user daemon-reload
  echo "Đã gỡ. Tailscale và Claude vẫn còn, vì có thể bạn dùng cho việc khác."
  echo "Nếu VS Code đang dùng chung chat với iPhone, mở Settings của VS Code, tìm claude process wrapper và xóa dòng trong đó, nếu không Claude ở VS Code sẽ không mở được."
  exit 0
fi

command -v gnome-shell >/dev/null || stop "Máy này không dùng màn hình GNOME của Ubuntu nên chưa cài được."
GNOME=$(gnome-shell --version | grep -oE '[0-9]+' | head -1)
case "$GNOME" in
  42) TIENICH=tien-ich-42 ;; # Ubuntu 22.04
  *) TIENICH=tien-ich
     [ "$GNOME" -ge 46 ] || stop "Máy đang dùng GNOME $GNOME. Cần Ubuntu 22.04, hoặc từ 24.04 trở lên. Nhắn lại số này để được hỗ trợ." ;;
esac
case "$(uname -m)" in
  x86_64) ARCH=x64 SUM=$NODE_X64 ;;
  aarch64) ARCH=arm64 SUM=$NODE_ARM ;;
  *) stop "Loại chip $(uname -m) chưa được hỗ trợ." ;;
esac

say "1. Phần mềm cần có"
MISSING=()
for p in python3-gi gir1.2-gstreamer-1.0 gir1.2-gst-plugins-base-1.0 gstreamer1.0-pipewire gstreamer1.0-plugins-base gstreamer1.0-plugins-good libseccomp2 openssl zenity pulseaudio-utils libnotify-bin xz-utils curl; do
  dpkg-query -W -f='${Status}' "$p" 2>/dev/null | grep -q 'ok installed' || MISSING+=("$p")
done
if [ ${#MISSING[@]} -gt 0 ]; then
  echo "Cần cài thêm từ kho của Ubuntu: ${MISSING[*]}. Nhập mật khẩu máy nếu được hỏi."
  sudo apt-get update -qq
  sudo env DEBIAN_FRONTEND=noninteractive NEEDRESTART_SUSPEND=1 apt-get install -y -qq "${MISSING[@]}" >/dev/null
fi
echo "Đủ."

say "2. Chép chương trình"
TMP=$(mktemp -d); trap 'rm -rf "$TMP"' EXIT
mkdir -p "$BASE" "$(dirname "$UNIT")" "$(dirname "$BIN")" "$(dirname "$EXT")"
if [ "$("$BASE/node/bin/node" --version 2>/dev/null)" != "$NODE_VERSION" ]; then
  F="node-$NODE_VERSION-linux-$ARCH"
  curl -fL --progress-bar -o "$TMP/node.tar.xz" "https://nodejs.org/dist/$NODE_VERSION/$F.tar.xz"
  echo "$SUM  $TMP/node.tar.xz" | sha256sum -c --quiet - || stop "File tải về không khớp mã kiểm tra. Chạy lại nhé."
  tar xJf "$TMP/node.tar.xz" -C "$TMP" "$F/bin/node" "$F/LICENSE"
  rm -rf "$BASE/node"; mv "$TMP/$F" "$BASE/node"
fi
mkdir "$TMP/goi"
sed '1,/^__GOI__$/d' "${BASH_SOURCE[0]}" | base64 -d | tar xzf - -C "$TMP/goi"
systemctl --user stop dieu-khien.service 2>/dev/null || true
rm -rf "$BASE/app" "$EXT"
mv "$TMP/goi/$TIENICH" "$EXT"
rm -rf "$TMP/goi/tien-ich" "$TMP/goi/tien-ich-42"
mv "$TMP/goi" "$BASE/app"
chmod +x "$BASE/app/"*.py
cp "${BASH_SOURCE[0]}" "$BASE/cai-dat.sh"
cat > "$UNIT" <<U
[Unit]
Description=Điều khiển Ubuntu từ iPhone
PartOf=graphical-session.target
After=graphical-session.target

[Service]
ExecStart=/usr/bin/python3 "$BASE/app/agent.py"
Restart=always
RestartSec=2
# Khởi động lại dịch vụ thì không tắt theo ứng dụng đã mở giúp bạn.
KillMode=process

[Install]
WantedBy=graphical-session.target
U
cat > "$BIN" <<U
#!/bin/bash
case "\${1:-}" in
  mat-khau) exec "$BASE/node/bin/node" "$BASE/app/password.mjs" "\${2:-}" ;;
  nhat-ky) exec journalctl --user -u dieu-khien -n "\${2:-50}" --no-pager ;;
  khoi-dong-lai) exec systemctl --user restart dieu-khien ;;
  bat-lai|go-bo) exec bash "$BASE/cai-dat.sh" "\$1" ;;
  *) echo "Dùng: dieu-khien mat-khau | khoi-dong-lai | bat-lai | nhat-ky | go-bo" ;;
esac
U
chmod +x "$BIN"
extension on
systemctl --user daemon-reload
systemctl --user enable -q dieu-khien.service
systemctl --user is-active -q graphical-session.target && systemctl --user restart dieu-khien.service
echo "Xong."

say "3. Mật khẩu để vào từ iPhone"
if [ -f "$BASE/data/password.json" ]; then echo "Đang dùng mật khẩu đã đặt. Đổi bằng: dieu-khien mat-khau"
else "$BASE/node/bin/node" "$BASE/app/password.mjs" </dev/tty || echo "Chưa đặt. Đặt sau bằng: dieu-khien mat-khau"; fi

say "4. Tailscale, để iPhone nối được từ mọi nơi"
if ! command -v tailscale >/dev/null && yes "Máy chưa có Tailscale. Cài từ tailscale.com?"; then
  curl -fsSL https://tailscale.com/install.sh -o "$TMP/tailscale.sh" && sh "$TMP/tailscale.sh"
fi
if command -v tailscale >/dev/null && ! tailscale ip -4 >/dev/null 2>&1; then
  echo "Mở đường dẫn hiện ra dưới đây và đăng nhập cùng tài khoản với iPhone."
  sudo tailscale up || true
fi
IP=$(tailscale ip -4 2>/dev/null | head -1 || true)
if [ -n "$IP" ] && command -v ufw >/dev/null && sudo ufw status 2>/dev/null | grep -q '^Status: active'; then
  sudo ufw allow in on tailscale0 to any port 8442,8443 proto tcp >/dev/null && echo "Đã mở tường lửa cho riêng đường Tailscale."
fi

say "5. Claude, để ra lệnh bằng lời"
if [ ! -x "$HOME/.local/bin/claude" ] && ! command -v claude >/dev/null && yes "Máy chưa có Claude Code. Cài từ claude.ai? Bỏ qua thì vẫn xem và điều khiển được."; then
  curl -fsSL https://claude.ai/install.sh -o "$TMP/claude.sh" && bash "$TMP/claude.sh" || true
fi
if [ -x "$HOME/.local/bin/claude" ] || command -v claude >/dev/null; then echo "Nếu chưa đăng nhập, mở Terminal, gõ claude rồi làm theo hướng dẫn một lần."; fi

say "Đã cài xong. Còn 2 việc:"
echo "- Đăng xuất Ubuntu rồi đăng nhập lại một lần, để bật phần xem màn hình."
if [ -n "$IP" ]; then echo "- Trên iPhone, mở Safari, vào  http://$IP:8442  và làm theo trang đó."
else echo "- Bật Tailscale (sudo tailscale up), rồi trên iPhone mở  http://<địa chỉ Tailscale>:8442"; fi
exit 0
__GOI__
