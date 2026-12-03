"use client";

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ChangeEvent,
  type MouseEvent as ReactMouseEvent,
} from "react";
import {
  Camera,
  Check,
  CheckCircle2,
  ChevronDown,
  Contact,
  Copy,
  Download,
  ExternalLink,
  Fingerprint,
  Landmark,
  Loader2,
  Lock,
  QrCode,
  ShieldCheck,
  Smartphone,
  WifiOff,
} from "lucide-react";
import type { TransactionAnalysisResponse } from "@/types/trustpay";
import { findInstitution, PAYER_BANK_APPS, type PayeeInstitutionCode } from "@/lib/payments/banks";
import { buildBankTransferDeepLink } from "@/lib/payments/bank-deeplinks";
import {
  buildBankDeeplink,
  buildPayeeVietQr,
  buildVietQrImageUrl,
  ensureSepayMemo,
  removeDiacritics,
  sanitizeAccountName,
  sanitizeMemo,
  VIETQR_MEMO_MAX,
  type PayeeDetails,
} from "@/lib/payments/vietqr-builder";
import { decodeVietQr } from "@/lib/qr/vietqr-inspector";
import { parseMoneyInput } from "@/lib/wallet/format";
import { useI18n } from "@/components/i18n/I18nProvider";
import QrCodeSvg, { downloadQrPng, useQrMatrix } from "@/components/payments/QrCodeSvg";

export type HandoffState =
  | { kind: "hidden" }
  | { kind: "need-payee" }
  | { kind: "locked"; reason: "risk" | "biometric" | "blocked" }
  | { kind: "ready"; via: "safe" | "guardian"; guardianName: string };

export interface RealPaymentHandoffProps {
  state: HandoffState;
  payee: PayeeDetails | null;
  /** Số tiền đã được Lá chắn AI phân tích (0 → mã tĩnh, người trả tự nhập). */
  amount: number;
  defaultMemo: string;
  onRequestPayee: () => void;
  onCopied: (ok: boolean) => void;
  onPngSaved: () => void;
  highlighted?: boolean;
  /** Vòng 4: Khóa sinh trắc học đang bật và chưa mở khóa gần đây → chưa hiện mã VietQR. */
  locked?: boolean;
  onRequestUnlock?: () => void;
  /** Vòng 4: app ngân hàng của NGƯỜI TRẢ mặc định = nguồn tiền mặc định (nếu là ngân hàng). */
  preferredPayerApp?: PayeeInstitutionCode | null;
  /** Vòng 4: người nhận MẪU trong Danh bạ Tin cậy (STK minh họa) → không tạo mã chuyển tiền thật. */
  samplePayee?: boolean;
  /** Giao dịch thật này đã được người dùng xác nhận chuyển xong trên App Ngân hàng. */
  confirmed?: boolean;
  /** Ghi nhận giao dịch thật vào lịch sử, lũy kế ngày TT 50 NHNN, thống kê tháng & chuỗi SHA-256. */
  onConfirmRealTransfer?: (confirmedAmount: number, options?: { receiptOcr?: boolean }) => void;
}

const QR_SIZE = 220;
const REMOTE_TIMEOUT_MS = 6000;

const subscribeOnline = (onChange: () => void) => {
  window.addEventListener("online", onChange);
  window.addEventListener("offline", onChange);
  return () => {
    window.removeEventListener("online", onChange);
    window.removeEventListener("offline", onChange);
  };
};
const getOnlineSnapshot = () => (typeof navigator === "undefined" ? true : navigator.onLine !== false);
const getServerOnlineSnapshot = () => true;

function isMobileDevice(): boolean {
  if (typeof navigator === "undefined") {
    return false;
  }
  const userAgent = navigator.userAgent || "";
  return (
    /Android|iPhone|iPad|iPod|Mobile|Windows Phone/i.test(userAgent) ||
    (/Macintosh/i.test(userAgent) && typeof navigator.maxTouchPoints === "number" && navigator.maxTouchPoints > 1)
  );
}

/** Lọc nội dung khi đang gõ (giữ khoảng trắng giữa các từ; cắt gọn khi dựng mã). */
function cleanMemoInput(raw: string): string {
  return removeDiacritics(raw)
    .replace(/[^A-Za-z0-9 ]+/g, "")
    .replace(/\s{2,}/g, " ")
    .replace(/^\s+/, "")
    .slice(0, VIETQR_MEMO_MAX);
}

