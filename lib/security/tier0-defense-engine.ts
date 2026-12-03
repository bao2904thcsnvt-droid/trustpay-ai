/**
 * TrustPay AI — Tier-0 Next-Gen Fintech Defense Engine (Gói 1)
 *  1. Live Voice Scam Radar: phân tích bản chép lời cuộc gọi thời gian thực từ micro loa ngoài.
 *  2. Phishing URL & Fake APK Inspector: phát hiện link lừa đảo, typosquatting ngân hàng Việt Nam & tệp .apk độc hại.
 *  3. Fake Bill / Receipt Forensics: phân tích dấu vết chỉnh sửa (Photoshop/Canva/Photopea...) trong ảnh hóa đơn chuyển khoản.
 */

export type Tier0RiskLevel = "LOW" | "MEDIUM" | "HIGH";

// ---------------------------------------------------------------------------
// 1. LIVE VOICE SCAM RADAR (Real-time Vietnamese / English call transcript)
// ---------------------------------------------------------------------------

export interface VoiceScamRule {
  id: string;
  category: string;
  weight: number;
  pattern: RegExp;
}

const VOICE_SCAM_RULES: readonly VoiceScamRule[] = [
  {
    id: "impersonate-police",
    category: "Giả danh Công an / Viện kiểm sát / Tòa án",
    weight: 45,
    pattern: /(công an|cong an|cảnh sát|viện kiểm sát|vien kiem sat|tòa án|toa an|cán bộ điều tra|lệnh bắt|lenh bat|bắt tạm giam|đường dây rửa tiền|ma túy)/gi,
  },
  {
    id: "fake-vneid-apk",
    category: "Dụ cài VNeID giả / tệp APK chiếm quyền",
    weight: 45,
    pattern: /(vneid|cài app|tải app|file apk|tệp apk|\.apk|đồng bộ định danh|kích hoạt định danh|cấp độ 2|chia sẻ màn hình|ultraview|anydesk|teamviewer)/gi,
  },
  {
    id: "otp-cccd-theft",
    category: "Đòi đọc mã OTP / mật khẩu / chụp CCCD",
    weight: 40,
    pattern: /(đọc mã otp|doc ma otp|mã xác thực|mã pin|mật khẩu ngân hàng|chụp căn cước|chụp cccd|gửi số thẻ|mã cvv)/gi,
  },
  {
    id: "coercion-secrecy",
    category: "Thao túng tâm lý — Ép giữ bí mật & chuyển gấp",
    weight: 35,
    pattern: /(tài khoản an toàn|tài khoản tạm giữ|chuyển ngay|chuyen ngay|chuyển gấp|không được nói với ai|giữ bí mật tuyệt đối|phong tỏa tài khoản|khóa tài khoản sau|trong vòng \d+ phút)/gi,
  },
  {
    id: "task-commission-scam",
    category: "Dụ làm nhiệm vụ nhận hoa hồng / hoàn tiền",
    weight: 30,
    pattern: /(nhiệm vụ|hoa hồng|nạp tiền nhận thưởng|hoàn tiền đơn hàng|cộng tác viên tiktok|cộng tác viên shopee|nâng cấp gói vip)/gi,
  },
  {
    id: "fake-shipper-bank",
    category: "Giả danh Shipper / Ngân hàng khóa thẻ",
    weight: 28,
    pattern: /(shipper|giao hàng|đơn hàng 0 đồng|nhân viên ngân hàng|hủy phí thường niên|nâng hạn mức thẻ tín dụng|tổng đài hoàn tiền)/gi,
  },
];

export interface VoiceScamAnalysis {
  riskScore: number;
  riskLevel: Tier0RiskLevel;
  matchedPhrases: string[];
  categories: string[];
  urgentAction: string;
}

