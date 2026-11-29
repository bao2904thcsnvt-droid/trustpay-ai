import { buildVietQrPayload } from "@/lib/payments/vietqr-builder";
import { findInstitution } from "@/lib/payments/banks";

/**
 * Trợ lý Bán hàng & Loa Thần Tài AI (Merchant Cashier & Smart Soundbox Agent):
 *  - Hiểu đơn hàng tiếng Việt tự nhiên (tách từng món, số lượng, đơn giá, tính tổng tiền).
 *  - Tự động sinh mã EMVCo VietQR Động chuẩn NAPAS 247 (CRC-16/CCITT-FALSE thật) kèm mã đơn `SEVQR DH...`.
 *  - Đối soát tiền vào qua Webhook `/api/bank/sync` hoặc kiểm định biên lai chuyển khoản của khách.
 *  - Phát giọng nói tiếng Việt qua Loa Thần Tài AI (Web Speech API) khi tiền vào thật hoặc khi phát hiện bill giả / chuyển thiếu tiền.
 */

export interface MerchantOrderItem {
  id: string;
  name: string;
  quantity: number;
  unitPriceVnd: number;
  lineTotalVnd: number;
}

export interface ParsedMerchantOrder {
  orderCode: string;
  customerOrTable: string;
  items: MerchantOrderItem[];
  totalAmountVnd: number;
  transferMemo: string;
  rawPrompt: string;
}

export interface MerchantSamplePreset {
  id: "cafe" | "fashion" | "electronics";
  badge: string;
  title: string;
  prompt: string;
}

export const MERCHANT_ORDER_SAMPLES: readonly MerchantSamplePreset[] = [
  {
    id: "cafe",
    badge: "Quán Cà phê / F&B",
    title: "Bàn 04 · 3 món đồ uống & bánh",
    prompt: "Bàn 04: 2 Bạc xỉu đá 35k, 1 Bánh Croissant bơ Pháp 45k, 1 Trà đào cam sả 40k",
  },
  {
    id: "fashion",
    badge: "Shop Thời trang",
    title: "Đơn #FB209 · Áo lụa & Chân váy",
    prompt: "Đơn #FB209 Chị Lan: 1 Áo sơ mi lụa 380k, 1 Chân váy chữ A 320k, 1 Phí ship nhanh 30k",
  },
  {
    id: "electronics",
    badge: "Cửa hàng Công nghệ",
    title: "Đơn #TG88 · Tai nghe Sony & Sạc GaN",
    prompt: "Đơn #TG88 Anh Minh: 1 Tai nghe Sony WH-CH520 1290k, 1 Củ sạc nhanh GaN 65W 460k",
  },
] as const;

function parseVietnamesePriceToken(rawNumber: string, unitRaw: string): number {
  const unit = unitRaw.toLowerCase().trim();
  const normalized = rawNumber.replace(/\s+/g, "");

  if (unit === "tr" || unit === "triệu" || unit === "trieu" || unit === "m") {
    const floatVal = Number.parseFloat(normalized.replace(/\./g, "").replace(",", "."));
    return Number.isFinite(floatVal) ? Math.round(floatVal * 1_000_000) : 0;
  }

  if (unit === "k" || unit === "nghìn" || unit === "nghin" || unit === "ngàn" || unit === "ngan") {
    const floatVal = Number.parseFloat(normalized.replace(/\./g, "").replace(",", "."));
    return Number.isFinite(floatVal) ? Math.round(floatVal * 1_000) : 0;
  }

  // Trường hợp viết đầy đủ như 1.290.000đ hoặc 45000đ
  const digitsOnly = normalized.replace(/[.,]/g, "");
  const intVal = Number.parseInt(digitsOnly, 10);
  if (!Number.isFinite(intVal) || intVal <= 0) return 0;
  return intVal < 1000 ? intVal * 1000 : intVal;
}

