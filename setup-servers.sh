#!/usr/bin/env bash
# ==============================================================================
# TRUSTPAY.VN — Enterprise Linux Server Provisioning Script (Ubuntu 24.04 LTS)
# ==============================================================================
# Cài đặt & cấu hình tự động 5 máy chủ doanh nghiệp chuẩn Zero-Trust & HA:
#   - dhcp   (192.168.99.10, VLAN 99): isc-dhcp-server (2 pool VLAN 10 & 20)
#   - dns    (192.168.99.20, VLAN 99): bind9 (Zone trustpay.vn + A + MX)
#   - syslog (192.168.99.50, VLAN 99): rsyslog (nhận log UDP 514 từ Cisco & Server)
#   - web    (192.168.50.30, VLAN 50): nginx + SSL tự ký HTTPS (Cổng SOC nội bộ)
#   - mail   (192.168.50.40, VLAN 50): postfix + dovecot (SMTP/POP3/IMAP)
#
# Cách chạy trên từng VM Ubuntu 24.04 LTS:
#   sudo bash setup-servers.sh --role dhcp   --iface ens18
#   sudo bash setup-servers.sh --role dns    --iface ens18
#   sudo bash setup-servers.sh --role syslog --iface ens18
#   sudo bash setup-servers.sh --role web    --iface ens18
#   sudo bash setup-servers.sh --role mail   --iface ens18
# ==============================================================================

set -euo pipefail

ROLE=""
IFACE="ens18"
DOMAIN="trustpay.vn"

usage() {
  echo "Sử dụng: sudo bash $0 --role <dhcp|dns|web|mail|syslog> [--iface <tên_card_mạng>]"
  exit 1
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --role)  ROLE="${2:-}"; shift 2 ;;
    --iface) IFACE="${2:-ens18}"; shift 2 ;;
    -h|--help) usage ;;
    *) echo "Tham số không hợp lệ: $1"; usage ;;
  esac
done

[[ -z "$ROLE" ]] && usage
if [[ "${EUID}" -ne 0 ]]; then
  echo "[LỖI] Vui lòng chạy script với quyền root (sudo)."
  exit 1
fi

apply_static_ip() {
  local ip_cidr="$1"
  local gw="$2"
  echo "[+] Cấu hình IP tĩnh ${ip_cidr} (GW ${gw}) trên giao diện ${IFACE}..."
  cat > /etc/netplan/01-trustpay-static.yaml <<EOF
network:
  version: 2
  ethernets:
    ${IFACE}:
      dhcp4: false
      addresses: [${ip_cidr}]
      routes:
        - to: default
          via: ${gw}
      nameservers:
        addresses: [192.168.99.20, 8.8.8.8]
        search: [${DOMAIN}]
EOF
  chmod 600 /etc/netplan/01-trustpay-static.yaml
  netplan apply
}

setup_dhcp() {
  hostnamectl set-hostname "dhcp.${DOMAIN}"
  apply_static_ip "192.168.99.10/24" "192.168.99.1"

  echo "[+] Cài đặt isc-dhcp-server..."
  apt-get update -y
  DEBIAN_FRONTEND=noninteractive apt-get install -y isc-dhcp-server

  sed -i "s|^INTERFACESv4=.*|INTERFACESv4=\"${IFACE}\"|" /etc/default/isc-dhcp-server
  grep -q '^INTERFACESv4=' /etc/default/isc-dhcp-server || echo "INTERFACESv4=\"${IFACE}\"" >> /etc/default/isc-dhcp-server

  cat > /etc/dhcp/dhcpd.conf <<EOF
authoritative;
default-lease-time 28800;
max-lease-time 86400;
option domain-name "${DOMAIN}";
option domain-name-servers 192.168.99.20;

# Khai báo subnet cục bộ VLAN 99 (không cấp phát tự động trong vùng Core Server)
subnet 192.168.99.0 netmask 255.255.255.0 {
}

# Pool 1: VLAN 10 - KINH_DOANH (Loại trừ .10.1 - .10.20)
subnet 192.168.10.0 netmask 255.255.255.0 {
  range 192.168.10.21 192.168.10.254;
  option routers 192.168.10.1;
  option subnet-mask 255.255.255.0;
  option broadcast-address 192.168.10.255;
}

# Pool 2: VLAN 20 - KY_THUAT (Loại trừ .20.1 - .20.20)
subnet 192.168.20.0 netmask 255.255.255.0 {
  range 192.168.20.21 192.168.20.254;
  option routers 192.168.20.1;
  option subnet-mask 255.255.255.0;
  option broadcast-address 192.168.20.255;
}
EOF

  dhcpd -t -cf /etc/dhcp/dhcpd.conf
  systemctl enable --now isc-dhcp-server
  systemctl restart isc-dhcp-server
  echo "[OK] DHCP Server (192.168.99.10) sẵn sàng phục vụ VLAN 10 & VLAN 20."
}

