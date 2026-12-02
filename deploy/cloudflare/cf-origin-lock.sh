#!/usr/bin/env bash
# ==============================================================================
# TrustPay AI — Cloudflare Origin Lockdown Script (Ubuntu/Debian VPS)
# ==============================================================================
# Khóa cổng 80/443 trên cả UFW lẫn chuỗi DOCKER-USER (iptables & ip6tables) để
# CHỈ cho phép dải IPv4/IPv6 chính thức của Cloudflare Edge kết nối vào Origin.
# Luôn giữ nguyên SSH (22/tcp) trước khi áp dụng luật chặn.
#
# Cách dùng:
#   sudo bash deploy/cloudflare/cf-origin-lock.sh --dry-run   # Kiểm tra trước
#   sudo bash deploy/cloudflare/cf-origin-lock.sh             # Áp dụng thật
#   sudo bash deploy/cloudflare/cf-origin-lock.sh --rollback  # Gỡ luật khóa
# ==============================================================================

set -euo pipefail

DRY_RUN=0
ROLLBACK=0
SSH_PORT="${SSH_PORT:-22}"
CF_IPV4_URL="https://www.cloudflare.com/ips-v4"
CF_IPV6_URL="https://www.cloudflare.com/ips-v6"

for arg in "$@"; do
  case "$arg" in
    --dry-run) DRY_RUN=1 ;;
    --rollback) ROLLBACK=1 ;;
    *)
      echo "[ERROR] Tham số không hợp lệ: $arg" >&2
      echo "Sử dụng: sudo bash $0 [--dry-run | --rollback]" >&2
      exit 1
      ;;
  esac
done

run_cmd() {
  if [[ "$DRY_RUN" -eq 1 ]]; then
    echo "[DRY-RUN] $*"
  else
    "$@"
  fi
}

if [[ "$DRY_RUN" -eq 0 && "$(id -u)" -ne 0 ]]; then
  echo "[ERROR] Vui lòng chạy bằng quyền root (sudo)." >&2
  exit 1
fi

if [[ "$ROLLBACK" -eq 1 ]]; then
  echo "==> Đang khôi phục (rollback) luật DOCKER-USER và mở lại 80/443 trên UFW..."
  if command -v iptables >/dev/null 2>&1; then
    run_cmd iptables -F DOCKER-USER || true
    run_cmd iptables -A DOCKER-USER -j RETURN || true
  fi
  if command -v ip6tables >/dev/null 2>&1; then
    run_cmd ip6tables -F DOCKER-USER || true
    run_cmd ip6tables -A DOCKER-USER -j RETURN || true
  fi
  if command -v ufw >/dev/null 2>&1; then
    run_cmd ufw allow "${SSH_PORT}/tcp"
    run_cmd ufw allow 80/tcp
    run_cmd ufw allow 443/tcp
    run_cmd ufw reload
  fi
  echo "==> Đã hoàn tất rollback."
  exit 0
fi

echo "==> 1. Tải danh sách dải IP chính thức mới nhất từ Cloudflare..."
CF_IPV4="$(curl -fsSL --max-time 10 "$CF_IPV4_URL" | grep -E '^[0-9./]+$' || true)"
CF_IPV6="$(curl -fsSL --max-time 10 "$CF_IPV6_URL" | grep -E '^[0-9a-fA-F:/]+$' || true)"

if [[ -z "$CF_IPV4" ]]; then
  echo "[ERROR] Không tải được danh sách IPv4 từ $CF_IPV4_URL. Hủy để tránh tự khóa máy chủ." >&2
  exit 1
fi

IPV4_COUNT="$(echo "$CF_IPV4" | wc -l | tr -d ' ')"
IPV6_COUNT="$(echo "$CF_IPV6" | grep -c ':' || true)"
echo "    Đã nạp: ${IPV4_COUNT} dải IPv4 và ${IPV6_COUNT} dải IPv6 Cloudflare."

if [[ "$IPV4_COUNT" -lt 10 ]]; then
  echo "[ERROR] Danh sách IPv4 Cloudflare bất thường (< 10 dải). Hủy để đảm bảo an toàn." >&2
  exit 1
fi

echo "==> 2. Cấu hình UFW (giữ nguyên SSH ${SSH_PORT}/tcp, chỉ cho Cloudflare vào 80/443)..."
if command -v ufw >/dev/null 2>&1; then
  # Luôn cho phép SSH trước khi đóng bất kỳ cổng nào
  run_cmd ufw allow "${SSH_PORT}/tcp" comment "TrustPay-SSH-Admin"

  # Xóa các luật mở công khai 80/443 trước đó (nếu có)
  run_cmd ufw --force delete allow 80/tcp || true
  run_cmd ufw --force delete allow 443/tcp || true
  run_cmd ufw --force delete allow "80,443/tcp" || true

  while IFS= read -r cidr; do
    [[ -z "$cidr" ]] && continue
    run_cmd ufw allow proto tcp from "$cidr" to any port 80,443 comment "Cloudflare-IPv4"
  done <<< "$CF_IPV4"

  while IFS= read -r cidr; do
    [[ -z "$cidr" ]] && continue
    run_cmd ufw allow proto tcp from "$cidr" to any port 80,443 comment "Cloudflare-IPv6"
  done <<< "$CF_IPV6"

  run_cmd ufw default deny incoming
  run_cmd ufw default allow outgoing
  run_cmd ufw --force enable
  run_cmd ufw reload