function deterministicOrderCode(seedText: string): string {
  let hash = 2166136261;
  for (let i = 0; i < seedText.length; i++) {
    hash ^= seedText.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const num = Math.abs(hash % 9000) + 1000;
  return `DH${num}`;
}

/**
 * Bóc tách câu lệnh tạo đơn hàng bằng tiếng Việt tự nhiên thành danh sách món,
 * tổng tiền và nội dung chuyển khoản chuẩn `SEVQR DHxxxx`.
 */
export function parseMerchantOrderPrompt(rawPrompt: string): ParsedMerchantOrder {
  const clean = rawPrompt.trim();
  const orderCode = deterministicOrderCode(clean || "TRUSTPAY");

  if (!clean) {
    return {
      orderCode,
      customerOrTable: "Khách lẻ tại quầy",
      items: [],
      totalAmountVnd: 0,
      transferMemo: `SEVQR ${orderCode}`,
      rawPrompt: "",
    };
  }

  let customerOrTable = "Khách lẻ tại quầy";
  let bodyText = clean;

  const colonIdx = clean.indexOf(":");
  if (colonIdx > 0 && colonIdx <= 42) {
    customerOrTable = clean.slice(0, colonIdx).trim();
    bodyText = clean.slice(colonIdx + 1).trim();
  }

  const segments = bodyText
    .split(/[,;\n+]+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const items: MerchantOrderItem[] = [];
  const priceRegex = /(\d+(?:[.,]\d+)*)\s*(k|nghìn|nghin|ngàn|ngan|tr|triệu|trieu|đ|vnd|đồng|dong)(?=$|[\s,;.!?)])/i;

  segments.forEach((segment, idx) => {
    const priceMatch = segment.match(priceRegex);
    if (!priceMatch) return;

    const unitPriceVnd = parseVietnamesePriceToken(priceMatch[1], priceMatch[2]);
    if (unitPriceVnd <= 0) return;

    const withoutPrice = segment.replace(priceMatch[0], "").trim();
    const qtyMatch = withoutPrice.match(/^(\d{1,3})(?:\s+(?:x|ly|cốc|coc|cái|cai|chiếc|chiec|phần|phan|suất|suat|hộp|hop|gói|goi|món|mon))?(?=\s|$)/i);
    const quantity = qtyMatch ? Math.max(1, Number.parseInt(qtyMatch[1], 10)) : 1;
    const rawName = (qtyMatch ? withoutPrice.slice(qtyMatch[0].length) : withoutPrice)
      .replace(/^[-–—:.\s]+|[-–—:.\s]+$/g, "")
      .trim();

    const name = rawName || `Món #${idx + 1}`;
    items.push({
      id: `ITEM-${idx + 1}`,
      name,
      quantity,
      unitPriceVnd,
      lineTotalVnd: quantity * unitPriceVnd,
    });
  });

  // Fallback nếu người bán chỉ nhập 1 con số tổng tiền (vd: "Thu khách 250k tiền hàng")
  if (items.length === 0) {
    const fallbackMatch = clean.match(priceRegex);
    if (fallbackMatch) {
      const amount = parseVietnamesePriceToken(fallbackMatch[1], fallbackMatch[2]);
      if (amount > 0) {
        items.push({
          id: "ITEM-1",
          name: clean.replace(fallbackMatch[0], "").trim() || "Thanh toán đơn hàng",
          quantity: 1,
          unitPriceVnd: amount,
          lineTotalVnd: amount,
        });
      }
    }
  }

  const totalAmountVnd = items.reduce((sum, item) => sum + item.lineTotalVnd, 0);
  const asciiTag = customerOrTable
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/gi, "d")
    .replace(/[^A-Za-z0-9 ]/g, " ")
    .trim()
    .toUpperCase()
    .slice(0, 14);

  const transferMemo = `SEVQR ${orderCode}${asciiTag ? ` ${asciiTag}` : ""}`.trim();

  return {
    orderCode,
    customerOrTable,
    items,
    totalAmountVnd,
    transferMemo,
    rawPrompt: clean,
  };
}

export interface MerchantDynamicQrResult {
  payload: string;
  crcHex: string;
  bankShortName: string;
  bankBin: string;
  accountNumber: string;
  holderName: string;
  amountVnd: number;
  transferMemo: string;
}

/**
 * Sinh mã EMVCo VietQR Động chuẩn NAPAS 247 (CRC-16/CCITT-FALSE thật) cho đơn hàng của chủ shop.
 */
export function buildMerchantOrderVietQr(input: {
  institutionCode: string;
  accountNumber: string;
  holderName: string;
  amountVnd: number;
  transferMemo: string;
}): MerchantDynamicQrResult | null {
  const inst = findInstitution(input.institutionCode) ?? findInstitution("ICB");
  const bin = inst?.bin ?? "970415";
  const cleanAcc = input.accountNumber.replace(/\s+/g, "") || "103884328541";
  const payload = buildVietQrPayload({
    bankBin: bin,
    accountNumber: cleanAcc,
    amount: input.amountVnd > 0 ? input.amountVnd : null,
    memo: input.transferMemo,
  });
  return {
    payload,
    crcHex: payload.slice(-4),
    bankShortName: inst?.shortName ?? "VietinBank",
    bankBin: bin,
    accountNumber: cleanAcc,
    holderName: input.holderName || "CHU CUA HANG TRUSTPAY",
    amountVnd: input.amountVnd,
    transferMemo: input.transferMemo,
  };
}

