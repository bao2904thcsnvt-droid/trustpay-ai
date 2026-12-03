import { NextResponse } from "next/server";
import {
  BIOMETRIC_DAILY_CUMULATIVE_THRESHOLD_VND,
  BIOMETRIC_SINGLE_TXN_THRESHOLD_VND,
} from "@/lib/compliance/biometric-policy";
import { isPersistentSyncStoreConfigured } from "@/lib/banking/bank-sync";
import { isCloudSecurityRedisConfigured } from "@/lib/security/cloud-sync";
import { isTurnstileServerConfigured, isTurnstileSiteConfigured } from "@/lib/cloudflare";

/**
 * GET /api/health — Điểm kiểm tra sức khỏe & trạng thái sẵn sàng Production (không lộ bí mật).
 * Dùng cho Cloudflare Health Check, giám sát uptime, Vercel check và minh chứng cấu hình.
 */
export async function GET(req?: Request) {
  const hasAwsCreds = Boolean(
    process.env.AWS_ACCESS_KEY_ID?.trim() && process.env.AWS_SECRET_ACCESS_KEY?.trim(),
  );
  const hasFaceReference = Boolean(
    process.env.AWS_S3_BUCKET_NAME?.trim() && process.env.AWS_FACE_REFERENCE_S3_KEY?.trim(),
  );
  const turnstileEnabled = isTurnstileSiteConfigured() || isTurnstileServerConfigured();
  const cfProtected = Boolean(req?.headers.get("cf-ray"));

  return NextResponse.json(
    {
      ok: true,
      service: "trustpay-ai",
      mode: "non-custodial",
      turnstileEnabled,
      cfProtected,
      compliance: {
        circular: "TT 50/2024/TT-NHNN & QD 2345/QD-NHNN",
        singleTxnThresholdVnd: BIOMETRIC_SINGLE_TXN_THRESHOLD_VND,
        dailyCumulativeThresholdVnd: BIOMETRIC_DAILY_CUMULATIVE_THRESHOLD_VND,
        decree13PrivacyPath: "/privacy",
      },
      engines: {
        bedrockConfigured: hasAwsCreds,
        rekognitionFaceConfigured: hasAwsCreds && hasFaceReference,
        webhookSecured: Boolean(process.env.WEBHOOK_SECRET_KEY?.trim()),
        sepayServerTokenConfigured: Boolean(process.env.SEPAY_API_TOKEN?.trim()),
        persistentSyncStore: isPersistentSyncStoreConfigured() ? "redis" : "memory",
        cloudSecuritySync: isCloudSecurityRedisConfigured() ? "cloud-redis" : "local-only",
        e2eeAes256GcmEnabled: true,
        communityThreatIntel: isCloudSecurityRedisConfigured() ? "cloud-redis" : "local-only",
        offlinePwaSwVersion: "trustpay-ai-apex-v3",
        telegramGuardianConfigured: Boolean(
          process.env.TELEGRAM_BOT_TOKEN?.trim() && process.env.TELEGRAM_GUARDIAN_CHAT_ID?.trim(),
        ),
        rateLimitEnabled: true,
        turnstileServerConfigured: isTurnstileServerConfigured(),
        trustCfHeaders: process.env.TRUST_CF_HEADERS === "1",
      },
      timestamp: new Date().toISOString(),
    },
    {
      status: 200,
      headers: {
        "cache-control": "no-store",
      },
    },
  );
}