export function analyzeLiveVoiceTranscript(transcript: string): VoiceScamAnalysis {
  const clean = transcript.trim();
  if (!clean) {
    return {
      riskScore: 0,
      riskLevel: "LOW",
      matchedPhrases: [],
      categories: [],
      urgentAction: "Đang lắng nghe — chưa phát hiện kịch bản lừa đảo.",
    };
  }

  let score = 0;
  const matchedPhrases = new Set<string>();
  const categories = new Set<string>();

  for (const rule of VOICE_SCAM_RULES) {
    const matches = clean.match(rule.pattern);
    if (matches && matches.length > 0) {
      categories.add(rule.category);
      for (const m of matches) {
        matchedPhrases.add(m.trim());
      }
      // Cộng điểm gốc + điểm tăng dần nếu kẻ gian lặp lại nhiều lần
      score += rule.weight + Math.min(15, (matches.length - 1) * 5);
    }
  }

  // Cộng thêm điểm khi kết hợp >= 2 chiến thuật (vd: Giả Công an + Ép giữ bí mật)
  if (categories.size >= 2) {
    score += 20;
  }

  const riskScore = Math.min(100, score);
  const riskLevel: Tier0RiskLevel = riskScore >= 60 ? "HIGH" : riskScore >= 28 ? "MEDIUM" : "LOW";

  const urgentAction =
    riskLevel === "HIGH"
      ? "CÚP MÁY NGAY LẬP TỨC! Tuyệt đối KHÔNG chuyển tiền, KHÔNG đọc OTP, KHÔNG cài ứng dụng theo hướng dẫn."
      : riskLevel === "MEDIUM"
        ? "CẢNH BÁO NGHI VẤN: Có dấu hiệu thúc ép tài chính. Dừng lại gọi trực tiếp tổng đài chính thức để kiểm chứng."
        : "Chưa phát hiện dấu hiệu lừa đảo rõ rệt trong đoạn hội thoại này.";

  return {
    riskScore,
    riskLevel,
    matchedPhrases: Array.from(matchedPhrases).slice(0, 12),
    categories: Array.from(categories),
    urgentAction,
  };
}

// ---------------------------------------------------------------------------
// 2. PHISHING URL & FAKE APK INSPECTOR (Vietnam Banking Typosquatting Engine)
// ---------------------------------------------------------------------------

interface OfficialBrandDomain {
  brand: string;
  domains: readonly string[];
  keywords: readonly string[];
}

export const OFFICIAL_VN_FINANCE_DOMAINS: readonly OfficialBrandDomain[] = [
  { brand: "Vietcombank", domains: ["vietcombank.com.vn", "vcbdigibank.vietcombank.com.vn"], keywords: ["vietcombank", "vcbdigibank", "vcb"] },
  { brand: "VietinBank", domains: ["vietinbank.vn", "ipay.vietinbank.vn"], keywords: ["vietinbank", "ipay"] },
  { brand: "BIDV", domains: ["bidv.com.vn", "smartbanking.bidv.com.vn"], keywords: ["bidv", "smartbanking"] },
  { brand: "Techcombank", domains: ["techcombank.com", "techcombank.com.vn"], keywords: ["techcombank", "tcb"] },
  { brand: "MBBank", domains: ["mbbank.com.vn", "online.mbbank.com.vn"], keywords: ["mbbank"] },
  { brand: "ACB", domains: ["acb.com.vn", "online.acb.com.vn"], keywords: ["acb"] },
  { brand: "TPBank", domains: ["tpb.vn", "ebank.tpb.vn"], keywords: ["tpbank", "tpb"] },
  { brand: "VPBank", domains: ["vpbank.com.vn", "neo.vpbank.com.vn"], keywords: ["vpbank", "vpbankneo"] },
  { brand: "Agribank", domains: ["agribank.com.vn"], keywords: ["agribank"] },
  { brand: "PVcomBank", domains: ["pvcombank.com.vn"], keywords: ["pvcombank"] },
  { brand: "MoMo", domains: ["momo.vn", "business.momo.vn"], keywords: ["momo"] },
  { brand: "VNeID / Bộ Công An", domains: ["vneid.gov.vn", "dichvucong.gov.vn", "bocongan.gov.vn"], keywords: ["vneid", "dichvucong", "bocongan", "congan"] },
  { brand: "Tổng cục Thuế", domains: ["gdt.gov.vn", "thuedientu.gdt.gov.vn"], keywords: ["thuedientu", "etax", "tongcucthue"] },
];

