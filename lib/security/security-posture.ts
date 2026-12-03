import type { HubState } from "@/lib/hub/hub-store";
import type { SocState } from "@/lib/security/soc-store";

/**
 * TrustPay AI — APEX 2: Live OWASP MASVS & Thông tư 50 NHNN Security Posture Auditor
 * Đánh giá sức khỏe bảo mật thiết bị theo thời gian thực (0–100%) trên 8 lớp phòng vệ thật.
 */

export interface SecurityPostureCheck {
  id:
    | "device-binding"
    | "app-lock"
    | "safe-zone"
    | "duress-pin"
    | "e2ee-cloud-sync"
    | "remote-guardian"
    | "senior-shield"
    | "push-offline";
  title: string;
  standard: string;
  weight: number;
  passed: boolean;
  remediation: string;
}

export interface SecurityPostureReport {
  score: number;
  grade: "A+" | "A" | "B" | "C" | "D";
  passedCount: number;
  totalChecks: number;
  checks: SecurityPostureCheck[];
}

export function evaluateSecurityPosture(input: {
  soc: SocState;
  hub: HubState;
  offlineSwReady?: boolean;
}): SecurityPostureReport {
  const { soc, hub, offlineSwReady = false } = input;

  const checks: SecurityPostureCheck[] = [
    {
      id: "device-binding",
      title: "Định danh thiết bị phần cứng (WebAuthn Passkey)",
      standard: "TT 50 NHNN · OWASP MASVS-AUTH-2",
      weight: 18,
      passed: Boolean(soc.trustedDevice.bound || hub.appLock.passkeyId),
      remediation: "Mở Cài đặt Khóa Ứng dụng → bấm 'Định danh thiết bị phần cứng' bằng Vân tay/FaceID.",
    },
    {
      id: "app-lock",
      title: "Khóa ứng dụng chính chủ (PIN 6 số / Sinh trắc học)",
      standard: "OWASP MASVS-AUTH-1",
      weight: 14,
      passed: hub.appLock.enabled,
      remediation: "Bật Khóa ứng dụng để bảo vệ mã VietQR và thao tác nhạy cảm.",
    },
    {
      id: "safe-zone",
      title: "Vùng an toàn GPS (Geo-Fencing 500m)",
      standard: "Tier-1 Core Banking · Anti-Coercion",
      weight: 14,
      passed: Boolean(soc.safeZone?.enabled),
      remediation: "Đặt tọa độ Nhà riêng / Cơ quan làm Vùng an toàn để tự khóa giao dịch lạ >= 3 triệu ngoài vùng.",
    },
    {
      id: "duress-pin",
      title: "Két sắt mồi khẩn cấp (Duress PIN + SOS GPS)",
      standard: "Anti-Extortion Defense",
      weight: 14,
      passed: Boolean(soc.duressPinHash),
      remediation: "Thiết lập Mã PIN Khẩn cấp (khác PIN chính) để mở Ví mồi 350.000đ & bắn GPS SOS khi bị khống chế.",
    },
    {
      id: "e2ee-cloud-sync",
      title: "Đồng bộ Đám mây E2EE AES-256-GCM (Cross-Device Panic Lock)",
      standard: "OWASP MASVS-CRYPTO-1",
      weight: 12,
      passed: Boolean(soc.cloudSync.syncCode && soc.cloudSync.syncCode.length >= 8),
      remediation: "Thiết lập Mã Két Đồng Bộ (≥ 8 ký tự) ở tab Cloud Sync để khóa khẩn cấp xuyên suốt 2 điện thoại.",
    },
    {
      id: "remote-guardian",
      title: "Người giám hộ từ xa (Telegram / Webhook OTP)",
      standard: "Multi-Party Family Defense",
      weight: 10,
      passed: soc.remoteGuardian.enabled && Boolean(soc.remoteGuardian.guardianName.trim()),
      remediation: "Cấu hình tên & kênh liên lạc Người thân Giám hộ để nhận mã OTP duyệt giao dịch rủi ro cao.",
    },
    {
      id: "senior-shield",
      title: "Bảo vệ Người cao tuổi / Giọng nói cảnh báo tiếng Việt",
      standard: "Inclusive Financial Safety",
      weight: 8,
      passed: soc.seniorShield.enabled || soc.seniorShield.voiceGuidanceEnabled,
      remediation: "Bật Senior Shield hoặc Giọng nói cảnh báo tiếng Việt để chống thao túng tâm lý.",
    },
    {
      id: "push-offline",
      title: "Thông báo Đẩy & Lá chắn Ngoại tuyến (PWA Offline SW)",
      standard: "OWASP MASVS-RESILIENCE",
      weight: 10,
      passed: soc.cloudSync.pushAlertsEnabled || offlineSwReady,
      remediation: "Bật Thông báo Đẩy (Push Alerts) để nhận cảnh báo biến động số dư & Panic Lock tức thì.",
    },
  ];

  const score = checks.reduce((sum, item) => sum + (item.passed ? item.weight : 0), 0);
  const passedCount = checks.filter((c) => c.passed).length;
  const grade: SecurityPostureReport["grade"] =
    score >= 90 ? "A+" : score >= 75 ? "A" : score >= 55 ? "B" : score >= 35 ? "C" : "D";

  return {
    score,
    grade,
    passedCount,
    totalChecks: checks.length,
    checks,
  };
}