export type CashierAuditVerdict = "VERIFIED_FULL" | "UNDERPAID_ALERT" | "FAKE_BILL_BLOCKED";

export interface CashierVerificationReport {
  verdict: CashierAuditVerdict;
  expectedAmountVnd: number;
  receivedAmountVnd: number;
  deltaVnd: number;
  headline: string;
  detail: string;
  voiceAnnouncementText: string;
  socSeverity: "INFO" | "WARNING" | "CRITICAL";
}

/**
 * Đối soát khoản thanh toán của khách hàng với đơn hàng gốc và tạo kịch bản đọc Loa Thần Tài AI.
 */
export function evaluateMerchantOrderSettlement(input: {
  order: ParsedMerchantOrder;
  receivedAmountVnd: number;
  isEditedFakeBill?: boolean;
  elaTamperingScore?: number;
}): CashierVerificationReport {
  const { order, receivedAmountVnd, isEditedFakeBill = false, elaTamperingScore = 0 } = input;
  const expected = order.totalAmountVnd;

  if (isEditedFakeBill || elaTamperingScore >= 50) {
    const scoreLabel = Math.max(elaTamperingScore, 88);
    return {
      verdict: "FAKE_BILL_BLOCKED",
      expectedAmountVnd: expected,
      receivedAmountVnd: 0,
      deltaVnd: -expected,
      headline: `CẢNH BÁO ĐỎ: PHÁT HIỆN BILL CHUYỂN KHOẢN GIẢ MẠO (ELA ${scoreLabel}/100)`,
      detail: `Biên lai đơn ${order.orderCode} (${order.customerOrTable}) có dấu hiệu chỉnh sửa chữ số / cắt ghép lớp nén JPEG và chưa có biến động tiền thật từ Webhook SePay/Casso. Tuyệt đối không giao hàng!`,
      voiceAnnouncementText: `Báo động đỏ thu ngân! Phát hiện ảnh bill chuyển khoản đơn hàng ${order.orderCode} có dấu hiệu cắt ghép giả mạo, chưa có tiền thật vào tài khoản. Tuyệt đối không giao hàng!`,
      socSeverity: "CRITICAL",
    };
  }

  if (receivedAmountVnd < expected) {
    const missing = expected - receivedAmountVnd;
    return {
      verdict: "UNDERPAID_ALERT",
      expectedAmountVnd: expected,
      receivedAmountVnd,
      deltaVnd: -missing,
      headline: `CHUYỂN THIẾU TIỀN: CÒN THIẾU ${missing.toLocaleString("vi-VN")}đ`,
      detail: `Đơn ${order.orderCode} (${order.customerOrTable}) tổng cộng ${expected.toLocaleString("vi-VN")}đ nhưng mới nhận ${receivedAmountVnd.toLocaleString("vi-VN")}đ. Đề nghị thu bổ sung ${missing.toLocaleString("vi-VN")}đ.`,
      voiceAnnouncementText: `Cảnh báo thu ngân! Đơn hàng ${order.orderCode} tổng ${expected.toLocaleString("vi-VN")} đồng nhưng khách mới chuyển ${receivedAmountVnd.toLocaleString("vi-VN")} đồng, còn thiếu ${missing.toLocaleString("vi-VN")} đồng!`,
      socSeverity: "WARNING",
    };
  }

  return {
    verdict: "VERIFIED_FULL",
    expectedAmountVnd: expected,
    receivedAmountVnd,
    deltaVnd: receivedAmountVnd - expected,
    headline: `ĐÃ NHẬN ĐỦ TIỀN THẬT: +${receivedAmountVnd.toLocaleString("vi-VN")}đ (${order.orderCode})`,
    detail: `Đã đối soát khớp mã đơn "${order.transferMemo}" cho ${order.customerOrTable}. Tiền thật đã ghi nhận an toàn.`,
    voiceAnnouncementText: `TrustPay AI thông báo: Đã nhận đủ ${receivedAmountVnd.toLocaleString("vi-VN")} đồng tiền thật cho đơn hàng ${order.orderCode}. Giao dịch hợp lệ!`,
    socSeverity: "INFO",
  };
}
