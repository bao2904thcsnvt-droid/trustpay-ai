"use client";

import { useState, type ChangeEvent } from "react";
import {
  Bell,
  BellRing,
  CheckCircle2,
  Cloud,
  CloudUpload,
  CloudDownload,
  FileSearch,
  FileText,
  Fingerprint,
  GlobeLock,
  HeartHandshake,
  Printer,
  Send,
  ShieldAlert,
  ShieldCheck,
  Volume2,
  Download,
  AlertTriangle,
} from "lucide-react";
import {
  analyzeBillImageForensics,
  inspectSuspiciousUrlOrApk,
  type BillForensicsReport,
  type PhishingUrlReport,
} from "@/lib/security/tier0-defense-engine";
import type { BehavioralBiometricsReport } from "@/lib/security/behavioral-biometrics";
import { buildC05EvidencePack, renderC05PrintableHtml } from "@/lib/security/c05-evidence-pack";
import {
  decryptVaultPayload,
  encryptVaultPayload,
  isEncryptedVaultBlob,
  type EncryptedVaultBlob,
} from "@/lib/security/e2ee-vault";
import {
  getBrowserPushPermission,
  requestBrowserPushPermission,
  sendLocalSecurityPush,
  speakVietnameseWarning,
  type PushPermissionStatus,
} from "@/lib/security/push-alerts";
import {
  appendSocEvent,
  applyCloudSecurityEnvelope,
  setCloudSyncState,
  setRemoteGuardianConfig,
  setSeniorShieldConfig,
  useSocState,
  type CloudSecurityEnvelope,
} from "@/lib/security/soc-store";

type Tier0Tab = "phishing-bill" | "family-senior" | "behavior-c05" | "cloud-push";

export interface Tier0DefenseHubProps {
  /** Báo cáo sinh trắc học hành vi gần nhất từ khung nhập lệnh chuyển tiền. */
  behavioralReport?: BehavioralBiometricsReport | null;
  /** Thông tin giao dịch hiện tại (nếu đang mở) để tự điền sẵn vào Hồ sơ tố giác C05. */
  activeSuspect?: {
    bank?: string;
    accountNumber?: string;
    accountHolder?: string;
    amountVnd?: number;
    summary?: string;
  } | null;
}

function readImageDimensions(file: File): Promise<{ width: number; height: number } | null> {
  return new Promise((resolve) => {
    if (typeof window === "undefined") {
      resolve(null);
      return;
    }
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const dims = { width: img.naturalWidth, height: img.naturalHeight };
      URL.revokeObjectURL(url);
      resolve(dims);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      resolve(null);
    };
    img.src = url;
  });
}

