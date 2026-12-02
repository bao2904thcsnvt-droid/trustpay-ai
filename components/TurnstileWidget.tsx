"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { CheckCircle2, ShieldCheck } from "lucide-react";
import { useHasMounted } from "@/lib/hooks/use-has-mounted";

interface TurnstileApi {
  render: (
    container: HTMLElement,
    options: {
      sitekey: string;
      theme?: "light" | "dark" | "auto";
      language?: string;
      size?: "normal" | "compact" | "flexible";
      action?: string;
      callback?: (token: string) => void;
      "expired-callback"?: () => void;
      "error-callback"?: () => void;
    },
  ) => string;
  reset: (widgetId?: string) => void;
  remove: (widgetId?: string) => void;
}

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

const TURNSTILE_SCRIPT_ID = "cf-turnstile-script";
const TURNSTILE_SCRIPT_SRC = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
const SITE_KEY = (process.env.NEXT_PUBLIC_CLOUDFLARE_TURNSTILE_SITE_KEY ?? "").trim();

// Trạng thái phiên Turnstile dùng chung toàn trang (đồng bộ với HttpOnly Cookie `tp_cf_session` 15 phút)
let sessionVerified = false;
const sessionListeners = new Set<() => void>();

export function setTurnstileSessionVerified(next: boolean): void {
  if (sessionVerified === next) return;
  sessionVerified = next;
  sessionListeners.forEach((fn) => fn());
}

export function isTurnstileSessionVerified(): boolean {
  return sessionVerified;
}

function subscribeSession(listener: () => void): () => void {
  sessionListeners.add(listener);
  return () => {
    sessionListeners.delete(listener);
  };
}

export function useTurnstileSessionVerified(): boolean {
  return useSyncExternalStore(subscribeSession, () => sessionVerified, () => false);
}

/** Trả về `true` khi môi trường đã bật Site Key Cloudflare Turnstile phía trình duyệt. */
export function isTurnstileClientEnabled(): boolean {
  return SITE_KEY.length > 0;
}

/**
 * Xác thực token Turnstile qua endpoint máy chủ `/api/security/turnstile` và cấp Cookie phiên 15 phút.
 * - Khi chưa bật `NEXT_PUBLIC_CLOUDFLARE_TURNSTILE_SITE_KEY` (local/test) → trả `{ ok: true }`.
 * - Khi phiên đã có Cookie `tp_cf_session` hợp lệ → gọi xác nhận nhanh không cần token mới.
 */
export async function verifyTurnstileOnServer(
  token: string | null,
): Promise<{ ok: true } | { ok: false; message: string }> {
  if (!isTurnstileClientEnabled()) {
    return { ok: true };
  }
  if (!sessionVerified && (!token || !token.trim())) {
    return {
      ok: false,
      message: "Vui lòng hoàn tất xác minh chống bot Cloudflare Turnstile trước khi tiếp tục.",
    };
  }

  try {
    const res = await fetch("/api/security/turnstile", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ token: token ?? "" }),
      cache: "no-store",
    });
    const data = (await res.json()) as { ok?: boolean; message?: string };
    if (res.ok && data.ok) {
      setTurnstileSessionVerified(true);
      return { ok: true };
    }
    setTurnstileSessionVerified(false);
    return {
      ok: false,
      message: data.message || "Xác minh Cloudflare Turnstile thất bại. Vui lòng thử lại.",
    };
  } catch {
    return {
      ok: false,
      message: "Không thể kết nối máy chủ xác minh Cloudflare Turnstile. Vui lòng thử lại.",
    };
  }
}

function loadTurnstileScript(): Promise<void> {
  if (typeof window === "undefined") return Promise.resolve();
  if (window.turnstile) return Promise.resolve();

  return new Promise((resolve, reject) => {
    const existing = document.getElementById(TURNSTILE_SCRIPT_ID) as HTMLScriptElement | null;
    if (existing) {
      if (window.turnstile) {
        resolve();
        return;
      }
      existing.addEventListener("load", () => resolve(), { once: true });
      existing.addEventListener("error", () => reject(new Error("Turnstile script load failed")), { once: true });
      return;
    }

    const script = document.createElement("script");
    script.id = TURNSTILE_SCRIPT_ID;
    script.src = TURNSTILE_SCRIPT_SRC;
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error("Turnstile script load failed"));
    document.head.appendChild(script);
  });
}

