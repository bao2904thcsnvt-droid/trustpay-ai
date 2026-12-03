import { NextResponse } from "next/server";
import {
  hashThreatIndicator,
  maskThreatIndicator,
  type ThreatCategory,
} from "@/lib/security/apex-threat-engine";
import { isCloudSecurityRedisConfigured } from "@/lib/security/cloud-sync";

const NO_STORE = { "cache-control": "no-store" };
const THREAT_REDIS_PREFIX = "trustpay:threat-intel:v1:";
const THREAT_TTL_SEC = 30 * 24 * 60 * 60; // 30 ngày
const REDIS_TIMEOUT_MS = 3_500;

const VALID_CATEGORIES: readonly ThreatCategory[] = [
  "IMPERSONATION",
  "FAKE_BILL",
  "PHISHING_APK",
  "TASK_SCAM",
  "MULE_ACCOUNT",
];

export interface CommunityThreatRecord {
  indicatorHash: string;
  maskedLabel: string;
  bankCode: string | null;
  category: ThreatCategory;
  reportCount: number;
  firstReportedAt: string;
  lastReportedAt: string;
  reasonHint: string;
}

const g = globalThis as unknown as {
  __tpThreatIntelMem?: Map<string, CommunityThreatRecord>;
};

function getThreatMem(): Map<string, CommunityThreatRecord> {
  if (!g.__tpThreatIntelMem) g.__tpThreatIntelMem = new Map();
  return g.__tpThreatIntelMem;
}

function getRedisRestConfig(): { url: string; token: string } | null {
  const url = (process.env.UPSTASH_REDIS_REST_URL ?? process.env.KV_REST_API_URL ?? "").trim().replace(/\/+$/, "");
  const token = (process.env.UPSTASH_REDIS_REST_TOKEN ?? process.env.KV_REST_API_TOKEN ?? "").trim();
  if (!url || !token) return null;
  return { url, token };
}