const URL_SHORTENERS = new Set([
  "bit.ly",
  "tinyurl.com",
  "t.co",
  "cutt.ly",
  "rb.gy",
  "is.gd",
  "rebrand.ly",
  "shorturl.at",
  "s.id",
  "bom.so",
  "bitly.vn",
]);

const RISKY_TLDS = new Set([
  "xyz",
  "top",
  "click",
  "icu",
  "vip",
  "cc",
  "tk",
  "ml",
  "ga",
  "cf",
  "gq",
  "loan",
  "work",
  "buzz",
  "rest",
  "cyou",
  "sbs",
  "shop",
]);

const DANGEROUS_FILE_EXT_RE = /\.(apk|xapk|apkm|exe|msi|scr|bat|cmd|ps1|vbs|jar|dmg)(\?.*|#.*)?$/i;
const RAW_IPV4_RE = /^\d{1,3}(\.\d{1,3}){3}$/;

export function levenshteinDistance(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  const dp: number[] = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i += 1) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= n; j += 1) {
      const temp = dp[j];
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + cost);
      prev = temp;
    }
  }
  return dp[n];
}

export interface PhishingUrlReport {
  input: string;
  extractedUrl: string | null;
  extractedDomain: string | null;
  riskScore: number;
  riskLevel: Tier0RiskLevel;
  verdict: "OFFICIAL_SAFE" | "LOW_RISK" | "SUSPICIOUS" | "DANGEROUS_PHISHING";
  matchedOfficialBrand: string | null;
  flags: string[];
}

