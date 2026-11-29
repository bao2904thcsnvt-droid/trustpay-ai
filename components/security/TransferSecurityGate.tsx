"use client";

import { useEffect, useState, type FormEvent } from "react";
import { CheckCircle2, Clock, Fingerprint, KeyRound, MapPin, ShieldAlert } from "lucide-react";
import {
  CURFEW_DELAY_SECONDS,
  DEFAULT_GUARDIAN_PIN,
  useSocState,
  verifyGuardianPin,
  type CurfewDecision,
  type GeoFenceDecision,
} from "@/lib/security/soc-store";
import { useI18n } from "@/components/i18n/I18nProvider";

export interface TransferSecurityGateProps {
  sessionId: string;
  amountVnd: number;
  geoDecision: GeoFenceDecision;
  curfewDecision: CurfewDecision;
  biometricVerified: boolean;
  guardianPinVerified: boolean;
  curfewTimerCompleted: boolean;
  onGuardianPinVerified: () => void;
  onCurfewTimerCompleted: () => void;
  onRequestBiometric: () => void;
}

/**
 * Cổng khóa bảo mật thực tế trước khi mở mã EMVCo VietQR & Deep Link App Ngân hàng:
 *  1. Geo-Fencing: Giao dịch >= 3.000.000đ ngoài Vùng an toàn (bán kính 500m) → nâng rủi ro CAO + bắt buộc nhập Mã PIN Người giám hộ.
 *  2. Curfew Time-Lock: Giao dịch trong khung 00:00 – 05:00 sáng → bắt buộc đếm ngược 30 giây suy nghĩ + Xác thực sinh trắc học.
 */
