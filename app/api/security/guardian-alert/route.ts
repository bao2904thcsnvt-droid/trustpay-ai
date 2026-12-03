import { randomInt } from "node:crypto";
import { NextResponse } from "next/server";
import {
  hashOtpValue,
  saveGuardianApprovalOtp,
  verifyAndConsumeGuardianOtp,
} from "@/lib/security/cloud-sync";

const NO_STORE = { "cache-control": "no-store" };

function isTelegramConfigured(): boolean {
  return Boolean(process.env.TELEGRAM_BOT_TOKEN?.trim() && process.env.TELEGRAM_GUARDIAN_CHAT_ID?.trim());
}

function isCustomWebhookConfigured(): boolean {
  return Boolean(process.env.GUARDIAN_WEBHOOK_URL?.trim());
}

async function dispatchTelegramMessage(text: string): Promise<boolean> {
  const token = process.env.TELEGRAM_BOT_TOKEN?.trim();
  const chatId = process.env.TELEGRAM_GUARDIAN_CHAT_ID?.trim();
  if (!token || !chatId) return false;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5_000);
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        chat_id: chatId,
        text,
        disable_web_page_preview: true,
      }),
      cache: "no-store",
      signal: controller.signal,
    });
    return res.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

async function dispatchCustomWebhook(payload: Record<string, unknown>): Promise<boolean> {
  const url = process.env.GUARDIAN_WEBHOOK_URL?.trim();
  if (!url) return false;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5_000);
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
      cache: "no-store",
      signal: controller.signal,
    });
    return res.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * GET /api/security/guardian-alert — Trả trạng thái cấu hình kênh Người giám hộ từ xa (không lộ bí mật).
 */
export async function GET() {
  return NextResponse.json(
    {
      ok: true,
      telegramConfigured: isTelegramConfigured(),
      webhookConfigured: isCustomWebhookConfigured(),
      liveChannelReady: isTelegramConfigured() || isCustomWebhookConfigured(),
    },
    { status: 200, headers: NO_STORE },
  );
}

/**
 * POST /api/security/guardian-alert — Gửi cảnh báo khẩn cấp / yêu cầu duyệt giao dịch sang Telegram hoặc Webhook Người giám hộ.
 * Sinh mã OTP duyệt 1 lần 6 chữ số (hết hạn sau 5 phút).
 */
export async function POST(req: Request) {
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ ok: false, error: "Payload JSON không hợp lệ." }, { status: 400, headers: NO_STORE });
  }

  const eventType = typeof body.eventType === "string" ? body.eventType.slice(0, 40) : "HIGH_RISK_TRANSFER";
  const sessionId =
    typeof body.sessionId === "string" && body.sessionId.trim()
      ? body.sessionId.trim().slice(0, 64)
      : `GRD-${Date.now()}`;
  const guardianName =
    typeof body.guardianName === "string" && body.guardianName.trim()
      ? body.guardianName.trim().slice(0, 60)
      : "Người giám hộ";
  const amountVnd =
    typeof body.amountVnd === "number" && Number.isFinite(body.amountVnd) && body.amountVnd >= 0
      ? Math.round(body.amountVnd)
      : 0;
  const recipient =
    typeof body.recipient === "string" && body.recipient.trim()
      ? body.recipient.trim().slice(0, 100)
      : "Chưa xác định";
  const reason =
    typeof body.reason === "string" && body.reason.trim()
      ? body.reason.trim().slice(0, 260)
      : "Giao dịch rủi ro cao cần xác nhận từ Người giám hộ.";
  const gps =
    typeof body.gps === "object" && body.gps !== null
      ? (body.gps as { lat?: number; lng?: number })
      : null;

  const otp = String(randomInt(100_000, 999_999));
  const nowIso = new Date().toISOString();
  const expiresAt = Date.now() + 5 * 60 * 1000;

  const storageMode = await saveGuardianApprovalOtp({
    sessionId,
    otpHash: hashOtpValue(sessionId, otp),
    createdAt: nowIso,
    expiresAt,
    amountVnd,
    recipient,
  });

  const gpsLine =
    gps && typeof gps.lat === "number" && typeof gps.lng === "number"
      ? `\nVị trí GPS: https://maps.google.com/?q=${gps.lat},${gps.lng}`
      : "";

  const formattedAmount = amountVnd > 0 ? `${amountVnd.toLocaleString("vi-VN")}đ` : "Không kèm số tiền";
  const message =
    `[TrustPay AI — CẢNH BÁO NGƯỜI GIÁM HỘ]\n` +
    `Loại sự kiện: ${eventType}\n` +
    `Kính gửi: ${guardianName}\n` +
    `Số tiền: ${formattedAmount}\n` +
    `Người nhận: ${recipient}\n` +
    `Lý do cảnh báo: ${reason}${gpsLine}\n` +
    `MÃ DUYỆT 1 LẦN (hết hạn sau 5 phút): ${otp}\n` +
    `(Chỉ đọc mã này cho người thân sau khi đã gọi video xác nhận an toàn!)`;

  const [telegramSent, webhookSent] = await Promise.all([
    dispatchTelegramMessage(message),
    dispatchCustomWebhook({
      service: "trustpay-ai",
      eventType,
      sessionId,
      guardianName,
      amountVnd,
      recipient,
      reason,
      gps,
      approvalOtp: otp,
      timestamp: nowIso,
    }),
  ]);

  const deliveredLive = telegramSent || webhookSent;

  return NextResponse.json(
    {
      ok: true,
      sessionId,
      storageMode,
      deliveryMode: deliveredLive ? "live-remote" : "local-preview",
      channels: { telegramSent, webhookSent },
      expiresInSeconds: 300,
      // Chỉ trả mã xem trước khi chưa cấu hình Telegram/Webhook để BGK & người dùng kiểm thử ngay tại chỗ
      previewOtp: deliveredLive ? null : otp,
      message: deliveredLive
        ? "Đã gửi cảnh báo & mã duyệt 6 số tới Telegram/Webhook của Người giám hộ."
        : "Chưa gắn TELEGRAM_BOT_TOKEN trên máy chủ — đã tạo mã duyệt 6 số ở chế độ xem trước tại chỗ.",
    },
    { status: 200, headers: NO_STORE },
  );
}

/**
 * PUT /api/security/guardian-alert — Xác minh mã OTP 6 số mà Người giám hộ gửi lại.
 */
export async function PUT(req: Request) {
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ ok: false, error: "Payload JSON không hợp lệ." }, { status: 400, headers: NO_STORE });
  }

  const sessionId = typeof body.sessionId === "string" ? body.sessionId.trim().slice(0, 64) : "";
  const otp = typeof body.otp === "string" ? body.otp.trim() : "";

  if (!sessionId || !otp) {
    return NextResponse.json(
      { ok: false, valid: false, error: "Thiếu mã phiên hoặc mã duyệt OTP 6 số." },
      { status: 400, headers: NO_STORE },
    );
  }

  const result = await verifyAndConsumeGuardianOtp(sessionId, otp);
  return NextResponse.json(
    {
      ok: result.valid,
      valid: result.valid,
      reason: result.reason,
    },
    { status: result.valid ? 200 : 403, headers: NO_STORE },
  );
}
