"use client";

import { useEffect, useRef, useState } from "react";
import { ShieldCheck } from "lucide-react";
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

/** Trả về `true` khi môi trường đã bật Site Key Cloudflare Turnstile phía trình duyệt. */
export function isTurnstileClientEnabled(): boolean {
  return SITE_KEY.length > 0;
}

/**
 * Xác thực token Turnstile qua endpoint máy chủ `/api/security/turnstile` trước khi thực thi
 * các thao tác cục bộ nhạy cảm (liên kết tài khoản ngân hàng, đặt PIN / Duress PIN).
 * Khi chưa bật `NEXT_PUBLIC_CLOUDFLARE_TURNSTILE_SITE_KEY` (local/test) → tự động trả `{ ok: true }`.
 */
export async function verifyTurnstileOnServer(
  token: string | null,
): Promise<{ ok: true } | { ok: false; message: string }> {
  if (!isTurnstileClientEnabled()) {
    return { ok: true };
  }
  if (!token || !token.trim()) {
    return {
      ok: false,
      message: "Vui lòng hoàn tất xác minh chống bot Cloudflare Turnstile trước khi tiếp tục.",
    };
  }

  try {
    const res = await fetch("/api/security/turnstile", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ token }),
      cache: "no-store",
    });
    const data = (await res.json()) as { ok?: boolean; message?: string };
    if (res.ok && data.ok) {
      return { ok: true };
    }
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
 * - Tự động reset token sau mỗi lần submit hoặc gặp lỗi thông qua prop `resetKey`.
 */
export default function TurnstileWidget({
  onTokenChange,
  resetKey = 0,
  action = "trustpay-action",
  className = "",
}: TurnstileWidgetProps) {
  const hasMounted = useHasMounted();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const widgetIdRef = useRef<string | null>(null);
  const callbackRef = useRef(onTokenChange);
  const [loadFailed, setLoadFailed] = useState(false);

  useEffect(() => {
    callbackRef.current = onTokenChange;
  }, [onTokenChange]);

  useEffect(() => {
    if (!hasMounted || !SITE_KEY || !containerRef.current) return;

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
          callback: (token) => callbackRef.current(token),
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
  }, [hasMounted, action]);

  // Tự động reset token sau khi submit hoặc gặp lỗi
  useEffect(() => {
    if (resetKey === 0) return;
    callbackRef.current(null);
    if (widgetIdRef.current && window.turnstile) {
      try {
        window.turnstile.reset(widgetIdRef.current);
      } catch {
        // Ignore reset error
      }
    }
  }, [resetKey]);

  if (!hasMounted || !SITE_KEY) {
    return null;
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
