import { createHash } from "node:crypto";
import type { CloudSecurityEnvelope } from "@/lib/security/soc-store";

/**
 * Hạ tầng Đồng bộ Đám mây & OTP Người giám hộ (Gói 2 + Gói 4):
 * - Nếu có `UPSTASH_REDIS_REST_URL` + `UPSTASH_REDIS_REST_TOKEN` (hoặc Vercel `KV_REST_API_*`):
 *   lưu bền vững đa thiết bị qua Upstash Redis REST API (sống qua mọi Vercel serverless cold-start).
 * - Nếu chưa gắn Redis: tự động fallback sang bộ nhớ tiến trình an toàn (Zero-Error Fail-Safe).
 * - Khóa lưu trữ luôn được băm SHA-256 từ Mã Két Đồng Bộ (>= 8 ký tự), tuyệt đối không lưu plaintext.
 */

const CLOUD_SYNC_PREFIX = "trustpay:sec-sync:v1:";
const GUARDIAN_OTP_PREFIX = "trustpay:guardian-otp:v1:";
const CLOUD_TTL_SEC = 14 * 24 * 60 * 60; // 14 ngày
const OTP_TTL_SEC = 5 * 60; // 5 phút
const REDIS_TIMEOUT_MS = 3_500;

interface MemoryEntry<T> {
  value: T;
  expiresAt: number;
}

const g = globalThis as unknown as {
  __tpCloudSyncMem?: Map<string, MemoryEntry<CloudSecurityEnvelope>>;
  __tpGuardianOtpMem?: Map<string, MemoryEntry<StoredGuardianOtp>>;
};

function getSyncMem(): Map<string, MemoryEntry<CloudSecurityEnvelope>> {
  if (!g.__tpCloudSyncMem) g.__tpCloudSyncMem = new Map();
  return g.__tpCloudSyncMem;
}

function getOtpMem(): Map<string, MemoryEntry<StoredGuardianOtp>> {
  if (!g.__tpGuardianOtpMem) g.__tpGuardianOtpMem = new Map();
  return g.__tpGuardianOtpMem;
}

export interface StoredGuardianOtp {
  sessionId: string;
  otpHash: string;
  createdAt: string;
  expiresAt: number;
  amountVnd: number;
  recipient: string;
}

function getRedisRestConfig(): { url: string; token: string } | null {
  const url = (process.env.UPSTASH_REDIS_REST_URL ?? process.env.KV_REST_API_URL ?? "").trim().replace(/\/+$/, "");
  const token = (process.env.UPSTASH_REDIS_REST_TOKEN ?? process.env.KV_REST_API_TOKEN ?? "").trim();
  if (!url || !token) return null;
  return { url, token };
}

export function isCloudSecurityRedisConfigured(): boolean {
  return getRedisRestConfig() !== null;
}

export function hashSyncKey(syncCode: string): string {
  return createHash("sha256").update(`tp-sync:${syncCode.trim()}`).digest("hex").slice(0, 32);
}

export function hashOtpValue(sessionId: string, otp: string): string {
  return createHash("sha256").update(`tp-otp:${sessionId}:${otp.trim()}`).digest("hex");
}

