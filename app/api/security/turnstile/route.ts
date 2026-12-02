import { NextResponse } from "next/server";
import { getRealClientIp, verifyTurnstileToken } from "@/lib/cloudflare";
import { checkRateLimit } from "@/lib/security/rate-limit";

const NO_STORE_HEADERS = { "cache-control": "no-store" };

/**
 * POST /api/security/turnstile — Xác thực mã Cloudflare Turnstile phía máy chủ cho các thao tác
 * bảo mật nhạy cảm phía client (liên kết tài khoản ngân hàng thật, đặt Mã PIN / Két sắt mồi Duress PIN).
 *
 * - Khi chưa cấu hình `CLOUDFLARE_TURNSTILE_SECRET_KEY` (local/test): tự động bypass an toàn (`200 OK`).
 * - Khi đã cấu hình trên Production: fail-closed (`400` / `403` / `503`).
 */
export async function POST(request: Request) {
  const limit = checkRateLimit(request, { bucket: "turnstile", limit: 30, windowMs: 60_000 });
  if (!limit.allowed) {
    return NextResponse.json(
      { ok: false, error: "RATE_LIMITED", message: `Quá nhiều yêu cầu xác minh. Thử lại sau ${limit.retryAfterSec} giây.` },
      {
        status: 429,
        headers: {
          ...NO_STORE_HEADERS,
          "retry-after": String(limit.retryAfterSec),
        },
      },
    );
  }

  let token: string | null = null;
  try {
    const body = (await request.json()) as { token?: unknown; turnstileToken?: unknown };
    const candidate = body.token ?? body.turnstileToken;
    if (typeof candidate === "string") token = candidate;
  } catch {
    token = null;
  }

  const remoteIp = getRealClientIp(request);
  const verdict = await verifyTurnstileToken(token, remoteIp);
  if (!verdict.success) {
    return NextResponse.json(
      { ok: false, error: verdict.error, message: verdict.message },
      { status: verdict.status, headers: NO_STORE_HEADERS },
    );
  }

  return NextResponse.json(
    { ok: true, bypassed: verdict.bypassed },
    { status: 200, headers: NO_STORE_HEADERS },
  );
}
