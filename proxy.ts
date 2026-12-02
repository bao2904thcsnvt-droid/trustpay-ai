import { NextResponse, type NextRequest } from "next/server";
import { isScannerProbePath } from "@/lib/cloudflare";

/**
 * Next.js 16 Proxy (thay thế `middleware.ts` theo chuẩn Next.js 16):
 *  1. Chặn ngay các đường dẫn dò quét lỗ hổng phổ biến (`/.env`, `/.git`, `/wp-admin`, `/phpmyadmin`...)
 *     nhưng tuyệt đối miễn trừ `/.well-known/*`, `/api/bank/sync` (SePay/Casso) và `/api/health`.
 *  2. Bổ sung đầy đủ HTTP Security Headers chuẩn OWASP Fintech & Cloudflare Edge:
 *     `Strict-Transport-Security`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`
 *     (trừ chế độ nhúng SDK `/?embed=1`), `Referrer-Policy: strict-origin-when-cross-origin`.
 */
export function proxy(request: NextRequest) {
  const { pathname, searchParams } = request.nextUrl;

  // 1. Chặn bot quét lỗ hổng tự động ngay tại tầng biên ứng dụng
  if (isScannerProbePath(pathname)) {
    return new NextResponse("Forbidden", {
      status: 403,
      headers: {
        "content-type": "text/plain; charset=utf-8",
        "cache-control": "no-store",
        "x-content-type-options": "nosniff",
        "x-frame-options": "DENY",
      },
    });
  }

  // 2. Cho phép đi thẳng đối với Webhook ngân hàng thật & Health Check (vẫn gắn Security Headers)
  const response = NextResponse.next();

  response.headers.set("Strict-Transport-Security", "max-age=63072000; includeSubDomains; preload");
  response.headers.set("X-Content-Type-Options", "nosniff");
  response.headers.set("Referrer-Policy", "strict-origin-when-cross-origin");

  // Giữ nguyên khả năng nhúng cho chế độ Embedded SDK (`/?embed=1`), các tuyến khác khóa Clickjacking hoàn toàn
  const isEmbeddedSdk = pathname === "/" && searchParams.get("embed") === "1";
  if (!isEmbeddedSdk) {
    response.headers.set("X-Frame-Options", "DENY");
  }

  return response;
}

export const config = {
  matcher: [
    /*
     * Áp dụng cho mọi tuyến trừ tài nguyên tĩnh của Next.js để tránh ảnh hưởng tốc độ tải giao diện.
     * Bao gồm cả các đường dẫn ẩn bắt đầu bằng dấu chấm (`/.env`, `/.git`) để chặn scanner.
     */
    "/((?!_next/static|_next/image|favicon.ico|icon.svg|manifest.webmanifest).*)",
  ],
};