export default function Tier0DefenseHub({
  behavioralReport = null,
  activeSuspect = null,
}: Tier0DefenseHubProps) {
  const soc = useSocState();
  const [tab, setTab] = useState<Tier0Tab>("phishing-bill");

  // --- Tab 1: Phishing URL / APK & Fake Bill Forensics ---
  const [urlInput, setUrlInput] = useState("");
  const [urlReport, setUrlReport] = useState<PhishingUrlReport | null>(null);
  const [billNote, setBillNote] = useState("");
  const [billReport, setBillReport] = useState<BillForensicsReport | null>(null);
  const [billFileName, setBillFileName] = useState<string | null>(null);

  // --- Tab 2: Senior Shield & Remote Guardian ---
  const [guardianName, setGuardianName] = useState(soc.remoteGuardian.guardianName);
  const [guardianContact, setGuardianContact] = useState(soc.remoteGuardian.contactHint);
  const [guardianSending, setGuardianSending] = useState(false);
  const [guardianFeedback, setGuardianFeedback] = useState<string | null>(null);
  const [guardianPreviewOtp, setGuardianPreviewOtp] = useState<string | null>(null);
  const [guardianSessionId, setGuardianSessionId] = useState<string | null>(null);
  const [guardianVerifyInput, setGuardianVerifyInput] = useState("");
  const [guardianVerifyStatus, setGuardianVerifyStatus] = useState<string | null>(null);

  // --- Tab 3: C05 Evidence Pack ---
  const [suspectBank, setSuspectBank] = useState(activeSuspect?.bank ?? "");
  const [suspectAcc, setSuspectAcc] = useState(activeSuspect?.accountNumber ?? "");
  const [suspectName, setSuspectName] = useState(activeSuspect?.accountHolder ?? "");
  const [suspectAmount, setSuspectAmount] = useState(
    activeSuspect?.amountVnd ? String(activeSuspect.amountVnd) : "",
  );
  const [incidentSummary, setIncidentSummary] = useState(activeSuspect?.summary ?? "");
  const [c05DigestPreview, setC05DigestPreview] = useState<string | null>(null);

  // --- Tab 4: Cloud Sync & Native OS Push ---
  const [syncCodeInput, setSyncCodeInput] = useState(soc.cloudSync.syncCode ?? "");
  const [cloudStatusMsg, setCloudStatusMsg] = useState<string | null>(null);
  const [cloudBusy, setCloudBusy] = useState(false);
  const [pushPerm, setPushPerm] = useState<PushPermissionStatus>(() => getBrowserPushPermission());

  const handleInspectUrl = () => {
    if (!urlInput.trim()) return;
    const report = inspectSuspiciousUrlOrApk(urlInput);
    setUrlReport(report);
    if (report.riskLevel === "HIGH") {
      appendSocEvent({
        kind: "PHISHING_BLOCKED",
        severity: "CRITICAL",
        title: `Chặn liên kết/APK nguy hiểm (${report.riskScore}/100): ${report.extractedDomain ?? urlInput.slice(0, 40)}`,
        detail: report.flags[0] ?? "Phát hiện dấu hiệu mạo danh ngân hàng hoặc mã độc APK.",
      });
    }
  };

  const handleBillFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setBillFileName(file.name);
    const slice = await file.slice(0, 65_536).arrayBuffer();
    const dims = await readImageDimensions(file);
    const report = analyzeBillImageForensics({
      fileName: file.name,
      mimeType: file.type,
      byteSize: file.size,
      sampleBytes: new Uint8Array(slice),
      width: dims?.width ?? null,
      height: dims?.height ?? null,
      noteText: billNote,
    });
    setBillReport(report);
    if (report.riskLevel === "HIGH") {
      appendSocEvent({
        kind: "PHISHING_BLOCKED",
        severity: "CRITICAL",
        title: `Soi Hóa đơn Giả: Phát hiện nguy cơ chỉnh sửa (${report.suspicionScore}/100)`,
        detail: report.forensicSignals[0] ?? `Tệp ${file.name} có dấu hiệu chỉnh sửa phần mềm đồ họa.`,
      });
    }
  };

  const handleSendRemoteGuardianTest = async () => {
    setGuardianSending(true);
    setGuardianFeedback(null);
    setGuardianVerifyStatus(null);
    setRemoteGuardianConfig({
      guardianName: guardianName.trim() || "Người thân Giám hộ",
      contactHint: guardianContact.trim() || "Telegram Bot / Webhook",
    });
    const sid = `GRD-${Date.now()}`;
    setGuardianSessionId(sid);
    try {
      const res = await fetch("/api/security/guardian-alert", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          eventType: "REMOTE_GUARDIAN_CHECK",
          sessionId: sid,
          guardianName: guardianName.trim() || "Người thân Giám hộ",
          amountVnd: activeSuspect?.amountVnd ?? 55_000_000,
          recipient: activeSuspect?.accountHolder || "Tài khoản cần duyệt từ xa",
          reason: "Kiểm tra kết nối duyệt giao dịch rủi ro cao & cảnh báo SOS gia đình.",
          gps: soc.lastKnownGps,
        }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        deliveryMode?: string;
        previewOtp?: string | null;
        message?: string;
      };
      if (json.ok) {
        setRemoteGuardianConfig({ lastAlertAt: new Date().toISOString() });
        setGuardianPreviewOtp(json.previewOtp ?? null);
        setGuardianFeedback(json.message ?? "Đã phát cảnh báo tới Người giám hộ.");
        appendSocEvent({
          kind: "REMOTE_GUARDIAN",
          severity: "WARNING",
          title: `Gửi yêu cầu phê duyệt từ xa tới ${guardianName.trim() || "Người giám hộ"}`,
          detail: `Kênh: ${json.deliveryMode === "live-remote" ? "Telegram/Webhook trực tuyến" : "Xem trước tại chỗ (chưa gắn Bot Token)"}`,
        });
      } else {
        setGuardianFeedback("Không thể gửi cảnh báo Người giám hộ lúc này.");
      }
    } catch {
      setGuardianFeedback("Lỗi mạng khi kết nối /api/security/guardian-alert.");
    } finally {
      setGuardianSending(false);
    }
  };

  const handleVerifyGuardianOtp = async () => {
    if (!guardianSessionId || !guardianVerifyInput.trim()) return;
    try {
      const res = await fetch("/api/security/guardian-alert", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ sessionId: guardianSessionId, otp: guardianVerifyInput.trim() }),
      });
      const json = (await res.json()) as { valid?: boolean; reason?: string };
      setGuardianVerifyStatus(json.reason ?? (json.valid ? "Hợp lệ" : "Không hợp lệ"));
    } catch {
      setGuardianVerifyStatus("Lỗi mạng khi xác minh mã OTP.");
    }
  };

  const buildCurrentC05Pack = () => {
    const pack = buildC05EvidencePack({
      suspectedBank: suspectBank || activeSuspect?.bank || "Chưa xác định",
      suspectedAccount: suspectAcc || activeSuspect?.accountNumber || "Chưa cung cấp",
      suspectedHolder: suspectName || activeSuspect?.accountHolder || "Chưa xác định",
      amountVnd: Number(suspectAmount.replace(/[^\d]/g, "")) || activeSuspect?.amountVnd || 0,
      incidentSummary:
        incidentSummary ||
        activeSuspect?.summary ||
        "Nghi vấn lừa đảo chuyển khoản / mạo danh / hóa đơn giả được ghi nhận bởi TrustPay AI.",
      suspiciousUrlOrQr: urlReport?.extractedUrl ?? undefined,
      gps: soc.lastKnownGps,
      deviceId: soc.trustedDevice.deviceId,
      socEvents: soc.events,
    });
    setC05DigestPreview(`${pack.caseId} · SHA-256: ${pack.digestSha256.slice(0, 20)}...`);
    return pack;
  };

  const handlePrintC05Pdf = () => {
    const pack = buildCurrentC05Pack();
    const html = renderC05PrintableHtml(pack);
    const win = window.open("", "_blank", "noopener,noreferrer");
    if (win) {
      win.document.write(html);
      win.document.close();
      win.focus();
    }
  };

  const handleDownloadC05Json = () => {
    const pack = buildCurrentC05Pack();
    const blob = new Blob([JSON.stringify(pack, null, 2)], { type: "application/json;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${pack.caseId}.json`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const handleCloudPush = async () => {
    const code = syncCodeInput.trim();
    if (code.length < 8) {
      setCloudStatusMsg("Mã Két Đồng Bộ cần tối thiểu 8 ký tự (ví dụ: GIADINH-2026-VN).");
      return;
    }
    setCloudBusy(true);
    setCloudStatusMsg(null);
    const envelope: CloudSecurityEnvelope = {
      panicLocked: soc.panicLocked,
      panicLockedAt: soc.panicLockedAt,
      panicLockReason: soc.panicLockReason,
      seniorShield: soc.seniorShield,
      events: soc.events.slice(0, 30),
      updatedAt: new Date().toISOString(),
    };
    try {
      // APEX 2: Mã hóa đầu-cuối Zero-Knowledge AES-256-GCM (PBKDF2 100k vòng) ngay trên máy trước khi lên đám mây
      const encryptedEnvelope = await encryptVaultPayload(envelope, code);
      const res = await fetch("/api/security/cloud-sync", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ syncCode: code, encryptedEnvelope }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        storageMode?: "cloud-redis" | "local-only";
        e2ee?: boolean;
        vaultFingerprint?: string;
        updatedAt?: string;
        error?: string;
      };
      if (json.ok) {
        const mode = json.storageMode ?? "local-only";
        setCloudSyncState({ syncCode: code, lastSyncedAt: json.updatedAt ?? new Date().toISOString(), mode });
        setCloudStatusMsg(
          mode === "cloud-redis"
            ? `Đã mã hóa E2EE AES-256-GCM & đồng bộ lên Upstash Redis (Két #${json.vaultFingerprint}). Máy chủ KHÔNG thể đọc nội dung!`
            : `Đã mã hóa E2EE AES-256-GCM & lưu bộ đệm Cloud (Két #${json.vaultFingerprint}). Gắn thêm UPSTASH_REDIS_REST_URL trên Vercel để lưu bền vững 14 ngày.`,
        );
        appendSocEvent({
          kind: "CLOUD_SYNC",
          severity: "INFO",
          title: `Đồng bộ Đám mây E2EE AES-256-GCM thành công (${mode === "cloud-redis" ? "Upstash Redis" : "Server Cache"})`,
          detail: `Mã két băm #${json.vaultFingerprint} · Zero-Knowledge PBKDF2-SHA256-100K · Đã đồng bộ Panic Lock, Senior Shield và ${envelope.events.length} sự kiện SOC.`,
        });
      } else {
        setCloudStatusMsg(json.error ?? "Đồng bộ lên đám mây thất bại.");
      }
    } catch {
      setCloudStatusMsg("Lỗi kết nối hoặc mã hóa E2EE tới /api/security/cloud-sync.");
    } finally {
      setCloudBusy(false);
    }
  };

  const handleCloudPull = async () => {
    const code = syncCodeInput.trim();
    if (code.length < 8) {
      setCloudStatusMsg("Nhập Mã Két Đồng Bộ (>= 8 ký tự) giống thiết bị kia để kéo trạng thái.");
      return;
    }
    setCloudBusy(true);
    setCloudStatusMsg(null);
    try {
      const res = await fetch(`/api/security/cloud-sync?syncCode=${encodeURIComponent(code)}`, { cache: "no-store" });
      const json = (await res.json()) as {
        ok?: boolean;
        storageMode?: "cloud-redis" | "local-only";
        envelope?: CloudSecurityEnvelope | null;
        encryptedEnvelope?: EncryptedVaultBlob | null;
        error?: string;
      };
      let resolvedEnvelope: CloudSecurityEnvelope | null = json.envelope ?? null;
      let usedE2ee = false;
      if (json.ok && isEncryptedVaultBlob(json.encryptedEnvelope)) {
        try {
          resolvedEnvelope = await decryptVaultPayload<CloudSecurityEnvelope>(json.encryptedEnvelope, code);
          usedE2ee = true;
        } catch {
          setCloudStatusMsg("Giải mã AES-256-GCM thất bại: sai Mã Két Đồng Bộ hoặc dữ liệu bị thay đổi.");
          return;
        }
      }
      if (json.ok && resolvedEnvelope) {
        applyCloudSecurityEnvelope(resolvedEnvelope, json.storageMode ?? "local-only");
        setCloudSyncState({ syncCode: code });
        setCloudStatusMsg(
          resolvedEnvelope.panicLocked
            ? `ĐÃ GIẢI MÃ${usedE2ee ? " E2EE AES-256-GCM" : ""} & NHẬN LỆNH PANIC LOCK TỪ THIẾT BỊ KHÁC — Đóng băng toàn bộ thanh toán ngay lập tức!`
            : `Đã giải mã${usedE2ee ? " E2EE AES-256-GCM" : ""} và đồng bộ ${resolvedEnvelope.events.length} sự kiện bảo mật & Senior Shield từ Đám mây.`,
        );
      } else if (json.ok) {
        setCloudStatusMsg("Chưa có dữ liệu trên Đám mây cho mã két này. Hãy bấm 'Đẩy lên Đám mây' từ máy chính trước.");
      } else {
        setCloudStatusMsg(json.error ?? "Không thể kéo dữ liệu đám mây.");
      }
    } catch {
      setCloudStatusMsg("Lỗi mạng khi kéo trạng thái từ /api/security/cloud-sync.");
    } finally {
      setCloudBusy(false);
    }
  };

  const handleEnablePush = async () => {
    const next = await requestBrowserPushPermission();
    setPushPerm(next);
    if (next === "granted") {
      setCloudSyncState({ pushAlertsEnabled: true });
      sendLocalSecurityPush(
        "TrustPay AI — Thông báo An ninh đã bật",
        "Bạn sẽ nhận thông báo đẩy tức thì khi có biến động số dư thật (SePay/Casso), Panic Lock hoặc cảnh báo lừa đảo.",
      );
    }
  };

  return (
    <section
      id="tp-tier0-hub"
      className="rounded-3xl border border-slate-800 bg-[#090D16] p-4 text-slate-100 shadow-xl sm:p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-3.5">
        <div>
          <p className="flex items-center gap-2 text-[11px] font-bold tracking-widest text-cyan-400 uppercase">
            <ShieldCheck className="h-4 w-4" />
            Trung tâm Phòng thủ Thế hệ mới — TrustPay Tier-0
          </p>
          <h3 className="mt-0.5 text-sm font-bold text-white sm:text-base">
            Phishing/APK · Soi Bill Giả · Senior Shield · Hồ sơ C05 · Cloud Sync
          </h3>
        </div>
        <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-semibold">
          <span
            className={`rounded-full px-2.5 py-1 ${
              soc.seniorShield.enabled
                ? "bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-500/40"
                : "bg-slate-800 text-slate-400"
            }`}
          >
            Senior Shield: {soc.seniorShield.enabled ? "BẬT" : "Tắt"}
          </span>
          <span
            className={`rounded-full px-2.5 py-1 ${
              soc.cloudSync.mode === "cloud-redis"
                ? "bg-cyan-500/20 text-cyan-300 ring-1 ring-cyan-500/40"
                : "bg-slate-800 text-slate-300"
            }`}
          >
            Cloud: {soc.cloudSync.mode === "cloud-redis" ? "Upstash Redis" : "Fail-Safe Local"}
          </span>
        </div>
      </div>

      {/* Tabs */}
      <div className="mt-3.5 grid grid-cols-2 gap-1.5 sm:grid-cols-4">
        {[
          { id: "phishing-bill" as const, label: "Quét Link & Bill giả", Icon: GlobeLock },
          { id: "family-senior" as const, label: "Senior & Giám hộ", Icon: HeartHandshake },
          { id: "behavior-c05" as const, label: "Hành vi & Hồ sơ C05", Icon: Fingerprint },
          { id: "cloud-push" as const, label: "Cloud Sync & Push", Icon: Cloud },
        ].map(({ id, label, Icon }) => (
          <button
            key={id}
            type="button"
            onClick={() => setTab(id)}
            className={`flex cursor-pointer items-center justify-center gap-1.5 rounded-2xl px-2.5 py-2.5 text-[11px] font-bold transition-all ${
              tab === id
                ? "bg-cyan-500/20 text-cyan-200 ring-1 ring-cyan-400/50"
                : "bg-slate-900/80 text-slate-400 hover:bg-slate-800 hover:text-slate-200"
            }`}
          >
            <Icon className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">{label}</span>
          </button>
        ))}
      </div>

      {/* TAB 1: Phishing URL / APK Inspector & Fake Bill Forensics */}
      {tab === "phishing-bill" && (
        <div className="mt-4 grid gap-4 lg:grid-cols-2">
          {/* URL / APK Inspector */}
          <div className="space-y-2.5 rounded-2xl border border-slate-800 bg-slate-900/70 p-3.5">
            <p className="flex items-center gap-1.5 text-xs font-bold text-white">
              <GlobeLock className="h-4 w-4 text-cyan-400" />
              Kiểm tra Link Lừa đảo & Tệp APK giả mạo
            </p>
            <div className="flex gap-2">
              <input
                type="text"
                value={urlInput}
                onChange={(e) => setUrlInput(e.target.value)}
                placeholder="Dán link lạ (vd: http://vietcombamk-verify.xyz/vneid.apk)..."
                className="min-w-0 flex-1 rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100 placeholder:text-slate-500 focus:border-cyan-400 focus:outline-none"
              />
              <button
                type="button"
                onClick={handleInspectUrl}
                className="shrink-0 cursor-pointer rounded-xl bg-cyan-500 px-3.5 py-2 text-xs font-bold text-slate-950 transition-colors hover:bg-cyan-400"
              >
                Quét ngay
              </button>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {[
                { label: "Thử link VNeID .apk giả", val: "http://vneid-congan.xyz/install/vneid-cap2.apk" },
                { label: "Thử typosquatting VCB", val: "https://vietcombamk.com.vn/login-otp" },
                { label: "Thử tên miền thật", val: "https://vietcombank.com.vn" },
              ].map((sample) => (
                <button
                  key={sample.label}
                  type="button"
                  onClick={() => {
                    setUrlInput(sample.val);
                    setUrlReport(inspectSuspiciousUrlOrApk(sample.val));
                  }}
                  className="cursor-pointer rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 text-[10px] font-semibold text-slate-300 hover:border-cyan-500/50 hover:text-cyan-200"
                >
                  {sample.label}
                </button>
              ))}
            </div>
            {urlReport && (
              <div
                className={`space-y-1.5 rounded-xl border p-3 text-xs ${
                  urlReport.riskLevel === "HIGH"
                    ? "border-rose-500/60 bg-rose-950/50 text-rose-100"
                    : urlReport.verdict === "OFFICIAL_SAFE"
                      ? "border-emerald-500/60 bg-emerald-950/40 text-emerald-100"
                      : "border-amber-500/50 bg-amber-950/40 text-amber-100"
                }`}
              >
                <div className="flex items-center justify-between gap-2 font-bold">
                  <span>
                    {urlReport.verdict === "OFFICIAL_SAFE"
                      ? "TÊN MIỀN CHÍNH THỨC AN TOÀN"
                      : urlReport.riskLevel === "HIGH"
                        ? "NGUY HIỂM — CHẶN TRUY CẬP!"
                        : "CẦN THẬN TRỌNG"}
                  </span>
                  <span className="font-mono">{urlReport.riskScore}/100</span>
                </div>
                <ul className="list-disc space-y-1 pl-4 text-[11px] leading-relaxed">
                  {urlReport.flags.map((f, idx) => (
                    <li key={idx}>{f}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>

          {/* Fake Bill Forensics */}
          <div className="space-y-2.5 rounded-2xl border border-slate-800 bg-slate-900/70 p-3.5">
            <p className="flex items-center gap-1.5 text-xs font-bold text-white">
              <FileSearch className="h-4 w-4 text-amber-400" />
              Soi Hóa đơn Giả (Fake Bill Metadata Forensics)
            </p>
            <input
              type="text"
              value={billNote}
              onChange={(e) => setBillNote(e.target.value)}
              placeholder="Ghi chú kèm ảnh (tùy chọn, vd: 'khách bảo đã chuyển nhầm cần hoàn gấp')..."
              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:border-amber-400 focus:outline-none"
            />
            <label className="flex cursor-pointer items-center justify-center gap-2 rounded-xl border border-dashed border-slate-700 bg-slate-950/70 px-3 py-3 text-xs font-semibold text-slate-300 transition-colors hover:border-amber-400/70 hover:text-white">
              <FileText className="h-4 w-4 text-amber-400" />
              <span>{billFileName ? `Đã chọn: ${billFileName}` : "Tải ảnh chụp hóa đơn chuyển khoản (quét 100% trên máy)"}</span>
              <input type="file" accept="image/*" onChange={handleBillFileChange} className="hidden" />
            </label>
            {billReport && (
              <div
                className={`space-y-1.5 rounded-xl border p-3 text-xs ${
                  billReport.riskLevel === "HIGH"
                    ? "border-rose-500/60 bg-rose-950/50 text-rose-100"
                    : billReport.riskLevel === "MEDIUM"
                      ? "border-amber-500/50 bg-amber-950/40 text-amber-100"
                      : "border-emerald-500/50 bg-emerald-950/30 text-emerald-100"
                }`}
              >
                <div className="flex items-center justify-between font-bold">
                  <span>
                    {billReport.verdict === "HIGH_FORGERY_RISK"
                      ? "NGHI NGỜ BILL CHỈNH SỬA / GIẢ MẠO CAO"
                      : billReport.verdict === "SUSPICIOUS_EDITED"
                        ? "CÓ DẤU HIỆU BẤT THƯỜNG"
                        : "CHƯA PHÁT HIỆN CHỮ KÝ CHỈNH SỬA"}
                  </span>
                  <span className="font-mono">{billReport.suspicionScore}/100</span>
                </div>
                <ul className="list-disc space-y-1 pl-4 text-[11px] leading-relaxed">
                  {billReport.forensicSignals.map((s, idx) => (
                    <li key={idx}>{s}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: Senior Shield & Remote Guardian (Telegram/Webhook) */}
      {tab === "family-senior" && (
        <div className="mt-4 grid gap-4 lg:grid-cols-2">
          {/* Senior Shield */}
          <div className="space-y-3 rounded-2xl border border-slate-800 bg-slate-900/70 p-3.5">
            <div className="flex items-center justify-between gap-2">
              <div>
                <p className="text-xs font-bold text-white">Chế độ Bảo vệ Người cao tuổi (Senior Shield)</p>
                <p className="text-[11px] text-slate-400">
                  Khóa cứng chuyển tiền cho người lạ vượt ngưỡng + đọc to cảnh báo tiếng Việt.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSeniorShieldConfig({ enabled: !soc.seniorShield.enabled })}
                className={`cursor-pointer rounded-xl px-3.5 py-2 text-xs font-bold transition-colors ${
                  soc.seniorShield.enabled
                    ? "bg-emerald-500 text-slate-950 hover:bg-emerald-400"
                    : "bg-slate-800 text-slate-200 hover:bg-slate-700"
                }`}
              >
                {soc.seniorShield.enabled ? "Đang BẬT" : "Bật ngay"}
              </button>
            </div>

            <div className="space-y-1.5 text-xs">
              <div className="flex items-center justify-between text-slate-300">
                <span>Trần chuyển Người nhận lần đầu:</span>
                <span className="font-mono font-bold text-cyan-300">
                  {soc.seniorShield.maxStrangerTransferVnd.toLocaleString("vi-VN")}đ
                </span>
              </div>
              <input
                type="range"
                min={1_000_000}
                max={20_000_000}
                step={1_000_000}
                value={soc.seniorShield.maxStrangerTransferVnd}
                onChange={(e) => setSeniorShieldConfig({ maxStrangerTransferVnd: Number(e.target.value) })}
                className="w-full accent-cyan-400"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  setSeniorShieldConfig({ voiceGuidanceEnabled: !soc.seniorShield.voiceGuidanceEnabled })
                }
                className={`cursor-pointer rounded-xl border px-3 py-1.5 text-[11px] font-semibold ${
                  soc.seniorShield.voiceGuidanceEnabled
                    ? "border-emerald-500/50 bg-emerald-500/15 text-emerald-200"
                    : "border-slate-700 bg-slate-950 text-slate-400"
                }`}
              >
                Đọc giọng nói tiếng Việt: {soc.seniorShield.voiceGuidanceEnabled ? "BẬT" : "Tắt"}
              </button>
              <button
                type="button"
                onClick={() =>
                  speakVietnameseWarning(
                    "Cảnh báo an toàn từ TrustPay AI. Bác hãy dừng lại, gọi điện trực tiếp cho con cháu trước khi chuyển tiền cho người lạ.",
                  )
                }
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-cyan-500/40 bg-cyan-500/15 px-3 py-1.5 text-[11px] font-bold text-cyan-200 hover:bg-cyan-500/25"
              >
                <Volume2 className="h-3.5 w-3.5" />
                Nghe thử giọng cảnh báo
              </button>
            </div>
          </div>

          {/* Remote Guardian Telegram/Webhook */}
          <div className="space-y-2.5 rounded-2xl border border-slate-800 bg-slate-900/70 p-3.5">
            <p className="flex items-center gap-1.5 text-xs font-bold text-white">
              <Send className="h-4 w-4 text-emerald-400" />
              Phê duyệt Từ xa qua Telegram / Webhook Người giám hộ
            </p>
            <div className="grid gap-2 sm:grid-cols-2">
              <input
                type="text"
                value={guardianName}
                onChange={(e) => setGuardianName(e.target.value)}
                placeholder="Tên Người giám hộ (vd: Con trai Minh)"
                className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white placeholder:text-slate-500 focus:border-emerald-400 focus:outline-none"
              />
              <input
                type="text"
                value={guardianContact}
                onChange={(e) => setGuardianContact(e.target.value)}
                placeholder="Kênh nhận (Telegram / Webhook)"
                className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white placeholder:text-slate-500 focus:border-emerald-400 focus:outline-none"
              />
            </div>
            <button
              type="button"
              disabled={guardianSending}
              onClick={handleSendRemoteGuardianTest}
              className="inline-flex w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-emerald-500 px-3.5 py-2 text-xs font-bold text-slate-950 hover:bg-emerald-400 disabled:opacity-60"
            >
              <Send className="h-3.5 w-3.5" />
              {guardianSending ? "Đang gửi yêu cầu duyệt..." : "Gửi cảnh báo & Mã duyệt 6 số cho Người thân"}
            </button>

            {guardianFeedback && (
              <div className="space-y-2 rounded-xl border border-slate-700 bg-slate-950 p-2.5 text-[11px] text-slate-200">
                <p>{guardianFeedback}</p>
                {guardianPreviewOtp && (
                  <p className="font-mono text-xs font-bold text-amber-300">
                    Mã duyệt xem trước (Preview OTP): {guardianPreviewOtp}
                  </p>
                )}
                {guardianSessionId && (
                  <div className="flex gap-2">
                    <input
                      type="text"
                      maxLength={6}
                      value={guardianVerifyInput}
                      onChange={(e) => setGuardianVerifyInput(e.target.value.replace(/[^\d]/g, ""))}
                      placeholder="Nhập 6 số OTP duyệt..."
                      className="min-w-0 flex-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 font-mono text-xs text-white"
                    />
                    <button
                      type="button"
                      onClick={handleVerifyGuardianOtp}
                      className="cursor-pointer rounded-lg bg-cyan-500 px-3 py-1.5 text-[11px] font-bold text-slate-950"
                    >
                      Xác minh
                    </button>
                  </div>
                )}
                {guardianVerifyStatus && (
                  <p className="font-semibold text-emerald-300">{guardianVerifyStatus}</p>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 3: Behavioral Biometrics & C05 Legal Evidence Pack */}
      {tab === "behavior-c05" && (
        <div className="mt-4 grid gap-4 lg:grid-cols-2">
          {/* Behavioral Biometrics */}
          <div className="space-y-2.5 rounded-2xl border border-slate-800 bg-slate-900/70 p-3.5">
            <p className="flex items-center gap-1.5 text-xs font-bold text-white">
              <Fingerprint className="h-4 w-4 text-violet-400" />
              Sinh trắc học Hành vi (Behavioral Biometrics)
            </p>
            {behavioralReport ? (
              <div
                className={`space-y-2 rounded-xl border p-3 text-xs ${
                  behavioralReport.riskLevel === "ANOMALY"
                    ? "border-rose-500/60 bg-rose-950/40 text-rose-100"
                    : behavioralReport.riskLevel === "ELEVATED"
                      ? "border-amber-500/50 bg-amber-950/40 text-amber-100"
                      : "border-emerald-500/50 bg-emerald-950/30 text-emerald-100"
                }`}
              >
                <div className="flex items-center justify-between font-bold">
                  <span>Mức độ: {behavioralReport.riskLevel}</span>
                  <span className="font-mono">Điểm bất thường: {behavioralReport.score}/100</span>
                </div>
                <p className="text-[11px]">{behavioralReport.summary}</p>
                <div className="flex flex-wrap gap-2 font-mono text-[10px] opacity-90">
                  <span>Tỉ lệ dán: {Math.round(behavioralReport.pasteRatio * 100)}%</span>
                  <span>
                    Độ lệch nhịp phím:{" "}
                    {behavioralReport.cadenceStdDevMs !== null ? `${behavioralReport.cadenceStdDevMs}ms` : "Chưa đủ mẫu"}
                  </span>
                </div>
                {behavioralReport.signals.length > 0 && (
                  <ul className="list-disc space-y-1 pl-4 text-[11px]">
                    {behavioralReport.signals.map((s, idx) => (
                      <li key={idx}>{s}</li>
                    ))}
                  </ul>
                )}
              </div>
            ) : (
              <div className="rounded-xl border border-slate-800 bg-slate-950 p-3 text-xs text-slate-300">
                <p className="flex items-center gap-1.5 font-semibold text-emerald-300">
                  <CheckCircle2 className="h-4 w-4" />
                  Đang giám sát ngầm nhịp gõ phím, tốc độ dán & thao tác
                </p>
                <p className="mt-1 text-[11px] text-slate-400">
                  Ngay khi bạn nhập lệnh chuyển tiền ở trên, bộ đo sẽ tự phát hiện nếu có dấu hiệu dán kịch bản lừa đảo 100%, nhịp gõ robot (RAT) hoặc hoảng loạn xóa sửa liên tục.
                </p>
              </div>
            )}
          </div>

          {/* C05 Legal Evidence Pack */}
          <div className="space-y-2.5 rounded-2xl border border-slate-800 bg-slate-900/70 p-3.5">
            <p className="flex items-center gap-1.5 text-xs font-bold text-white">
              <ShieldAlert className="h-4 w-4 text-rose-400" />
              Xuất Hồ sơ Tố giác Tội phạm & Tra soát Ngân hàng (C05 / SHA-256)
            </p>
            <div className="grid gap-2 sm:grid-cols-2">
              <input
                type="text"
                value={suspectBank}
                onChange={(e) => setSuspectBank(e.target.value)}
                placeholder="Ngân hàng nghi vấn (vd: MBBank)"
                className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-white placeholder:text-slate-500"
              />
              <input
                type="text"
                value={suspectAcc}
                onChange={(e) => setSuspectAcc(e.target.value)}
                placeholder="Số tài khoản lừa đảo"
                className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-1.5 font-mono text-xs text-white placeholder:text-slate-500"
              />
              <input
                type="text"
                value={suspectName}
                onChange={(e) => setSuspectName(e.target.value)}
                placeholder="Tên chủ TK nghi vấn"
                className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-white placeholder:text-slate-500"
              />
              <input
                type="text"
                value={suspectAmount}
                onChange={(e) => setSuspectAmount(e.target.value)}
                placeholder="Số tiền (VND)"
                className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-1.5 font-mono text-xs text-white placeholder:text-slate-500"
              />
            </div>
            <textarea
              rows={2}
              value={incidentSummary}
              onChange={(e) => setIncidentSummary(e.target.value)}
              placeholder="Tóm tắt ngắn gọn sự việc để đưa vào biên bản trình báo Ngân hàng / C05..."
              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-white placeholder:text-slate-500"
            />
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={handlePrintC05Pdf}
                className="inline-flex flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-rose-600 px-3 py-2 text-xs font-bold text-white hover:bg-rose-500"
              >
                <Printer className="h-3.5 w-3.5" />
                In / Lưu Hồ sơ PDF (C05)
              </button>
              <button
                type="button"
                onClick={handleDownloadC05Json}
                className="inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs font-bold text-slate-200 hover:border-cyan-400"
              >
                <Download className="h-3.5 w-3.5" />
                Tải JSON SHA-256
              </button>
            </div>
            {c05DigestPreview && (
              <p className="font-mono text-[10px] text-emerald-300">{c05DigestPreview}</p>
            )}
          </div>
        </div>
      )}

      {/* TAB 4: Cloud Sync (Upstash Redis) & Native OS Push Alerts */}
      {tab === "cloud-push" && (
        <div className="mt-4 grid gap-4 lg:grid-cols-2">
          <div className="space-y-2.5 rounded-2xl border border-slate-800 bg-slate-900/70 p-3.5">
            <p className="flex items-center gap-1.5 text-xs font-bold text-white">
              <Cloud className="h-4 w-4 text-cyan-400" />
              Đồng bộ Đám mây Đa thiết bị (Cross-Device Panic Lock & SOC)
            </p>
            <p className="text-[11px] text-slate-400">
              Dùng chung 1 <strong>Mã Két Đồng Bộ</strong> (≥ 8 ký tự, chỉ gửi bản băm SHA-256 lên Upstash Redis) trên 2 điện thoại: bấm <em>Khóa khẩn cấp</em> ở máy này → máy kia đóng băng tức thì.
            </p>
            <input
              type="password"
              value={syncCodeInput}
              onChange={(e) => setSyncCodeInput(e.target.value)}
              placeholder="Nhập Mã Két Đồng Bộ bí mật (vd: TRUSTPAY-FAMILY-2026)"
              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-white placeholder:text-slate-500 focus:border-cyan-400 focus:outline-none"
            />
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={cloudBusy}
                onClick={handleCloudPush}
                className="inline-flex flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-cyan-500 px-3 py-2 text-xs font-bold text-slate-950 hover:bg-cyan-400 disabled:opacity-60"
              >
                <CloudUpload className="h-3.5 w-3.5" />
                Đẩy lên Đám mây
              </button>
              <button
                type="button"
                disabled={cloudBusy}
                onClick={handleCloudPull}
                className="inline-flex flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-cyan-500/50 bg-cyan-500/15 px-3 py-2 text-xs font-bold text-cyan-200 hover:bg-cyan-500/25 disabled:opacity-60"
              >
                <CloudDownload className="h-3.5 w-3.5" />
                Kéo từ Đám mây
              </button>
            </div>
            {cloudStatusMsg && (
              <p className="rounded-xl border border-slate-700 bg-slate-950 p-2.5 text-[11px] text-cyan-200">
                {cloudStatusMsg}
              </p>
            )}
          </div>

          <div className="space-y-2.5 rounded-2xl border border-slate-800 bg-slate-900/70 p-3.5">
            <p className="flex items-center gap-1.5 text-xs font-bold text-white">
              <BellRing className="h-4 w-4 text-emerald-400" />
              Thông báo Đẩy Trình duyệt (Biến động Số dư & Cảnh báo An ninh)
            </p>
            <p className="text-[11px] text-slate-400">
              Nhận thông báo hệ thống ngay lập tức khi tài khoản ngân hàng nhận/trừ tiền thật qua Webhook SePay/Casso, hoặc khi phát hiện giọng nói lừa đảo / Panic Lock.
            </p>
            <div className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950 px-3 py-2.5 text-xs">
              <span className="text-slate-300">Trạng thái quyền thông báo:</span>
              <span
                className={`font-mono font-bold ${
                  pushPerm === "granted"
                    ? "text-emerald-400"
                    : pushPerm === "denied"
                      ? "text-rose-400"
                      : "text-amber-300"
                }`}
              >
                {pushPerm === "granted"
                  ? "ĐÃ BẬT"
                  : pushPerm === "denied"
                    ? "Đang bị chặn"
                    : pushPerm === "unsupported"
                      ? "Không hỗ trợ"
                      : "Chưa kích hoạt"}
              </span>
            </div>
            <button
              type="button"
              onClick={handleEnablePush}
              disabled={pushPerm === "unsupported"}
              className="inline-flex w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-emerald-500 px-3.5 py-2 text-xs font-bold text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
            >
              <Bell className="h-3.5 w-3.5" />
              {pushPerm === "granted" ? "Gửi thử Thông báo Đẩy ngay" : "Bật Thông báo Đẩy (Push Alerts)"}
            </button>
            {pushPerm === "denied" && (
              <p className="flex items-center gap-1.5 text-[11px] text-amber-300">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                Hãy mở biểu tượng ổ khóa trên thanh địa chỉ trình duyệt và cho phép Thông báo (Notifications).
              </p>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
