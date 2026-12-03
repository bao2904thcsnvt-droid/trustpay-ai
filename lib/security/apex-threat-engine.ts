import { sha256HexSync } from "@/lib/crypto/sha256";

export interface VelocityTransactionSample {
  amount: number;
  recipient: string;
  timestamp: string;
  status: string;
}

/**
 * TrustPay AI — APEX 1: Velocity / Smurfing Shield & Community Scam Registry
 *  1. Chống chia nhỏ lệnh (Structuring / Smurfing) lách ngưỡng sinh trắc học 10.000.000đ của QĐ 2345 & TT 50 NHNN.
 *  2. Băm ẩn danh SHA-256 (chuẩn Nghị định 13/2023/NĐ-CP) cho Mạng lưới Báo cáo STK/Link Lừa đảo Cộng đồng.
 */

export const SMURFING_WINDOW_MS = 30 * 60 * 1000; // 30 phút
export const BURST_WINDOW_MS = 10 * 60 * 1000; // 10 phút
export const STRUCTURING_MIN_SINGLE_VND = 6_000_000;
export const STRUCTURING_MAX_SINGLE_VND = 9_999_999;
export const STRUCTURING_CUMULATIVE_TRIGGER_VND = 15_000_000;

export interface SmurfingEvaluationInput {
  proposedAmountVnd: number;
  proposedRecipient?: string | null;
  recentTransactions: readonly VelocityTransactionSample[];
  nowMs?: number;
}

export interface SmurfingVelocityReport {
  triggered: boolean;
  requireHardLock: boolean;
  riskScore: number;
  riskLevel: "LOW" | "MEDIUM" | "HIGH";
  countRecent30m: number;
  totalRecent30mVnd: number;
  patterns: string[];
  summary: string;
}

function normalizeRecipientKey(raw: string | null | undefined): string {
  return (raw ?? "").replace(/\s+/g, " ").trim().toLowerCase();
}