setup_dns() {
  hostnamectl set-hostname "ns1.${DOMAIN}"
  apply_static_ip "192.168.99.20/24" "192.168.99.1"

  echo "[+] Cài đặt bind9..."
  apt-get update -y
  DEBIAN_FRONTEND=noninteractive apt-get install -y bind9 bind9-utils dnsutils
  mkdir -p /etc/bind/zones

  cat > /etc/bind/named.conf.options <<'EOF'
acl "trustpay_nets" {
    127.0.0.0/8;
    192.168.10.0/24;
    192.168.20.0/24;
    192.168.50.0/24;
    192.168.99.0/24;
};

options {
    directory "/var/cache/bind";
    recursion yes;
    allow-query { trustpay_nets; };
    allow-recursion { trustpay_nets; };
    allow-transfer { none; };
    forwarders {
        8.8.8.8;
        1.1.1.1;
    };
    dnssec-validation auto;
    listen-on { 127.0.0.1; 192.168.99.20; };
    listen-on-v6 { none; };
};
EOF

  cat > /etc/bind/named.conf.local <<EOF
zone "${DOMAIN}" {
    type primary;
    file "/etc/bind/zones/db.${DOMAIN}";
};
EOF

  cat > "/etc/bind/zones/db.${DOMAIN}" <<EOF
\$TTL    86400
@       IN      SOA     ns1.${DOMAIN}. admin.${DOMAIN}. (
                        2026112901 ; Serial
                        3600       ; Refresh
                        1800       ; Retry
                        604800     ; Expire
                        86400 )    ; Negative Cache TTL
;
@       IN      NS      ns1.${DOMAIN}.
@       IN      MX 10   mail.${DOMAIN}.

; Core Internal Servers (VLAN 99)
dhcp    IN      A       192.168.99.10
ns1     IN      A       192.168.99.20
syslog  IN      A       192.168.99.50

; DMZ Public Services (VLAN 50)
@       IN      A       192.168.50.30
www     IN      A       192.168.50.30
mail    IN      A       192.168.50.40
EOF

  named-checkconf
  named-checkzone "${DOMAIN}" "/etc/bind/zones/db.${DOMAIN}"
  systemctl enable --now named
  systemctl restart named
  echo "[OK] DNS Server (192.168.99.20) sẵn sàng phân giải ${DOMAIN}."
}

setup_web() {
  hostnamectl set-hostname "www.${DOMAIN}"
  apply_static_ip "192.168.50.30/24" "192.168.50.1"

  echo "[+] Cài đặt Nginx + chứng chỉ SSL HTTPS..."
  apt-get update -y
  DEBIAN_FRONTEND=noninteractive apt-get install -y nginx openssl
  mkdir -p "/var/www/${DOMAIN}" /etc/ssl/trustpay

  openssl req -x509 -nodes -days 365 -newkey rsa:2048 \
    -keyout /etc/ssl/trustpay/trustpay.key \
    -out /etc/ssl/trustpay/trustpay.crt \
    -subj "/C=VN/ST=HCM/L=HCM/O=TrustPay Fintech/CN=${DOMAIN}" \
    -addext "subjectAltName=DNS:${DOMAIN},DNS:www.${DOMAIN},IP:192.168.50.30"

  cat > "/var/www/${DOMAIN}/index.html" <<'EOF'
<!DOCTYPE html>
<html lang="vi">
<head>
  <meta charset="UTF-8" />
  <title>TrustPay.vn — Enterprise SOC & Fintech Portal</title>
</head>
<body style="font-family: Arial, sans-serif; background: #090D16; color: #F8FAFC; padding: 40px;">
  <h1 style="color: #D82D8B;">TrustPay.vn — Cổng SOC & Dịch Vụ Doanh Nghiệp (DMZ)</h1>
  <p><b>Web Server:</b> 192.168.50.30 (VLAN 50 — DMZ_PUBLIC) · <b>HTTPS TLS 1.3</b></p>
  <hr style="border-color: #1E293B;" />
  <ul>
    <li>High Availability: Dual-Router HSRP v2 (R1-ACTIVE / R2-STANDBY, chuyển mạch &lt; 3s)</li>
    <li>Zero-Trust Firewall: Chặn tuyệt đối DMZ khởi tạo kết nối ngược về VLAN 10, 20, 99</li>
    <li>Core Services (VLAN 99): DHCP .99.10 · DNS .99.20 · Syslog .99.50</li>
    <li>Mail Server (VLAN 50): mail.trustpay.vn (.50.40)</li>
  </ul>
  <p style="color: #34D399; font-weight: bold;">STATUS: OPERATIONAL — PROTECTED BY ZERO-TRUST ACL</p>
</body>
</html>
EOF

  cat > "/etc/nginx/sites-available/${DOMAIN}" <<EOF
server {
    listen 80;
    server_name ${DOMAIN} www.${DOMAIN};
    return 301 https://\$host\$request_uri;
}

server {
    listen 443 ssl http2;
    server_name ${DOMAIN} www.${DOMAIN};

    ssl_certificate     /etc/ssl/trustpay/trustpay.crt;
    ssl_certificate_key /etc/ssl/trustpay/trustpay.key;
    ssl_protocols       TLSv1.2 TLSv1.3;
    ssl_prefer_server_ciphers on;

    add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;
    add_header X-Content-Type-Options "nosniff" always;
    add_header X-Frame-Options "SAMEORIGIN" always;

    root /var/www/${DOMAIN};
    index index.html;

    location / {
        try_files \$uri \$uri/ =404;
    }
}
EOF

  rm -f /etc/nginx/sites-enabled/default
  ln -sf "/etc/nginx/sites-available/${DOMAIN}" "/etc/nginx/sites-enabled/${DOMAIN}"
  nginx -t
  systemctl enable --now nginx
  systemctl reload nginx
  echo "[OK] Web Server HTTPS (192.168.50.30) sẵn sàng tại https://${DOMAIN}."
}

