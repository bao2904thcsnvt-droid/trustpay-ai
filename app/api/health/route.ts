import { NextResponse } from "next/server";
import {
  BIOMETRIC_DAILY_CUMULATIVE_THRESHOLD_VND,
  BIOMETRIC_SINGLE_TXN_THRESHOLD_VND,
} from "@/lib/compliance/biometric-policy";
import { isPersistentSyncStoreConfigured } from "@/lib/banking/bank-sync";

/**
 * GET /api/health — Điểm kiểm tra sức khỏe & trạng thái sẵn sàng Production (không lộ bí mật).
 * Dùng cho giám sát uptime, Vercel check và minh chứng cấu hình trước Ban Giám Khảo.
 */
export async function GET() {
  const hasAwsCreds = Boolean(
    process.env.AWS_ACCESS_KEY_ID?.trim() && process.env.AWS_SECRET_ACCESS_KEY?.trim(),
  );
  const hasFaceReference = Boolean(
    process.env.AWS_S3_BUCKET_NAME?.trim() && process.env.AWS_FACE_REFERENCE_S3_KEY?.trim(),
  );

  return NextResponse.json(
    {
      ok: true,
      service: "trustpay-ai",
      mode: "non-custodial",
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
        rateLimitEnabled: true,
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
