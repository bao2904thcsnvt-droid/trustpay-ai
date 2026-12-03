"use client";

import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Fingerprint,
  Gauge,
  HeartHandshake,
  KeyRound,
  MapPin,
  PhoneOff,
  Radar,
  Send,
  ShieldAlert,
  ShieldCheck,
  UserCheck,
  UserPlus,
  Volume2,
} from "lucide-react";
import {
  appendSocEvent,
  bindTrustedDevice,
  CURFEW_DELAY_SECONDS,
  DEFAULT_GUARDIAN_PIN,
  setRemoteGuardianConfig,
  useSocState,
  verifyGuardianPin,
  type CurfewDecision,
  type GeoFenceDecision,
} from "@/lib/security/soc-store";
import {
  ANTI_RAT_COOLING_SECONDS,
  containsUrgentManipulationKeywords,
  evaluateAntiRatSignals,
  evaluateDynamicBankingRisk,
  evaluateMuleRadar,
  HIGH_RISK_COOLING_SECONDS,
} from "@/lib/security/tier1-banking-security";
import type { BehavioralBiometricsReport } from "@/lib/security/behavioral-biometrics";
import { evaluateSmurfingVelocity, type VelocityTransactionSample } from "@/lib/security/apex-threat-engine";
import { speakVietnameseWarning } from "@/lib/security/push-alerts";
import { useI18n } from "@/components/i18n/I18nProvider";

export interface TransferSecurityGateProps {
  sessionId: string;
  amountVnd: number;
  dailyCumulativeBeforeVnd: number;
  aiRiskScore: number;
  commandText: string;
  recipientAccountNumber?: string | null;
  recipientAccountName?: string | null;
  blacklist: readonly string[];
  isKnownTrustedPayee: boolean;
  activeCallInProgress: boolean;
  deviceTrusted: boolean;
  behavioralReport?: BehavioralBiometricsReport | null;
  recentTransactions?: readonly VelocityTransactionSample[];
  geoDecision: GeoFenceDecision;
  curfewDecision: CurfewDecision;
  biometricVerified: boolean;
  guardianPinVerified: boolean;
  curfewTimerCompleted: boolean;
  antiRatAttested: boolean;
  onGuardianPinVerified: () => void;
  onCurfewTimerCompleted: () => void;
  onAntiRatAttested: () => void;
  onAntiRatTriggeredChange?: (triggered: boolean) => void;
  onRequestBiometric: () => void;
}

/**
 * Cổng Bảo Vệ Ngân Hàng Số Tier-1 trước khi mở mã EMVCo VietQR & Deep Link App Ngân hàng:
 *  1. Bộ não Chấm điểm Rủi ro Động 5 yếu tố chuẩn QĐ 2345 & Thông tư 50 NHNN (0–100 điểm).
 *  2. Nhãn Người nhận lần đầu / Người nhận Tin cậy & Mule Radar quét tài khoản trung gian.
 *  3. Lá chắn Active Call & Anti-RAT Shield (phát hiện chuyển tab bất thường `visibilitychange`/`blur`,
 *     chia sẻ màn hình/điều khiển từ xa `navigator.webdriver` → khóa ngắt quãng 15s + cam kết chủ động).
 *  4. Khóa Geo-Fencing (ngoài 500m), Giờ giới nghiêm (00:00–05:00) & Giao dịch lớn >= 50tr.
 */