setup_mail() {
  hostnamectl set-hostname "mail.${DOMAIN}"
  apply_static_ip "192.168.50.40/24" "192.168.50.1"

  echo "[+] Cài đặt Postfix (SMTP) + Dovecot (POP3/IMAP)..."
  apt-get update -y
  debconf-set-selections <<< "postfix postfix/mailname string ${DOMAIN}"
  debconf-set-selections <<< "postfix postfix/main_mailer_type string 'Internet Site'"
  DEBIAN_FRONTEND=noninteractive apt-get install -y postfix dovecot-imapd dovecot-pop3d mailutils

  postconf -e "myhostname = mail.${DOMAIN}"
  postconf -e "mydomain = ${DOMAIN}"
  postconf -e "myorigin = \$mydomain"
  postconf -e "mydestination = \$myhostname, ${DOMAIN}, localhost.${DOMAIN}, localhost"
  postconf -e "inet_interfaces = all"
  postconf -e "inet_protocols = ipv4"
  postconf -e "mynetworks = 127.0.0.0/8, 192.168.10.0/24, 192.168.20.0/24, 192.168.50.0/24, 192.168.99.0/24"
  postconf -e "home_mailbox = Maildir/"

  sed -i 's|^mail_location =.*|mail_location = maildir:~/Maildir|' /etc/dovecot/conf.d/10-mail.conf
  sed -i 's|^#disable_plaintext_auth =.*|disable_plaintext_auth = no|' /etc/dovecot/conf.d/10-auth.conf
  sed -i 's|^auth_mechanisms =.*|auth_mechanisms = plain login|' /etc/dovecot/conf.d/10-auth.conf

  for user in kinhdoanh kythuat; do
    id -u "$user" >/dev/null 2>&1 || useradd -m -s /bin/bash "$user"
    echo "${user}:TrustPay@123" | chpasswd
    sudo -u "$user" mkdir -p "/home/${user}/Maildir"/{cur,new,tmp}
  done

  systemctl enable --now postfix dovecot
  systemctl restart postfix dovecot
  echo "[OK] Mail Server (192.168.50.40) sẵn sàng với kinhdoanh@${DOMAIN} & kythuat@${DOMAIN}."
}

setup_syslog() {
  hostnamectl set-hostname "syslog.${DOMAIN}"
  apply_static_ip "192.168.99.50/24" "192.168.99.1"

  echo "[+] Cấu hình Rsyslog tập trung (UDP/TCP 514) nhận log từ SW-CORE, R1, R2..."
  apt-get update -y
  DEBIAN_FRONTEND=noninteractive apt-get install -y rsyslog

  cat > /etc/rsyslog.d/10-trustpay-network.conf <<'EOF'
module(load="imudp")
input(type="imudp" port="514")

module(load="imtcp")
input(type="imtcp" port="514")

$template TrustPayRemote,"/var/log/trustpay-network/%FROMHOST-IP%/%PROGRAMNAME%.log"
if $fromhost-ip != '127.0.0.1' then ?TrustPayRemote
& stop
EOF

  mkdir -p /var/log/trustpay-network
  chown syslog:adm /var/log/trustpay-network
  systemctl enable --now rsyslog
  systemctl restart rsyslog
  echo "[OK] Syslog Server (192.168.99.50) đang lắng nghe cổng 514 — xem log tại /var/log/trustpay-network/."
}

case "$ROLE" in
  dhcp)   setup_dhcp ;;
  dns)    setup_dns ;;
  web)    setup_web ;;
  mail)   setup_mail ;;
  syslog) setup_syslog ;;
  *) echo "[LỖI] Role không hợp lệ: ${ROLE}"; usage ;;
esac
