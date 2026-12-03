/**
 * Thông báo Đẩy trình duyệt (Web Notification API) & Đọc cảnh báo giọng nói tiếng Việt (Senior Shield Voice Guidance).
 * Mọi lệnh đều fail-safe trên SSR và thiết bị không hỗ trợ.
 */

export type PushPermissionStatus = "granted" | "denied" | "default" | "unsupported";

export function getBrowserPushPermission(): PushPermissionStatus {
  if (typeof window === "undefined" || typeof Notification === "undefined") {
    return "unsupported";
  }
  return Notification.permission;
}

export async function requestBrowserPushPermission(): Promise<PushPermissionStatus> {
  if (typeof window === "undefined" || typeof Notification === "undefined") {
    return "unsupported";
  }
  try {
    return await Notification.requestPermission();
  } catch {
    return Notification.permission;
  }
}

export function sendLocalSecurityPush(title: string, body: string, tag = "trustpay-security"): boolean {
  if (typeof window === "undefined" || typeof Notification === "undefined") return false;
  if (Notification.permission !== "granted") return false;
  try {
    new Notification(title, {
      body,
      tag,
      silent: false,
    });
    return true;
  } catch {
    return false;
  }
}

/** Đọc to cảnh báo bằng giọng nói tiếng Việt (Senior Shield — hỗ trợ người lớn tuổi). */
export function speakVietnameseWarning(text: string): boolean {
  if (typeof window === "undefined" || typeof window.speechSynthesis === "undefined") return false;
  const clean = text.trim();
  if (!clean) return false;
  try {
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(clean);
    utterance.lang = "vi-VN";
    utterance.rate = 0.94;
    utterance.pitch = 1.0;
    window.speechSynthesis.speak(utterance);
    return true;
  } catch {
    return false;
  }
}