export default function TransferSecurityGate({
  sessionId,
  amountVnd,
  dailyCumulativeBeforeVnd,
  aiRiskScore,
  commandText,
  recipientAccountNumber,
  recipientAccountName,
  blacklist,
  isKnownTrustedPayee,
  activeCallInProgress,
  deviceTrusted,
  behavioralReport = null,
  recentTransactions = [],
  geoDecision,
  curfewDecision,
  biometricVerified,
  guardianPinVerified,
  curfewTimerCompleted,
  antiRatAttested,
  onGuardianPinVerified,
  onCurfewTimerCompleted,
  onAntiRatAttested,
  onAntiRatTriggeredChange,
  onRequestBiometric,
}: TransferSecurityGateProps) {
  const { money } = useI18n();
  const soc = useSocState();
  const [pinInput, setPinInput] = useState("");
  const [pinError, setPinError] = useState<string | null>(null);
  const [windowSwitchCount, setWindowSwitchCount] = useState(0);
  const [simulatedAntiRat, setSimulatedAntiRat] = useState(false);
  const [attestChecked, setAttestChecked] = useState(false);
  const loggedAntiRatRef = useRef(false);

  // Theo dõi hành vi chuyển đổi cửa sổ bất thường (`visibilitychange` / `blur`) giống đang nghe cuộc gọi Zalo/Messenger
  useEffect(() => {
    const onBlurOrHide = () => {
      if (document.visibilityState === "hidden" || !document.hasFocus()) {
        setWindowSwitchCount((prev) => prev + 1);
      }
    };
    window.addEventListener("blur", onBlurOrHide);
    document.addEventListener("visibilitychange", onBlurOrHide);
    return () => {
      window.removeEventListener("blur", onBlurOrHide);
      document.removeEventListener("visibilitychange", onBlurOrHide);
    };
  }, [sessionId]);

  const remoteAutomationDetected =
    typeof navigator !== "undefined" && Boolean((navigator as Navigator & { webdriver?: boolean }).webdriver);

  const antiRat = useMemo(
    () =>
      evaluateAntiRatSignals({
        windowSwitchCount,
        urgentPasteDetected: containsUrgentManipulationKeywords(commandText),
        remoteControlOrScreenShare: simulatedAntiRat || remoteAutomationDetected,
        activeCallInProgress,
      }),
    [windowSwitchCount, commandText, simulatedAntiRat, remoteAutomationDetected, activeCallInProgress],
  );

  const muleRadar = useMemo(
    () =>
      evaluateMuleRadar({
        accountNumber: recipientAccountNumber,
        accountName: recipientAccountName,
        commandText,
        blacklist,
        isKnownTrustedPayee,
      }),
    [recipientAccountNumber, recipientAccountName, commandText, blacklist, isKnownTrustedPayee],
  );

  const dynamicRisk = useMemo(
    () =>
      evaluateDynamicBankingRisk({
        amountVnd,
        dailyCumulativeBeforeVnd,
        isKnownTrustedPayee,
        geoDecision,
        curfewDecision,
        aiRiskScore,
        deviceTrusted,
        antiRat,
        muleRadar,
      }),
    [
      amountVnd,
      dailyCumulativeBeforeVnd,
      isKnownTrustedPayee,
      geoDecision,
      curfewDecision,
      aiRiskScore,
      deviceTrusted,
      antiRat,
      muleRadar,
    ],
  );

  // Thông báo lên cha khi Anti-RAT được kích hoạt và ghi sự kiện thật về /soc
  useEffect(() => {
    onAntiRatTriggeredChange?.(antiRat.triggered);
    if (antiRat.triggered && !loggedAntiRatRef.current) {
      loggedAntiRatRef.current = true;
      appendSocEvent({
        kind: "ANTI_RAT_ALERT",
        severity: "CRITICAL",
        title: "Active Call & Anti-RAT Shield: Phát hiện nghi vấn thao túng / chia sẻ màn hình",
        detail: antiRat.reasons.join(" | "),
        amountVnd,
      });
    }
  }, [antiRat.triggered, antiRat.reasons, amountVnd, onAntiRatTriggeredChange]);

  const requiredDelaySec = Math.max(
    curfewDecision.inCurfewWindow ? CURFEW_DELAY_SECONDS : 0,
    dynamicRisk.requireCoolingDelaySeconds,
  );
  const needsCountdown = requiredDelaySec > 0 && !curfewTimerCompleted;
  const countdownKey = `${sessionId}:${requiredDelaySec}`;
  const [countdownState, setCountdownState] = useState<{ key: string; remain: number } | null>(null);
  const secondsLeft = needsCountdown
    ? countdownState?.key === countdownKey
      ? countdownState.remain
      : requiredDelaySec
    : 0;

  useEffect(() => {
    if (!needsCountdown) {
      return;
    }
    const startedAt = Date.now();
    const totalMs = requiredDelaySec * 1000;
    const interval = window.setInterval(() => {
      const elapsed = Date.now() - startedAt;
      const remain = Math.max(0, Math.ceil((totalMs - elapsed) / 1000));
      setCountdownState({ key: countdownKey, remain });
      if (remain <= 0) {
        window.clearInterval(interval);
        onCurfewTimerCompleted();
      }
    }, 250);
    return () => window.clearInterval(interval);
  }, [countdownKey, needsCountdown, requiredDelaySec, onCurfewTimerCompleted]);

  const [remoteOtpBusy, setRemoteOtpBusy] = useState(false);
  const [remoteOtpInfo, setRemoteOtpInfo] = useState<string | null>(null);
  const [remoteOtpPreview, setRemoteOtpPreview] = useState<string | null>(null);
  const seniorVoiceSpokenRef = useRef<string | null>(null);

  const seniorShieldTriggered =
    soc.seniorShield.enabled && !isKnownTrustedPayee && amountVnd > soc.seniorShield.maxStrangerTransferVnd;

  useEffect(() => {
    if (
      seniorShieldTriggered &&
      soc.seniorShield.voiceGuidanceEnabled &&
      seniorVoiceSpokenRef.current !== sessionId
    ) {
      seniorVoiceSpokenRef.current = sessionId;
      speakVietnameseWarning(
        `Chú ý! Chế độ bảo vệ người cao tuổi đang bật. Giao dịch ${amountVnd.toLocaleString("vi-VN")} đồng cho người nhận lần đầu cần gọi điện cho người thân xác nhận mã duyệt trước khi chuyển.`,
      );
    }
  }, [seniorShieldTriggered, soc.seniorShield.voiceGuidanceEnabled, sessionId, amountVnd]);

  const handleRequestRemoteGuardianOtp = async () => {
    setRemoteOtpBusy(true);
    setRemoteOtpInfo(null);
    setPinError(null);
    try {
      const res = await fetch("/api/security/guardian-alert", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          eventType: seniorShieldTriggered ? "SENIOR_SHIELD_APPROVAL" : "HIGH_RISK_TRANSFER",
          sessionId,
          guardianName: soc.remoteGuardian.guardianName,
          amountVnd,
          recipient: recipientAccountName || recipientAccountNumber || "Người nhận mới",
          reason: seniorShieldTriggered
            ? `Senior Shield: vượt hạn mức người lạ (${soc.seniorShield.maxStrangerTransferVnd.toLocaleString("vi-VN")}đ).`
            : `Giao dịch rủi ro cao (${dynamicRisk.score}/100) cần phê duyệt từ xa.`,
          gps: soc.lastKnownGps,
        }),
      });
      const json = (await res.json()) as { ok?: boolean; message?: string; previewOtp?: string | null };
      if (json.ok) {
        setRemoteGuardianConfig({ lastAlertAt: new Date().toISOString() });
        setRemoteOtpInfo(json.message ?? "Đã gửi mã duyệt 6 số tới Người giám hộ.");
        setRemoteOtpPreview(json.previewOtp ?? null);
        appendSocEvent({
          kind: "REMOTE_GUARDIAN",
          severity: "WARNING",
          title: `Gửi yêu cầu OTP Người giám hộ từ xa (${amountVnd.toLocaleString("vi-VN")}đ)`,
          detail: json.message ?? "Đã phát cảnh báo phê duyệt từ xa.",
          amountVnd,
        });
      } else {
        setRemoteOtpInfo("Không gửi được yêu cầu duyệt từ xa lúc này.");
      }
    } catch {
      setRemoteOtpInfo("Lỗi kết nối tới /api/security/guardian-alert.");
    } finally {
      setRemoteOtpBusy(false);
    }
  };

  const handleVerifyGuardianPin = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (verifyGuardianPin(soc, pinInput)) {
      setPinInput("");
      setPinError(null);
      onGuardianPinVerified();
      return;
    }
    // Hỗ trợ xác minh bằng Mã OTP 6 số gửi từ xa qua Telegram/Webhook Người giám hộ
    try {
      const res = await fetch("/api/security/guardian-alert", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ sessionId, otp: pinInput }),
      });
      const json = (await res.json()) as { valid?: boolean; reason?: string };
      if (json.valid) {
        setPinInput("");
        setPinError(null);
        setRemoteOtpPreview(null);
        onGuardianPinVerified();
        return;
      }
    } catch {
      // ignore and fall through to error
    }
    setPinError(`Sai Mã PIN hoặc Mã OTP Người giám hộ (PIN mặc định kiểm thử: ${DEFAULT_GUARDIAN_PIN}).`);
  };

  const behavioralAnomaly = behavioralReport?.riskLevel === "ANOMALY";
  const smurfingReport = useMemo(
    () =>
      evaluateSmurfingVelocity({
        proposedAmountVnd: amountVnd,
        proposedRecipient: recipientAccountName || recipientAccountNumber,
        recentTransactions,
      }),
    [amountVnd, recipientAccountName, recipientAccountNumber, recentTransactions],
  );
  const guardianRequired =
    geoDecision.triggered ||
    dynamicRisk.requireGuardianPin ||
    seniorShieldTriggered ||
    behavioralAnomaly ||
    smurfingReport.requireHardLock;
  const guardianPending = guardianRequired && !guardianPinVerified;
  const delayPending = requiredDelaySec > 0 && !curfewTimerCompleted;
  const bioPending =
    (curfewDecision.inCurfewWindow ||
      dynamicRisk.requireBiometric ||
      behavioralAnomaly ||
      smurfingReport.triggered) &&
    !biometricVerified;
  const antiRatPending = antiRat.triggered && !antiRatAttested;
  const allCleared = !guardianPending && !delayPending && !bioPending && !antiRatPending;

  const tierColors =
    dynamicRisk.tier === "HIGH"
      ? {
          border: "border-rose-300 bg-gradient-to-br from-rose-50 via-amber-50/60 to-white",
          badge: "bg-rose-600 text-white",
          bar: "bg-rose-600",
        }
      : dynamicRisk.tier === "MEDIUM"
        ? {
            border: "border-amber-300 bg-gradient-to-br from-amber-50/80 to-white",
            badge: "bg-amber-600 text-white",
            bar: "bg-amber-500",
          }
        : {
            border: "border-emerald-200 bg-emerald-50/60",
            badge: "bg-emerald-600 text-white",
            bar: "bg-emerald-500",
          };

  return (
    <section
      id="tp-transfer-security-gate"
      aria-label="Bộ não chấm điểm rủi ro động và cổng bảo vệ Tier-1"
      className={`rounded-3xl border p-4 shadow-xs sm:p-5 ${allCleared ? "border-emerald-200 bg-emerald-50/70" : tierColors.border}`}
    >
      {/* 1. Đầu thẻ Dynamic Risk Engine 5 yếu tố */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-2.5">
          <span
            className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl text-white shadow-xs ${
              allCleared ? "bg-emerald-600" : dynamicRisk.tier === "HIGH" ? "bg-rose-600" : "bg-amber-600"
            }`}
          >
            {allCleared ? <ShieldCheck className="h-5 w-5" /> : <Gauge className="h-5 w-5" />}
          </span>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-sm font-extrabold text-slate-900">
                Dynamic Risk Engine (QĐ 2345 &amp; Thông tư 50 NHNN)
              </h3>
              <span className={`rounded-full px-2.5 py-0.5 font-mono text-[11px] font-extrabold ${tierColors.badge}`}>
                {dynamicRisk.score}/100 · {dynamicRisk.tier}
              </span>
            </div>
            <p className="mt-0.5 text-xs text-slate-700">{dynamicRisk.actionSummary}</p>
          </div>
        </div>

        {/* Nhãn Người nhận lần đầu / Tin cậy & Trạng thái Thiết bị */}
        <div className="flex flex-wrap items-center gap-1.5">
          {isKnownTrustedPayee ? (
            <span className="inline-flex items-center gap-1 rounded-full border border-emerald-300 bg-emerald-100 px-2.5 py-1 text-[11px] font-extrabold text-emerald-800">
              <UserCheck className="h-3.5 w-3.5" />
              Người nhận Tin cậy
            </span>
          ) : recipientAccountNumber ? (
            <span className="inline-flex items-center gap-1 rounded-full border border-amber-300 bg-amber-100 px-2.5 py-1 text-[11px] font-extrabold text-amber-900">
              <UserPlus className="h-3.5 w-3.5" />
              Người nhận lần đầu
            </span>
          ) : null}

          <span
            className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-bold ${
              deviceTrusted
                ? "border border-emerald-200 bg-emerald-50 text-emerald-800"
                : "border border-amber-300 bg-amber-50 text-amber-900"
            }`}
          >
            <Fingerprint className="h-3.5 w-3.5" />
            {deviceTrusted ? "Thiết bị tin cậy" : "Thiết bị chưa định danh"}
          </span>
        </div>
      </div>

      {/* Thanh điểm số 5 yếu tố */}
      <div className="mt-3">
        <div className="h-2 w-full overflow-hidden rounded-full bg-slate-200">
          <div
            className={`h-full rounded-full transition-all ${tierColors.bar}`}
            style={{ width: `${Math.max(4, dynamicRisk.score)}%` }}
          />
        </div>
        <div className="mt-2.5 flex flex-wrap gap-1.5">
          {dynamicRisk.factors.map((f) => (
            <span
              key={f.id}
              title={f.detail}
              className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-semibold ${
                f.severity === "danger"
                  ? "border-rose-200 bg-rose-100/80 text-rose-900"
                  : f.severity === "warn"
                    ? "border-amber-200 bg-amber-100/80 text-amber-900"
                    : "border-emerald-200 bg-white text-emerald-800"
              }`}
            >
              <span>{f.label}</span>
              <span className="font-mono font-extrabold">{f.points > 0 ? `+${f.points}` : "0"}</span>
            </span>
          ))}
        </div>
      </div>

      {/* 2. Cảnh báo Mule Radar (khi có nghi vấn tài khoản trung gian) */}
      {muleRadar.warnings.length > 0 && (
        <div className="mt-3 rounded-2xl border border-amber-200 bg-white/90 p-3">
          <p className="flex items-center gap-1.5 text-xs font-extrabold text-amber-900">
            <Radar className="h-4 w-4 text-amber-600" />
            <span>Mule Radar · Rà soát Người nhận ({money(amountVnd)})</span>
          </p>
          <ul className="mt-1 space-y-0.5 text-[11px] text-slate-700">
            {muleRadar.warnings.map((w) => (
              <li key={w}>• {w}</li>
            ))}
          </ul>
        </div>
      )}

      {/* 3. Lá chắn Active Call & Anti-RAT Shield (Chống lừa đảo cuộc gọi / chia sẻ màn hình) */}
      <div className="mt-3 rounded-2xl border border-slate-200 bg-white p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <PhoneOff className={`h-4 w-4 shrink-0 ${antiRat.triggered ? "text-rose-600" : "text-emerald-600"}`} />
            <p className="text-xs font-extrabold text-slate-900">
              Lá chắn Active Call &amp; Anti-RAT Shield
              {windowSwitchCount > 0 && (
                <span className="ml-1.5 font-mono text-[10px] font-bold text-slate-500">
                  (Đổi cửa sổ: {windowSwitchCount} lần)
                </span>
              )}
            </p>
          </div>
          {!antiRat.triggered && (
            <button
              type="button"
              onClick={() => setSimulatedAntiRat(true)}
              className="cursor-pointer rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1 text-[10px] font-bold text-rose-700 hover:bg-rose-100"
            >
              Mô phỏng phát hiện Cuộc gọi / Chia sẻ màn hình
            </button>
          )}
        </div>

        {antiRat.triggered ? (
          <div className="mt-2.5 space-y-2.5">
            <ul className="space-y-1 text-[11px] font-medium text-rose-800">
              {antiRat.reasons.map((r) => (
                <li key={r} className="flex items-start gap-1.5">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-600" />
                  <span>{r}</span>
                </li>
              ))}
            </ul>

            {antiRatAttested ? (
              <span className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-bold text-emerald-800">
                <CheckCircle2 className="h-4 w-4" />
                Đã xác nhận an toàn không bị thao túng qua cuộc gọi / chia sẻ màn hình
              </span>
            ) : (
              <div className="space-y-2 rounded-xl border border-rose-200 bg-rose-50/70 p-3">
                <label className="flex cursor-pointer items-start gap-2 text-xs font-semibold text-rose-950">
                  <input
                    type="checkbox"
                    checked={attestChecked}
                    onChange={(e) => setAttestChecked(e.target.checked)}
                    className="mt-0.5 h-4 w-4 accent-rose-600"
                  />
                  <span>{antiRat.attestationPrompt}</span>
                </label>
                <button
                  type="button"
                  disabled={!attestChecked || delayPending}
                  onClick={onAntiRatAttested}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-rose-600 px-3.5 py-2 text-xs font-extrabold text-white transition-colors hover:bg-rose-700 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <ShieldAlert className="h-4 w-4" />
                  <span>
                    {delayPending
                      ? `Chờ hết khóa ngắt quãng (${secondsLeft}s / ${Math.max(ANTI_RAT_COOLING_SECONDS, requiredDelaySec)}s)`
                      : "Xác nhận chủ động & Mở khóa"}
                  </span>
                </button>
              </div>
            )}
          </div>
        ) : (
          <p className="mt-1 text-[11px] text-slate-600">
            Đang giám sát chuyển đổi cửa sổ bất thường, dán nội dung hối thúc và dấu hiệu chia sẻ màn hình từ xa — chưa phát hiện thao túng.
          </p>
        )}
      </div>

      {/* 4. Định danh thiết bị nhanh nếu giao dịch >= 10tr trên thiết bị chưa định danh */}
      {!deviceTrusted && amountVnd >= 10_000_000 && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-amber-300 bg-amber-50 p-3">
          <p className="text-xs font-semibold text-amber-950">
            Thiết bị này chưa định danh phần cứng WebAuthn cho giao dịch lớn ({money(amountVnd)}).
          </p>
          <button
            type="button"
            onClick={() => bindTrustedDevice({ label: "Thiết bị đã định danh an toàn" })}
            className="cursor-pointer rounded-xl bg-slate-900 px-3 py-1.5 text-[11px] font-extrabold text-white hover:bg-slate-800"
          >
            Định danh thiết bị ngay
          </button>
        </div>
      )}

      {/* 4b. APEX 1: Cảnh báo Chia nhỏ lệnh lách ngưỡng 10 triệu (Smurfing / Velocity Shield) */}
      {smurfingReport.triggered && (
        <div className="mt-3 rounded-2xl border border-rose-400 bg-rose-50 p-3.5 text-rose-950">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="flex items-center gap-1.5 text-xs font-extrabold">
              <ShieldAlert className="h-4 w-4 text-rose-600" />
              APEX Velocity &amp; Smurfing Shield (Chống chia nhỏ lệnh lách QĐ 2345 / TT 50)
            </p>
            <span className="rounded-full bg-rose-600 px-2.5 py-0.5 font-mono text-[10px] font-extrabold text-white">
              {smurfingReport.riskScore}/100 · {smurfingReport.riskLevel}
            </span>
          </div>
          <p className="mt-1 text-[11px] font-semibold">{smurfingReport.summary}</p>
          {smurfingReport.patterns.length > 0 && (
            <ul className="mt-1.5 list-disc space-y-0.5 pl-4 text-[11px]">
              {smurfingReport.patterns.map((p, idx) => (
                <li key={idx}>{p}</li>
              ))}
            </ul>
          )}
        </div>
      )}

      {/* 5. Cổng Khóa trễ suy nghĩ (15s/30s), Sinh trắc học & Mã PIN Người giám hộ */}
      {(guardianRequired || requiredDelaySec > 0 || bioPending) && (
        <div className="mt-3 space-y-3">
          {guardianRequired && (
            <div className="rounded-2xl border border-rose-200 bg-white p-3.5">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-start gap-2">
                  <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
                  <div>
                    <p className="text-xs font-extrabold text-rose-900">
                      {seniorShieldTriggered
                        ? `Senior Shield: Chuyển người lạ vượt ngưỡng ${soc.seniorShield.maxStrangerTransferVnd.toLocaleString("vi-VN")}đ`
                        : behavioralAnomaly
                          ? `Cảnh báo Sinh trắc Hành vi (${behavioralReport?.score ?? 0}/100) — Bắt buộc xác nhận Người giám hộ`
                          : geoDecision.triggered
                            ? `Cảnh báo ngoài Vùng an toàn (${geoDecision.distanceMeters?.toLocaleString("vi-VN")}m > 500m)`
                            : `Giao dịch rủi ro CAO (${dynamicRisk.score}/100) — Bắt buộc Mã PIN / OTP Người giám hộ`}
                    </p>
                    <p className="mt-0.5 text-[11px] leading-relaxed text-slate-600">
                      {seniorShieldTriggered
                        ? "Chế độ Bảo vệ Người cao tuổi đang khóa giao dịch này. Hãy gọi điện trực tiếp cho người thân lấy mã duyệt 6 số."
                        : behavioralAnomaly
                          ? behavioralReport?.summary
                          : geoDecision.reason ??
                            "Yêu cầu xác nhận Mã PIN hoặc Mã OTP từ xa của Người giám hộ trước khi mở mã VietQR chuyển tiền thật."}
                    </p>
                  </div>
                </div>
                {guardianPinVerified && (
                  <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-0.5 text-[11px] font-bold text-emerald-800">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    Đã duyệt PIN
                  </span>
                )}
              </div>

              {!guardianPinVerified && (
                <div className="mt-3 space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={remoteOtpBusy}
                      onClick={() => void handleRequestRemoteGuardianOtp()}
                      className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-[11px] font-bold text-emerald-800 hover:bg-emerald-100 disabled:opacity-60"
                    >
                      <Send className="h-3.5 w-3.5" />
                      {remoteOtpBusy ? "Đang gửi Telegram..." : "Gửi mã duyệt 6 số tới Người thân (Telegram/Webhook)"}
                    </button>
                    {seniorShieldTriggered && (
                      <button
                        type="button"
                        onClick={() =>
                          speakVietnameseWarning(
                            `Bác đang chuyển ${amountVnd.toLocaleString("vi-VN")} đồng cho người lạ. Hãy gọi điện xác nhận với con cháu trước khi tiếp tục.`,
                          )
                        }
                        className="inline-flex cursor-pointer items-center gap-1 rounded-xl border border-indigo-200 bg-indigo-50 px-2.5 py-1.5 text-[11px] font-bold text-indigo-700"
                      >
                        <Volume2 className="h-3.5 w-3.5" />
                        Đọc to cảnh báo
                      </button>
                    )}
                    {behavioralReport && (
                      <span
                        className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[10px] font-bold ${
                          behavioralReport.riskLevel === "ANOMALY"
                            ? "bg-rose-100 text-rose-800"
                            : behavioralReport.riskLevel === "ELEVATED"
                              ? "bg-amber-100 text-amber-800"
                              : "bg-emerald-100 text-emerald-800"
                        }`}
                      >
                        <HeartHandshake className="h-3 w-3" />
                        Hành vi: {behavioralReport.riskLevel} ({behavioralReport.score}/100)
                      </span>
                    )}
                  </div>
                  {remoteOtpInfo && (
                    <p className="rounded-xl bg-emerald-50 px-3 py-1.5 text-[11px] font-medium text-emerald-900">
                      {remoteOtpInfo}
                      {remoteOtpPreview ? ` · Mã xem trước: ${remoteOtpPreview}` : ""}
                    </p>
                  )}
                  <form onSubmit={(e) => void handleVerifyGuardianPin(e)} className="flex flex-col gap-2 sm:flex-row">
                    <div className="relative flex-1">
                      <KeyRound className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-rose-600" />
                      <input
                        type="password"
                        inputMode="numeric"
                        maxLength={6}
                        value={pinInput}
                        onChange={(e) => {
                          setPinInput(e.target.value.replace(/\D/g, "").slice(0, 6));
                          setPinError(null);
                        }}
                        placeholder={`Nhập Mã PIN hoặc OTP 6 số Người giám hộ (mặc định ${DEFAULT_GUARDIAN_PIN})`}
                        className="w-full rounded-xl border border-rose-200 bg-rose-50/40 py-2 pr-3 pl-9 font-mono text-xs text-slate-900 focus:border-rose-500 focus:bg-white focus:outline-none"
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={pinInput.length !== 6}
                      className="inline-flex shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-rose-600 px-4 py-2 text-xs font-extrabold text-white shadow-xs transition-colors hover:bg-rose-700 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <span>Xác nhận PIN / OTP</span>
                    </button>
                  </form>
                </div>
              )}
              {pinError && <p className="mt-1.5 text-[11px] font-semibold text-rose-700">{pinError}</p>}
            </div>
          )}

          {(requiredDelaySec > 0 || dynamicRisk.requireBiometric) && (
            <div className="rounded-2xl border border-indigo-200 bg-white p-3.5">
              <div className="flex flex-wrap items-center gap-2.5">
                {requiredDelaySec > 0 && (
                  <div
                    className={`inline-flex items-center gap-2 rounded-xl border px-3 py-2 text-xs font-bold ${
                      curfewTimerCompleted
                        ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                        : "border-amber-300 bg-amber-50 text-amber-900"
                    }`}
                  >
                    <Clock className="h-4 w-4 shrink-0" />
                    {curfewTimerCompleted ? (
                      <span>✓ Đã hoàn tất {requiredDelaySec} giây khóa suy nghĩ</span>
                    ) : (
                      <span className="tp-num">
                        Đang khóa trễ an toàn: <strong>{secondsLeft}s</strong> /{" "}
                        {Math.min(HIGH_RISK_COOLING_SECONDS, requiredDelaySec)}s
                      </span>
                    )}
                  </div>
                )}

                {!biometricVerified ? (
                  <button
                    type="button"
                    onClick={onRequestBiometric}
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-2 text-xs font-extrabold text-white shadow-xs transition-colors hover:bg-indigo-700"
                  >
                    <Fingerprint className="h-4 w-4" />
                    <span>Xác thực Sinh trắc học Passkey (TT 50 NHNN)</span>
                  </button>
                ) : (
                  <span className="inline-flex items-center gap-1 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-bold text-emerald-800">
                    <CheckCircle2 className="h-4 w-4" />
                    Đã xác thực Sinh trắc học
                  </span>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
