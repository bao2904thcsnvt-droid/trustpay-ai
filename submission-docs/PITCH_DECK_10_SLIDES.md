# 📊 TRUSTPAY AI — BẢN TRÌNH CHIẾU MÔ TẢ SẢN PHẨM (TỐI ĐA 10 TRANG SLIDE)

> **Cuộc thi:** *Imagine the Future Workspace (Human Centered. AI Powered)*  
> **Định dạng nộp bài:** 10 Slide chuẩn (xuất PDF từ Markdown / Marp / Canva / PowerPoint — tuyệt đối không vượt quá 10 trang).  
> **Link sản phẩm chạy thật:** https://trustpay-ai-dun.vercel.app · **SOC Live:** https://trustpay-ai-dun.vercel.app/soc

---

## SLIDE 1 — TRANG BÌA: TRUSTPAY AI — KHÔNG GIAN TÀI CHÍNH & AN NINH THANH TOÁN TƯƠNG LAI

- **Tên sản phẩm:** **TrustPay AI** — *Human-Centered Non-Custodial AI Financial Copilot & Live Fraud SOC*
- **Chủ đề dự thi (Bao phủ trọn vẹn cả 3 chủ đề):**
  1. **Trợ lý AI** (Trợ lý Thanh toán, Trợ lý Mua sắm, Trợ lý Quản lý Tài chính & Trợ lý Vận hành Fintech Ops)
  2. **Chống lừa đảo** (Soi EMVCo VietQR dán đè, Active Call Shield, Pháp y ảnh ELA soi bill giả)
  3. **An ninh mạng** (Két sắt mồi Duress PIN + SOS GPS, Geo-Fencing 500m & Giờ giới nghiêm, Chống Prompt Injection, Chuỗi kiểm toán SHA-256 & Cổng `/soc`)
- **Đối tượng người dùng mục tiêu (Dual-Workspace B2C & B2E):**
  - **B2C:** Người dùng cá nhân, người cao tuổi, hộ kinh doanh chuyển khoản và nhận thanh toán VietQR hàng ngày.
  - **B2E:** Đội ngũ Vận hành Chống Gian lận & An ninh mạng Fintech (**Fintech Ops & SOC Analysts**).
- **Trải nghiệm trực tuyến ngay hôm nay:** `https://trustpay-ai-dun.vercel.app` (Có sẵn nút **`🧪 Dùng thử BGK`** 1 chạm).

---

## SLIDE 2 — VẤN ĐỀ THỰC TẾ: "KHOẢNG TRỐNG 5 GIÂY" TRƯỚC KHI TIỀN RỜI TÀI KHOẢN

- **Bối cảnh thiệt hại thực tế tại Việt Nam:**
  - Hơn **18.900 tỷ VNĐ** thiệt hại do lừa đảo trực tuyến; chuyển khoản nhanh NAPAS 24/7 hoàn tất dưới 3 giây và **không thể thu hồi** một khi người dùng đã nhập Smart OTP / FaceID.
- **4 kịch bản tấn công khiến cả người dùng lẫn đội ngũ Fintech đau đầu:**
  1. **Thao túng tâm lý qua cuộc gọi giả danh Công an / Tòa án / VNeID** thúc ép chuyển tiền gấp hoặc lúc đêm khuya (`00:00 – 05:00 sáng`).
  2. **Dán đè mã VietQR giả tại quán ăn/cửa hàng** và **gửi ảnh bill chuyển khoản cắt ghép** để chiếm đoạt hàng hóa.
  3. **Khống chế vật lý ngoài đời thực:** Kẻ gian ép nạn nhân mở khóa app ngân hàng chuyển sạch tiền.
  4. **Quá tải tại trung tâm Fintech Ops:** Hàng nghìn cảnh báo rời rạc, nguy cơ lộ dữ liệu cá nhân (PII) và rủi ro hacker dùng **Prompt Injection** đánh lừa mô hình AI.
- **Câu hỏi cốt lõi:** *Làm sao để AI đứng ngay ở "5 giây quyết định" trước khi tiền rời tài khoản ngân hàng thật, vừa giúp con người thanh toán tiện lợi, vừa trao cho đội ngũ Fintech một không gian điều hành an ninh thời gian thực?*

---

## SLIDE 3 — GIẢI PHÁP & KIẾN TRÚC NON-CUSTODIAL: AI BẢO VỆ TIỀN THẬT, KHÔNG GIỮ TIỀN HỘ

- **Triết lý thiết kế Human-Centered & Non-Custodial:**
  - Người dùng **không phải nạp tiền vào ví trung gian** (khởi tạo mặc định sạch `0đ`, tiền nằm 100% tại tài khoản ngân hàng thật của người dùng: `VietinBank`, `PVcomBank`, `Vietcombank`, `MBBank`, `BIDV`, `Techcombank`, `ACB`, `TPBank`, `VPBank`, `Agribank`, `Ví MoMo`).
