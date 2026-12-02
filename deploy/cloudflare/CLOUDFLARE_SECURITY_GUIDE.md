# 🛡️ HƯỚNG DẪN TRIỂN KHAI LỚP BẢO MẬT BIÊN CLOUDFLARE CHO TRUSTPAY AI

Tài liệu chuẩn Production để bọc **TrustPay AI** sau lớp bảo vệ biên **Cloudflare (Proxy + WAF + Rate Limiting + Turnstile + Origin Lockdown)** — chống DDoS, chặn bot tự động, chặn quét lỗ hổng và khóa truy cập trực tiếp vào IP gốc mà **tuyệt đối không làm gián đoạn luồng nhận Webhook đồng bộ số dư ngân hàng thật (`/api/bank/sync` từ SePay / Casso)**.

---

## 1. Cấu hình DNS, Proxy & SSL/TLS trên Cloudflare Dashboard

### 1.1. Bật Cloudflare Proxy (Đám mây cam — Proxied)
Vào **DNS → Records** của tên miền (ví dụ `trustpay.vn` hoặc `app.trustpay.vn`):
- Bản ghi `A` (trỏ về VPS) hoặc `CNAME` (trỏ về `cname.vercel-dns.com` / Cloudflare Tunnel): bật **Proxy status = Proxied (Đám mây cam)**.
- Không để bản ghi `A` lộ IP gốc ở trạng thái *DNS only* cho các subdomain công khai (`mail`, `direct`, `origin`...).

### 1.2. Cấu hình SSL/TLS & Tầng Mạng
1. **SSL/TLS → Overview:** Chọn **`Full (strict)`** *(bắt buộc cài chứng chỉ hợp lệ trên Origin — Caddy ACME hoặc Cloudflare Origin CA Certificate)*.
2. **SSL/TLS → Edge Certificates:**
   - **Always Use HTTPS:** `ON`
   - **Minimum TLS Version:** `TLS 1.2`
   - **TLS 1.3:** `ON`
   - **Automatic HTTPS Rewrites:** `ON`
   - **HSTS:** Bật `max-age=63072000` (2 năm), `Include Subdomains`, `Preload`.
3. **Network:**
   - **HTTP/3 (with QUIC):** `ON`
   - **WebSockets:** `ON`
   - **Pseudo IPv4:** `Add header` (nếu hạ tầng chỉ đọc IPv4).

---

## 2. Cấu hình Cloudflare Turnstile (Chống Bot Không CAPTCHA)

1. Vào **Turnstile → Add widget**:
   - **Widget name:** `TrustPay AI Production`
   - **Hostnames:** `trustpay.vn`, `app.trustpay.vn` *(thêm domain Vercel nếu dùng)*
   - **Widget Mode:** **`Managed`**
2. Sao chép **Site Key** và **Secret Key** vào biến môi trường Production (`.env.local` trên VPS hoặc Vercel Environment Variables):

```env
# Bật Cloudflare Turnstile Fail-Closed trên Production
NEXT_PUBLIC_CLOUDFLARE_TURNSTILE_SITE_KEY=0x4AAAAAAAxxxxxxxxxxxxxxxx
CLOUDFLARE_TURNSTILE_SITE_KEY=0x4AAAAAAAxxxxxxxxxxxxxxxx
CLOUDFLARE_TURNSTILE_SECRET_KEY=0x4AAAAAAAyyyyyyyyyyyyyyyyyyyyyyyy

# Chỉ bật =1 SAU KHI máy chủ gốc đã nằm sau Cloudflare Proxy / Origin Lock
TRUST_CF_HEADERS=1

# Mã bí mật xác thực Webhook SePay / Casso (bắt buộc trên Production)
WEBHOOK_SECRET_KEY=thay_bang_chuoi_ngau_nhien_toi_thieu_32_ky_tu
```

