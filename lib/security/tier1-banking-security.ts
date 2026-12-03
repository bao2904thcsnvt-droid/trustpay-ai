import type { CurfewDecision, GeoFenceDecision } from "@/lib/security/soc-store";
import { findBlacklistMatches } from "@/lib/wallet/blacklist-patterns";

/**
 * Bộ não Bảo mật Ngân hàng Số Tier-1 (Core Banking Security Engine):
 *  1. Dynamic Risk Engine 5 yếu tố chuẩn QĐ 2345 & Thông tư 50/2024/TT-NHNN:
 *     Số tiền + Người nhận mới/quen + Vị trí GPS (Safe Zone) + Giờ đêm (00:00–05:00) + AI Nội dung.
 *  2. Lá chắn Active Call & Anti-RAT Shield: phát hiện chuyển cửa sổ bất thường (`visibilitychange`/`blur`),
 *     dán nội dung khẩn cấp, hoặc dấu hiệu điều khiển từ xa (`navigator.webdriver` / chia sẻ màn hình).
 *  3. Mule Radar: phát hiện tài khoản trung gian lừa đảo và gắn nhãn "Người nhận lần đầu".
 */

export const TIER1_BIOMETRIC_SINGLE_VND = 10_000_000;
export const TIER1_BIOMETRIC_DAILY_VND = 20_000_000;
export const TIER1_HIGH_VALUE_LOCK_VND = 50_000_000;
export const ANTI_RAT_COOLING_SECONDS = 15;
export const HIGH_RISK_COOLING_SECONDS = 30;
export const ANTI_RAT_BLUR_THRESHOLD = 3;

export type DynamicRiskTier = "LOW" | "MEDIUM" | "HIGH";

export interface DynamicRiskFactor {
  id: "amount" | "payee" | "gps" | "curfew" | "ai" | "device" | "anti-rat";
  label: string;
  points: number;
  detail: string;
  severity: "safe" | "warn" | "danger";
}

export interface AntiRatSignalsInput {
  /** Số lần người dùng chuyển đổi cửa sổ/ứng dụng (`visibilitychange` / `blur`) trong 90 giây gần nhất. */
  windowSwitchCount: number;
  /** Có phát hiện dán nhanh văn bản chứa từ khóa khẩn cấp (Công an / Ngân hàng / Shipper / OTP / VNeID). */
  urgentPasteDetected: boolean;
  /** Có dấu hiệu trình duyệt bị điều khiển từ xa (`navigator.webdriver`) hoặc đang chia sẻ màn hình. */
  remoteControlOrScreenShare: boolean;
  /** Lá chắn cuộc gọi đang bật (người dùng đang nghe điện thoại). */
  activeCallInProgress: boolean;
}

export interface AntiRatAssessment {
  triggered: boolean;
  coolingSeconds: number;
  reasons: string[];
  attestationPrompt: string;
}

const URGENT_MANIPULATION_REGEX =
  /(công an|cong an|viện kiểm sát|vien kiem sat|vneid|tạm giữ|tam giu|phong tỏa|phong toa|shipper|giao hàng|cấp tốc|chuyển gấp|chuyen gap|mã otp|ma otp|nâng cấp thẻ|khoa the|đồng bộ định danh)/i;

export function containsUrgentManipulationKeywords(text: string): boolean {
  return URGENT_MANIPULATION_REGEX.test(text);
}

/**
 * Đánh giá tín hiệu thao túng qua cuộc gọi / điều khiển màn hình từ xa (Active Call & Anti-RAT Shield).
 */
export function evaluateAntiRatSignals(input: AntiRatSignalsInput): AntiRatAssessment {
  const reasons: string[] = [];

  if (input.remoteControlOrScreenShare) {
    reasons.push("Phát hiện dấu hiệu điều khiển từ xa / chia sẻ màn hình bất thường (Anti-RAT Shield).");
  }
  if (input.windowSwitchCount >= ANTI_RAT_BLUR_THRESHOLD) {
    reasons.push(
      `Phát hiện chuyển đổi cửa sổ ${input.windowSwitchCount} lần liên tiếp khi lập lệnh (dấu hiệu đang nghe hướng dẫn qua Zalo/Messenger).`,
    );
  }
  if (input.activeCallInProgress) {
    reasons.push("Đang trong cuộc gọi thoại trực tiếp khi thao tác chuyển tiền (Active Call Shield).");
  }
  if (input.urgentPasteDetected) {
    reasons.push("Nội dung vừa dán chứa từ khóa hối thúc / mạo danh Công an, Ngân hàng hoặc Shipper.");
  }

  const triggered =
    input.remoteControlOrScreenShare ||
    input.activeCallInProgress ||
    input.windowSwitchCount >= ANTI_RAT_BLUR_THRESHOLD ||
    (input.urgentPasteDetected && input.windowSwitchCount >= 1);

  return {
    triggered,
    coolingSeconds: triggered ? ANTI_RAT_COOLING_SECONDS : 0,
    reasons,
    attestationPrompt:
      "Tôi xác nhận KHÔNG đang nghe điện thoại yêu cầu chuyển tiền từ Công an / Ngân hàng / Shipper và KHÔNG bị ai điều khiển màn hình.",
  };
}

