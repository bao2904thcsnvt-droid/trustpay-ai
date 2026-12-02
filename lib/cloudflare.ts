import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Lớp bảo mật biên Cloudflare cho TrustPay AI:
 *  - Xác thực token Cloudflare Turnstile phía máy chủ (`siteverify`) theo nguyên tắc Fail-Closed
 *    trên Production và tự động Fail-Safe (bypass) khi chưa cấu hình khóa ở local/test.
 *  - Cấp và xác thực Cookie phiên Turnstile ký mật mã HMAC-SHA256 (`tp_cf_session`, hiệu lực 15 phút,
 *    gắn chặt theo IP khách) giúp người dùng thật thao tác mượt mà trên mọi tab (1-Click Showcase,
 *    Soi VietQR, Safe Shopping, Đặt PIN) mà vẫn chặn đứng 100% bot / curl gọi API trực tiếp.
 *  - Trích xuất IP khách thực tế (`getRealClientIp`) — chỉ tin cậy `CF-Connecting-IP` khi
 *    `TRUST_CF_HEADERS=1` để chống kẻ tấn công giả mạo header khi truy cập trực tiếp vào origin.
 *  - Bộ nhận diện đường dẫn dò quét lỗ hổng phổ biến (`/.env`, `/.git`, `/wp-admin`, `/phpmyadmin`...)
 *    dùng chung cho `proxy.ts` và kiểm thử tự động.
 */

export const TURNSTILE_VERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
export const TURNSTILE_SESSION_COOKIE_NAME = "tp_cf_session";
export const TURNSTILE_SESSION_TTL_SECONDS = 15 * 60; // 15 phút
const TURNSTILE_TIMEOUT_MS = 6_000;

export type TurnstileVerifyResult =
  | {
      success: true;
      bypassed: boolean;
      status: 200;
      hostname?: string;
      challengeTs?: string;
    }
  | {
      success: false;
      bypassed: false;
      status: 400 | 403 | 503;
      error: "TURNSTILE_TOKEN_MISSING" | "TURNSTILE_FAILED" | "TURNSTILE_UNAVAILABLE";
      message: string;
      errorCodes?: string[];
    };

/** Trả về `true` nếu máy chủ đã cấu hình `CLOUDFLARE_TURNSTILE_SECRET_KEY` (chế độ Fail-Closed). */
export function isTurnstileServerConfigured(): boolean {
  return Boolean(process.env.CLOUDFLARE_TURNSTILE_SECRET_KEY?.trim());
}

/** Trả về `true` nếu đã bật Site Key Turnstile (cho giao diện & `/api/health`). */
export function isTurnstileSiteConfigured(): boolean {
  return Boolean(
    process.env.CLOUDFLARE_TURNSTILE_SITE_KEY?.trim() ||
      process.env.NEXT_PUBLIC_CLOUDFLARE_TURNSTILE_SITE_KEY?.trim(),
  );
}

/**
 * Xác thực mã phản hồi Cloudflare Turnstile phía máy chủ.
 *
 * - Khi chưa cấu hình `CLOUDFLARE_TURNSTILE_SECRET_KEY` (local/dev/test): trả `{ success: true, bypassed: true }`.
 * - Khi đã cấu hình key trên Production:
 *   + Thiếu token → `400` (`TURNSTILE_TOKEN_MISSING`).
 *   + Token sai / hết hạn / đã dùng → `403` (`TURNSTILE_FAILED`).
 *   + Lỗi kết nối / timeout tới Cloudflare → `503` (`TURNSTILE_UNAVAILABLE`, fail-closed).
 */