> **Cơ chế Fail-Safe vs. Fail-Closed của TrustPay AI (`lib/cloudflare.ts`):**
> - **Local / CI / Test (`CLOUDFLARE_TURNSTILE_SECRET_KEY` để trống):** tự động bỏ qua kiểm tra Turnstile (`bypassed: true`), đảm bảo 100% test suite chạy xanh.
> - **Production (đã đặt `CLOUDFLARE_TURNSTILE_SECRET_KEY`):** tự động chuyển sang chế độ **Fail-Closed** nghiêm ngặt — từ chối ngay khi thiếu token (`400`), sai/hết hạn token (`403`), hoặc không gọi được `siteverify` (`503`).

---

## 3. Bộ WAF Custom Rules (BẮT BUỘC ĐÚNG THỨ TỰ ƯU TIÊN)

Vào **Security → WAF → Custom rules** và tạo lần lượt đúng **3 Custom Rules** theo thứ tự từ trên xuống dưới, sau đó tạo **1 Rate Limiting Rule** ở tab **Rate limiting rules**:

### Rule #1 (Ưu tiên cao nhất — Action: `Skip`) — Miễn trừ Webhook Ngân hàng thật & Health Check
> **Mục đích:** Đảm bảo SePay / Casso gửi biến động số dư thật vào `POST /api/bank/sync` không bao giờ bị chặn bởi Super Bot Fight Mode, Managed Challenge hay Rate Limiting.

- **Rule name:** `TrustPay-Allow-Webhooks-And-Health`
- **Expression:**
```text
(http.request.method eq "POST" and http.request.uri.path eq "/api/bank/sync")
or (http.request.method eq "GET" and http.request.uri.path eq "/api/health")
or (starts_with(http.request.uri.path, "/.well-known/acme-challenge/"))
or (http.request.uri.path eq "/.well-known/assetlinks.json")
```
- **Action:** `Skip`
  - Tích chọn bỏ qua: `All remaining custom rules`, `All rate limiting rules`, `All Super Bot Fight Mode Rules`, `All managed rules`.
  - *(Lưu ý: `/api/bank/sync` đã được bảo vệ ở tầng ứng dụng bằng xác thực hằng thời gian `crypto.timingSafeEqual` cho `WEBHOOK_SECRET_KEY` và cơ chế chống phát lại replay protection theo `txId`.)*

### Rule #2 (Ưu tiên 2 — Action: `Managed Challenge`) — Thách thức lưu lượng đáng ngờ vào API nhạy cảm
- **Rule name:** `TrustPay-Challenge-Sensitive-APIs`
- **Expression:**
```text
(
  starts_with(http.request.uri.path, "/api/bank/")
  or http.request.uri.path eq "/api/analyze"
  or http.request.uri.path eq "/api/payment/create"
  or http.request.uri.path eq "/api/verify-face"
  or http.request.uri.path eq "/api/security/turnstile"
)
and not (http.request.method eq "POST" and http.request.uri.path eq "/api/bank/sync")
and (
  cf.threat_score > 10
  or ip.geoip.country ne "VN"
  or http.user_agent eq ""
)
```
- **Action:** `Managed Challenge`

### Rule #3 (Ưu tiên 3 — Action: `Block`) — Chặn bot quét lỗ hổng phổ biến
- **Rule name:** `TrustPay-Block-Vulnerability-Scanners`
- **Expression:**
```text
(
  starts_with(http.request.uri.path, "/.env")
  or starts_with(http.request.uri.path, "/.git")
  or starts_with(http.request.uri.path, "/wp-admin")
  or http.request.uri.path eq "/wp-login.php"
  or http.request.uri.path eq "/xmlrpc.php"
  or starts_with(http.request.uri.path, "/phpmyadmin")
  or starts_with(http.request.uri.path, "/pma")
  or starts_with(http.request.uri.path, "/cgi-bin")
  or starts_with(http.request.uri.path, "/actuator")
)
```
- **Action:** `Block`