export default function TransferSecurityGate({
  sessionId,
  amountVnd,
  geoDecision,
  curfewDecision,
  biometricVerified,
  guardianPinVerified,
  curfewTimerCompleted,
  onGuardianPinVerified,
  onCurfewTimerCompleted,
  onRequestBiometric,
}: TransferSecurityGateProps) {
  const { money } = useI18n();
  const soc = useSocState();
  const [pinInput, setPinInput] = useState("");
  const [pinError, setPinError] = useState<string | null>(null);
  const [secondsLeft, setSecondsLeft] = useState<number>(() =>
    curfewDecision.inCurfewWindow && !curfewTimerCompleted ? CURFEW_DELAY_SECONDS : 0,
  );

  // Đếm ngược 30 giây suy nghĩ khi giao dịch rơi vào Giờ giới nghiêm (00:00 – 05:00 sáng)
  useEffect(() => {
    if (!curfewDecision.inCurfewWindow || curfewTimerCompleted) {
      return;
    }
    const startedAt = Date.now();
    const totalMs = CURFEW_DELAY_SECONDS * 1000;
    const interval = window.setInterval(() => {
      const elapsed = Date.now() - startedAt;
      const remain = Math.max(0, Math.ceil((totalMs - elapsed) / 1000));
      setSecondsLeft(remain);
      if (remain <= 0) {
        window.clearInterval(interval);
        onCurfewTimerCompleted();
      }
    }, 250);
    return () => window.clearInterval(interval);
  }, [sessionId, curfewDecision.inCurfewWindow, curfewTimerCompleted, onCurfewTimerCompleted]);

  if (!geoDecision.triggered && !curfewDecision.inCurfewWindow) {
    return null;
  }

  const handleVerifyGuardianPin = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (verifyGuardianPin(soc, pinInput)) {
      setPinInput("");
      setPinError(null);
      onGuardianPinVerified();
    } else {
      setPinError(`Sai Mã PIN Người giám hộ (mặc định kiểm thử: ${DEFAULT_GUARDIAN_PIN}).`);
    }
  };

  const geoPending = geoDecision.triggered && !guardianPinVerified;
  const curfewDelayPending = curfewDecision.inCurfewWindow && !curfewTimerCompleted;
  const curfewBioPending = curfewDecision.inCurfewWindow && !biometricVerified;
  const allCleared = !geoPending && !curfewDelayPending && !curfewBioPending;

  return (
    <section
      id="tp-transfer-security-gate"
      aria-label="Khóa giao dịch theo vị trí và giờ giới nghiêm"
      className={`rounded-3xl border p-4 shadow-xs sm:p-5 ${
        allCleared
          ? "border-emerald-200 bg-emerald-50/70"
          : "border-rose-300 bg-gradient-to-br from-rose-50 via-amber-50/70 to-white"
      }`}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <span
            className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl text-white shadow-xs ${
              allCleared ? "bg-emerald-600" : "bg-rose-600"
            }`}
          >
            {allCleared ? <CheckCircle2 className="h-5 w-5" /> : <ShieldAlert className="h-5 w-5" />}
          </span>
          <div>
            <h3 className="text-sm font-extrabold text-slate-900">
              {allCleared
                ? "Đã mở khóa Vùng an toàn & Giờ giới nghiêm — Sẵn sàng chuyển tiền thật"
                : "Khóa Bảo Vệ Nâng Cao (Geo-Fencing & Giờ Giới Nghiêm)"}
            </h3>
            <p className="text-xs text-slate-600">
              Giao dịch thật: <strong className="tp-num text-slate-900">{money(amountVnd)}</strong> · VietQR &amp; Deep
              Link ngân hàng chỉ mở sau khi hoàn tất xác thực bên dưới.
            </p>
          </div>
        </div>
      </div>

      <div className="mt-3.5 space-y-3">
        {/* 1. Cổng Geo-Fencing (ngoài bán kính 500m & >= 3.000.000đ) */}
        {geoDecision.triggered && (
          <div className="rounded-2xl border border-rose-200 bg-white p-3.5">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-start gap-2">
                <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
                <div>
                  <p className="text-xs font-extrabold text-rose-900">
                    Cảnh báo ngoài Vùng an toàn ({geoDecision.distanceMeters?.toLocaleString("vi-VN")}m &gt; 500m) —
                    Nâng mức rủi ro lên CAO
                  </p>
                  <p className="mt-0.5 text-[11px] leading-relaxed text-slate-600">{geoDecision.reason}</p>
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
              <form onSubmit={handleVerifyGuardianPin} className="mt-3 flex flex-col gap-2 sm:flex-row">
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
                    placeholder={`Nhập Mã PIN Người giám hộ (6 số — mặc định ${DEFAULT_GUARDIAN_PIN})`}
                    className="w-full rounded-xl border border-rose-200 bg-rose-50/40 py-2 pr-3 pl-9 font-mono text-xs text-slate-900 focus:border-rose-500 focus:bg-white focus:outline-none"
                  />
                </div>
                <button
                  type="submit"
                  disabled={pinInput.length !== 6}
                  className="inline-flex shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-rose-600 px-4 py-2 text-xs font-extrabold text-white shadow-xs transition-colors hover:bg-rose-700 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <span>Xác nhận PIN Người giám hộ</span>
                </button>
              </form>
            )}
            {pinError && <p className="mt-1.5 text-[11px] font-semibold text-rose-700">{pinError}</p>}
          </div>
        )}

        {/* 2. Cổng Giờ giới nghiêm ban đêm (00:00 – 05:00 sáng: 30s suy nghĩ + Sinh trắc học) */}
        {curfewDecision.inCurfewWindow && (
          <div className="rounded-2xl border border-indigo-200 bg-white p-3.5">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-start gap-2">
                <Clock className="mt-0.5 h-4 w-4 shrink-0 text-indigo-600" />
                <div>
                  <p className="text-xs font-extrabold text-indigo-950">
                    Khóa trễ Giờ giới nghiêm ban đêm (00:00 – 05:00 sáng)
                  </p>
                  <p className="mt-0.5 text-[11px] leading-relaxed text-slate-600">{curfewDecision.reason}</p>
                </div>
              </div>
              {curfewTimerCompleted && biometricVerified && (
                <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-0.5 text-[11px] font-bold text-emerald-800">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Đã mở khóa
                </span>
              )}
            </div>

            <div className="mt-3 flex flex-wrap items-center gap-2.5">
              <div
                className={`inline-flex items-center gap-2 rounded-xl border px-3 py-2 text-xs font-bold ${
                  curfewTimerCompleted
                    ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                    : "border-amber-300 bg-amber-50 text-amber-900"
                }`}
              >
                <Clock className="h-4 w-4 shrink-0" />
                {curfewTimerCompleted ? (
                  <span>✓ Đã hoàn tất 30 giây suy nghĩ</span>
                ) : (
                  <span className="tp-num">
                    Đang khóa trễ suy nghĩ: <strong>{secondsLeft}s</strong> / {CURFEW_DELAY_SECONDS}s
                  </span>
                )}
              </div>

              {!biometricVerified ? (
                <button
                  type="button"
                  onClick={onRequestBiometric}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-2 text-xs font-extrabold text-white shadow-xs transition-colors hover:bg-indigo-700"
                >
                  <Fingerprint className="h-4 w-4" />
                  <span>Xác thực Sinh trắc học (Bắt buộc giờ giới nghiêm)</span>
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
    </section>
  );
}