export async function verifyTurnstileToken(
  token: string | null | undefined,
  remoteIp?: string | null,
  fetchImpl: typeof fetch = fetch,
): Promise<TurnstileVerifyResult> {
  const secret = process.env.CLOUDFLARE_TURNSTILE_SECRET_KEY?.trim();
  if (!secret) {
    return { success: true, bypassed: true, status: 200 };
  }

  const trimmedToken = typeof token === "string" ? token.trim() : "";
  if (!trimmedToken) {
    return {
      success: false,
      bypassed: false,
      status: 400,
      error: "TURNSTILE_TOKEN_MISSING",
      message: "Thiếu mã xác minh chống bot Cloudflare Turnstile. Vui lòng xác minh trước khi tiếp tục.",
    };
  }

  const form = new URLSearchParams();
  form.set("secret", secret);
  form.set("response", trimmedToken);
  if (remoteIp && remoteIp.trim()) {
    form.set("remoteip", remoteIp.trim());
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TURNSTILE_TIMEOUT_MS);

  try {
    const res = await fetchImpl(TURNSTILE_VERIFY_URL, {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        accept: "application/json",
      },
      body: form.toString(),
      cache: "no-store",
      signal: controller.signal,
    });

    if (!res.ok) {
      return {
        success: false,
        bypassed: false,
        status: 503,
        error: "TURNSTILE_UNAVAILABLE",
        message: `Dịch vụ xác minh Cloudflare Turnstile tạm thời gián đoạn (HTTP ${res.status}).`,
      };
    }

    const data = (await res.json()) as {
      success?: boolean;
      hostname?: string;
      challenge_ts?: string;
      "error-codes"?: unknown;
    };

    if (data.success === true) {
      return {
        success: true,
        bypassed: false,
        status: 200,
        hostname: typeof data.hostname === "string" ? data.hostname : undefined,
        challengeTs: typeof data.challenge_ts === "string" ? data.challenge_ts : undefined,
      };
    }

    const errorCodes = Array.isArray(data["error-codes"])
      ? data["error-codes"].filter((code): code is string => typeof code === "string")
      : [];

    return {
      success: false,
      bypassed: false,
      status: 403,
      error: "TURNSTILE_FAILED",
      message: "Xác minh chống bot Cloudflare Turnstile không hợp lệ hoặc đã hết hạn. Vui lòng thử lại.",
      errorCodes,
    };
  } catch {
    return {
      success: false,
      bypassed: false,
      status: 503,
      error: "TURNSTILE_UNAVAILABLE",
      message: "Không thể kết nối tới máy chủ Cloudflare Turnstile. Vui lòng thử lại sau giây lát.",
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Lấy IP thật của client:
 *  - Chỉ tin cậy `CF-Connecting-IP` khi `TRUST_CF_HEADERS=1` (ứng dụng đặt sau Cloudflare Proxy / Origin Lock).
 *  - Dự phòng `X-Forwarded-For` (IP đầu tiên) và `X-Real-IP`.
 *  - Trả `null` cho các lời gọi nội bộ / unit test không đi qua proxy.
 */
export function getRealClientIp(req: Request): string | null {
  if (process.env.TRUST_CF_HEADERS === "1") {
    const cfIp = req.headers.get("cf-connecting-ip")?.trim();
    if (cfIp) return cfIp.slice(0, 64);
  }

  const xff = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  if (xff) return xff.slice(0, 64);

  const realIp = req.headers.get("x-real-ip")?.trim();
  if (realIp) return realIp.slice(0, 64);

  return null;
}

/**
 * Danh sách mẫu đường dẫn quét lỗ hổng phổ biến cần chặn ngay ở tầng biên (`proxy.ts` & Cloudflare WAF Rule #3).
 * Tuyệt đối KHÔNG chặn `/.well-known/*` (dùng cho ACME TLS & Android `assetlinks.json`).
 */
const SCANNER_PROBE_PATTERNS: readonly RegExp[] = [
  /^\/\.env(?:\.|$|\/)/i,
  /^\/\.git(?:\/|$)/i,
  /^\/\.svn(?:\/|$)/i,
  /^\/\.hg(?:\/|$)/i,
  /^\/\.htaccess$/i,
  /^\/\.htpasswd$/i,
  /^\/\.aws(?:\/|$)/i,
  /^\/\.ssh(?:\/|$)/i,
  /^\/wp-admin(?:\/|$)/i,
  /^\/wp-login\.php$/i,
  /^\/wp-content(?:\/|$)/i,
  /^\/wp-includes(?:\/|$)/i,
  /^\/xmlrpc\.php$/i,
  /^\/phpmyadmin(?:\/|$)/i,
  /^\/pma(?:\/|$)/i,
  /^\/myadmin(?:\/|$)/i,
  /^\/cgi-bin(?:\/|$)/i,
  /^\/vendor\/phpunit(?:\/|$)/i,
  /^\/actuator(?:\/|$)/i,
  /^\/server-status$/i,
];

/** Trả về `true` nếu đường dẫn là truy vấn dò quét lỗ hổng tự động (bot scanner). */
export function isScannerProbePath(pathname: string): boolean {
  const normalized = pathname.trim();
  if (!normalized || normalized.startsWith("/.well-known/")) {
    return false;
  }
  return SCANNER_PROBE_PATTERNS.some((pattern) => pattern.test(normalized));
}

// ------------------------------------------------------------------ HMAC-SHA256 Turnstile Session Cookie

function normalizeIpBinding(remoteIp?: string | null): string {
  const clean = (remoteIp ?? "").trim();
  return clean ? clean.slice(0, 64) : "local";
}

function signTurnstileSessionPayload(expiresAtSec: number, remoteIp: string | null | undefined, secret: string): string {
  const payload = `${expiresAtSec}:${normalizeIpBinding(remoteIp)}`;
  return createHmac("sha256", secret).update(payload).digest("hex");
}

function constantTimeHexEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

/** Tạo giá trị Cookie phiên Turnstile ký mật mã HMAC-SHA256 (`<expiresAtSec>.<hexSig>`). */
export function createTurnstileSessionValue(
  remoteIp?: string | null,
  nowMs: number = Date.now(),
): string | null {
  const secret = process.env.CLOUDFLARE_TURNSTILE_SECRET_KEY?.trim();
  if (!secret) return null;
  const expiresAtSec = Math.floor(nowMs / 1000) + TURNSTILE_SESSION_TTL_SECONDS;
  const sig = signTurnstileSessionPayload(expiresAtSec, remoteIp, secret);
  return `${expiresAtSec}.${sig}`;
}

/** Đọc giá trị một cookie cụ thể từ HTTP header `Cookie`. */
export function readCookieFromRequest(req: Request, name: string): string | null {
  const raw = req.headers.get("cookie");
  if (!raw) return null;
  for (const part of raw.split(";")) {
    const idx = part.indexOf("=");
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    if (key === name) {
      return part.slice(idx + 1).trim();
    }
  }
  return null;
}

/**
 * Xác thực Cookie phiên Turnstile `tp_cf_session` (kiểm tra chữ ký HMAC-SHA256 hằng thời gian,
 * hạn sử dụng 15 phút và khớp địa chỉ IP khách).
 */
export function verifyTurnstileSessionCookie(
  req: Request,
  nowMs: number = Date.now(),
): boolean {
  const secret = process.env.CLOUDFLARE_TURNSTILE_SECRET_KEY?.trim();
  if (!secret) return true; // Local/test chưa đặt secret → Fail-Safe

  const value = readCookieFromRequest(req, TURNSTILE_SESSION_COOKIE_NAME);
  if (!value) return false;

  const dotIdx = value.indexOf(".");
  if (dotIdx <= 0) return false;

  const expStr = value.slice(0, dotIdx);
  const sig = value.slice(dotIdx + 1);
  if (!/^\d{10,12}$/.test(expStr) || !/^[0-9a-f]{64}$/i.test(sig)) {
    return false;
  }

  const expiresAtSec = Number.parseInt(expStr, 10);
  if (!Number.isFinite(expiresAtSec) || expiresAtSec <= Math.floor(nowMs / 1000)) {
    return false;
  }

  const expectedSig = signTurnstileSessionPayload(expiresAtSec, getRealClientIp(req), secret);
  return constantTimeHexEqual(sig.toLowerCase(), expectedSig.toLowerCase());
}

/** Dựng header `Set-Cookie` an toàn cho phiên Turnstile (`HttpOnly; SameSite=Lax; Secure`). */
export function buildTurnstileSetCookieHeader(sessionValue: string, req?: Request): string {
  const proto = req?.headers.get("x-forwarded-proto") ?? "";
  const isHttps = proto === "https" || (req?.url.startsWith("https://") ?? process.env.NODE_ENV === "production");
  const parts = [
    `${TURNSTILE_SESSION_COOKIE_NAME}=${sessionValue}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${TURNSTILE_SESSION_TTL_SECONDS}`,
  ];
  if (isHttps) {
    parts.push("Secure");
  }
  return parts.join("; ");
}

/**
 * Xác thực request đi vào các API nhạy cảm (`/api/analyze`, `/api/payment/create`):
 *  1. Nếu chưa cấu hình `CLOUDFLARE_TURNSTILE_SECRET_KEY` → bypass (local/test).
 *  2. Nếu trình duyệt đã có Cookie phiên `tp_cf_session` hợp lệ (HMAC + IP + chưa hết hạn) → cho qua ngay.
 *  3. Ngược lại, xác thực token Turnstile trực tiếp với Cloudflare `siteverify` (Fail-Closed).
 */
export async function verifyTurnstileRequest(
  req: Request,
  bodyToken?: string | null,
  fetchImpl: typeof fetch = fetch,
): Promise<TurnstileVerifyResult & { viaSessionCookie?: boolean }> {
  if (!isTurnstileServerConfigured()) {
    return { success: true, bypassed: true, status: 200 };
  }

  if (verifyTurnstileSessionCookie(req)) {
    return { success: true, bypassed: false, status: 200, viaSessionCookie: true };
  }

  const token = req.headers.get("x-turnstile-token") ?? bodyToken ?? null;
  return verifyTurnstileToken(token, getRealClientIp(req), fetchImpl);
}