export function evaluateSmurfingVelocity(input: SmurfingEvaluationInput): SmurfingVelocityReport {
  const nowMs = input.nowMs ?? Date.now();
  const proposedAmt = Math.max(0, Math.round(input.proposedAmountVnd));
  const proposedRecKey = normalizeRecipientKey(input.proposedRecipient);

  const validRecent = input.recentTransactions.filter((tx) => {
    if (tx.status === "CANCELLED" || tx.status === "BLOCKED") return false;
    const ts = Date.parse(tx.timestamp);
    return Number.isFinite(ts) && ts <= nowMs && nowMs - ts <= SMURFING_WINDOW_MS;
  });

  const countRecent30m = validRecent.length;
  const recent30mSum = validRecent.reduce((sum, tx) => sum + Math.max(0, tx.amount), 0);
  const totalRecent30mVnd = recent30mSum + proposedAmt;

  const patterns: string[] = [];
  let score = 0;

  // 1. Phát hiện chia nhỏ giao dịch sát ngưỡng 10 triệu (Structuring / Smurfing lách QĐ 2345 & TT 50 NHNN)
  const nearThresholdRecent = validRecent.filter(
    (tx) => tx.amount >= STRUCTURING_MIN_SINGLE_VND && tx.amount <= STRUCTURING_MAX_SINGLE_VND,
  );
  const proposedNearThreshold =
    proposedAmt >= STRUCTURING_MIN_SINGLE_VND && proposedAmt <= STRUCTURING_MAX_SINGLE_VND;

  if (
    (nearThresholdRecent.length >= 1 && proposedNearThreshold && totalRecent30mVnd >= STRUCTURING_CUMULATIVE_TRIGGER_VND) ||
    (nearThresholdRecent.length >= 2 && totalRecent30mVnd >= 20_000_000)
  ) {
    score += 75;
    patterns.push(
      `PHÁT HIỆN CHIA NHỎ LỆNH LÁCH NGƯỠNG 10 TRIỆU (SMURFING): ${nearThresholdRecent.length + (proposedNearThreshold ? 1 : 0)} lệnh sát 10tr trong 30 phút (tổng ${totalRecent30mVnd.toLocaleString("vi-VN")}đ) — dấu hiệu kẻ gian chỉ đạo né Sinh trắc học TT 50 NHNN.`,
    );
  }

  // 2. Phát hiện bắn liên thanh (Burst Velocity: >= 3 giao dịch trong 10 phút)
  const countRecent10m = validRecent.filter((tx) => nowMs - Date.parse(tx.timestamp) <= BURST_WINDOW_MS).length;
  if (countRecent10m >= 3) {
    score += 45;
    patterns.push(
      `Tần suất giao dịch dày đặc bất thường (${countRecent10m + 1} lệnh trong 10 phút gần nhất) — dấu hiệu bị ép chuyển liên tiếp.`,
    );
  } else if (countRecent30m >= 4) {
    score += 30;
    patterns.push(`Phát sinh ${countRecent30m + 1} giao dịch liên tiếp trong 30 phút.`);
  }

  // 3. Chuyển lặp lại nhiều lần cho cùng 1 người nhận vượt 10 triệu trong 30 phút
  if (proposedRecKey) {
    const samePayeeTxs = validRecent.filter((tx) => normalizeRecipientKey(tx.recipient) === proposedRecKey);
    const samePayeeTotal = samePayeeTxs.reduce((sum, tx) => sum + tx.amount, 0) + proposedAmt;
    if (samePayeeTxs.length >= 1 && samePayeeTotal >= 10_000_000 && proposedAmt < 10_000_000) {
      score += 40;
      patterns.push(
        `Chia nhỏ ${samePayeeTxs.length + 1} lần chuyển cho cùng người nhận trong 30 phút (lũy kế ${samePayeeTotal.toLocaleString("vi-VN")}đ ≥ 10 triệu).`,
      );
    }
  }

  const riskScore = Math.min(100, score);
  const riskLevel: SmurfingVelocityReport["riskLevel"] =
    riskScore >= 60 ? "HIGH" : riskScore >= 30 ? "MEDIUM" : "LOW";
  const triggered = riskScore >= 30;
  const requireHardLock = riskScore >= 60;

  const summary = requireHardLock
    ? "KHÓA CỨNG CHỐNG LÁCH LUẬT: Phát hiện chia nhỏ giao dịch liên tiếp né ngưỡng 10 triệu (QĐ 2345 / TT 50) — bắt buộc Sinh trắc học + PIN Người giám hộ."
    : triggered
      ? "Cảnh báo tần suất giao dịch nhanh bất thường trong 30 phút gần nhất."
      : "Tần suất giao dịch ổn định, không có dấu hiệu chia nhỏ lệnh lách ngưỡng 10 triệu.";

  return {
    triggered,
    requireHardLock,
    riskScore,
    riskLevel,
    countRecent30m,
    totalRecent30mVnd,
    patterns,
    summary,
  };
}

// ---------------------------------------------------------------------------
// Community Scam Registry helpers (Privacy-preserving SHA-256 hashing)
// ---------------------------------------------------------------------------

export type ThreatCategory =
  | "IMPERSONATION"
  | "FAKE_BILL"
  | "PHISHING_APK"
  | "TASK_SCAM"
  | "MULE_ACCOUNT";

export function normalizeThreatIndicator(indicator: string, bankCode?: string | null): string {
  const clean = indicator.trim().toLowerCase().replace(/\s+/g, "");
  const cleanBank = (bankCode ?? "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
  return cleanBank ? `${cleanBank}:${clean}` : clean;
}

export function hashThreatIndicator(indicator: string, bankCode?: string | null): string {
  const normalized = normalizeThreatIndicator(indicator, bankCode);
  return sha256HexSync(`tp-community-threat-v1:${normalized}`);
}

export function maskThreatIndicator(indicator: string): string {
  const clean = indicator.trim();
  if (clean.length <= 6) return `${clean.slice(0, 2)}***`;
  return `${clean.slice(0, 3)}${"*".repeat(Math.min(6, clean.length - 6))}${clean.slice(-3)}`;
}
