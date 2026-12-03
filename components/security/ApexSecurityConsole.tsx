"use client";

import { useMemo, useState } from "react";
import {
  Award,
  CheckCircle2,
  ClipboardCheck,
  Copy,
  FileSpreadsheet,
  Flame,
  Lock,
  Network,
  Search,
  ShieldAlert,
  ShieldCheck,
  Wifi,
  WifiOff,
} from "lucide-react";
import { useSocState } from "@/lib/security/soc-store";
import { useHubState } from "@/lib/hub/hub-store";
import { useHasMounted } from "@/lib/hooks/use-has-mounted";
import { evaluateSecurityPosture } from "@/lib/security/security-posture";
import {
  generateBankDisputeLetter,
  generateC05PoliceReportLetter,
  SCAM_DRILL_SCENARIOS,
  scoreScamFireDrill,
} from "@/lib/security/apex-drill-dispute";
import { buildC05EvidencePack } from "@/lib/security/c05-evidence-pack";
import type { ThreatCategory } from "@/lib/security/apex-threat-engine";

type ApexTab = "posture" | "community-threat" | "fire-drill" | "dispute-letters";

interface CommunityLookupResult {
  reported: boolean;
  confidence: string;
  storageMode: "cloud-redis" | "local-only";
  record?: {
    maskedLabel: string;
    bankCode: string | null;
    category: string;
    reportCount: number;
    reasonHint: string;
  } | null;
}

export interface ApexSecurityConsoleProps {
  activeSuspect?: {
    bank?: string;
    accountNumber?: string;
    accountHolder?: string;
    amountVnd?: number;
    summary?: string;
  } | null;
}

