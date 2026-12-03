/**
 * TrustPay AI — Behavioral Biometrics & Anti-Coercion Engine (Gói 3)
 * Phân tích hành vi nhập liệu theo thời gian thực ngay trên thiết bị (không gửi dữ liệu thô ra ngoài):
 *  - Phát hiện dán 100% kịch bản của kẻ lừa đảo (Bulk Paste + Zero Typing).
 *  - Phát hiện dấu hiệu bot / phần mềm điều khiển từ xa RAT (độ lệch chuẩn nhịp phím quá đều < 8ms).
 *  - Phát hiện trạng thái hoảng loạn / bị ép buộc (tỉ lệ xóa sửa cao bất thường hoặc gián đoạn nghe chỉ đạo).
 */

export interface BehavioralTelemetryInput {
  /** Danh sách khoảng cách thời gian (ms) giữa các lần nhấn phím liên tiếp. */
  keystrokeIntervalsMs: readonly number[];
  /** Tổng số ký tự cuối cùng trong ô nhập liệu. */
  totalChars: number;
  /** Tổng số ký tự được dán (paste) vào ô nhập liệu. */
  pastedChars: number;
  /** Số lần nhấn phím xóa (Backspace / Delete). */
  backspaceCount: number;
  /** Tổng thời gian (ms) từ lúc bắt đầu nhập tới lúc gửi lệnh. */
  fillDurationMs: number;
  /** Số tiền giao dịch (VND) để hiệu chỉnh ngưỡng nghiêm ngặt. */
  amountVnd?: number;
}

export type BehavioralRiskLevel = "NORMAL" | "ELEVATED" | "ANOMALY";

export interface BehavioralBiometricsReport {
  score: number;
  riskLevel: BehavioralRiskLevel;
  pasteRatio: number;
  cadenceStdDevMs: number | null;
  signals: string[];
  summary: string;
}

function calcStdDev(values: readonly number[]): number | null {
  if (values.length < 2) return null;
  const mean = values.reduce((acc, v) => acc + v, 0) / values.length;
  const variance = values.reduce((acc, v) => acc + (v - mean) ** 2, 0) / values.length;
  return Number(Math.sqrt(variance).toFixed(2));
}

export function evaluateBehavioralBiometrics(input: BehavioralTelemetryInput): BehavioralBiometricsReport {
  const signals: string[] = [];
  let score = 0;

  const totalChars = Math.max(0, input.totalChars);
  const pastedChars = Math.max(0, Math.min(totalChars, input.pastedChars));
  const pasteRatio = totalChars > 0 ? Number((pastedChars / totalChars).toFixed(2)) : 0;

  const validIntervals = input.keystrokeIntervalsMs.filter((ms) => Number.isFinite(ms) && ms >= 0 && ms <= 15_000);
  const cadenceStdDevMs = calcStdDev(validIntervals);

  // 1. Dán gần như toàn bộ lệnh chuyển tiền lớn mà hầu như không tự gõ
  if (pasteRatio >= 0.85 && validIntervals.length <= 4 && totalChars >= 12) {
    const highAmt = (input.amountVnd ?? 0) >= 5_000_000;
    score += highAmt ? 42 : 26;
    signals.push(
      `Dán ${Math.round(pasteRatio * 100)}% nội dung giao dịch gần như không gõ tay — cần cẩn trọng nếu đang sao chép STK theo hướng dẫn từ người lạ.`,
    );
  }

  // 2. Nhịp gõ máy móc đều tăm tắp (dấu hiệu macro / RAT nhập liệu tự động)
  if (validIntervals.length >= 10 && cadenceStdDevMs !== null && cadenceStdDevMs < 8) {
    score += 55;
    signals.push(
      `Độ lệch chuẩn nhịp phím cực thấp (${cadenceStdDevMs} ms) — dấu hiệu bất thường của công cụ điều khiển từ xa (RAT) hoặc tự động hóa.`,
    );
  }

  // 3. Tỉ lệ sửa xóa hoảng loạn (panic typing / bị thúc ép đọc STK qua điện thoại)
  const backspaceRatio = totalChars > 0 ? input.backspaceCount / totalChars : 0;
  if (input.backspaceCount >= 8 && backspaceRatio >= 0.35) {
    score += 28;
    signals.push(
      `Tỉ lệ xóa sửa cao bất thường (${input.backspaceCount} lần xóa) — dấu hiệu thao tác trong trạng thái căng thẳng hoặc vừa nghe đọc số vừa nhập.`,
    );
  }

  // 4. Ngắt quãng dài xen kẽ gõ dồn (vừa chuyển sang nghe điện thoại / tin nhắn chỉ đạo vừa gõ)
  const longPauses = validIntervals.filter((ms) => ms >= 3_500).length;
  if (longPauses >= 2 && validIntervals.length >= 6) {
    score += 25;
    signals.push(
      `Phát hiện ${longPauses} khoảng ngưng dài (> 3,5 giây) giữa lúc nhập lệnh — trùng khớp hành vi chờ hướng dẫn từng bước.`,
    );
  }

  // 5. Điền toàn bộ lệnh dài quá nhanh (< 700ms mà không phải người dùng tự gõ bình thường)
  if (totalChars >= 25 && input.fillDurationMs > 0 && input.fillDurationMs < 700 && validIntervals.length === 0) {
    score += 20;
    signals.push("Hoàn tất toàn bộ biểu mẫu chỉ trong chưa đầy 0,7 giây (nghi ngờ dán/tiêm tự động).");
  }

  const boundedScore = Math.min(100, score);
  const riskLevel: BehavioralRiskLevel =
    boundedScore >= 55 ? "ANOMALY" : boundedScore >= 25 ? "ELEVATED" : "NORMAL";

  const summary =
    riskLevel === "ANOMALY"
      ? "Phát hiện hành vi thao tác bất thường (nghi bị thao túng / điều khiển từ xa)."
      : riskLevel === "ELEVATED"
        ? "Hành vi nhập liệu có dấu hiệu cần lưu ý (dán hàng loạt hoặc ngắt quãng)."
        : "Nhịp gõ phím & hành vi thao tác tự nhiên, khớp thói quen người dùng thật.";

  return {
    score: boundedScore,
    riskLevel,
    pasteRatio,
    cadenceStdDevMs,
    signals,
    summary,
  };
}