async function copyText(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== "undefined" && navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Rơi xuống cách dự phòng bên dưới.
  }
  try {
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand("copy");
    area.remove();
    return ok;
  } catch {
    return false;
  }
}

/**
 * Hộp "Chuyển tiền thật qua Ngân hàng / MoMo (Real Payment Handoff)": chỉ mở khi
 * Lá chắn AI đánh giá AN TOÀN hoặc Người giám hộ đã cho phép. Người nhận bị KHÓA
 * theo đúng STK đã phân tích; chỉ nội dung chuyển khoản được chỉnh.
 */
export default function RealPaymentHandoff({
  state,
  payee,
  amount,
  defaultMemo,
  onRequestPayee,
  onCopied,
  onPngSaved,
  highlighted = false,
  locked = false,
  onRequestUnlock,
  preferredPayerApp = null,
  samplePayee = false,
  confirmed = false,
  onConfirmRealTransfer,
}: RealPaymentHandoffProps) {
  const { t, money } = useI18n();
  const institution = payee ? findInstitution(payee.institutionCode) : undefined;
  const online = useSyncExternalStore(subscribeOnline, getOnlineSnapshot, getServerOnlineSnapshot);

  const [memo, setMemo] = useState(() => sanitizeMemo(defaultMemo));
  const [debouncedMemo, setDebouncedMemo] = useState(() => sanitizeMemo(defaultMemo));
  const [preferLocal, setPreferLocal] = useState(false);
  const [loadedUrl, setLoadedUrl] = useState<string | null>(null);
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const [payerApp, setPayerApp] = useState<PayeeInstitutionCode>(() => {
    const preferred = findInstitution(preferredPayerApp);
    if (preferred && preferred.kind === "BANK") return preferred.code;
    return institution && institution.kind === "BANK" ? institution.code : "VCB";
  });
  const [desktopNote, setDesktopNote] = useState(false);
  const [momoGuideOpen, setMomoGuideOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [copiedField, setCopiedField] = useState<"stk" | "amount" | "memo" | null>(null);
  const [ocrScanning, setOcrScanning] = useState(false);
  const [ocrAmountText, setOcrAmountText] = useState<string | null>(null);
  const [ocrNotice, setOcrNotice] = useState<string | null>(null);
  const receiptInputRef = useRef<HTMLInputElement | null>(null);
  const loadedRef = useRef<string | null>(null);
  const copiedTimerRef = useRef<number | null>(null);
  // Vòng 4: đã mở khóa và hiện mã cho phiên này (component remount theo phiên) → giữ mã, không ẩn
  // giữa chừng khi hết 2 phút trong lúc người dùng đang quét.
  const [revealed, setRevealed] = useState(false);
  if (!revealed && !locked && state.kind === "ready") {
    setRevealed(true);
  }
  const lockActive = locked && !revealed;

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedMemo(sanitizeMemo(memo)), 450);
    return () => window.clearTimeout(timer);
  }, [memo]);

  useEffect(() => {
    return () => {
      if (copiedTimerRef.current !== null) window.clearTimeout(copiedTimerRef.current);
    };
  }, []);

  const qrAmount = amount > 0 ? Math.round(amount) : null;
  const payload = useMemo(() => {
    if (!payee) return null;
    try {
      return buildPayeeVietQr(payee, qrAmount, debouncedMemo);
    } catch {
      return null;
    }
  }, [payee, qrAmount, debouncedMemo]);
  const matrix = useQrMatrix(payload ?? "");

  const selfCheck = useMemo(() => {
    if (!payload || !payee || !institution) return null;
    const decoded = decodeVietQr(payload).decoded;
    const ok =
      decoded !== null &&
      decoded.crc.valid &&
      decoded.bankBin === institution.bin &&
      decoded.accountNumber === payee.accountNumber;
    return { ok, crc: decoded?.crc.actual ?? "" };
  }, [payload, payee, institution]);

  const accountName = payee ? sanitizeAccountName(payee.accountName) : "";
  const imageUrl =
    payee && institution
      ? buildVietQrImageUrl({ institution, accountNumber: payee.accountNumber, amount: qrAmount, memo: debouncedMemo, accountName })
      : null;

  const remoteAllowed = Boolean(institution?.remoteImage) && online && !preferLocal;
  const remoteStatus: "loading" | "loaded" | "error" =
    imageUrl === null || failedUrl === imageUrl ? "error" : loadedUrl === imageUrl ? "loaded" : "loading";
  const useRemote = remoteAllowed && remoteStatus !== "error";

  // Quá thời gian chờ ảnh từ xa → tự chuyển sang QR vẽ trên máy.
  useEffect(() => {
    if (!useRemote || !imageUrl || remoteStatus !== "loading") return;
    const timer = window.setTimeout(() => {
      if (loadedRef.current !== imageUrl) setFailedUrl(imageUrl);
    }, REMOTE_TIMEOUT_MS);
    return () => window.clearTimeout(timer);
  }, [useRemote, imageUrl, remoteStatus]);

  if (state.kind === "hidden") {
    return null;
  }

  if (state.kind === "need-payee") {
    return (
      <section id="tp-real-handoff" className="rounded-3xl border border-dashed border-pink-200 bg-white p-4">
        <div className="flex flex-wrap items-center gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-pink-50 text-[#a50064]">
            <QrCode className="h-5 w-5" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-bold text-slate-900">{t.handoff.needPayeeTitle}</p>
            <p className="text-[11px] text-slate-500">{t.handoff.needPayeeDesc}</p>
          </div>
          <button
            type="button"
            onClick={onRequestPayee}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-pink-200 bg-pink-50 px-3 py-2 text-xs font-semibold text-[#a50064] transition-colors hover:bg-pink-100"
          >
            <Landmark className="h-4 w-4" />
            {t.handoff.needPayeeCta}
          </button>
        </div>
      </section>
    );
  }

  if (state.kind === "locked") {
    return (
      <section id="tp-real-handoff" className="rounded-3xl border border-slate-200 bg-slate-50 p-4">
        <div className="flex items-start gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-slate-200 text-slate-600">
            <Lock className="h-5 w-5" />
          </span>
          <div className="min-w-0">
            <p className="text-sm font-bold text-slate-900">{t.handoff.lockedTitle}</p>
            <p className="mt-0.5 text-[11px] leading-relaxed text-slate-600">
              {state.reason === "biometric"
                ? t.handoff.lockedBiometric
                : state.reason === "blocked"
                  ? t.handoff.blockedDesc
                  : t.handoff.lockedDesc}
            </p>
          </div>
        </div>
      </section>
    );
  }

  // Vòng 4: người nhận MẪU (STK minh họa) — Lá chắn AI đã soát xong nhưng KHÔNG tạo mã chuyển tiền thật,
  // tránh việc tiền thật có thể đi tới một tài khoản ngoài đời trùng số minh họa.
  if (samplePayee) {
    return (
      <section id="tp-real-handoff" className="rounded-3xl border border-sky-200 bg-sky-50/70 p-4">
        <div className="flex items-start gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-sky-600 text-white">
            <Contact className="h-5 w-5" />
          </span>
          <div className="min-w-0">
            <p className="text-sm font-bold text-slate-900">{t.payees.sampleLockedTitle}</p>
            <p className="mt-0.5 text-[11px] leading-relaxed text-slate-600">{t.payees.sampleLockedDesc}</p>
          </div>
        </div>
      </section>
    );
  }

  // Vòng 4: Khóa sinh trắc học thiết bị — phải mở khóa (Vân tay / FaceID / PIN) trước khi hiện mã thật.
  if (lockActive) {
    return (
      <section
        id="tp-real-handoff"
        className={`rounded-3xl border border-amber-200 bg-amber-50/70 p-4 ${highlighted ? "tp-highlight" : ""}`}
      >
        <div className="flex flex-wrap items-center gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-amber-500 text-white">
            <Fingerprint className="h-5 w-5" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-bold text-slate-900">{t.handoff.title}</p>
            <p className="mt-0.5 text-[11px] leading-relaxed text-slate-600">{t.lock.qrLockedDesc}</p>
          </div>
          {onRequestUnlock && (
            <button
              type="button"
              onClick={onRequestUnlock}
              className="inline-flex w-full cursor-pointer items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-[#a50064] to-[#d82d8b] px-4 py-3 text-sm font-bold text-white shadow-md transition-all hover:brightness-110 sm:w-auto"
            >
              {t.lock.qrLocked}
            </button>
          )}
        </div>
      </section>
    );
  }

  if (!payee || !institution || !payload) {
    return null;
  }

  const payerInstitution = findInstitution(payerApp) ?? PAYER_BANK_APPS[0];
  const deeplink =
    buildBankTransferDeepLink({
      appId: payerInstitution.slug,
      bankBin: institution.bin,
      accountNumber: payee.accountNumber,
      amount: qrAmount,
      memo: debouncedMemo,
      accountName,
    }) ?? buildBankDeeplink(payerInstitution.slug);
  const copyLines = [
    `${t.handoff.copyLines.bank}: ${institution.shortName} (${institution.bin})`,
    `${t.handoff.copyLines.account}: ${payee.accountNumber}`,
    ...(accountName ? [`${t.handoff.copyLines.holder}: ${accountName}`] : []),
    ...(qrAmount !== null ? [`${t.handoff.copyLines.amount}: ${money(qrAmount)}`] : []),
    ...(debouncedMemo ? [`${t.handoff.copyLines.memo}: ${debouncedMemo}`] : []),
  ].join("\n");

  const handleCopy = async () => {
    const ok = await copyText(copyLines);
    onCopied(ok);
    if (ok) {
      setCopied(true);
      if (copiedTimerRef.current !== null) window.clearTimeout(copiedTimerRef.current);
      copiedTimerRef.current = window.setTimeout(() => setCopied(false), 2200);
    }
  };

  const handleCopySingleField = async (field: "stk" | "amount" | "memo", value: string) => {
    const ok = await copyText(value);
    onCopied(ok);
    if (ok) {
      setCopiedField(field);
      window.setTimeout(() => setCopiedField((cur) => (cur === field ? null : cur)), 1800);
    }
  };

  const handleOpenBank = (event: ReactMouseEvent<HTMLAnchorElement>) => {
    if (isMobileDevice()) {
      setDesktopNote(false);
      // Chuyển hướng top-level (không mở popup mới) để iOS Safari & Android Chrome không chặn Universal Link
      return;
    }
    event.preventDefault();
    setDesktopNote(true);
    void handleCopy();
  };

  const handleOpenMomo = () => {
    setMomoGuideOpen(true);
    void copyText(copyLines);
    if (isMobileDevice()) {
      window.location.assign("momo://");
    }
  };

  const handleSavePng = () => {
    if (matrix && downloadQrPng(matrix, `vietqr-${institution.code.toLowerCase()}-${payee.accountNumber.slice(-4)}.png`)) {
      onPngSaved();
    }
  };

  const handleReceiptUpload = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setOcrScanning(true);
    setOcrNotice(null);
    const reader = new FileReader();
    reader.onload = async () => {
      const imageBase64 = typeof reader.result === "string" ? reader.result : "";
      if (!imageBase64) {
        setOcrScanning(false);
        return;
      }
      try {
        const res = await fetch("/api/analyze", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ commandText: "", imageBase64 }),
        });
        if (res.ok) {
          const parsed = (await res.json()) as TransactionAnalysisResponse;
          if (parsed.parsedAmount > 0) {
            setOcrAmountText(String(parsed.parsedAmount));
            setOcrNotice(`OCR đọc được số tiền biên lai: ${money(parsed.parsedAmount)}. Kiểm tra rồi bấm xác nhận.`);
          } else {
            setOcrAmountText(qrAmount !== null ? String(qrAmount) : "");
            setOcrNotice("Đã tải ảnh biên lai — vui lòng kiểm tra lại số tiền thực chuyển rồi bấm xác nhận.");
          }
        } else {
          setOcrAmountText(qrAmount !== null ? String(qrAmount) : "");
          setOcrNotice("Đã tải ảnh biên lai — vui lòng kiểm tra lại số tiền rồi bấm xác nhận.");
        }
      } catch {
        setOcrAmountText(qrAmount !== null ? String(qrAmount) : "");
        setOcrNotice("Đã tải ảnh biên lai — vui lòng kiểm tra lại số tiền rồi bấm xác nhận.");
      } finally {
        setOcrScanning(false);
      }
    };
    reader.onerror = () => {
      setOcrScanning(false);
      setOcrNotice("Không đọc được tệp ảnh biên lai. Bạn vẫn có thể bấm xác nhận trực tiếp.");
    };
    reader.readAsDataURL(file);
  };

  const effectiveConfirmAmount =
    ocrAmountText !== null ? parseMoneyInput(ocrAmountText) : qrAmount ?? 0;

  const buttonBase =
    "inline-flex w-full cursor-pointer items-center justify-center gap-2 rounded-2xl px-4 py-3 text-sm font-bold transition-all";

  return (
    <section
      id="tp-real-handoff"
      aria-labelledby="tp-real-handoff-title"
      className={`rounded-3xl border border-emerald-200 bg-white p-4 shadow-xs sm:p-5 ${highlighted ? "tp-highlight" : ""}`}
    >
      <div className="flex flex-wrap items-start gap-3">
        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-emerald-600 text-white shadow-sm">
          <ShieldCheck className="h-6 w-6" />
        </span>
        <div className="min-w-0 flex-1">
          <h2 id="tp-real-handoff-title" className="text-base font-bold text-slate-900">
            {t.handoff.title}
          </h2>
          <p className="mt-0.5 text-xs leading-relaxed text-slate-500">{t.handoff.subtitle}</p>
        </div>
        <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[11px] font-bold text-emerald-700">
          <Check className="h-3.5 w-3.5" />
          {state.via === "guardian" ? t.handoff.readyGuardian(state.guardianName) : t.handoff.readySafe}
        </span>
      </div>

      {/* Thanh hướng dẫn 2 bước Non-Custodial rõ ràng */}
      <div className="mt-3 grid grid-cols-1 gap-2 rounded-2xl border border-emerald-200/80 bg-emerald-50/70 p-3 text-xs sm:grid-cols-2">
        <div className="flex items-start gap-2">
          <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-emerald-600 text-[10px] font-extrabold text-white">
            ✓
          </span>
          <p className="leading-snug text-emerald-950">
            <strong>Bước 1 (Đã xong):</strong> Lá chắn AI xác nhận an toàn &amp; sinh VietQR + DeepLink tự điền sẵn.
          </p>
        </div>
        <div className="flex items-start gap-2">
          <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#a50064] text-[10px] font-extrabold text-white">
            2
          </span>
          <p className="leading-snug text-slate-800">
            <strong>Bước 2 (Chuyển thật):</strong> Bấm <strong>Mở App {payerInstitution.shortName}</strong> bên dưới → xác
            nhận Smart OTP / FaceID trên app ngân hàng.
          </p>
        </div>
      </div>

      <div className="mt-4 grid grid-cols-1 gap-5 md:grid-cols-[auto_minmax(0,1fr)]">
        {/* Mã QR quét được thật */}
        <div className="flex flex-col items-center gap-2">
          <div
            className="relative flex items-center justify-center overflow-hidden rounded-2xl border border-slate-200 p-2"
            style={{ backgroundColor: "#ffffff", width: QR_SIZE + 18, minHeight: QR_SIZE + 18 }}
          >
            {useRemote && imageUrl ? (
              <>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  key={imageUrl}
                  src={imageUrl}
                  alt={t.handoff.sourceRemote}
                  width={QR_SIZE}
                  height={QR_SIZE}
                  referrerPolicy="no-referrer"
                  decoding="async"
                  onLoad={() => {
                    loadedRef.current = imageUrl;
                    setLoadedUrl(imageUrl);
                  }}
                  onError={() => setFailedUrl(imageUrl)}
                  className={`h-auto w-full max-w-[220px] object-contain ${remoteStatus === "loaded" ? "" : "opacity-0"}`}
                />
                {remoteStatus === "loading" && (
                  <span className="absolute inset-0 flex items-center justify-center text-[11px] font-semibold text-slate-500">
                    {t.handoff.imageLoading}
                  </span>
                )}
              </>
            ) : (
              <QrCodeSvg value={payload} size={QR_SIZE} title={t.handoff.sourceLocal} />
            )}
          </div>

          <div role="group" aria-label={t.handoff.sourceRemote} className="inline-flex rounded-xl border border-slate-200 bg-slate-100 p-0.5">
            <button
              type="button"
              disabled={!institution.remoteImage || !online}
              aria-pressed={useRemote}
              onClick={() => {
                setPreferLocal(false);
                setFailedUrl(null);
              }}
              className={`cursor-pointer rounded-lg px-2.5 py-1 text-[11px] font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
                useRemote ? "bg-white text-slate-900 shadow-xs" : "text-slate-600"
              }`}
            >
              {t.handoff.sourceRemote}
            </button>
            <button
              type="button"
              aria-pressed={!useRemote}
              onClick={() => setPreferLocal(true)}
              className={`cursor-pointer rounded-lg px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                !useRemote ? "bg-white text-slate-900 shadow-xs" : "text-slate-600"
              }`}
            >
              {t.handoff.sourceLocal}
            </button>
          </div>

          <p className="max-w-[240px] text-center text-[11px] leading-relaxed text-slate-500">
            {!online ? (
              <span className="inline-flex items-center gap-1 font-semibold text-amber-700">
                <WifiOff className="h-3.5 w-3.5 shrink-0" />
                {t.handoff.offline}
              </span>
            ) : !institution.remoteImage ? (
              t.handoff.walletLocalOnly
            ) : remoteAllowed && remoteStatus === "error" ? (
              <span className="font-semibold text-amber-700">{t.handoff.imageFallback}</span>
            ) : useRemote ? (
              t.handoff.privacyRemote
            ) : (
              t.handoff.scanHint
            )}
          </p>
        </div>

        {/* Thông tin chuyển khoản + hành động */}
        <div className="min-w-0 space-y-3">
          <dl className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {[
              { label: t.handoff.bank, value: `${institution.shortName} (${institution.bin})`, style: "font-semibold" },
              // Chỉ STK dùng font mã (JetBrains Mono); số tiền dùng Inter tabular như mọi số tiền khác.
              { label: t.handoff.account, value: payee.accountNumber, style: "tp-code" },
              { label: t.handoff.holder, value: accountName || t.handoff.holderUnknown, style: "font-semibold" },
              { label: t.handoff.amount, value: qrAmount !== null ? money(qrAmount) : "—", style: "tp-num font-bold" },
            ].map((item) => (
              <div key={item.label} className="min-w-0 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2">
                <dt className="text-[10px] font-semibold tracking-wide text-slate-500 uppercase">{item.label}</dt>
                <dd className={`mt-0.5 text-sm break-all text-slate-900 ${item.style}`}>{item.value}</dd>
              </div>
            ))}
          </dl>

          <label className="block">
            <span className="mb-1 flex flex-wrap items-center justify-between gap-2 text-[11px] font-semibold text-slate-600">
              <span>{t.handoff.memo}</span>
              <span className="flex items-center gap-2">
                {!/^SEVQR(?:\s|$)/i.test(memo) && (
                  <button
                    type="button"
                    onClick={() => setMemo(ensureSepayMemo(memo))}
                    className="cursor-pointer rounded-md border border-emerald-300 bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-800 hover:bg-emerald-100"
                  >
                    + Gắn tiền tố SEVQR (đồng bộ SePay)
                  </button>
                )}
                <span className="font-normal text-slate-400">{t.handoff.memoHint}</span>
              </span>
            </span>
            <input
              value={memo}
              maxLength={VIETQR_MEMO_MAX}
              autoComplete="off"
              onChange={(event) => setMemo(cleanMemoInput(event.target.value))}
              className="w-full rounded-xl border border-slate-200 bg-slate-50/60 px-3 py-2 font-mono text-sm text-slate-900 focus:border-[#d82d8b] focus:bg-white focus:ring-4 focus:ring-pink-100 focus:outline-none"
            />
            {institution.code === "ICB" && !/^SEVQR(?:\s|$)/i.test(memo) && (
              <p className="mt-1 text-[10px] font-medium text-amber-700">
                💡 VietinBank: bấm <strong>+ Gắn tiền tố SEVQR</strong> nếu người nhận dùng SePay để biến động tự cập nhật.
              </p>
            )}
          </label>

          <label className="block">
            <span className="mb-1 block text-[11px] font-semibold text-slate-600">{t.handoff.payerAppLabel}</span>
            <select
              value={payerApp}
              onChange={(event) => {
                const next = findInstitution(event.target.value);
                if (next && next.kind === "BANK") setPayerApp(next.code);
              }}
              className="w-full cursor-pointer rounded-xl border border-slate-200 bg-slate-50/60 px-3 py-2 text-sm text-slate-900 focus:border-[#d82d8b] focus:bg-white focus:outline-none"
            >
              {PAYER_BANK_APPS.map((item) => (
                <option key={item.code} value={item.code}>
                  {item.shortName} · {item.slug}
                </option>
              ))}
            </select>
          </label>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => void handleCopySingleField("stk", payee.accountNumber)}
              className="inline-flex cursor-pointer items-center gap-1 rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-[11px] font-bold text-slate-700 transition-colors hover:border-pink-300 hover:bg-pink-50 hover:text-[#a50064]"
            >
              {copiedField === "stk" ? <Check className="h-3 w-3 text-emerald-600" /> : <Copy className="h-3 w-3" />}
              <span>{copiedField === "stk" ? "Đã chép STK" : "Chép STK"}</span>
            </button>
            {qrAmount !== null && (
              <button
                type="button"
                onClick={() => void handleCopySingleField("amount", String(qrAmount))}
                className="inline-flex cursor-pointer items-center gap-1 rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-[11px] font-bold text-slate-700 transition-colors hover:border-pink-300 hover:bg-pink-50 hover:text-[#a50064]"
              >
                {copiedField === "amount" ? <Check className="h-3 w-3 text-emerald-600" /> : <Copy className="h-3 w-3" />}
                <span>{copiedField === "amount" ? "Đã chép số tiền" : "Chép Số tiền"}</span>
              </button>
            )}
            {debouncedMemo && (
              <button
                type="button"
                onClick={() => void handleCopySingleField("memo", debouncedMemo)}
                className="inline-flex cursor-pointer items-center gap-1 rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-[11px] font-bold text-slate-700 transition-colors hover:border-pink-300 hover:bg-pink-50 hover:text-[#a50064]"
              >
                {copiedField === "memo" ? <Check className="h-3 w-3 text-emerald-600" /> : <Copy className="h-3 w-3" />}
                <span>{copiedField === "memo" ? "Đã chép nội dung" : "Chép Nội dung"}</span>
              </button>
            )}
            {selfCheck?.ok && (
              <span className="ml-auto inline-flex items-center gap-1 rounded-xl border border-emerald-200 bg-emerald-50 px-2.5 py-1 font-mono text-[10px] font-extrabold text-emerald-800">
                <ShieldCheck className="h-3 w-3" />
                CRC-16: {selfCheck.crc}
              </span>
            )}
          </div>

          <div className="grid grid-cols-1 gap-2 lg:grid-cols-3">
            <a
              href={deeplink}
              rel="noopener noreferrer"
              onClick={handleOpenBank}
              className={`${buttonBase} bg-gradient-to-r from-[#a50064] to-[#d82d8b] text-white shadow-md shadow-[#a50064]/25 hover:brightness-110`}
            >
              <ExternalLink className="h-4 w-4 shrink-0" />
              <span className="text-center">Mở App {payerInstitution.shortName}</span>
            </a>
            <button
              type="button"
              onClick={handleOpenMomo}
              className={`${buttonBase} border border-pink-200 bg-pink-50 text-[#a50064] hover:bg-pink-100`}
            >
              <Smartphone className="h-4 w-4 shrink-0" />
              <span className="text-center">{t.handoff.openMomo}</span>
            </button>
            <button
              type="button"
              onClick={() => void handleCopy()}
              className={`${buttonBase} border border-slate-200 bg-white text-slate-800 hover:bg-slate-100`}
            >
              {copied ? <Check className="h-4 w-4 shrink-0 text-emerald-600" /> : <Copy className="h-4 w-4 shrink-0" />}
              <span className="text-center">{copied ? t.handoff.copied : t.handoff.copyAll}</span>
            </button>
          </div>

          {desktopNote && (
            <p role="status" className="rounded-xl border border-sky-200 bg-sky-50 px-3 py-2 text-[11px] font-semibold text-sky-800">
              {t.handoff.desktopCopied}
            </p>
          )}

          {momoGuideOpen && (
            <div className="rounded-2xl border border-pink-200 bg-pink-50 px-3 py-2.5">
              <p className="text-xs font-bold text-[#a50064]">{t.handoff.momoGuideTitle}</p>
              <ol className="mt-1.5 space-y-1">
                {t.handoff.momoGuide.map((step, index) => (
                  <li key={step} className="flex gap-2 text-[11px] text-slate-700">
                    <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-white font-mono text-[9px] font-bold text-[#a50064]">
                      {index + 1}
                    </span>
                    <span className="min-w-0">{step}</span>
                  </li>
                ))}
              </ol>
              <p className="mt-1.5 text-[10px] text-slate-500">{t.handoff.momoDesktop}</p>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px]">
            <button
              type="button"
              disabled={!matrix}
              onClick={handleSavePng}
              className="inline-flex cursor-pointer items-center gap-1 font-semibold text-[#a50064] underline-offset-2 hover:underline disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Download className="h-3.5 w-3.5" />
              {t.handoff.savePng}
            </button>
            <span data-tp-tech="" className="tp-code min-w-0 truncate text-slate-400">
              {deeplink}
            </span>
          </div>

          <details data-tp-tech="" className="group rounded-2xl border border-slate-200 bg-white">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-3 py-2 text-[11px] font-bold text-slate-700">
              <span>
                {t.handoff.emvcoLabel}
                {selfCheck?.ok ? ` · ${t.handoff.crcOk(selfCheck.crc)}` : ""}
              </span>
              <ChevronDown className="h-4 w-4 shrink-0 transition-transform group-open:rotate-180" />
            </summary>
            <div className="border-t border-slate-100 px-3 py-2">
              <p className="tp-code text-[10px] leading-relaxed break-all text-slate-700">{payload}</p>
              {selfCheck?.ok && (
                <p className="mt-1.5 flex items-center gap-1 text-[10px] font-semibold text-emerald-700">
                  <ShieldCheck className="h-3.5 w-3.5" />
                  {t.handoff.selfCheck}
                </p>
              )}
            </div>
          </details>

          {/* Bước chốt tiền thật: xác nhận đã chuyển xong trên App Ngân hàng (hoặc OCR biên lai thật) */}
          {onConfirmRealTransfer && (
            <div className="rounded-2xl border border-emerald-200 bg-emerald-50/70 p-3.5">
              {confirmed ? (
                <div className="flex items-start gap-2.5 text-emerald-900">
                  <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" />
                  <div className="min-w-0">
                    <p className="text-xs font-extrabold">Đã xác nhận hoàn tất giao dịch tiền thật</p>
                    <p className="mt-0.5 text-[11px] leading-relaxed text-emerald-800">
                      Đã ghi vào lịch sử giao dịch thật, cộng Lũy kế chi hôm nay (TT 50 NHNN), thống kê chi tiêu tháng và
                      niêm phong vào chuỗi kiểm toán SHA-256.
                    </p>
                  </div>
                </div>
              ) : (
                <div className="space-y-2.5">
                  <p className="text-xs font-bold text-emerald-900">
                    Sau khi chuyển xong trên App Ngân hàng / MoMo:
                  </p>
                  <div className="flex flex-col gap-2 sm:flex-row">
                    <button
                      type="button"
                      disabled={effectiveConfirmAmount <= 0}
                      onClick={() =>
                        onConfirmRealTransfer(effectiveConfirmAmount, { receiptOcr: ocrAmountText !== null })
                      }
                      className="inline-flex min-h-11 flex-1 cursor-pointer items-center justify-center gap-2 rounded-xl bg-emerald-600 px-3.5 py-2.5 text-xs font-extrabold text-white shadow-sm transition-colors hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <CheckCircle2 className="h-4 w-4 shrink-0" />
                      <span>
                        Xác nhận đã chuyển xong trên App Ngân hàng
                        {effectiveConfirmAmount > 0 ? ` (${money(effectiveConfirmAmount)})` : ""}
                      </span>
                    </button>
                    <input
                      ref={receiptInputRef}
                      type="file"
                      accept="image/*"
                      onChange={handleReceiptUpload}
                      className="hidden"
                    />
                    <button
                      type="button"
                      disabled={ocrScanning}
                      onClick={() => receiptInputRef.current?.click()}
                      className="inline-flex min-h-11 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-emerald-300 bg-white px-3 py-2 text-xs font-bold text-emerald-800 transition-colors hover:bg-emerald-100 disabled:cursor-wait disabled:opacity-60"
                    >
                      {ocrScanning ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Camera className="h-4 w-4 shrink-0" />
                      )}
                      <span>{ocrScanning ? "Đang đọc biên lai…" : "Tải biên lai OCR"}</span>
                    </button>
                  </div>

                  {ocrAmountText !== null && (
                    <div className="space-y-1.5 rounded-xl border border-emerald-200 bg-white p-2.5">
                      {ocrNotice && <p className="text-[11px] font-medium text-emerald-800">{ocrNotice}</p>}
                      <label className="flex items-center gap-2 text-[11px] font-semibold text-slate-700">
                        <span className="shrink-0">Số tiền thực chuyển (VNĐ):</span>
                        <input
                          value={ocrAmountText}
                          inputMode="numeric"
                          onChange={(e) => setOcrAmountText(e.target.value)}
                          className="min-w-0 flex-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 font-mono text-xs text-slate-900 focus:border-emerald-500 focus:bg-white focus:outline-none"
                        />
                      </label>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          <p className="text-[11px] font-semibold text-amber-700">{t.handoff.realMoneyWarning}</p>
        </div>
      </div>
    </section>
  );
}