### Rule #4 (Tab `Rate limiting rules` — Action: `Block` / `Managed Challenge`) — Giới hạn tần suất API POST
- **Rule name:** `TrustPay-RateLimit-Post-APIs`
- **Expression:**
```text
http.request.method eq "POST"
and starts_with(http.request.uri.path, "/api/")
and http.request.uri.path ne "/api/bank/sync"
```
- **Characteristics:** `IP`
- **Requests:** `30` requests per `10 seconds`
- **Action:** `Block` (Duration: `60 seconds`)

---

## 4. Khóa máy chủ gốc (Origin Lockdown) — Chống đánh thẳng IP VPS

Chọn **1 trong 2 phương án** dưới đây (khuyến nghị **Phương án B — Cloudflare Tunnel** để ẩn IP gốc 100%):

- **Phương án A (VPS mở cổng 80/443 sau Caddy + Firewall khóa theo dải IP Cloudflare):**
  1. Cài đặt cấu hình Caddy từ `deploy/cloudflare/Caddyfile` (tự tin cậy `trusted_proxies` của Cloudflare và tước bỏ header giả mạo).
  2. Chạy script khóa tường lửa `UFW` + `DOCKER-USER`:
     ```bash
     sudo bash deploy/cloudflare/cf-origin-lock.sh --dry-run
     sudo bash deploy/cloudflare/cf-origin-lock.sh
     ```
- **Phương án B (Khuyến nghị — Cloudflare Tunnel `cloudflared`, KHÔNG mở cổng 80/443 trên VPS):**
  1. Cài `cloudflared` và tạo Tunnel trên **Zero Trust → Networks → Tunnels**.
  2. Trỏ Public Hostname `app.trustpay.vn` → `http://127.0.0.1:3000`.
  3. Đóng hoàn toàn cổng `80/tcp` và `443/tcp` trên UFW (`ufw deny 80/tcp && ufw deny 443/tcp`), chỉ giữ SSH `22/tcp`.

---

## 5. Verification Checklist (`curl`) Sau Khi Bật Cloudflare

Thay `DOMAIN="https://app.trustpay.vn"` và `SECRET="<WEBHOOK_SECRET_KEY>"` rồi chạy lần lượt 5 lệnh kiểm chứng:

```bash
DOMAIN="https://app.trustpay.vn"
SECRET="your-webhook-secret-key"

# 1. Xác nhận lưu lượng đi qua Cloudflare Edge (phải thấy header `cf-ray` và JSON `"cfProtected":true`)
curl -i -sS "$DOMAIN/api/health"

# 2. Xác nhận Webhook SePay (/api/bank/sync) trả về JSON 200 OK (TUYỆT ĐỐI KHÔNG trả trang HTML "Just a moment...")
curl -i -sS -X POST "$DOMAIN/api/bank/sync" \
  -H "Content-Type: application/json" \
  -H "Authorization: Apikey $SECRET" \
  -d '{"dryRun":true,"gateway":"VietinBank","accountNumber":"103884328541","transferType":"in","transferAmount":10000,"accumulated":100000,"referenceCode":"CF-VERIFY-001"}'

# 3. Xác nhận Webhook sai khóa bị chặn HTTP 401
curl -i -sS -X POST "$DOMAIN/api/bank/sync" \
  -H "Content-Type: application/json" \
  -H "Authorization: Apikey wrong-secret" \
  -d '{"dryRun":true,"gateway":"VietinBank","accountNumber":"103884328541","transferType":"in","transferAmount":10000}'

# 4. Xác nhận chặn bot quét lỗ hổng (/.env và /wp-login.php phải trả 403)
curl -i -sS "$DOMAIN/.env" | head -n 5
curl -i -sS "$DOMAIN/wp-login.php" | head -n 5

# 5. Xác nhận khóa IP gốc (chỉ áp dụng cho VPS): truy cập trực tiếp IP VPS cổng 443 phải timeout/refused
curl --max-time 5 -k https://<VPS_PUBLIC_IP>/api/health
```