export default function ApexSecurityConsole({ activeSuspect = null }: ApexSecurityConsoleProps) {
  const hasMounted = useHasMounted();
  const soc = useSocState();
  const hub = useHubState();
  const [tab, setTab] = useState<ApexTab>("posture");

  const offlineSwReady =
    hasMounted && typeof navigator !== "undefined" && "serviceWorker" in navigator;
  const isOnline =
    !hasMounted || typeof navigator === "undefined" ? true : navigator.onLine !== false;

  const posture = useMemo(
    () => evaluateSecurityPosture({ soc, hub, offlineSwReady }),
    [soc, hub, offlineSwReady],
  );

  // --- Tab 2: Community Scam Registry ---
  const [lookupAcc, setLookupAcc] = useState("");
  const [lookupBank, setLookupBank] = useState("");
  const [lookupBusy, setLookupBusy] = useState(false);
  const [lookupResult, setLookupResult] = useState<CommunityLookupResult | null>(null);
  const [reportCategory, setReportCategory] = useState<ThreatCategory>("MULE_ACCOUNT");
  const [reportReason, setReportReason] = useState("");
  const [reportFeedback, setReportFeedback] = useState<string | null>(null);

  const handleLookupThreat = async () => {
    if (lookupAcc.trim().length < 4) return;
    setLookupBusy(true);
    setReportFeedback(null);
    try {
      const qs = new URLSearchParams({
        indicator: lookupAcc.trim(),
        ...(lookupBank.trim() ? { bankCode: lookupBank.trim() } : {}),
      });
      const res = await fetch(`/api/security/threat-intel?${qs.toString()}`, { cache: "no-store" });
      if (res.ok) {
        setLookupResult((await res.json()) as CommunityLookupResult);
      }
    } catch {
      setReportFeedback("Đang ngoại tuyến — bộ lọc Blacklist cục bộ vẫn hoạt động bình thường.");
    } finally {
      setLookupBusy(false);
    }
  };

  const handleSubmitThreatReport = async () => {
    if (lookupAcc.trim().length < 5) {
      setReportFeedback("Nhập STK hoặc đường dẫn nghi vấn (>= 5 ký tự) trước khi báo cáo.");
      return;
    }
    setLookupBusy(true);
    try {
      const res = await fetch("/api/security/threat-intel", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          indicator: lookupAcc.trim(),
          bankCode: lookupBank.trim() || null,
          category: reportCategory,
          reasonHint: reportReason.trim() || "Báo cáo nghi vấn lừa đảo từ cộng đồng TrustPay AI.",
        }),
      });
      const json = (await res.json()) as { ok?: boolean; message?: string; error?: string };
      setReportFeedback(json.ok ? json.message ?? "Đã gửi báo cáo cộng đồng." : json.error ?? "Không thể gửi báo cáo.");
      if (json.ok) {
        await handleLookupThreat();
      }
    } catch {
      setReportFeedback("Lỗi mạng khi gửi báo cáo lên /api/security/threat-intel.");
    } finally {
      setLookupBusy(false);
    }
  };

  // --- Tab 3: Anti-Scam Fire Drill ---
  const [drillAnswers, setDrillAnswers] = useState<Record<string, string>>({});
  const drillResult = useMemo(() => scoreScamFireDrill(drillAnswers), [drillAnswers]);
  const answeredCount = Object.keys(drillAnswers).length;

  // --- Tab 4: Auto-Dispute Letters ---
  const [letterType, setLetterType] = useState<"bank" | "c05">("bank");
  const [copiedLetter, setCopiedLetter] = useState(false);

  const generatedLetter = useMemo(() => {
    const pack = buildC05EvidencePack({
      suspectedBank: activeSuspect?.bank || lookupBank || "Ngân hàng thụ hưởng",
      suspectedAccount: activeSuspect?.accountNumber || lookupAcc || "Chưa điền STK",
      suspectedHolder: activeSuspect?.accountHolder || "Chưa xác định",
      amountVnd: activeSuspect?.amountVnd ?? 0,
      incidentSummary:
        activeSuspect?.summary ||
        "Giao dịch có dấu hiệu lừa đảo chiếm đoạt tài sản qua mạng được phát hiện & ghi nhật ký kiểm toán SHA-256 trên TrustPay AI.",
      gps: soc.lastKnownGps,
      deviceId: soc.trustedDevice.deviceId,
      socEvents: soc.events,
      createdAtIso: "2026-12-03T12:00:00.000Z",
    });
    return letterType === "bank" ? generateBankDisputeLetter(pack) : generateC05PoliceReportLetter(pack);
  }, [activeSuspect, lookupBank, lookupAcc, soc.lastKnownGps, soc.trustedDevice.deviceId, soc.events, letterType]);

  const handleCopyLetter = async () => {
    try {
      await navigator.clipboard.writeText(generatedLetter);
      setCopiedLetter(true);
      window.setTimeout(() => setCopiedLetter(false), 2200);
    } catch {
      // ignore clipboard errors
    }
  };

  return (
    <section
      id="tp-apex-console"
      className="rounded-3xl border border-indigo-500/30 bg-[#090D16] p-4 text-slate-100 shadow-xl sm:p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-3.5">
        <div>
          <p className="flex items-center gap-2 text-[11px] font-bold tracking-widest text-indigo-400 uppercase">
            <Award className="h-4 w-4" />
            Trung tâm Phòng thủ APEX — Bank-Grade Production
          </p>
          <h3 className="mt-0.5 text-sm font-bold text-white sm:text-base">
            OWASP/TT50 Posture · Mạng lưới Cộng đồng · E2EE AES-256-GCM · Diễn tập &amp; Đơn Khiếu nại
          </h3>
        </div>
        <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-bold">
          <span className="inline-flex items-center gap-1 rounded-full bg-indigo-500/20 px-2.5 py-1 font-mono text-indigo-200 ring-1 ring-indigo-400/40">
            <Lock className="h-3 w-3" />
            E2EE AES-256-GCM
          </span>
          <span
            className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 ${
              isOnline
                ? "bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-500/40"
                : "bg-amber-500/20 text-amber-300 ring-1 ring-amber-500/40"
            }`}
          >
            {isOnline ? <Wifi className="h-3 w-3" /> : <WifiOff className="h-3 w-3" />}
            {isOnline ? "PWA Offline Shield Sẵn sàng" : "Chế độ Ngoại tuyến (Offline Shield)"}
          </span>
        </div>
      </div>

      {/* APEX Tabs */}
      <div className="mt-3.5 grid grid-cols-2 gap-1.5 sm:grid-cols-4">
        {[
          { id: "posture" as const, label: `Điểm Bảo mật (${posture.score}%)`, Icon: ShieldCheck },
          { id: "community-threat" as const, label: "Cộng đồng Chặn Scam", Icon: Network },
          { id: "fire-drill" as const, label: "Diễn tập Gia đình", Icon: Flame },
          { id: "dispute-letters" as const, label: "Đơn Ngân hàng / C05", Icon: FileSpreadsheet },
        ].map(({ id, label, Icon }) => (
          <button
            key={id}
            type="button"
            onClick={() => setTab(id)}
            className={`flex cursor-pointer items-center justify-center gap-1.5 rounded-2xl px-2.5 py-2.5 text-[11px] font-bold transition-all ${
              tab === id
                ? "bg-indigo-500/25 text-indigo-200 ring-1 ring-indigo-400/60"
                : "bg-slate-900/80 text-slate-400 hover:bg-slate-800 hover:text-slate-200"
            }`}
          >
            <Icon className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">{label}</span>
          </button>
        ))}
      </div>

      {/* TAB 1: Live OWASP MASVS / TT50 Security Posture */}
      {tab === "posture" && (
        <div className="mt-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-800 bg-slate-900/70 p-3.5">
            <div>
              <p className="text-xs font-bold text-white">
                Chỉ số Sức khỏe Bảo mật Thiết bị (OWASP MASVS &amp; Thông tư 50 NHNN)
              </p>
              <p className="text-[11px] text-slate-400">
                Đạt {posture.passedCount}/{posture.totalChecks} lớp phòng vệ thực chiến. Hoàn thiện đủ các lớp để đạt hạng A+.
              </p>
            </div>
            <div className="flex items-center gap-2.5">
              <span className="rounded-2xl bg-indigo-500/20 px-3 py-1.5 font-mono text-lg font-extrabold text-indigo-200 ring-1 ring-indigo-400/50">
                {posture.score}/100 · {posture.grade}
              </span>
            </div>
          </div>

          <div className="grid gap-2 sm:grid-cols-2">
            {posture.checks.map((chk) => (
              <div
                key={chk.id}
                className={`rounded-2xl border p-3 text-xs ${
                  chk.passed
                    ? "border-emerald-500/30 bg-emerald-950/20"
                    : "border-amber-500/35 bg-amber-950/20"
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-start gap-2">
                    {chk.passed ? (
                      <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
                    ) : (
                      <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
                    )}
                    <div>
                      <p className="font-bold text-white">{chk.title}</p>
                      <p className="font-mono text-[10px] text-slate-400">{chk.standard}</p>
                    </div>
                  </div>
                  <span className="shrink-0 font-mono text-[10px] font-bold text-slate-300">+{chk.weight}đ</span>
                </div>
                {!chk.passed && (
                  <p className="mt-1.5 text-[11px] leading-relaxed text-amber-200/90">{chk.remediation}</p>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* TAB 2: Community Scam Registry (Decree 13 SHA-256) */}
      {tab === "community-threat" && (
        <div className="mt-4 space-y-3 rounded-2xl border border-slate-800 bg-slate-900/70 p-3.5">
          <p className="text-xs font-bold text-white">
            Mạng lưới Báo cáo &amp; Tra cứu STK / Đường dẫn Lừa đảo Cộng đồng (Ẩn danh SHA-256 chuẩn NĐ 13)
          </p>
          <div className="grid gap-2 sm:grid-cols-3">
            <input
              type="text"
              value={lookupAcc}
              onChange={(e) => setLookupAcc(e.target.value)}
              placeholder="Nhập STK, SĐT hoặc domain nghi vấn..."
              className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-white placeholder:text-slate-500 sm:col-span-2"
            />
            <input
              type="text"
              value={lookupBank}
              onChange={(e) => setLookupBank(e.target.value)}
              placeholder="Mã NH (tùy chọn, vd: MBB)"
              className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-white placeholder:text-slate-500"
            />
          </div>

          <div className="grid gap-2 sm:grid-cols-3">
            <select
              value={reportCategory}
              onChange={(e) => setReportCategory(e.target.value as ThreatCategory)}
              className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
            >
              <option value="MULE_ACCOUNT">Tài khoản trung gian lừa đảo</option>
              <option value="IMPERSONATION">Giả danh Công an / Ngân hàng</option>
              <option value="FAKE_BILL">Chuyển nhầm / Bill giả</option>
              <option value="PHISHING_APK">Link Phishing / Tệp .APK độc hại</option>
              <option value="TASK_SCAM">Nhiệm vụ TikTok / Hoàn tiền</option>
            </select>
            <input
              type="text"
              value={reportReason}
              onChange={(e) => setReportReason(e.target.value)}
              placeholder="Mô tả ngắn thủ đoạn (nếu gửi báo cáo)..."
              className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white placeholder:text-slate-500 sm:col-span-2"
            />
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={lookupBusy}
              onClick={() => void handleLookupThreat()}
              className="inline-flex flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-cyan-500 px-3.5 py-2 text-xs font-bold text-slate-950 hover:bg-cyan-400 disabled:opacity-60"
            >
              <Search className="h-3.5 w-3.5" />
              Tra cứu Cộng đồng
            </button>
            <button
              type="button"
              disabled={lookupBusy}
              onClick={() => void handleSubmitThreatReport()}
              className="inline-flex flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-rose-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-rose-500 disabled:opacity-60"
            >
              <ShieldAlert className="h-3.5 w-3.5" />
              Báo cáo STK/Link Lừa đảo (SHA-256)
            </button>
          </div>

          {reportFeedback && (
            <p className="rounded-xl border border-slate-700 bg-slate-950 p-2.5 text-[11px] text-cyan-200">
              {reportFeedback}
            </p>
          )}

          {lookupResult && (
            <div
              className={`rounded-xl border p-3 text-xs ${
                lookupResult.reported
                  ? "border-rose-500/60 bg-rose-950/50 text-rose-100"
                  : "border-emerald-500/40 bg-emerald-950/30 text-emerald-100"
              }`}
            >
              {lookupResult.reported && lookupResult.record ? (
                <>
                  <p className="font-extrabold">
                    CẢNH BÁO CỘNG ĐỒNG: {lookupResult.record.maskedLabel} đã bị báo cáo {lookupResult.record.reportCount} lần!
                  </p>
                  <p className="mt-1 text-[11px]">
                    Phân loại: {lookupResult.record.category} · Ghi chú: {lookupResult.record.reasonHint}
                  </p>
                </>
              ) : (
                <p className="font-semibold">
                  Chưa có báo cáo cộng đồng nào cho chỉ dấu này (lưu trữ: {lookupResult.storageMode}). Vẫn luôn kiểm tra kỹ tên người nhận trước khi chuyển.
                </p>
              )}
            </div>
          )}
        </div>
      )}

      {/* TAB 3: Interactive Anti-Scam Fire Drill */}
      {tab === "fire-drill" && (
        <div className="mt-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-800 bg-slate-900/70 p-3.5">
            <div>
              <p className="text-xs font-bold text-white">
                Sân tập Kháng Lừa đảo 3 phút cho Gia đình (Scam Immunity Score)
              </p>
              <p className="text-[11px] text-slate-400">
                Đã trả lời {answeredCount}/{SCAM_DRILL_SCENARIOS.length} tình huống thực tế phổ biến tại Việt Nam.
              </p>
            </div>
            <span className="rounded-2xl bg-emerald-500/20 px-3 py-1.5 font-mono text-xs font-extrabold text-emerald-300 ring-1 ring-emerald-500/40">
              Miễn dịch: {drillResult.score}/100 · {drillResult.grade}
            </span>
          </div>

          <div className="space-y-2.5">
            {SCAM_DRILL_SCENARIOS.map((sc) => {
              const selectedId = drillAnswers[sc.id];
              const selectedOpt = sc.options.find((o) => o.id === selectedId);
              return (
                <div key={sc.id} className="rounded-2xl border border-slate-800 bg-slate-900/60 p-3.5 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="font-bold text-white">{sc.title}</p>
                    <span className="rounded-full bg-slate-800 px-2 py-0.5 text-[10px] text-slate-300">
                      {sc.channel}
                    </span>
                  </div>
                  <p className="mt-1.5 text-[11px] leading-relaxed text-slate-300">{sc.prompt}</p>
                  <div className="mt-2.5 space-y-1.5">
                    {sc.options.map((opt) => {
                      const picked = selectedId === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setDrillAnswers((prev) => ({ ...prev, [sc.id]: opt.id }))}
                          className={`block w-full cursor-pointer rounded-xl border px-3 py-2 text-left text-[11px] transition-all ${
                            picked
                              ? opt.isSafe
                                ? "border-emerald-400 bg-emerald-950/60 font-bold text-emerald-100"
                                : "border-rose-400 bg-rose-950/60 font-bold text-rose-100"
                              : "border-slate-700 bg-slate-950/70 text-slate-200 hover:border-indigo-400/60"
                          }`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                  {selectedOpt && (
                    <p
                      className={`mt-2 rounded-xl px-3 py-2 text-[11px] font-semibold ${
                        selectedOpt.isSafe ? "bg-emerald-950/50 text-emerald-200" : "bg-rose-950/50 text-rose-200"
                      }`}
                    >
                      {selectedOpt.explanation}
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* TAB 4: Auto-Dispute Administrative Letters (Bank & C05) */}
      {tab === "dispute-letters" && (
        <div className="mt-4 space-y-3 rounded-2xl border border-slate-800 bg-slate-900/70 p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex gap-1.5">
              <button
                type="button"
                onClick={() => setLetterType("bank")}
                className={`cursor-pointer rounded-xl px-3 py-1.5 text-xs font-bold ${
                  letterType === "bank" ? "bg-indigo-500 text-white" : "bg-slate-950 text-slate-400"
                }`}
              >
                Đơn Tra soát Ngân hàng
              </button>
              <button
                type="button"
                onClick={() => setLetterType("c05")}
                className={`cursor-pointer rounded-xl px-3 py-1.5 text-xs font-bold ${
                  letterType === "c05" ? "bg-rose-600 text-white" : "bg-slate-950 text-slate-400"
                }`}
              >
                Đơn Trình báo Công an (C05)
              </button>
            </div>
            <button
              type="button"
              onClick={() => void handleCopyLetter()}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-emerald-500 px-3 py-1.5 text-xs font-bold text-slate-950 hover:bg-emerald-400"
            >
              {copiedLetter ? <ClipboardCheck className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              {copiedLetter ? "Đã sao chép Đơn!" : "Sao chép toàn bộ Đơn"}
            </button>
          </div>
          <pre className="max-h-72 overflow-y-auto rounded-xl border border-slate-800 bg-slate-950 p-3 font-mono text-[11px] leading-relaxed whitespace-pre-wrap text-slate-200">
            {generatedLetter}
          </pre>
        </div>
      )}
    </section>
  );
}
