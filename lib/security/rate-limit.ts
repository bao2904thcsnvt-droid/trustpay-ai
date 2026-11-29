/**
 * Bộ giới hạn tần suất (Sliding-Window Rate Limiter) theo IP bảo vệ các endpoint AI
 * (`/api/analyze`, `/api/verify-face`) khỏi spam / DDoS đốt quota Amazon Bedrock & Rekognition.
 *
 * Nguyên tắc an toàn:
 * - Đọc IP khách từ proxy chuẩn (`x-forwarded-for`, `x-real-ip`, `cf-connecting-ip`).
 * - Các lời gọi nội bộ không qua proxy (không có header IP — vd. `test:bench` 500 TPS,
 *   `test:fraud`, `test:injection`) KHÔNG bị bóp để không ảnh hưởng benchmark & kiểm thử.
 * - Giới hạn số bucket tối đa (`MAX_BUCKETS`) theo kiểu LRU đơn giản để chống tràn RAM.
 */

export interface RateLimitConfig {
  /** Tên nhóm route (vd. `"analyze"`, `"verify-face"`). */
  bucket: string;
  /** Số request tối đa trong cửa sổ `windowMs`. */
  limit: number;
  /** Cửa sổ thời gian (ms), mặc định 60.000 ms (1 phút). */
  windowMs?: number;
}

export interface RateLimitVerdict {
  allowed: boolean;
  limit: number;
  remaining: number;
  retryAfterSec: number;
}

const DEFAULT_WINDOW_MS = 60_000;
const MAX_BUCKETS = 2_000;
const GLOBAL_KEY = "__trustpayRateLimitStore__";

function getStore(): Map<string, number[]> {
  const g = globalThis as Record<string, unknown>;
  if (!g[GLOBAL_KEY]) {
    g[GLOBAL_KEY] = new Map<string, number[]>();
  }
  return g[GLOBAL_KEY] as Map<string, number[]>;
}

/** Trích xuất IP khách thực tế từ header proxy (Vercel / Cloudflare / Reverse Proxy). */
export function extractClientIp(request: Request): string | null {
  const xff = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  if (xff) return xff.slice(0, 64);
  const realIp = request.headers.get("x-real-ip")?.trim();
  if (realIp) return realIp.slice(0, 64);
  const cfIp = request.headers.get("cf-connecting-ip")?.trim();
  if (cfIp) return cfIp.slice(0, 64);
  return null;
}

/** Kiểm tra và ghi nhận một request theo cửa sổ trượt. */
export function checkRateLimit(
  request: Request,
  config: RateLimitConfig,
  nowMs: number = Date.now(),
): RateLimitVerdict {
  const windowMs = config.windowMs ?? DEFAULT_WINDOW_MS;
  const ip = extractClientIp(request);
  // Lời gọi nội bộ không có header proxy (unit test / benchmark 500 TPS) → bỏ qua bóp băng thông.
  if (!ip) {
    return { allowed: true, limit: config.limit, remaining: config.limit, retryAfterSec: 0 };
  }

  const store = getStore();
  const key = `${config.bucket}:${ip}`;
  const cutoff = nowMs - windowMs;
  const existing = (store.get(key) ?? []).filter((ts) => ts > cutoff);

  if (existing.length >= config.limit) {
    const oldest = existing[0] ?? nowMs;
    const retryAfterSec = Math.max(1, Math.ceil((oldest + windowMs - nowMs) / 1000));
    store.set(key, existing);
    return {
      allowed: false,
      limit: config.limit,
      remaining: 0,
      retryAfterSec,
    };
  }

  existing.push(nowMs);
  if (store.has(key)) {
    store.delete(key);
  } else if (store.size >= MAX_BUCKETS) {
    const oldestKey = store.keys().next().value;
    if (oldestKey !== undefined) store.delete(oldestKey);
  }
  store.set(key, existing);

  return {
    allowed: true,
    limit: config.limit,
    remaining: Math.max(0, config.limit - existing.length),
    retryAfterSec: 0,
  };
}

/** Xóa bộ đếm (dùng cho kiểm thử tự động). */
export function resetRateLimiter(): void {
  getStore().clear();
}