function normalizeCandidateUrl(raw: string): URL | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const urlMatch = trimmed.match(/https?:\/\/[^\s"'<>]+/i);
  const candidate = urlMatch ? urlMatch[0] : /^[a-z0-9.-]+\.[a-z]{2,}(\/[^\s]*)?$/i.test(trimmed) ? `https://${trimmed}` : null;
  if (!candidate) return null;
  try {
    return new URL(candidate);
  } catch {
    return null;
  }
}

export function inspectSuspiciousUrlOrApk(rawInput: string): PhishingUrlReport {
  const trimmed = rawInput.trim();
  const parsed = normalizeCandidateUrl(trimmed);
  const flags: string[] = [];
  let score = 0;

  if (!parsed) {
    // Kiểm tra xem người dùng chỉ dán tên tệp APK không kèm domain
    if (DANGEROUS_FILE_EXT_RE.test(trimmed)) {
      return {
        input: trimmed,
        extractedUrl: null,
        extractedDomain: null,
        riskScore: 95,
        riskLevel: "HIGH",
        verdict: "DANGEROUS_PHISHING",
        matchedOfficialBrand: /vneid/i.test(trimmed) ? "VNeID / Bộ Công An" : null,
        flags: ["Phát hiện tệp cài đặt nguy hiểm (.APK/.EXE) có khả năng chứa mã độc chiếm quyền thiết bị & đánh cắp OTP."],
      };
    }
    return {
      input: trimmed,
      extractedUrl: null,
      extractedDomain: null,
      riskScore: 0,
      riskLevel: "LOW",
      verdict: "LOW_RISK",
      matchedOfficialBrand: null,
      flags: ["Không tìm thấy đường dẫn URL hoặc tệp cài đặt hợp lệ trong nội dung đã nhập."],
    };
  }

  const host = parsed.hostname.toLowerCase().replace(/^www\./, "");
  const fullPath = `${parsed.pathname}${parsed.search}`.toLowerCase();

  // Kiểm tra danh sách trắng tên miền chính thức ngân hàng & cơ quan nhà nước VN
  for (const entry of OFFICIAL_VN_FINANCE_DOMAINS) {
    const isExactOfficial = entry.domains.some((official) => host === official || host.endsWith(`.${official}`));
    if (isExactOfficial) {
      if (parsed.protocol !== "https:") {
        flags.push("Đường dẫn dùng HTTP không mã hóa — nên truy cập qua HTTPS.");
        return {
          input: trimmed,
          extractedUrl: parsed.toString(),
          extractedDomain: host,
          riskScore: 30,
          riskLevel: "MEDIUM",
          verdict: "SUSPICIOUS",
          matchedOfficialBrand: entry.brand,
          flags,
        };
      }
      if (DANGEROUS_FILE_EXT_RE.test(fullPath)) {
        flags.push("Đường dẫn trỏ trực tiếp tới tệp cài đặt bên ngoài kho ứng dụng chính thức.");
        return {
          input: trimmed,
          extractedUrl: parsed.toString(),
          extractedDomain: host,
          riskScore: 65,
          riskLevel: "HIGH",
          verdict: "DANGEROUS_PHISHING",
          matchedOfficialBrand: entry.brand,
          flags,
        };
      }
      return {
        input: trimmed,
        extractedUrl: parsed.toString(),
        extractedDomain: host,
        riskScore: 0,
        riskLevel: "LOW",
        verdict: "OFFICIAL_SAFE",
        matchedOfficialBrand: entry.brand,
        flags: [`Tên miền chính thức được xác thực của ${entry.brand} (${host}).`],
      };
    }
  }

  // 1. Tệp APK / EXE độc hại
  if (DANGEROUS_FILE_EXT_RE.test(fullPath) || /(download|tai|install).*apk/i.test(fullPath)) {
    score += 75;
    flags.push("NGUY HIỂM CỰC CAO: Liên kết dẫn tới tệp cài đặt .APK / mã thực thi ngoài Google Play & App Store (thủ đoạn cài RAT chiếm quyền máy).");
  }

  // 2. Địa chỉ IP trực tiếp thay vì tên miền
  if (RAW_IPV4_RE.test(host)) {
    score += 55;
    flags.push("Sử dụng địa chỉ IP thô thay vì tên miền ngân hàng/tổ chức chính thức.");
  }

  // 3. Punycode / ký tự giả mạo IDN
  if (host.includes("xn--")) {
    score += 45;
    flags.push("Tên miền chứa mã hóa Punycode (xn--) — kỹ thuật giả mạo ký tự giống hệt thương hiệu thật.");
  }

  // 4. Link rút gọn che giấu đích đến
  if (URL_SHORTENERS.has(host)) {
    score += 35;
    flags.push(`Đường dẫn bị che giấu qua dịch vụ rút gọn (${host}) — không nên bấm nếu nhận từ người lạ/SMS.`);
  }

  // 5. Đuôi tên miền rủi ro cao
  const tld = host.split(".").pop() ?? "";
  if (RISKY_TLDS.has(tld)) {
    score += 25;
    flags.push(`Đuôi tên miền .${tld} thường xuyên bị tội phạm mạng dùng lập trang giả mạo.`);
  }

  // 6. Không dùng HTTPS
  if (parsed.protocol === "http:") {
    score += 18;
    flags.push("Kết nối HTTP không có chứng chỉ mã hóa SSL/TLS.");
  }

  // 7. Quá nhiều subdomain (vd: vietcombank.login.verify.evil.xyz)
  const labels = host.split(".");
  if (labels.length >= 4) {
    score += 20;
    flags.push("Cấu trúc tên miền phân nhiều tầng bất thường để đánh lừa mắt người xem.");
  }

  // 8. Typosquatting & Mạo danh thương hiệu Ngân hàng / Cơ quan Nhà nước VN
  let matchedBrand: string | null = null;
  const hostBase = labels[0] ?? host;
  for (const entry of OFFICIAL_VN_FINANCE_DOMAINS) {
    // 8a. Chứa trực tiếp từ khóa thương hiệu nhưng KHÔNG thuộc tên miền chính thức
    const keywordHit = entry.keywords.find(
      (kw) => kw.length >= 4 && (host.includes(kw) || fullPath.includes(kw)),
    );
    if (keywordHit) {
      matchedBrand = entry.brand;
      score += 55;
      flags.push(
        `MẠO DANH THƯƠNG HIỆU ${entry.brand.toUpperCase()}: Chứa "${keywordHit}" nhưng không thuộc tên miền chính thức (${entry.domains[0]}).`,
      );
      break;
    }

    // 8b. Giống gần như hệt tên miền gốc (Levenshtein distance 1–2, ví dụ: vietcombamk, vne1d, mom0)
    for (const official of entry.domains) {
      const officialBase = official.split(".")[0] ?? official;
      if (officialBase.length >= 5) {
        const dist = levenshteinDistance(hostBase, officialBase);
        if (dist > 0 && dist <= 2) {
          matchedBrand = entry.brand;
          score += 60;
          flags.push(
            `TYPOSQUATTING ${entry.brand.toUpperCase()}: "${host}" chỉ lệch ${dist} ký tự so với tên miền thật "${official}".`,
          );
          break;
        }
      }
    }
    if (matchedBrand) break;
  }

  // 9. Từ khóa dụ đăng nhập / xác minh OTP / nhận thưởng trong đường dẫn
  if (/(login|signin|verify|otp|unlock|refund|reward|nhan-thuong|khoa-the|xac-minh|dinh-danh)/i.test(fullPath)) {
    score += 22;
    flags.push("Đường dẫn chứa từ khóa dụ đăng nhập, xác minh OTP hoặc nhận thưởng.");
  }

  const riskScore = Math.min(100, score);
  const riskLevel: Tier0RiskLevel = riskScore >= 60 ? "HIGH" : riskScore >= 25 ? "MEDIUM" : "LOW";
  const verdict: PhishingUrlReport["verdict"] =
    riskScore >= 60 ? "DANGEROUS_PHISHING" : riskScore >= 25 ? "SUSPICIOUS" : "LOW_RISK";

  if (flags.length === 0) {
    flags.push("Chưa phát hiện dấu hiệu giả mạo ngân hàng rõ rệt, tuy nhiên tuyệt đối không nhập mật khẩu hay OTP trên trang lạ.");
  }

  return {
    input: trimmed,
    extractedUrl: parsed.toString(),
    extractedDomain: host,
    riskScore,
    riskLevel,
    verdict,
    matchedOfficialBrand: matchedBrand,
    flags,
  };
}

// ---------------------------------------------------------------------------
// 3. FAKE BILL / RECEIPT FORENSICS (Metadata & Editing Software Detection)
// ---------------------------------------------------------------------------

const EDITING_SOFTWARE_SIGNATURES: readonly { name: string; pattern: RegExp }[] = [
  { name: "Adobe Photoshop", pattern: /photoshop|adobe_xmp|8bim/i },
  { name: "Canva", pattern: /canva/i },
  { name: "Photopea", pattern: /photopea/i },
  { name: "GIMP", pattern: /gimp/i },
  { name: "PicsArt", pattern: /picsart/i },
  { name: "Figma", pattern: /figma/i },
  { name: "Meitu / BeautyCam", pattern: /meitu|beautycam/i },
  { name: "Corel / Illustrator", pattern: /coreldraw|illustrator/i },
  { name: "Web Bill Generator", pattern: /fakebill|billbank|taobill|chuyentienfake/i },
];

export interface BillForensicsInput {
  fileName: string;
  mimeType: string;
  byteSize: number;
  /** Chunk bytes (tối đa 128KB đầu + 16KB cuối) để quét metadata EXIF/XMP/PNG tEXt mà không gửi ảnh lên mạng. */
  sampleBytes: Uint8Array;
  width?: number | null;
  height?: number | null;
  noteText?: string;
}

export interface BillForensicsReport {
  suspicionScore: number;
  riskLevel: Tier0RiskLevel;
  verdict: "AUTHENTIC_LIKELY" | "SUSPICIOUS_EDITED" | "HIGH_FORGERY_RISK";
  detectedEditors: string[];
  forensicSignals: string[];
}

function bytesToAsciiSample(bytes: Uint8Array): string {
  const maxLen = Math.min(bytes.length, 65_536);
  let out = "";
  for (let i = 0; i < maxLen; i += 1) {
    const code = bytes[i];
    out += code >= 32 && code <= 126 ? String.fromCharCode(code) : " ";
  }
  return out;
}

export function analyzeBillImageForensics(input: BillForensicsInput): BillForensicsReport {
  const signals: string[] = [];
  const detectedEditors: string[] = [];
  let score = 0;

  const asciiHeader = bytesToAsciiSample(input.sampleBytes);
  const fileNameLower = input.fileName.toLowerCase();

  // 1. Quét chữ ký phần mềm chỉnh sửa ảnh trong metadata nhị phân (EXIF / XMP / PNG tEXt)
  for (const sig of EDITING_SOFTWARE_SIGNATURES) {
    if (sig.pattern.test(asciiHeader) || sig.pattern.test(fileNameLower)) {
      detectedEditors.push(sig.name);
      score += 55;
      signals.push(`Phát hiện chữ ký phần mềm chỉnh sửa ảnh "${sig.name}" ngay trong metadata tệp hóa đơn.`);
    }
  }

  // 2. Kiểm tra tên tệp bất thường của web tạo bill giả
  if (/(fake|edit|sua|photoshop|bill-gia|tao-bill|canva)/i.test(fileNameLower)) {
    score += 35;
    signals.push(`Tên tệp "${input.fileName}" có dấu hiệu xuất ra từ công cụ chỉnh sửa / tạo bill giả.`);
  }

  // 3. Kiểm tra kích thước & tỉ lệ khung hình (ảnh chụp màn hình app ngân hàng thật thường dọc ~9:16 đến 9:22)
  if (input.width && input.height && input.width > 0 && input.height > 0) {
    const ratio = input.height / input.width;
    if (ratio < 1.1) {
      score += 20;
      signals.push(`Tỉ lệ khung hình (${input.width}×${input.height}) không khớp ảnh chụp màn hình điện thoại tiêu chuẩn — có dấu hiệu bị cắt ghép.`);
    }
    const bytesPerPixel = input.byteSize / (input.width * input.height);
    if (bytesPerPixel < 0.045) {
      score += 18;
      signals.push("Mật độ nén ảnh bất thường (rất thấp) — thường xuất hiện ở ảnh qua nhiều lần chỉnh sửa hoặc tải từ công cụ tạo bill online.");
    }
  }

  // 4. Kiểm tra chữ ký nén cực nhỏ (< 12KB thường là ảnh ghép chữ đơn giản)
  if (input.byteSize > 0 && input.byteSize < 12_000) {
    score += 15;
    signals.push("Dung lượng ảnh hóa đơn quá nhỏ (< 12 KB) so với ảnh chụp màn hình ứng dụng ngân hàng thật.");
  }

  // 5. Kết hợp tín hiệu văn bản đi kèm (nếu người dùng nhập nội dung tin nhắn kèm bill)
  if (input.noteText && /(chuyển nhầm|chuyen nham|hoàn lại gấp|hoan lai gap|đã chuyển rồi|tiền chưa vào|lỗi ngân hàng|bị treo lệnh)/i.test(input.noteText)) {
    score += 30;
    signals.push("Kèm kịch bản thúc ép thường đi cùng bill giả ('chuyển nhầm', 'tiền đang bị treo lệnh', 'hoàn lại gấp').");
  }

  const suspicionScore = Math.min(100, score);
  const riskLevel: Tier0RiskLevel = suspicionScore >= 55 ? "HIGH" : suspicionScore >= 25 ? "MEDIUM" : "LOW";
  const verdict: BillForensicsReport["verdict"] =
    suspicionScore >= 55
      ? "HIGH_FORGERY_RISK"
      : suspicionScore >= 25
        ? "SUSPICIOUS_EDITED"
        : "AUTHENTIC_LIKELY";

  if (signals.length === 0) {
    signals.push(
      "Không phát hiện chữ ký Photoshop/Canva trong metadata. Nguyên tắc vàng: CHỈ giao hàng / hoàn tiền khi thấy BIẾN ĐỘNG SỐ DƯ THẬT vào tài khoản ngân hàng (hoặc báo xanh qua Webhook SePay/Casso).",
    );
  }

  return {
    suspicionScore,
    riskLevel,
    verdict,
    detectedEditors,
    forensicSignals: signals,
  };
}
