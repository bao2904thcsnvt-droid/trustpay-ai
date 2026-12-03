import { NextResponse } from "next/server";
import {
  isCloudSecurityRedisConfigured,
  readCloudSecurityEnvelope,
  saveCloudSecurityEnvelope,
} from "@/lib/security/cloud-sync";
import { isEncryptedVaultBlob } from "@/lib/security/e2ee-vault";
import type { CloudSecurityEnvelope, SocSecurityEvent } from "@/lib/security/soc-store";

const NO_STORE = { "cache-control": "no-store" };

function sanitizeEnvelopeInput(raw: unknown): CloudSecurityEnvelope | null {
  if (typeof raw !== "object" || raw === null) return null;
  const rec = raw as Record<string, unknown>;
  const seniorRaw =
    typeof rec.seniorShield === "object" && rec.seniorShield !== null
      ? (rec.seniorShield as Record<string, unknown>)
      : {};
  const events: SocSecurityEvent[] = Array.isArray(rec.events)
    ? (rec.events as SocSecurityEvent[])
        .filter((e) => e && typeof e.id === "string" && typeof e.title === "string")
        .slice(0, 30)
    : [];

  return {
    panicLocked: rec.panicLocked === true,
    panicLockedAt: typeof rec.panicLockedAt === "string" ? rec.panicLockedAt.slice(0, 40) : null,
    panicLockReason: typeof rec.panicLockReason === "string" ? rec.panicLockReason.slice(0, 180) : null,
    seniorShield: {
      enabled: seniorRaw.enabled === true,
      maxStrangerTransferVnd:
        typeof seniorRaw.maxStrangerTransferVnd === "number" && Number.isFinite(seniorRaw.maxStrangerTransferVnd)
          ? Math.max(500_000, Math.min(50_000_000, Math.round(seniorRaw.maxStrangerTransferVnd)))
          : 5_000_000,
      voiceGuidanceEnabled: seniorRaw.voiceGuidanceEnabled !== false,
      largeUiText: seniorRaw.largeUiText !== false,
    },
    events,
    updatedAt:
      typeof rec.updatedAt === "string" && !Number.isNaN(Date.parse(rec.updatedAt))
        ? rec.updatedAt
        : new Date().toISOString(),
  };
}

/**
 * GET /api/security/cloud-sync?syncCode=... — Kéo trạng thái bảo mật đa thiết bị (hỗ trợ cả Zero-Knowledge E2EE AES-256-GCM).
 */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const syncCode = (url.searchParams.get("syncCode") ?? "").trim();

  if (!syncCode) {
    return NextResponse.json(
      {
        ok: true,
        redisConfigured: isCloudSecurityRedisConfigured(),
        storageMode: isCloudSecurityRedisConfigured() ? "cloud-redis" : "local-only",
        e2eeSupported: true,
        envelope: null,
        encryptedEnvelope: null,
      },
      { status: 200, headers: NO_STORE },
    );
  }

  if (syncCode.length < 8) {
    return NextResponse.json(
      { ok: false, error: "Mã Két Đồng Bộ phải có tối thiểu 8 ký tự." },
      { status: 400, headers: NO_STORE },
    );
  }

  const { envelope, encryptedEnvelope, storageMode } = await readCloudSecurityEnvelope(syncCode);
  return NextResponse.json(
    {
      ok: true,
      redisConfigured: isCloudSecurityRedisConfigured(),
      storageMode,
      e2ee: Boolean(encryptedEnvelope),
      envelope,
      encryptedEnvelope,
    },
    { status: 200, headers: NO_STORE },
  );
}

/**
 * POST /api/security/cloud-sync — Đẩy trạng thái bảo mật lên Đám mây (ưu tiên gói mã hóa đầu-cuối AES-256-GCM Zero-Knowledge).
 */
export async function POST(req: Request) {
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ ok: false, error: "Payload JSON không hợp lệ." }, { status: 400, headers: NO_STORE });
  }

  const syncCode = typeof body.syncCode === "string" ? body.syncCode.trim() : "";
  if (syncCode.length < 8 || syncCode.length > 64) {
    return NextResponse.json(
      { ok: false, error: "Mã Két Đồng Bộ phải dài từ 8 đến 64 ký tự." },
      { status: 400, headers: NO_STORE },
    );
  }

  const encryptedEnvelope = isEncryptedVaultBlob(body.encryptedEnvelope) ? body.encryptedEnvelope : null;
  const envelope = encryptedEnvelope ? null : sanitizeEnvelopeInput(body.envelope);

  if (!encryptedEnvelope && !envelope) {
    return NextResponse.json(
      { ok: false, error: "Thiếu dữ liệu envelope bảo mật (hoặc gói AES-256-GCM) để đồng bộ." },
      { status: 400, headers: NO_STORE },
    );
  }

  const { storageMode, keyHash, e2ee } = await saveCloudSecurityEnvelope(syncCode, envelope, encryptedEnvelope);
  return NextResponse.json(
    {
      ok: true,
      storageMode,
      e2ee,
      vaultFingerprint: keyHash.slice(0, 10).toUpperCase(),
      updatedAt: encryptedEnvelope?.encryptedAt ?? envelope?.updatedAt ?? new Date().toISOString(),
    },
    { status: 200, headers: NO_STORE },
  );
}
