/**
 * Lớp bảo mật biên Cloudflare cho TrustPay AI:
 *  - Xác thực token Cloudflare Turnstile phía máy chủ (`siteverify`) theo nguyên tắc Fail-Closed
 *    trên Production và tự động Fail-Safe (bypass) khi chưa cấu hình khóa ở local/test.
 *  - Trích xuất IP khách thực tế (`getRealClientIp`) — chỉ tin cậy `CF-Connecting-IP` khi
 *    `TRUST_CF_HEADERS=1` để chống kẻ tấn công giả mạo header khi truy cập trực tiếp vào origin.
 *  - Bộ nhận diện đường dẫn dò quét lỗ hổng phổ biến (`/.env`, `/.git`, `/wp-admin`, `/phpmyadmin`...)
 *    dùng chung cho `proxy.ts` và kiểm thử tự động.
 */

export const TURNSTILE_VERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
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