else
  echo "[WARN] Không tìm thấy UFW — bỏ qua bước UFW."
fi

echo "==> 3. Khóa chuỗi DOCKER-USER (chặn Docker bypass UFW trên cổng 80/443)..."
if command -v iptables >/dev/null 2>&1 && iptables -L DOCKER-USER -n >/dev/null 2>&1; then
  run_cmd iptables -F DOCKER-USER
  # Cho phép kết nối đã thiết lập & mạng nội bộ Docker / Loopback
  run_cmd iptables -A DOCKER-USER -m conntrack --ctstate ESTABLISHED,RELATED -j RETURN
  run_cmd iptables -A DOCKER-USER -i lo -j RETURN
  run_cmd iptables -A DOCKER-USER -s 127.0.0.0/8 -j RETURN
  run_cmd iptables -A DOCKER-USER -s 10.0.0.0/8 -j RETURN
  run_cmd iptables -A DOCKER-USER -s 172.16.0.0/12 -j RETURN
  run_cmd iptables -A DOCKER-USER -s 192.168.0.0/16 -j RETURN

  while IFS= read -r cidr; do
    [[ -z "$cidr" ]] && continue
    run_cmd iptables -A DOCKER-USER -p tcp -m multiport --dports 80,443 -s "$cidr" -j RETURN
  done <<< "$CF_IPV4"

  # Chặn mọi kết nối trực tiếp từ IP lạ vào container qua cổng 80/443
  run_cmd iptables -A DOCKER-USER -p tcp -m multiport --dports 80,443 -j DROP
  run_cmd iptables -A DOCKER-USER -j RETURN
else
  echo "[INFO] Không phát hiện chuỗi DOCKER-USER (IPv4) — bỏ qua."
fi

if command -v ip6tables >/dev/null 2>&1 && ip6tables -L DOCKER-USER -n >/dev/null 2>&1 && [[ -n "$CF_IPV6" ]]; then
  run_cmd ip6tables -F DOCKER-USER
  run_cmd ip6tables -A DOCKER-USER -m conntrack --ctstate ESTABLISHED,RELATED -j RETURN
  run_cmd ip6tables -A DOCKER-USER -i lo -j RETURN
  run_cmd ip6tables -A DOCKER-USER -s ::1/128 -j RETURN
  run_cmd ip6tables -A DOCKER-USER -s fc00::/7 -j RETURN

  while IFS= read -r cidr; do
    [[ -z "$cidr" ]] && continue
    run_cmd ip6tables -A DOCKER-USER -p tcp -m multiport --dports 80,443 -s "$cidr" -j RETURN
  done <<< "$CF_IPV6"

  run_cmd ip6tables -A DOCKER-USER -p tcp -m multiport --dports 80,443 -j DROP
  run_cmd ip6tables -A DOCKER-USER -j RETURN
fi

echo ""
echo "=============================================================================="
echo "HOÀN TẤT KHÓA ORIGIN CLOUDFLARE CHO TRUSTPAY AI!"
echo "------------------------------------------------------------------------------"
echo "PHƯƠNG ÁN THAY THẾ (ẨN 100% IP GỐC, KHÔNG MỞ CỔNG 80/443): CLOUDFLARE TUNNEL"
echo "  1) Cài cloudflared trên Ubuntu/Debian:"
echo "     curl -fsSL https://pkg.cloudflare.com/cloudflare-main.gpg | sudo tee /usr/share/keyrings/cloudflare-main.gpg >/dev/null"
echo "     echo 'deb [signed-by=/usr/share/keyrings/cloudflare-main.gpg] https://pkg.cloudflare.com/cloudflared any main' | sudo tee /etc/apt/sources.list.d/cloudflared.list"
echo "     sudo apt-get update && sudo apt-get install -y cloudflared"
echo "  2) Cài dịch vụ Tunnel với Token tạo trên Cloudflare Zero Trust:"
echo "     sudo cloudflared service install <CLOUDFLARE_TUNNEL_TOKEN>"
echo "  3) Trỏ Public Hostname app.trustpay.vn -> http://127.0.0.1:3000"
echo "  4) Đóng hẳn 80/443 trên UFW: sudo ufw deny 80/tcp && sudo ufw deny 443/tcp"
echo "=============================================================================="