export interface MuleRadarInput {
  accountNumber?: string | null;
  accountName?: string | null;
  commandText?: string;
  blacklist: readonly string[];
  isKnownTrustedPayee: boolean;
}

export interface MuleRadarReport {
  isFirstTimePayee: boolean;
  suspicious: boolean;
  scoreBoost: number;
  warnings: string[];
}

/**
 * Radar tài khoản lừa đảo (Mule Radar) & phân loại Người nhận lần đầu vs. Người nhận Tin cậy.
 */
export function evaluateMuleRadar(input: MuleRadarInput): MuleRadarReport {
  const warnings: string[] = [];
  let scoreBoost = 0;
  const cleanAcc = (input.accountNumber ?? "").replace(/\s+/g, "");
  const cleanName = (input.accountName ?? "").trim();
  const isFirstTimePayee = !input.isKnownTrustedPayee && cleanAcc.length > 0;

  if (isFirstTimePayee) {
    warnings.push("Người nhận lần đầu — chưa có lịch sử giao dịch thành công trong Danh bạ Tin cậy.");
    scoreBoost += 12;
  }

  if (cleanAcc) {
    const blHits = findBlacklistMatches([...input.blacklist], cleanAcc);
    if (blHits.length > 0) {
      warnings.push(`Cảnh báo Mule Radar: STK khớp danh sách đen cảnh báo lừa đảo (${blHits.join(", ")}).`);
      scoreBoost += 55;
    }

    // Mẫu STK lặp số bất thường (vd 999988887777 hoặc 88888888)
    if (/(\d)\1{3,}/.test(cleanAcc) && !input.isKnownTrustedPayee) {
      warnings.push("STK có chuỗi chữ số lặp bất thường, cần đối chiếu kỹ tên chủ tài khoản.");
      scoreBoost += 10;
    }
  }

  if (cleanName && /(tam giu|dieu tra|thu phi|nhan thuong|ho tro vneid|cskh|tong dai)/i.test(cleanName)) {
    warnings.push("Tên tài khoản chứa cụm từ bất thường giống tài khoản mạo danh tổ chức.");
    scoreBoost += 35;
  }

  if (isFirstTimePayee && input.commandText && containsUrgentManipulationKeywords(input.commandText)) {
    warnings.push("Kết hợp rủi ro cao: chuyển cho Người nhận lần đầu kèm nội dung hối thúc / mạo danh.");
    scoreBoost += 18;
  }

  return {
    isFirstTimePayee,
    suspicious: scoreBoost >= 25,
    scoreBoost,
    warnings,
  };
}

export interface DynamicBankingRiskInput {
  amountVnd: number;
  dailyCumulativeBeforeVnd: number;
  isKnownTrustedPayee: boolean;
  geoDecision: GeoFenceDecision;
  curfewDecision: CurfewDecision;
  aiRiskScore: number;
  /** Thiết bị hiện tại đã định danh phần cứng WebAuthn Passkey hay chưa. */
  deviceTrusted: boolean;
  /** Người dùng đã bật khóa thiết bị (requireDeviceBinding) hay đang có cảnh báo thiết bị lạ. */
  enforceDeviceBinding?: boolean;
  antiRat?: AntiRatAssessment | null;
  muleRadar?: MuleRadarReport | null;
}

export interface DynamicBankingRiskVerdict {
  score: number;
  tier: DynamicRiskTier;
  factors: DynamicRiskFactor[];
  requireBiometric: boolean;
  requireCoolingDelaySeconds: number;
  requireGuardianPin: boolean;
  requireAntiRatAttestation: boolean;
  blockedByUnboundDevice: boolean;
  actionSummary: string;
}