async function redisExec<T>(cmd: string[]): Promise<T | null> {
  const cfg = getRedisRestConfig();
  if (!cfg) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REDIS_TIMEOUT_MS);
  try {
    const res = await fetch(cfg.url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${cfg.token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify(cmd),
      cache: "no-store",
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const json = (await res.json()) as { result?: T };
    return json.result ?? null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function readThreatRecord(hash: string): Promise<{ record: CommunityThreatRecord | null; storageMode: "cloud-redis" | "local-only" }> {
  const fullKey = `${THREAT_REDIS_PREFIX}${hash}`;
  if (isCloudSecurityRedisConfigured()) {
    const raw = await redisExec<string | null>(["GET", fullKey]);
    if (typeof raw === "string" && raw) {
      try {
        const parsed = JSON.parse(raw) as CommunityThreatRecord;
        if (parsed && parsed.indicatorHash === hash) {
          getThreatMem().set(hash, parsed);
          return { record: parsed, storageMode: "cloud-redis" };
        }
      } catch {
        // fallback below
      }
    }
    return { record: getThreatMem().get(hash) ?? null, storageMode: "cloud-redis" };
  }
  return { record: getThreatMem().get(hash) ?? null, storageMode: "local-only" };
}

async function writeThreatRecord(record: CommunityThreatRecord): Promise<"cloud-redis" | "local-only"> {
  getThreatMem().set(record.indicatorHash, record);
  const fullKey = `${THREAT_REDIS_PREFIX}${record.indicatorHash}`;
  if (isCloudSecurityRedisConfigured()) {
    const ok = await redisExec<string>(["SET", fullKey, JSON.stringify(record), "EX", String(THREAT_TTL_SEC)]);
    if (ok !== null) return "cloud-redis";
  }
  return "local-only";
}

/**
 * GET /api/security/threat-intel?indicator=...&bankCode=...
 * Tra cứu Mạng lưới Báo cáo STK / Link Lừa đảo Cộng đồng bằng mã băm SHA-256 (không lưu PII thô).
 */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const indicator = (url.searchParams.get("indicator") ?? "").trim();
  const bankCode = (url.searchParams.get("bankCode") ?? "").trim() || null;

  if (!indicator || indicator.length < 4) {
    return NextResponse.json(
      {
        ok: true,
        reported: false,
        totalTrackedLocal: getThreatMem().size,
        storageMode: isCloudSecurityRedisConfigured() ? "cloud-redis" : "local-only",
      },
      { status: 200, headers: NO_STORE },
    );
  }

  const hash = hashThreatIndicator(indicator, bankCode);
  const { record, storageMode } = await readThreatRecord(hash);

  // Nếu có bankCode mà không khớp chính xác, thử tra cứu thêm bản không kèm bankCode
  let matched = record;
  if (!matched && bankCode) {
    const fallbackHash = hashThreatIndicator(indicator, null);
    matched = (await readThreatRecord(fallbackHash)).record;
  }

  return NextResponse.json(
    {
      ok: true,
      reported: matched !== null,
      storageMode,
      indicatorHash: hash.slice(0, 16),
      record: matched,
      confidence:
        matched === null
          ? "NONE"
          : matched.reportCount >= 3
            ? "HIGH_CONFIDENCE_SCAM"
            : "COMMUNITY_REPORTED",
    },
    { status: 200, headers: NO_STORE },
  );
}

/**
 * POST /api/security/threat-intel
 * Gửi báo cáo STK / URL / SĐT lừa đảo ẩn danh vào Mạng lưới Cộng đồng (chuẩn NĐ 13 — chỉ lưu SHA-256 + bản che).
 */
export async function POST(req: Request) {
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ ok: false, error: "Payload JSON không hợp lệ." }, { status: 400, headers: NO_STORE });
  }

  const indicator = typeof body.indicator === "string" ? body.indicator.trim() : "";
  if (indicator.length < 5 || indicator.length > 180) {
    return NextResponse.json(
      { ok: false, error: "STK / Đường dẫn nghi vấn phải dài từ 5 đến 180 ký tự." },
      { status: 400, headers: NO_STORE },
    );
  }

  const bankCode =
    typeof body.bankCode === "string" && body.bankCode.trim()
      ? body.bankCode.trim().toUpperCase().slice(0, 16)
      : null;
  const rawCategory = typeof body.category === "string" ? body.category.trim().toUpperCase() : "MULE_ACCOUNT";
  const category = (VALID_CATEGORIES.find((c) => c === rawCategory) ?? "MULE_ACCOUNT") as ThreatCategory;
  const reasonHint =
    typeof body.reasonHint === "string" && body.reasonHint.trim()
      ? body.reasonHint.trim().slice(0, 180)
      : "Báo cáo nghi vấn lừa đảo từ người dùng TrustPay AI.";

  const nowIso = new Date().toISOString();
  const hash = hashThreatIndicator(indicator, bankCode);
  const existing = (await readThreatRecord(hash)).record;

  const updated: CommunityThreatRecord = existing
    ? {
        ...existing,
        category,
        reportCount: existing.reportCount + 1,
        lastReportedAt: nowIso,
        reasonHint,
      }
    : {
        indicatorHash: hash,
        maskedLabel: maskThreatIndicator(indicator),
        bankCode,
        category,
        reportCount: 1,
        firstReportedAt: nowIso,
        lastReportedAt: nowIso,
        reasonHint,
      };

  const storageMode = await writeThreatRecord(updated);

  return NextResponse.json(
    {
      ok: true,
      storageMode,
      record: updated,
      message: `Đã cập nhật Mạng lưới Cảnh báo Cộng đồng (${updated.maskedLabel} — ${updated.reportCount} lượt báo cáo, đã băm SHA-256 bảo mật PII).`,
    },
    { status: 200, headers: NO_STORE },
  );
}