- **Quy trình Thanh toán Tiền Thật 2 Bước Chuẩn NAPAS 24/7:**
  - **Bước 1 (Trên TrustPay AI):** Trợ lý AI tách lệnh → Lá chắn AI + Geo-Fence/Curfew + Sinh trắc học Thông tư 50 NHNN kiểm tra an toàn → Sinh mã **EMVCo VietQR (kiểm tra chữ ký CRC-16/CCITT-FALSE `0x1021`)** và **App-to-App Deep Link (`dl.vietqr.io/pay`)**.
  - **Bước 2 (Chuyển tiền thật):** Người dùng bấm **"Mở App Ngân hàng"** → điện thoại bật thẳng app ngân hàng thật đã **tự động điền sẵn STK, ngân hàng nhận, số tiền và nội dung** → xác nhận FaceID/Smart OTP chính chủ.
- **Đồng bộ biến động số dư thật 2 chiều:**
  - Kết nối trực tiếp **Webhook `/api/bank/sync` (SePay & Casso)** + kéo lịch sử giao dịch thật qua API, lưu bền vững bằng **Upstash Redis**.

---

## SLIDE 4 — TRỤ CỘT 1 (TRỢ LÝ AI): THANH TOÁN TỰ NHIÊN, MUA SẮM AN TOÀN & TỰ CÂN ĐỐI TÀI CHÍNH

- **1. Trợ lý Thanh toán Ngôn ngữ Tự nhiên & Giọng nói (`AI Payment Copilot` + `Magic Paste-to-Pay`):**
  - Chỉ cần nói hoặc dán tin nhắn Zalo/Messenger (*"Ck cho anh 450k tiền cafe qua PVcomBank 102000334455 Nguyen Van B"*), AI tự động bóc tách Ngân hàng, STK, Tên chủ TK, Số tiền, Nội dung mà vẫn giữ nguyên ngữ cảnh gốc để soi dấu hiệu lừa đảo.
- **2. Trợ lý Quản lý Tài chính & Điều chuyển Ngân sách Thông minh 1-Chạm:**
  - Tự động phân loại giao dịch vào 4 danh mục (`Ăn uống`, `Mua sắm`, `Hóa đơn`, `Khác`). Khi giao dịch vượt hạn mức (vd. mua giày `2.500.000đ` vượt hạn mức *Mua sắm* `1.000.000đ`), AI tự lập kế hoạch và cho phép **bấm 1 chạm trích đúng phần thiếu từ danh mục còn dư** mà không làm gián đoạn thanh toán.
- **3. Trợ lý Mua sắm (`Safe Shopping Agent`) & Soát gói định kỳ (`Subscription Guard`):**
  - Phân tích 16 tín hiệu rủi ro tên miền/cửa hàng (Punycode, TLD lạ, giả mạo thương hiệu, ép cọc trước) và tự động cảnh báo các gói dùng thử (`Trial`) hoặc gói ít sử dụng sắp tự động trừ tiền.

---

## SLIDE 5 — TRỤ CỘT 2 (CHỐNG LỪA ĐẢO): SOI QR DÁN ĐÈ, CHẶN CUỘC GỌI MẠO DANH & PHÁP Y ẢNH ELA

- **1. EMVCo VietQR Inspector — Chống mã QR dán đè tại điểm bán:**
  - Giải mã toàn bộ cây TLV EMVCo (`Tag 00, 01, 38 GUID A000000727, 52, 53, 54, 58, 59, 62, 63 CRC-16`), kết hợp thuật toán **CV QR Border Integrity** trên khung hình camera để phát hiện viền tem giấy dán đè lên bảng QR gốc và đối chiếu **Blacklist sống**.
- **2. Active Call Shield & Cơ chế "Hạ Nhiệt 15 Giây" + Người Giám Hộ Tin Cậy:**
  - Khi người dùng vừa nghe cuộc gọi lạ vừa mở app chuyển tiền, hệ thống nhận diện 7 nhóm từ khóa thúc ép (*"công an"*, *"tài khoản tạm giữ"*, *"VNeID"*, *"không tiết lộ"*), tự động nâng rủi ro lên **CAO**, khóa giao dịch trong **Hộp Hạ nhiệt 15 giây** và gửi yêu cầu phê duyệt tới **Người giám hộ (con/cháu)** để cứu người cao tuổi.