export interface TurnstileWidgetProps {
  /** Gọi khi Cloudflare trả token mới hoặc `null` khi hết hạn / lỗi / reset. */
  onTokenChange: (token: string | null) => void;
  /** Tăng giá trị này sau mỗi lần submit hoặc lỗi để tự động reset widget và cấp token mới. */
  resetKey?: number;
  /** Nhãn hành động gửi sang Cloudflare Analytics (vd: `bank-link`, `pin-setup`, `tx-analyze`). */
  action?: string;
  className?: string;
}

/**
 * Widget Cloudflare Turnstile chuẩn giao diện tối Obsidian Slate (`theme: "dark"`, `language: "vi"`).
 * - Tự động ẩn hoàn toàn (trả `null`) nếu chưa đặt `NEXT_PUBLIC_CLOUDFLARE_TURNSTILE_SITE_KEY` (local/test).
 * - Nếu trình duyệt đã có Cookie phiên `tp_cf_session` (15 phút), hiển thị nhãn gọn "Đã xác minh"
 *   mà không bắt người dùng lặp lại xác minh.
 */
export default function TurnstileWidget({
  onTokenChange,
  resetKey = 0,
  action = "trustpay-action",
  className = "",
}: TurnstileWidgetProps) {
  const hasMounted = useHasMounted();
  const verified = useTurnstileSessionVerified();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const widgetIdRef = useRef<string | null>(null);
  const callbackRef = useRef(onTokenChange);
  const [loadFailed, setLoadFailed] = useState(false);

  useEffect(() => {
    callbackRef.current = onTokenChange;
  }, [onTokenChange]);

  useEffect(() => {
    if (!hasMounted || !SITE_KEY || verified || !containerRef.current) return;

    let cancelled = false;

    void loadTurnstileScript()
      .then(() => {
        if (cancelled || !containerRef.current || !window.turnstile) return;
        if (widgetIdRef.current) {
          try {
            window.turnstile.remove(widgetIdRef.current);
          } catch {
            // Bỏ qua nếu widget đã bị gỡ
          }
          widgetIdRef.current = null;
        }
        setLoadFailed(false);
        widgetIdRef.current = window.turnstile.render(containerRef.current, {
          sitekey: SITE_KEY,
          theme: "dark",
          language: "vi",
          size: "flexible",
          action,
          callback: (token) => {
            callbackRef.current(token);
            // Tự động đổi token sang Cookie phiên 15 phút để mọi tab khác cũng chạy mượt
            void verifyTurnstileOnServer(token);
          },
          "expired-callback": () => callbackRef.current(null),
          "error-callback": () => callbackRef.current(null),
        });
      })
      .catch(() => {
        if (!cancelled) {
          setLoadFailed(true);
          callbackRef.current(null);
        }
      });

    return () => {
      cancelled = true;
      if (widgetIdRef.current && window.turnstile) {
        try {
          window.turnstile.remove(widgetIdRef.current);
        } catch {
          // Ignore unmount cleanup error
        }
        widgetIdRef.current = null;
      }
    };
  }, [hasMounted, verified, action]);

  // Tự động reset token sau khi submit hoặc gặp lỗi (nếu chưa có session cookie)
  useEffect(() => {
    if (resetKey === 0 || verified) return;
    callbackRef.current(null);
    if (widgetIdRef.current && window.turnstile) {
      try {
        window.turnstile.reset(widgetIdRef.current);
      } catch {
        // Ignore reset error
      }
    }
  }, [resetKey, verified]);

  if (!hasMounted || !SITE_KEY) {
    return null;
  }

  if (verified) {
    return (
      <div
        className={`inline-flex items-center gap-1.5 rounded-xl border border-emerald-500/35 bg-emerald-950/50 px-3 py-1.5 text-[11px] font-semibold text-emerald-300 ${className}`.trim()}
      >
        <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
        <span>Phiên đã xác minh chống bot Cloudflare Turnstile (15 phút)</span>
      </div>
    );
  }

  return (
    <div
      className={`rounded-2xl border border-slate-700/70 bg-[#090D16] p-3 text-slate-200 ${className}`.trim()}
    >
      <div className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold text-slate-300">
        <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
        <span>Bảo vệ chống bot Cloudflare Turnstile</span>
      </div>
      <div ref={containerRef} className="min-h-[65px]" />
      {loadFailed && (
        <p className="mt-1.5 text-[11px] font-medium text-rose-400">
          Không tải được widget Cloudflare Turnstile. Vui lòng kiểm tra kết nối mạng hoặc tắt trình chặn quảng cáo.
        </p>
      )}
    </div>
  );
}