/**
 * Bộ não chấm điểm rủi ro động 5+ yếu tố chuẩn QĐ 2345 & Thông tư 50 NHNN (0–100 điểm):
 *  - Thấp (< 10tr, người nhận quen, không cờ rủi ro): mở khóa ngay VietQR & Deep Link thật.
 *  - Trung bình (>= 10tr hoặc lũy kế ngày >= 20tr): bắt buộc Xác thực Sinh trắc học Passkey (TT 50 NHNN).
 *  - Cao (>= 50tr, người nhận lạ rủi ro, ngoài Safe Zone, giờ đêm 00h–05h, Anti-RAT): Khóa trễ 30s + PIN Người giám hộ.
 */
export function evaluateDynamicBankingRisk(input: DynamicBankingRiskInput): DynamicBankingRiskVerdict {
  const {
    amountVnd,
    dailyCumulativeBeforeVnd,
    isKnownTrustedPayee,
    geoDecision,
    curfewDecision,
    aiRiskScore,
    deviceTrusted,
    enforceDeviceBinding = false,
    antiRat = null,
    muleRadar = null,
  } = input;

  const factors: DynamicRiskFactor[] = [];
  let rawScore = 0;

  const projectedDaily = Math.max(0, dailyCumulativeBeforeVnd) + Math.max(0, amountVnd);
  const hitsSingleBio = amountVnd >= TIER1_BIOMETRIC_SINGLE_VND;
  const hitsDailyBio = projectedDaily >= TIER1_BIOMETRIC_DAILY_VND && amountVnd > 0;
  const hitsHighValue50M = amountVnd >= TIER1_HIGH_VALUE_LOCK_VND;

  // Yếu tố 1: Số tiền & Lũy kế ngày (QĐ 2345 & TT 50 NHNN)
  if (hitsHighValue50M) {
    rawScore += 35;
    factors.push({
      id: "amount",
      label: "Số tiền giao dịch lớn (≥ 50 triệu)",
      points: 35,
      detail: `${amountVnd.toLocaleString("vi-VN")}đ vượt ngưỡng giao dịch giá trị cao Tier-1 (≥ 50 triệu).`,
      severity: "danger",
    });
  } else if (hitsSingleBio || hitsDailyBio) {
    rawScore += 20;
    factors.push({
      id: "amount",
      label: "Ngưỡng Thông tư 50 NHNN",
      points: 20,
      detail: hitsSingleBio
        ? `${amountVnd.toLocaleString("vi-VN")}đ ≥ 10 triệu/lần — bắt buộc Sinh trắc học Passkey.`
        : `Lũy kế ngày ${projectedDaily.toLocaleString("vi-VN")}đ ≥ 20 triệu/ngày — bắt buộc Sinh trắc học.`,
      severity: "warn",
    });
  } else {
    factors.push({
      id: "amount",
      label: "Hạn mức giao dịch",
      points: 0,
      detail: `${amountVnd.toLocaleString("vi-VN")}đ nằm trong ngưỡng giao dịch thông thường (< 10 triệu).`,
      severity: "safe",
    });
  }

  // Yếu tố 2: Người nhận mới / quen & Mule Radar
  if (isKnownTrustedPayee) {
    factors.push({
      id: "payee",
      label: "Người nhận Tin cậy",
      points: 0,
      detail: "Tài khoản đã nằm trong Danh bạ Tin cậy (Verified Payee).",
      severity: "safe",
    });
  } else {
    const mulePts = Math.min(45, muleRadar ? muleRadar.scoreBoost : 12);
    rawScore += mulePts;
    factors.push({
      id: "payee",
      label: muleRadar?.suspicious ? "Mule Radar: Nghi vấn lừa đảo" : "Người nhận lần đầu",
      points: mulePts,
      detail: muleRadar?.warnings[0] ?? "Chuyển tiền tới tài khoản mới chưa có trong Danh bạ Tin cậy.",
      severity: mulePts >= 25 ? "danger" : "warn",
    });
  }

  // Yếu tố 3: Vị trí GPS (Safe Zone 500m)
  if (geoDecision.triggered) {
    rawScore += 28;
    factors.push({
      id: "gps",
      label: "Ngoài Vùng an toàn GPS",
      points: 28,
      detail: geoDecision.reason ?? "Giao dịch thực hiện ngoài bán kính Safe Zone 500m.",
      severity: "danger",
    });
  } else {
    factors.push({
      id: "gps",
      label: "Vị trí GPS (Safe Zone)",
      points: 0,
      detail: "Trong vùng an toàn hoặc chưa phát hiện lệch vị trí bất thường.",
      severity: "safe",
    });
  }

  // Yếu tố 4: Khung giờ đêm (00:00 – 05:00)
  if (curfewDecision.inCurfewWindow) {
    rawScore += 25;
    factors.push({
      id: "curfew",
      label: "Giờ giới nghiêm (00:00–05:00)",
      points: 25,
      detail: curfewDecision.reason ?? "Giao dịch ban đêm buộc khóa trễ 30s + Sinh trắc học.",
      severity: "danger",
    });
  } else {
    factors.push({
      id: "curfew",
      label: "Khung giờ giao dịch",
      points: 0,
      detail: "Giao dịch thực hiện trong khung giờ bình thường.",
      severity: "safe",
    });
  }

  // Yếu tố 5: Phân tích AI nội dung chuyển khoản
  const clampedAi = Math.max(0, Math.min(100, Math.round(aiRiskScore)));
  const aiContribution = clampedAi >= 70 ? 40 : clampedAi >= 40 ? 20 : Math.min(10, Math.round(clampedAi / 4));
  rawScore += aiContribution;
  factors.push({
    id: "ai",
    label: "Phân tích AI nội dung",
    points: aiContribution,
    detail: `Điểm rủi ro AI ngữ cảnh: ${clampedAi}/100.`,
    severity: clampedAi >= 70 ? "danger" : clampedAi >= 40 ? "warn" : "safe",
  });

  // Yếu tố bổ sung: Định danh thiết bị phần cứng (Hardware Device Binding)
  const blockedByUnboundDevice = enforceDeviceBinding && !deviceTrusted && hitsSingleBio;
  if (!deviceTrusted && hitsSingleBio) {
    rawScore += 18;
    factors.push({
      id: "device",
      label: "Thiết bị mới chưa định danh",
      points: 18,
      detail: "Giao dịch giá trị cao trên thiết bị chưa đăng ký WebAuthn Passkey tin cậy.",
      severity: "danger",
    });
  } else if (deviceTrusted) {
    factors.push({
      id: "device",
      label: "Thiết bị đã định danh an toàn",
      points: 0,
      detail: "Đã xác thực phần cứng WebAuthn Passkey (Hardware Device Binding).",
      severity: "safe",
    });
  }

  // Yếu tố bổ sung: Active Call & Anti-RAT Shield
  if (antiRat?.triggered) {
    rawScore += 30;
    factors.push({
      id: "anti-rat",
      label: "Lá chắn Active Call / Anti-RAT",
      points: 30,
      detail: antiRat.reasons[0] ?? "Phát hiện hành vi nghi bị thao túng qua cuộc gọi / chia sẻ màn hình.",
      severity: "danger",
    });
  }

  const score = Math.max(0, Math.min(100, Math.max(rawScore, clampedAi)));

  const isHighTier =
    hitsHighValue50M ||
    geoDecision.triggered ||
    curfewDecision.inCurfewWindow ||
    Boolean(antiRat?.triggered) ||
    Boolean(muleRadar?.suspicious) ||
    clampedAi >= 70 ||
    score >= 65;

  const isMediumTier = !isHighTier && (hitsSingleBio || hitsDailyBio || score >= 35);
  const tier: DynamicRiskTier = isHighTier ? "HIGH" : isMediumTier ? "MEDIUM" : "LOW";

  const requireBiometric = tier === "HIGH" || tier === "MEDIUM" || hitsSingleBio || hitsDailyBio;
  const requireCoolingDelaySeconds =
    hitsHighValue50M || curfewDecision.inCurfewWindow || geoDecision.triggered || score >= 75
      ? HIGH_RISK_COOLING_SECONDS
      : antiRat?.triggered
        ? ANTI_RAT_COOLING_SECONDS
        : 0;
  const requireGuardianPin = hitsHighValue50M || geoDecision.triggered || score >= 80;
  const requireAntiRatAttestation = Boolean(antiRat?.triggered);

  const actionSummary =
    tier === "HIGH"
      ? `RỦI RO CAO (${score}/100): Kích hoạt Khóa trễ ${Math.max(15, requireCoolingDelaySeconds)}s suy nghĩ${requireGuardianPin ? " + Mã PIN Người giám hộ" : ""} + Sinh trắc học Passkey.`
      : tier === "MEDIUM"
        ? `RỦI RO TRUNG BÌNH (${score}/100): Bắt buộc Xác thực Sinh trắc học Passkey theo Thông tư 50 NHNN.`
        : `RỦI RO THẤP (${score}/100): Mở khóa ngay mã EMVCo VietQR & Deep Link App Ngân hàng thật.`;

  return {
    score,
    tier,
    factors,
    requireBiometric,
    requireCoolingDelaySeconds,
    requireGuardianPin,
    requireAntiRatAttestation,
    blockedByUnboundDevice,
    actionSummary,
  };
}