- **3. Pháp y Thị giác Máy tính (`CV Forensics — Error Level Analysis`):**
  - Tái nén ảnh biên lai ở mức JPEG `0.85` ngay trên trình duyệt, tính sai phân tuyệt đối khuếch đại `×15` và điểm ngoại lai **MAD Z-score (`> 3.5`)** trên lưới khối `16×16` để **khoanh đỏ chính xác vùng chữ số/tên người nhận bị cắt ghép** trên bill chuyển khoản giả.

---

## SLIDE 6 — TRỤ CỘT 3 (AN NINH MẠNG ĐỘT PHÁ): KÉT SẮT MỒI DURESS PIN, GEO-FENCING & GIỜ GIỚI NGHIÊM

- **1. Két sắt mồi khẩn cấp (`Duress PIN / Decoy Vault` — Bảo vệ tính mạng khi bị khống chế):**
  - Người dùng cài đặt 2 mã PIN độc lập: **Mã PIN Thật (`123456`)** và **Mã PIN Khẩn cấp (`999999`)**.
  - Khi bị kẻ gian đe dọa ép mở khóa app: nhập **`999999`** → ứng dụng mở mượt vào **Ví mồi hiển thị đúng `350.000đ`** (không lộ bất kỳ cảnh báo nào trên màn hình), đồng thời **âm thầm lấy tọa độ GPS thật (`navigator.geolocation`) + dấu vân tay thiết bị** và bắn cảnh báo đỏ **`DURESS_SOS`** về trung tâm `/soc`.
- **2. Khóa giao dịch theo Vị trí (`Geo-Fencing Safe Zone 500m`):**
  - Lưu tọa độ GPS *"Nhà riêng / Cơ quan"*. Nếu phát sinh giao dịch từ **`3.000.000đ` trở lên ở ngoài bán kính 500m** (tính theo công thức mặt cầu Haversine), hệ thống tự động nâng rủi ro lên **CAO** và bắt buộc nhập **Mã PIN Người giám hộ (`888888`)**.
- **3. Khóa Giờ giới nghiêm ban đêm (`Curfew Time-Lock 00:00 – 05:00 sáng`):**
  - Khung giờ nạn nhân dễ bị thao túng tâm lý nhất: tự động kích hoạt **30 giây đếm ngược suy nghĩ + bắt buộc Xác thực sinh trắc học** cho mọi lệnh chuyển tiền.

---

## SLIDE 7 — FUTURE WORKSPACE CHO ĐỘI NGŨ FINTECH: CỔNG `/soc` LIVE, CHUỖI SHA-256 & EMBEDDED SDK

- **1. Trung tâm Giám sát An ninh Thanh toán Thời gian thực (`/soc` Live Dashboard):**
  - Hiển thị **100% sự kiện vận hành thật** đồng bộ tức thì: cảnh báo đỏ **SOS Duress PIN kèm tọa độ GPS & link Google Maps**, cảnh báo vượt vùng an toàn 500m, chặn QR giả, trạng thái Webhook `/api/bank/sync` và giám sát kiến trúc mạng doanh nghiệp **Dual-Router HSRP v2 (`R1-ACTIVE` / `R2-STANDBY` chuyển mạch `< 3s`) + DMZ Zero-Trust ACL**.
- **2. Fintech Ops Center & Phong tỏa Cụm Tài khoản Lừa đảo (`1903xxxx`):**
  - Tự động phát hiện nhiều nạn nhân cùng chuyển tiền vào một dải tài khoản đáng ngờ và cho phép nhân viên Ops **1 chạm phong tỏa toàn bộ cụm tiền tố `1903xxxx`**.
- **3. Chuỗi Nhật ký Kiểm toán Băm Mật mã SHA-256 & Chống Prompt Injection:**
  - Mọi quyết định của AI và giao dịch thật đều được băm nối chuỗi $H_n = \text{SHA-256}(\text{canonicalJSON}(\text{entry}_n, H_{n-1}))$ — sửa 1 ký tự lập tức báo vỡ chuỗi.
  - Kiến trúc **Safety Floor (`ADR-1`) + Unicode NFKC Homoglyph Normalization** chặn đứng 100% đòn tấn công Prompt Injection ép AI trả `riskScore = 0`.

---

## SLIDE 8 — TUÂN THỦ PHÁP LÝ NGÂN HÀNG NHÀ NƯỚC & BẢO VỆ DỮ LIỆU CÁ NHÂN