async function redisCommand<T>(cmd: string[]): Promise<T | null> {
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

export async function saveCloudSecurityEnvelope(
  syncCode: string,
  envelope: CloudSecurityEnvelope,
): Promise<{ storageMode: "cloud-redis" | "local-only"; keyHash: string }> {
  const keyHash = hashSyncKey(syncCode);
  const fullKey = `${CLOUD_SYNC_PREFIX}${keyHash}`;
  const mem = getSyncMem();
  mem.set(fullKey, { value: envelope, expiresAt: Date.now() + CLOUD_TTL_SEC * 1000 });

  if (isCloudSecurityRedisConfigured()) {
    const ok = await redisCommand<string>(["SET", fullKey, JSON.stringify(envelope), "EX", String(CLOUD_TTL_SEC)]);
    if (ok !== null) {
      return { storageMode: "cloud-redis", keyHash };
    }
  }
  return { storageMode: "local-only", keyHash };
}

export async function readCloudSecurityEnvelope(
  syncCode: string,
): Promise<{ envelope: CloudSecurityEnvelope | null; storageMode: "cloud-redis" | "local-only" }> {
  const keyHash = hashSyncKey(syncCode);
  const fullKey = `${CLOUD_SYNC_PREFIX}${keyHash}`;

  if (isCloudSecurityRedisConfigured()) {
    const raw = await redisCommand<string | null>(["GET", fullKey]);
    if (typeof raw === "string" && raw) {
      try {
        const parsed = JSON.parse(raw) as CloudSecurityEnvelope;
        if (parsed && typeof parsed.updatedAt === "string") {
          getSyncMem().set(fullKey, { value: parsed, expiresAt: Date.now() + CLOUD_TTL_SEC * 1000 });
          return { envelope: parsed, storageMode: "cloud-redis" };
        }
      } catch {
        // fallback below
      }
    }
    return { envelope: null, storageMode: "cloud-redis" };
  }

  const memHit = getSyncMem().get(fullKey);
  if (memHit && memHit.expiresAt > Date.now()) {
    return { envelope: memHit.value, storageMode: "local-only" };
  }
  return { envelope: null, storageMode: "local-only" };
}

export async function saveGuardianApprovalOtp(record: StoredGuardianOtp): Promise<"cloud-redis" | "local-only"> {
  const fullKey = `${GUARDIAN_OTP_PREFIX}${record.sessionId}`;
  getOtpMem().set(fullKey, { value: record, expiresAt: record.expiresAt });

  if (isCloudSecurityRedisConfigured()) {
    const ok = await redisCommand<string>(["SET", fullKey, JSON.stringify(record), "EX", String(OTP_TTL_SEC)]);
    if (ok !== null) return "cloud-redis";
  }
  return "local-only";
}

export async function verifyAndConsumeGuardianOtp(
  sessionId: string,
  candidateOtp: string,
): Promise<{ valid: boolean; reason: string }> {
  if (!/^\d{6}$/.test(candidateOtp.trim())) {
    return { valid: false, reason: "Mã duyệt Người giám hộ phải gồm đúng 6 chữ số." };
  }
  const fullKey = `${GUARDIAN_OTP_PREFIX}${sessionId}`;
  let record: StoredGuardianOtp | null = null;

  if (isCloudSecurityRedisConfigured()) {
    const raw = await redisCommand<string | null>(["GET", fullKey]);
    if (typeof raw === "string" && raw) {
      try {
        record = JSON.parse(raw) as StoredGuardianOtp;
      } catch {
        record = null;
      }
    }
  }
  if (!record) {
    const memHit = getOtpMem().get(fullKey);
    if (memHit) record = memHit.value;
  }

  if (!record) {
    return { valid: false, reason: "Chưa có yêu cầu duyệt từ xa hoặc mã OTP đã hết hạn (5 phút)." };
  }
  if (Date.now() > record.expiresAt) {
    getOtpMem().delete(fullKey);
    return { valid: false, reason: "Mã duyệt Người giám hộ đã hết hạn. Hãy gửi yêu cầu duyệt mới." };
  }

  const expected = hashOtpValue(sessionId, candidateOtp);
  if (expected !== record.otpHash) {
    return { valid: false, reason: "Sai mã duyệt OTP từ Người giám hộ." };
  }

  // Dùng 1 lần duy nhất (One-Time Password)
  getOtpMem().delete(fullKey);
  if (isCloudSecurityRedisConfigured()) {
    await redisCommand<number>(["DEL", fullKey]);
  }
  return { valid: true, reason: "Xác thực mã phê duyệt từ xa của Người giám hộ thành công." };
}
