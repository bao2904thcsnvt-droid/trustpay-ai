import { sha256HexSync } from "@/lib/crypto/sha256";
import type { GpsCoordinates, SocSecurityEvent } from "@/lib/security/soc-store";

/**
 * Bộ Hồ sơ Tố giác Tội phạm & Tra soát Ngân hàng (Gói 3 — C05 / Bank Dispute Evidence Pack):
 *  - Tổng hợp đầy đủ thông tin đối tượng nghi vấn (STK, ngân hàng, số tiền, URL/QR/Bill, tọa độ GPS, chuỗi sự kiện SOC).
 *  - Đóng dấu toàn vẹn bằng chữ ký băm SHA-256 bất biến (`digestSha256`).
 *  - Hỗ trợ xuất cả bản JSON kỹ thuật lẫn bản HTML chuẩn khổ A4 in ra PDF ngay trên trình duyệt.
 */

export interface C05EvidenceInput {
  reporterName?: string;
  suspectedBank?: string;
  suspectedAccount?: string;
  suspectedHolder?: string;
  amountVnd?: number;
  incidentSummary: string;
  suspiciousUrlOrQr?: string;
  gps?: GpsCoordinates | null;
  deviceId?: string;
  socEvents: readonly SocSecurityEvent[];
  createdAtIso?: string;
}

export interface C05EvidencePack {
  schema: "TRUSTPAY-C05-EVIDENCE-V1";
  caseId: string;
  createdAtIso: string;
  jurisdiction: "Vietnam (C05 - Bộ Công An / khonggianmang.vn / Ngân hàng tra soát)";
  reporterName: string;
  suspect: {
    bank: string;
    accountNumber: string;
    accountHolder: string;
    amountVnd: number;
    suspiciousUrlOrQr: string | null;
  };
  incidentSummary: string;
  telemetry: {
    deviceId: string;
    gps: GpsCoordinates | null;
    totalSocEventsIncluded: number;
  };
  socEvents: SocSecurityEvent[];
  digestSha256: string;
}