/**
 * Bộ khởi tạo phiên Cloudflare Turnstile tự động (gắn 1 lần ở tầng gốc `TrustPayApp`):
 *  - Kiểm tra Cookie phiên 15 phút (`GET /api/security/turnstile`).
 *  - Nếu chưa có phiên, tự chạy Cloudflare Turnstile Managed (~0.8s) ở góc phải dưới và đổi
 *    thành Cookie ký HMAC-SHA256 `tp_cf_session` để toàn bộ 1-Click Showcase, Soi VietQR và
 *    Safe Shopping hoạt động tức thời không cần xác minh lặp lại.
 */
export function TurnstileSessionBootstrap() {
  const hasMounted = useHasMounted();
  const verified = useTurnstileSessionVerified();
  const [checkedServer, setCheckedServer] = useState(false);
  const [dismissedBadge, setDismissedBadge] = useState(false);
  const boxRef = useRef<HTMLDivElement | null>(null);
  const widgetIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (!hasMounted || !SITE_KEY) return;
    let active = true;
    void fetch("/api/security/turnstile", { method: "GET", cache: "no-store" })
      .then((res) => res.json())
      .then((data: { verified?: boolean }) => {
        if (!active) return;
        if (data.verified) {
          setTurnstileSessionVerified(true);
          setDismissedBadge(true);
        }
        setCheckedServer(true);
      })
      .catch(() => {
        if (active) setCheckedServer(true);
      });
    return () => {
      active = false;
    };
  }, [hasMounted]);

  useEffect(() => {
    if (!hasMounted || !SITE_KEY || !checkedServer || verified || !boxRef.current) return;
    let cancelled = false;
    void loadTurnstileScript()
      .then(() => {
        if (cancelled || !boxRef.current || !window.turnstile) return;
        widgetIdRef.current = window.turnstile.render(boxRef.current, {
          sitekey: SITE_KEY,
          theme: "dark",
          language: "vi",
          size: "compact",
          action: "session-bootstrap",
          callback: (token) => {
            void verifyTurnstileOnServer(token).then((res) => {
              if (res.ok) {
                setTimeout(() => setDismissedBadge(true), 2200);
              }
            });
          },
        });
      })
      .catch(() => undefined);

    return () => {
      cancelled = true;
      if (widgetIdRef.current && window.turnstile) {
        try {
          window.turnstile.remove(widgetIdRef.current);
        } catch {
          // Ignore
        }
        widgetIdRef.current = null;
      }
    };
  }, [hasMounted, checkedServer, verified]);

  if (!hasMounted || !SITE_KEY || !checkedServer || dismissedBadge) {
    return null;
  }

  return (
    <div
      aria-live="polite"
      className="fixed right-4 bottom-20 z-40 max-w-[260px] rounded-2xl border border-indigo-500/40 bg-[#090D16]/95 p-3 text-slate-100 shadow-2xl backdrop-blur-md lg:bottom-5"
    >
      {verified ? (
        <div className="flex items-center gap-2 text-xs font-bold text-emerald-300">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
          <span>Cloudflare Turnstile đã bảo vệ phiên (15 phút)</span>
        </div>
      ) : (
        <div>
          <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-bold text-indigo-200">
            <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
            <span>Xác minh phiên Cloudflare</span>
          </div>
          <div ref={boxRef} className="min-h-[65px]" />
        </div>
      )}
    </div>
  );
}
