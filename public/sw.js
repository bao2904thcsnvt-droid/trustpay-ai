/* TrustPay AI — APEX Offline-First Service Worker (v3).
 * - Precache đầy đủ giao diện chính (/), Trung tâm SOC (/soc) & Chính sách NĐ 13 (/privacy).
 * - Stale-While-Revalidate cho tài nguyên tĩnh (/_next/static/*, icons, fonts) để Quét QR, kiểm tra CRC-16,
 *   chặn Blacklist & mở Két sắt mồi hoạt động mượt mà ngay cả khi MẤT MẠNG (Offline Fraud Shield).
 * - Tuyệt đối KHÔNG cache phản hồi /api/* (dữ liệu giao dịch, Webhook, OTP) hoặc tệp .apk.
 * - Hỗ trợ nhận thông báo đẩy nền (push) & bấm mở thẳng vào /soc.
 */
const CACHE_NAME = "trustpay-ai-apex-v3";
const PRECACHE = [
  "/",
  "/soc",
  "/privacy",
  "/manifest.json",
  "/icon.svg",
  "/icons/icon-192.png",
  "/icons/icon-512.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(PRECACHE))
      .catch(() => undefined)
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);

  // Tuyệt đối không cache API giao dịch/bảo mật hay file .apk
  if (url.origin !== self.location.origin || url.pathname.startsWith("/api/") || url.pathname.endsWith(".apk")) {
    return;
  }

  // Tài nguyên tĩnh Next.js / icon / font: Stale-While-Revalidate siêu tốc + chạy offline 100%
  if (
    url.pathname.startsWith("/_next/static/") ||
    url.pathname.startsWith("/icons/") ||
    url.pathname.endsWith(".svg") ||
    url.pathname.endsWith(".png") ||
    url.pathname.endsWith(".woff2")
  ) {
    event.respondWith(
      caches.match(request).then((cached) => {
        const networkFetch = fetch(request)
          .then((response) => {
            if (response && response.ok && response.type === "basic") {
              const copy = response.clone();
              caches.open(CACHE_NAME).then((cache) => cache.put(request, copy)).catch(() => undefined);
            }
            return response;
          })
          .catch(() => cached || Response.error());
        return cached || networkFetch;
      }),
    );
    return;
  }

  // Trang HTML điều hướng: Network-first, rơi về bản cache offline nếu mất mạng
  event.respondWith(
    fetch(request)
      .then((response) => {
        if (response && response.ok && response.type === "basic") {
          const copy = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(request, copy)).catch(() => undefined);
        }
        return response;
      })
      .catch(() =>
        caches.match(request).then((cached) => {
          if (cached) return cached;
          if (request.mode === "navigate") return caches.match("/");
          return Response.error();
        }),
      ),
  );
});

// Thông báo đẩy nền cho cảnh báo an ninh & biến động số dư
self.addEventListener("push", (event) => {
  const data = (() => {
    try {
      return event.data ? event.data.json() : {};
    } catch {
      return { title: "TrustPay AI — Cảnh báo An ninh", body: event.data ? event.data.text() : "Kiểm tra Trung tâm SOC ngay." };
    }
  })();

  const title = data.title || "TrustPay AI — Cảnh báo An ninh";
  const options = {
    body: data.body || "Phát hiện sự kiện bảo mật mới trên tài khoản của bạn.",
    icon: "/icons/icon-192.png",
    badge: "/icons/icon-192.png",
    tag: data.tag || "trustpay-apex-push",
    data: { url: data.url || "/soc" },
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const targetUrl = (event.notification && event.notification.data && event.notification.data.url) || "/soc";
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if ("focus" in client) {
          client.focus();
          if ("navigate" in client) {
            return client.navigate(targetUrl);
          }
          return client;
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
      return undefined;
    }),
  );
});
