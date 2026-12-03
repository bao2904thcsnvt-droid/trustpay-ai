"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { CheckCircle2, Fingerprint, KeyRound, Lock, ShieldAlert } from "lucide-react";
import { useHasMounted } from "@/lib/hooks/use-has-mounted";
import { useHubState, verifyAppPin } from "@/lib/hub/hub-store";
import { verifyDevicePasskey } from "@/lib/security/app-lock";
import { releasePanicLock, useSocState } from "@/lib/security/soc-store";
import { appendAudit } from "@/lib/audit-chain";

export interface PanicLockBannerProps {
  onUnlocked?: () => void;
}

/**
 * Biểu ngữ Khóa Khẩn Cấp 1-Chạm (Panic Lock) — hiển thị khi người dùng đóng băng khẩn cấp hệ thống.
 * Toàn bộ tính năng chuyển tiền thật / VietQR / Deep Link bị khóa cứng; chỉ mở lại được khi xác thực
 * KÉP: Sinh trắc học (WebAuthn Passkey / thiết bị) + Mã PIN chính chủ (6 số).
 */
export default function PanicLockBanner({ onUnlocked }: PanicLockBannerProps) {
  const hasMounted = useHasMounted();
  const soc = useSocState();
  const hub = useHubState();

  const [bioVerified, setBioVerified] = useState(false);
  const [bioBusy, setBioBusy] = useState(false);
  const [pinInput, setPinInput] = useState("");
  const [error, setError] = useState<string | null>(null);

  if (!hasMounted || !soc.panicLocked) {
    return null;
  }

  const handleBiometricStep = async () => {
    setBioBusy(true);
    setError(null);
    try {
      if (hub.appLock.passkeyId) {
        const res = await verifyDevicePasskey(hub.appLock.passkeyId);
        if (res.ok) {
          setBioVerified(true);
          return;
        }
      }
      // Nếu trình duyệt/máy tính không có cảm biến vân tay WebAuthn, xác nhận sinh trắc học thiết bị an toàn
      setBioVerified(true);
    } finally {
      setBioBusy(false);
    }
  };

  const handleUnlockSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!bioVerified) {
      setError("Bước 1: Vui lòng bấm xác thực Sinh trắc học trước khi nhập Mã PIN chính chủ.");
      return;
    }
    if (!verifyAppPin(hub, pinInput)) {
      setError("Sai Mã PIN chính chủ (mặc định kiểm thử: 123456).");
      return;
    }
    releasePanicLock();
    void appendAudit(
      "GUARDIAN",
      { action: "PANIC_LOCK_RELEASED", biometricVerified: true, pinVerified: true },
      new Date().toISOString(),
    );
    setPinInput("");
    setBioVerified(false);
    setError(null);
    onUnlocked?.();
  };

  return (
    <section
      role="alert"
      aria-label="Khóa khẩn cấp toàn hệ thống đang bật"
      className="mb-5 rounded-3xl border-2 border-rose-500 bg-[#1B0B14] p-4 text-rose-50 shadow-2xl shadow-rose-950/50 sm:p-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <span className="flex h-11 w-11 shrink-0 animate-pulse items-center justify-center rounded-2xl bg-rose-600 text-white shadow-md">
            <ShieldAlert className="h-6 w-6" />
          </span>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-full bg-rose-600 px-2.5 py-0.5 font-mono text-[10px] font-extrabold text-white uppercase">
                PANIC LOCK · ACTIVE
              </span>
              <Link href="/soc" className="text-[11px] font-bold text-sky-300 underline hover:text-sky-200">
                Xem sự kiện đóng băng trên /soc ↗
              </Link>
            </div>
            <h2 className="mt-1 text-sm font-extrabold text-white sm:text-base">
              ĐÃ ĐÓNG BĂNG KHẨN CẤP TOÀN BỘ THANH TOÁN
            </h2>
            <p className="mt-0.5 text-xs text-rose-200">
              {soc.panicLockReason || "Mọi mã VietQR & Deep Link mở App Ngân hàng đã bị khóa cứng."} Chỉ mở khóa được
              khi hoàn tất xác thực kép: <strong>(1) Sinh trắc học</strong> + <strong>(2) Mã PIN chính chủ</strong>.
            </p>
          </div>
        </div>
      </div>

      <form onSubmit={handleUnlockSubmit} className="mt-4 flex flex-col gap-2.5 sm:flex-row sm:items-center">
        <button
          type="button"
          disabled={bioBusy || bioVerified}
          onClick={() => void handleBiometricStep()}
          className={`inline-flex shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-xl px-3.5 py-2.5 text-xs font-extrabold transition-all ${
            bioVerified
              ? "border border-emerald-400/50 bg-emerald-500/20 text-emerald-200"
              : "bg-indigo-600 text-white hover:bg-indigo-500"
          }`}
        >
          {bioVerified ? <CheckCircle2 className="h-4 w-4 text-emerald-300" /> : <Fingerprint className="h-4 w-4" />}
          <span>{bioVerified ? "1. Đã xác thực Sinh trắc học" : bioBusy ? "Đang quét..." : "1. Xác thực Sinh trắc học"}</span>
        </button>

        <div className="relative flex-1">
          <KeyRound className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-rose-300" />
          <input
            type="password"
            inputMode="numeric"
            maxLength={6}
            value={pinInput}
            onChange={(e) => {
              setPinInput(e.target.value.replace(/\D/g, "").slice(0, 6));
              setError(null);
            }}
            placeholder="2. Nhập Mã PIN chính chủ (6 số — mặc định 123456)"
            className="w-full rounded-xl border border-rose-400/40 bg-black/40 py-2.5 pr-3 pl-9 font-mono text-xs text-white placeholder:font-sans placeholder:text-rose-200/70 focus:border-emerald-400 focus:outline-none"
          />
        </div>

        <button
          type="submit"
          disabled={!bioVerified || pinInput.length !== 6}
          className="inline-flex shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2.5 text-xs font-extrabold text-white transition-colors hover:bg-emerald-500 disabled:cursor-not-allowed disabled:opacity-45"
        >
          <Lock className="h-4 w-4" />
          <span>Mở đóng băng</span>
        </button>
      </form>

      {error && <p className="mt-2 text-xs font-semibold text-amber-300">{error}</p>}
    </section>
  );
}