export function buildC05EvidencePack(input: C05EvidenceInput): C05EvidencePack {
  const createdAtIso = input.createdAtIso ?? new Date().toISOString();
  const cleanSummary = input.incidentSummary.trim() || "Báo cáo sự cố an ninh giao dịch nghi vấn lừa đảo tài chính.";
  const includedEvents = input.socEvents.slice(0, 25);

  const payloadCore = {
    schema: "TRUSTPAY-C05-EVIDENCE-V1" as const,
    createdAtIso,
    jurisdiction: "Vietnam (C05 - Bộ Công An / khonggianmang.vn / Ngân hàng tra soát)" as const,
    reporterName: input.reporterName?.trim() || "Chủ tài khoản TrustPay AI",
    suspect: {
      bank: input.suspectedBank?.trim() || "Chưa xác định",
      accountNumber: input.suspectedAccount?.trim() || "Không có",
      accountHolder: input.suspectedHolder?.trim() || "Chưa xác định",
      amountVnd: Math.max(0, Math.round(input.amountVnd ?? 0)),
      suspiciousUrlOrQr: input.suspiciousUrlOrQr?.trim() || null,
    },
    incidentSummary: cleanSummary,
    telemetry: {
      deviceId: input.deviceId?.trim() || "UNBOUND-DEVICE",
      gps: input.gps ?? null,
      totalSocEventsIncluded: includedEvents.length,
    },
    socEvents: includedEvents,
  };

  const digestSha256 = sha256HexSync(JSON.stringify(payloadCore));
  const caseId = `C05-${createdAtIso.slice(0, 10).replace(/-/g, "")}-${digestSha256.slice(0, 8).toUpperCase()}`;

  return {
    ...payloadCore,
    caseId,
    digestSha256,
  };
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** Xuất văn bản HTML khổ A4 sạch đẹp để người dùng bấm In / Lưu thành PDF nộp Ngân hàng hoặc cơ quan Công an. */
export function renderC05PrintableHtml(pack: C05EvidencePack): string {
  const eventRows =
    pack.socEvents.length > 0
      ? pack.socEvents
          .map(
            (ev, idx) => `
          <tr>
            <td>${idx + 1}</td>
            <td class="mono">${escapeHtml(ev.timestamp)}</td>
            <td><strong>${escapeHtml(ev.kind)}</strong> (${escapeHtml(ev.severity)})</td>
            <td>
              <div><strong>${escapeHtml(ev.title)}</strong></div>
              <div class="muted">${escapeHtml(ev.detail)}</div>
            </td>
          </tr>`,
          )
          .join("")
      : `<tr><td colspan="4" class="muted">Không có sự kiện SOC bổ sung đính kèm.</td></tr>`;

  const gpsText = pack.telemetry.gps
    ? `${pack.telemetry.gps.lat}, ${pack.telemetry.gps.lng}`
    : "Chưa ghi nhận tọa độ GPS";

  return `<!DOCTYPE html>
<html lang="vi">
<head>
  <meta charset="utf-8" />
  <title>Hồ sơ Bằng chứng Tố giác & Tra soát — ${escapeHtml(pack.caseId)}</title>
  <style>
    body { font-family: "Segoe UI", Arial, sans-serif; color: #0f172a; margin: 28px; line-height: 1.5; }
    .header { border-bottom: 2px solid #0f172a; padding-bottom: 12px; margin-bottom: 18px; display: flex; justify-content: space-between; align-items: flex-start; }
    h1 { font-size: 18px; margin: 0 0 4px; text-transform: uppercase; }
    h2 { font-size: 14px; margin: 18px 0 8px; text-transform: uppercase; color: #1e293b; border-left: 4px solid #be123c; padding-left: 8px; }
    .meta { font-size: 12px; color: #475569; }
    .seal { background: #f8fafc; border: 1px solid #cbd5e1; border-radius: 8px; padding: 10px 12px; font-size: 11px; margin-top: 10px; }
    .mono { font-family: "Consolas", "Courier New", monospace; word-break: break-all; }
    table { width: 100%; border-collapse: collapse; font-size: 12px; margin-top: 8px; }
    th, td { border: 1px solid #cbd5e1; padding: 7px 9px; text-align: left; vertical-align: top; }
    th { background: #f1f5f9; font-weight: 700; }
    .muted { color: #64748b; font-size: 11px; }
    .callout { background: #fff1f2; border: 1px solid #fecdd3; border-radius: 8px; padding: 10px 12px; font-size: 12px; margin-top: 14px; }
    @media print { .no-print { display: none; } body { margin: 12mm; } }
  </style>
</head>
<body>
  <div class="header">
    <div>
      <h1>Hồ sơ Bằng chứng Giao dịch Nghi vấn Lừa đảo & Yêu cầu Tra soát</h1>
      <div class="meta">Xuất tự động từ Hệ thống Phòng thủ Tài chính TrustPay AI (Chuẩn kiểm toán SHA-256)</div>
    </div>
    <div style="text-align:right">
      <div class="mono" style="font-weight:700;font-size:13px">${escapeHtml(pack.caseId)}</div>
      <div class="meta">${escapeHtml(pack.createdAtIso)}</div>
    </div>
  </div>

  <div class="seal">
    <strong>CHỨNG THỰC TOÀN VẸN DỮ LIỆU (SHA-256 INTEGRITY DIGEST):</strong><br/>
    <span class="mono">${escapeHtml(pack.digestSha256)}</span>
  </div>

  <h2>1. Thông tin đối tượng / Tài khoản nghi vấn</h2>
  <table>
    <tbody>
      <tr><th style="width:28%">Người lập hồ sơ</th><td>${escapeHtml(pack.reporterName)}</td></tr>
      <tr><th>Ngân hàng / Ví đối tượng</th><td>${escapeHtml(pack.suspect.bank)}</td></tr>
      <tr><th>Số tài khoản nghi vấn</th><td class="mono"><strong>${escapeHtml(pack.suspect.accountNumber)}</strong></td></tr>
      <tr><th>Tên chủ tài khoản</th><td>${escapeHtml(pack.suspect.accountHolder)}</td></tr>
      <tr><th>Số tiền liên quan</th><td><strong>${pack.suspect.amountVnd.toLocaleString("vi-VN")} VND</strong></td></tr>
      <tr><th>Đường dẫn / Mã QR nghi vấn</th><td class="mono">${escapeHtml(pack.suspect.suspiciousUrlOrQr ?? "Không có")}</td></tr>
      <tr><th>Thiết bị & Tọa độ GPS</th><td class="mono">${escapeHtml(pack.telemetry.deviceId)} | ${escapeHtml(gpsText)}</td></tr>
    </tbody>
  </table>

  <h2>2. Diễn biến sự việc</h2>
  <p style="font-size:13px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:10px 12px;">
    ${escapeHtml(pack.incidentSummary)}
  </p>

  <h2>3. Nhật ký Kiểm toán An ninh SOC đính kèm (${pack.socEvents.length} sự kiện)</h2>
  <table>
    <thead>
      <tr>
        <th style="width:5%">#</th>
        <th style="width:20%">Thời gian (ISO)</th>
        <th style="width:22%">Phân loại</th>
        <th>Chi tiết sự kiện</th>
      </tr>
    </thead>
    <tbody>
      ${eventRows}
    </tbody>
  </table>

  <div class="callout">
    <strong>HƯỚNG DẪN KHẨN CẤP KHI BỊ LỪA ĐẢO TẠI VIỆT NAM:</strong>
    1) Gọi ngay tổng đài 24/7 của Ngân hàng giữ tài khoản để yêu cầu <strong>phong tỏa tạm thời & tra soát</strong> theo mã hồ sơ này.
    2) Trình báo Công an phường/xã gần nhất hoặc gửi bằng chứng trực tuyến tại <strong>khonggianmang.vn</strong> / Đường dây nóng <strong>113</strong>.
  </div>

  <div class="no-print" style="margin-top:18px;text-align:center;">
    <button onclick="window.print()" style="padding:10px 22px;background:#0f172a;color:#fff;border:none;border-radius:8px;font-weight:700;cursor:pointer;">
      In / Lưu thành tệp PDF ngay
    </button>
  </div>
</body>
</html>`;
}
