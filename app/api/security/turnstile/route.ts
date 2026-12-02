import { NextResponse } from "next/server";
import {
  buildTurnstileSetCookieHeader,
  createTurnstileSessionValue,
  getRealClientIp,
  isTurnstileServerConfigured,
  verifyTurnstileSessionCookie,
  verifyTurnstileToken,
} from "@/lib/cloudflare";
import { checkRateLimit } from "@/lib/security/rate-limit";

const NO_STORE_HEADERS = { "cache-control": "no-store" };

/**
 * GET /api/security/turnstile — Kiểm tra trình duyệt hiện tại đã có Cookie phiên Turnstile
 * `tp_cf_session` (ký HMAC-SHA256, hiệu lực 15 phút, gắn IP) hợp lệ hay chưa.
 */
export async function GET(request: Request) {
  const required = isTurnstileServerConfigured();
  const verified = !required || verifyTurnstileSessionCookie(request);
  return NextResponse.json(
    { ok: true, required, verified },
    { status: 200, headers: NO_STORE_HEADERS },
  );
}

/**
 * POST /api/security/turnstile — Xác thực mã Cloudflare Turnstile phía máy chủ và cấp
 * Cookie phiên `tp_cf_session` (HttpOnly, SameSite=Lax, Secure, hiệu lực 15 phút, gắn IP)
 * để mọi thao tác trong phiên (1-Click Showcase, Soi VietQR, Safe Shopping, Liên kết ngân hàng,
 * Đặt PIN / Duress PIN) hoạt động mượt mà không bị lặp CAPTCHA.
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

  // Nếu trình duyệt đã có cookie phiên HMAC hợp lệ → gia hạn/xác nhận ngay
  if (isTurnstileServerConfigured() && verifyTurnstileSessionCookie(request)) {
    return NextResponse.json(
      { ok: true, bypassed: false, viaSessionCookie: true },
      { status: 200, headers: NO_STORE_HEADERS },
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

  const headers: Record<string, string> = { ...NO_STORE_HEADERS };
  if (!verdict.bypassed) {
    const sessionValue = createTurnstileSessionValue(remoteIp);
    if (sessionValue) {
      headers["set-cookie"] = buildTurnstileSetCookieHeader(sessionValue, request);
    }
  }

  return NextResponse.json(
    { ok: true, bypassed: verdict.bypassed, sessionIssued: Boolean(headers["set-cookie"]) },
    { status: 200, headers },
  );
}
