#!/usr/bin/env bash
# Dựng GitHub Actions self-hosted runner trên VPS Ubuntu/Debian (có sẵn Docker). Chạy 1 lần, bằng sudo:
#   sudo REPO=hongquangminh/odoo-automation-testing TOKEN=<token đăng ký> bash setup-self-hosted-runner.sh
# TOKEN: repo → Settings → Actions → Runners → New self-hosted runner (chuỗi sau --token, hết hạn sau 1 giờ).
# Chạy lại an toàn (cùng RUNNER_NAME thì cấu hình lại). Không đụng dịch vụ đang chạy; chi tiết: docs/admin/SELF-HOSTED-RUNNER.md
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "Chạy bằng sudo"; exit 1; }
: "${REPO:?Thiếu REPO=chủ/tên-repo}" "${TOKEN:?Thiếu TOKEN}"
RUSER=${RUNNER_USER:-gha-runner} NAME=${RUNNER_NAME:-qc-vps}
command -v docker >/dev/null || { echo "VPS chưa có Docker"; exit 1; }
case "$(uname -m)" in x86_64) A=x64 ;; aarch64) A=arm64 ;; *) echo "Kiến trúc $(uname -m) chưa hỗ trợ"; exit 1 ;; esac

echo "== VPS hiện có"; df -h / | tail -1; free -m | sed -n 2p; nproc
[ "$(df --output=avail -BG / | tail -1 | tr -dc 0-9)" -ge 15 ] || echo "CẢNH BÁO: ổ đĩa còn dưới 15GB, Odoo + Playwright cần chỗ"

echo "== Gói hệ thống"
apt-get update -qq
apt-get install -y -qq curl git ca-certificates python3-venv unzip tar xz-utils >/dev/null
# Thư viện cho Chromium của Playwright (runner không có sudo nên cài ở đây, workflow chỉ tải trình duyệt). Node tạm, không cài lên máy.
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
curl -fsSL "https://nodejs.org/dist/v22.12.0/node-v22.12.0-linux-$A.tar.xz" | tar -xJ -C "$T"
PATH="$T/node-v22.12.0-linux-$A/bin:$PATH" npx -y playwright install-deps chromium >/dev/null

echo "== User $RUSER (không sudo, có quyền docker)"
id "$RUSER" >/dev/null 2>&1 || adduser --disabled-password --gecos "" "$RUSER" >/dev/null
usermod -aG docker "$RUSER"
HOME_DIR=$(getent passwd "$RUSER" | cut -d: -f6); D=$HOME_DIR/actions-runner

echo "== Runner"
V=$(curl -fsSL https://api.github.com/repos/actions/runner/releases/latest | sed -n 's/.*"tag_name": *"v\([^"]*\)".*/\1/p')
[ -n "$V" ] || { echo "Không đọc được phiên bản runner mới nhất"; exit 1; }
if [ -x "$D/svc.sh" ]; then # chạy lại: gỡ cấu hình cũ trước
  (cd "$D" && { ./svc.sh stop || true; ./svc.sh uninstall || true; sudo -u "$RUSER" ./config.sh remove --token "$TOKEN" || true; })
fi
install -d -o "$RUSER" -g "$RUSER" "$D"
curl -fsSL "https://github.com/actions/runner/releases/download/v$V/actions-runner-linux-$A-$V.tar.gz" | sudo -u "$RUSER" tar -xz -C "$D"
cd "$D"
sudo -u "$RUSER" ./config.sh --unattended --replace --url "https://github.com/$REPO" --token "$TOKEN" --name "$NAME" --labels qc-ci --work _work
./svc.sh install "$RUSER"
# Nhường CPU cho dịch vụ khác trên VPS (qc-web, Odoo): CI chậm hơn một chút còn hơn làm chúng giật
S=$(cat .service); install -d "/etc/systemd/system/$S.d"
printf '[Service]\nNice=10\nCPUWeight=50\nIOWeight=50\n' > "/etc/systemd/system/$S.d/limits.conf"
systemctl daemon-reload; ./svc.sh start; sleep 3; ./svc.sh status | head -5
sudo -u "$RUSER" docker ps >/dev/null && echo "Docker: $RUSER dùng được" || echo "CẢNH BÁO: $RUSER chưa dùng được docker"
echo "XONG. Repo → Settings → Actions → Runners phải thấy $NAME (Idle)."