| Quy định pháp lý Việt Nam | Cơ chế thực thi kỹ thuật trong TrustPay AI |
| :--- | :--- |
| **Thông tư 50/2024/TT-NHNN & Quyết định 2345/QĐ-NHNN** | • Tự động bắt buộc xác thực sinh trắc học với giao dịch **trên `10.000.000đ/lần`** hoặc tổng lũy kế ngày **trên `20.000.000đ/ngày`** hoặc giao dịch có dấu hiệu bất thường (`HIGH`).<br>• Hỗ trợ cả **Sinh trắc học phần cứng thiết bị (WebAuthn / FIDO2 FaceID & Vân tay)** lẫn **Amazon Rekognition CompareFaces (cơ chế Fail-Closed an toàn)**. |
| **Nghị định 13/2023/NĐ-CP (Bảo vệ dữ liệu cá nhân)** | • **PII Redaction Gate (`lib/security/prompt-redaction.ts`):** Tự động che số CCCD (`012******912`), SĐT và STK bằng dấu `*` trước khi dữ liệu rời biên tin cậy sang Amazon Bedrock.<br>• **Zero Raw Image Persistence:** Ảnh chụp màn hình, khung hình camera quét QR và ảnh selfie chỉ xử lý trong RAM, tuyệt đối không ghi xuống `localStorage`.<br>• Trang thông báo quyền chủ thể dữ liệu công khai tại **`/privacy`**. |
| **Chuẩn bảo mật Web / OWASP Fintech** | • Trang bị đầy đủ HTTP Security Headers (`HSTS Preload`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy`) và **Sliding-Window Rate Limiter (`60 req/phút/IP`)** chống DDoS / bảo vệ chi phí AWS. |

---

## SLIDE 9 — KẾT QUẢ KIỂM CHỨNG THỰC TẾ: 68/68 BÀI TEST PASS & HIỆU NĂNG 3.629 GIAO DỊCH/GIÂY

- **Bộ kiểm thử tự động nghiêm ngặt (`npm run test:all` — 100% PASS, 0 FAIL, 0 KNOWN-GAP):**
  - **`test:fraud --strict` (37/37 PASS):** Bao phủ toàn bộ kịch bản giả danh Công an, VNeID APK, phí hải quan, việc nhẹ lương cao TikTok, QR dán đè, ngưỡng Thông tư 50 NHNN (`F19`), điều chuyển hạn mức (`F20`), Call Shield (`F24`), Pháp y ELA (`F32`), Chuỗi SHA-256 (`F34`).
  - **`test:injection --strict` (20/20 PASS):** Chống giả mạo JSON đầu ra, ký tự tàng hình Zero-Width, chữ Kirin giả dạng (Homoglyph `P19`), tràn bộ đệm ngữ cảnh 21.000 ký tự (`P20`).
  - **`test:e2e` (11/11 PASS):** Kiểm thử đầu-cuối khởi tạo sạch `0đ`, liên kết 11 ngân hàng NAPAS, Webhook SePay/Casso 2 chiều, chuẩn CRC-16 VietQR (`VietinBank 970415` & `PVcomBank 970412`), Duress PIN Ví mồi `350.000đ`, Geo-Fencing 500m & Giờ giới nghiêm `00:00–05:00`.
- **Benchmark chịu tải đồng thời (`npm run test:bench` — mục tiêu 500 TPS × 4s = 2.000 giao dịch):**
  - **Thông lượng thực tế đạt `3.629 giao dịch/giây`**, độ trễ **`P50 = 131,5 ms`**, **`P99 = 148,9 ms`**, bộ nhớ Heap chỉ **`39,2 MB`**.

---

## SLIDE 10 — MÔ HÌNH TRIỂN KHAI, TÁC ĐỘNG XÃ HỘI & LỘ TRÌNH PHÁT TRIỂN

- **2 mô hình thương mại hóa linh hoạt (FinOps tối ưu chỉ ~$0,0008 / giao dịch có gọi LLM):**
  1. **Standalone Super-Wallet & Merchant Companion (B2C / SME):** Ứng dụng Web/PWA/Android TWA miễn phí cho người dân và hộ kinh doanh kết nối SePay/Casso chống bill giả & QR dán đè.
  2. **TrustPay Embedded AI Shield SDK (B2B2C cho Ví điện tử & Ngân hàng):** Nhúng trực tiếp qua `/?embed=1` và hợp đồng **Decision Token** vào MoMo / ứng dụng ngân hàng trong vòng 1 ngày tích hợp.
- **Tác động xã hội & Tương lai không gian làm việc (Future Workspace):**
  - Bảo vệ tài sản và sự an toàn tính mạng của người dân (đặc biệt người cao tuổi và người lao động) trước tội phạm công nghệ cao.
  - Giải phóng đội ngũ Fintech Ops & SOC khỏi việc xử lý thủ công nhờ AI Agent điều tra tự động, gom cụm tài khoản lừa đảo và nhật ký mật mã SHA-256 minh bạch.
- **Dùng thử trực tiếp ngay bây giờ:** **https://trustpay-ai-dun.vercel.app**
