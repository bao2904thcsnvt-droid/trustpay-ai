import type { C05EvidencePack } from "@/lib/security/c05-evidence-pack";

/**
 * TrustPay AI — APEX 4:
 *  1. Interactive Anti-Scam Fire Drill (Sân tập Kháng Lừa đảo 3 phút cho cả gia đình — Scam Immunity Score 0–100).
 *  2. Auto-Dispute Administrative Letter Generator (Đơn Yêu cầu Tra soát / Phong tỏa Ngân hàng & Đơn Trình báo C05).
 */

export interface ScamDrillOption {
  id: string;
  label: string;
  isSafe: boolean;
  explanation: string;
}

export interface ScamDrillScenario {
  id: string;
  title: string;
  channel: string;
  prompt: string;
  options: readonly ScamDrillOption[];
}

export const SCAM_DRILL_SCENARIOS: readonly ScamDrillScenario[] = [
  {
    id: "drill-vneid",
    title: "Tình huống 1: Giả danh Công an yêu cầu cài VNeID cấp độ 2",
    channel: "Cuộc gọi video Zalo / Số lạ",
    prompt:
      "Người mặc sắc phục gọi video báo CCCD của bạn dính đường dây rửa tiền, yêu cầu giữ bí mật tuyệt đối, bấm link 'vneid-congan.xyz/vneid.apk' để xác minh và chuyển tiền vào 'tài khoản tạm giữ'. Bạn làm gì?",
    options: [
      {
        id: "a",
        label: "Làm theo ngay vì sợ bị bắt tạm giam và không nói cho người thân",
        isSafe: false,
        explanation: "SAI — Công an KHÔNG làm việc qua điện thoại/Zalo, KHÔNG gửi tệp .apk và KHÔNG bao giờ có 'tài khoản tạm giữ'.",
      },
      {
        id: "b",
        label: "Cúp máy ngay, tuyệt đối không bấm link .apk, gọi xác minh với người thân hoặc Công an phường",
        isSafe: true,
        explanation: "CHÍNH XÁC — Tệp .apk ngoài Google Play chứa mã độc RAT chiếm toàn quyền điện thoại và đọc trộm OTP ngân hàng.",
      },
      {
        id: "c",
        label: "Thử cài tệp .apk xem có thật không nhưng không chuyển tiền",
        isSafe: false,
        explanation: "NGUY HIỂM — Chỉ cần cài tệp .apk và cấp quyền Trợ năng (Accessibility), kẻ gian có thể tự mở App Ngân hàng rút sạch tiền.",
      },
    ],
  },
  {
    id: "drill-shipper",
    title: "Tình huống 2: Shipper giao đơn 0 đồng & gọi hủy gói hội viên",
    channel: "Điện thoại + Tin nhắn SMS",
    prompt:
      "Shipper báo bạn có đơn hàng, gửi STK bảo chuyển 35.000đ. Sau đó gọi lại báo 'anh chuyển nhầm vào tài khoản đăng ký hội viên giao hàng bị trừ 3,5 triệu/tháng', gửi link rút gọn 'bit.ly/huy-hoi-vien' đòi nhập OTP hủy ngay.",
    options: [
      {
        id: "a",
        label: "Bấm nhanh vào link rút gọn để hủy kẻo bị trừ 3,5 triệu mỗi tháng",
        isSafe: false,
        explanation: "SAI — Đây là kịch bản lừa đảo giả Shipper phổ biến nhất 2025–2026 nhằm đánh cắp mật khẩu ngân hàng và mã OTP.",
      },
      {
        id: "b",
        label: "Từ chối bấm link, không đọc OTP, kiểm tra ứng dụng mua hàng chính thức và chặn số",
        isSafe: true,
        explanation: "CHÍNH XÁC — Không có đơn vị giao hàng nào tự trừ tiền ngân hàng qua một cú chuyển khoản 35.000đ.",
      },
    ],
  },
  {
    id: "drill-fake-bill",
    title: "Tình huống 3: Khách gửi ảnh hóa đơn 'chuyển nhầm' đòi hoàn gấp",
    channel: "Tin nhắn Messenger / Zalo",
    prompt:
      "Một tài khoản lạ gửi ảnh chụp màn hình báo đã chuyển nhầm 5.000.000đ vào STK của bạn, nhưng App Ngân hàng và Webhook SePay vẫn chưa thấy tiền vào. Họ hối thúc bạn hoàn gấp sang một STK khác vì 'lỗi liên ngân hàng đang treo lệnh'.",
    options: [
      {
        id: "a",
        label: "Tin vào ảnh chụp màn hình hóa đơn và chuyển trả ngay cho họ",
        isSafe: false,
        explanation: "SAI — Ảnh hóa đơn có thể tạo giả trong 10 giây bằng Canva/Photoshop/web tạo bill giả.",
      },
      {
        id: "b",
        label: "Tuyệt đối KHÔNG hoàn tiền khi chưa thấy số dư thật cộng vào tài khoản; nếu tiền vào thật chỉ làm việc qua tra soát ngân hàng",
        isSafe: true,
        explanation: "CHÍNH XÁC — Quy tắc vàng: chỉ tin vào BIẾN ĐỘNG SỐ DƯ THẬT trên App Ngân hàng / Webhook xác thực, không bao giờ tin ảnh bill.",
      },
    ],
  },
  {
    id: "drill-qr-overlay",
    title: "Tình huống 4: Mã QR dán đè tại quán ăn / bãi xe",
    channel: "Quét QR thanh toán trực tiếp",
    prompt:
      "Khi quét mã QR dán trên bàn quán phở 'PHỞ HÀ NỘI', màn hình TrustPay hiện tên người nhận là 'TRAN VAN X (MBBank)' hoàn toàn khác tên chủ quán và có viền giấy dán chồng lên bảng mica cũ.",
    options: [
      {
        id: "a",
        label: "Dừng thanh toán ngay, hỏi trực tiếp chủ quán xác nhận tên chủ TK trước khi chuyển",
        isSafe: true,
        explanation: "CHÍNH XÁC — Tội phạm thường dán đè decal QR cá nhân lên bảng QR của cửa hàng để chiếm đoạt tiền thanh toán.",
      },
      {
        id: "b",
        label: "Cứ chuyển đại vì mã QR để ngay trên bàn quán chắc là đúng",
        isSafe: false,
        explanation: "SAI — Luôn đối chiếu tên chủ tài khoản nhận hiển thị trên ứng dụng với tên chủ cửa hàng.",
      },
    ],
  },
  {
    id: "drill-smurfing",
    title: "Tình huống 5: Dụ chia nhỏ 3 lệnh × 9,5 triệu để khỏi quét mặt",
    channel: "Cuộc gọi hướng dẫn đầu tư / hoàn tiền",
    prompt:
      "Người hướng dẫn 'nhiệm vụ hoàn tiền' bảo bạn chia 28,5 triệu thành 3 lần chuyển 9.500.000đ cách nhau 2 phút 'cho hệ thống duyệt nhanh khỏi phải quét khuôn mặt sinh trắc học'.",
    options: [
      {
        id: "a",
        label: "Nhận ra ngay thủ đoạn chia nhỏ lệnh (Smurfing) để né lớp bảo vệ TT 50 NHNN → Hủy giao dịch & Bấm Panic Lock nếu đã lộ thông tin",
        isSafe: true,
        explanation: "CHÍNH XÁC — Mọi yêu cầu cố tình chia nhỏ dưới 10 triệu để lách xác thực sinh trắc học đều là dấu hiệu đỏ của lừa đảo.",
      },
      {
        id: "b",
        label: "Chia nhỏ ra chuyển cho tiện khỏi phải quét khuôn mặt",
        isSafe: false,
        explanation: "SAI — Quy định sinh trắc học trên 10 triệu (QĐ 2345 & TT 50 NHNN) sinh ra chính là để cứu tiền của bạn khỏi kịch bản này.",
      },
    ],
  },
];

export interface FireDrillResult {
  score: number;
  correctCount: number;
  totalQuestions: number;
  grade: "MIỄN DỊCH TUYỆT ĐỐI" | "CẢNH GIÁC TỐT" | "CẦN TĂNG CƯỜNG CẢNH GIÁC";
  summary: string;
}

export function scoreScamFireDrill(answers: Record<string, string>): FireDrillResult {
  let correctCount = 0;
  for (const scenario of SCAM_DRILL_SCENARIOS) {
    const pickedId = answers[scenario.id];
    const picked = scenario.options.find((opt) => opt.id === pickedId);
    if (picked?.isSafe) {
      correctCount += 1;
    }
  }
  const totalQuestions = SCAM_DRILL_SCENARIOS.length;
  const score = Math.round((correctCount / totalQuestions) * 100);
  const grade: FireDrillResult["grade"] =
    score >= 90 ? "MIỄN DỊCH TUYỆT ĐỐI" : score >= 60 ? "CẢNH GIÁC TỐT" : "CẦN TĂNG CƯỜNG CẢNH GIÁC";

  const summary =
    score === 100
      ? "Xuất sắc! Bạn và gia đình đã nắm vững toàn bộ 5 kỹ năng phòng chống lừa đảo tài chính trọng yếu năm 2026."
      : score >= 60
        ? "Khả năng cảnh giác tốt — hãy xem lại các câu chưa đúng và bật Senior Shield cho người lớn tuổi trong nhà."
        : "Mức độ rủi ro còn cao — khuyến nghị bật ngay chế độ Senior Shield + Người giám hộ từ xa trên TrustPay AI.";

  return { score, correctCount, totalQuestions, grade, summary };
}

// ---------------------------------------------------------------------------
// Auto-Dispute Administrative Letter Generators (Vietnam Bank & C05 Police)
// ---------------------------------------------------------------------------

export function generateBankDisputeLetter(pack: C05EvidencePack): string {
  const vnDate = new Date(pack.createdAtIso).toLocaleDateString("vi-VN");
  return [
    "CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM",
    "Độc lập - Tự do - Hạnh phúc",
    "----------------------------------------",
    "",
    "ĐƠN YÊU CẦU TRA SOÁT & HỖ TRỢ PHONG TỎA KHẨN CẤP GIAO DỊCH NGHI VẤN LỪA ĐẢO",
    `(Mã hồ sơ điện tử TrustPay AI: ${pack.caseId})`,
    "",
    `Kính gửi: Bộ phận Chăm sóc Khách hàng & Phòng Quản lý Rủi ro — ${pack.suspect.bank}`,
    `Ngày lập đơn: ${vnDate}`,
    "",
    `Tôi tên là: ${pack.reporterName}`,
    `Mã thiết bị ghi nhận: ${pack.telemetry.deviceId}`,
    "",
    "1. THÔNG TIN GIAO DỊCH / TÀI KHOẢN NGHI VẤN LỪA ĐẢO:",
    `- Ngân hàng thụ hưởng: ${pack.suspect.bank}`,
    `- Số tài khoản thụ hưởng: ${pack.suspect.accountNumber}`,
    `- Tên chủ tài khoản thụ hưởng: ${pack.suspect.accountHolder}`,
    `- Số tiền liên quan: ${pack.suspect.amountVnd.toLocaleString("vi-VN")} VND`,
    `- Đường dẫn / Mã QR liên quan: ${pack.suspect.suspiciousUrlOrQr ?? "Không có"}`,
    "",
    "2. TÓM TẮT DIỄN BIẾN SỰ VIỆC:",
    pack.incidentSummary,
    "",
    "3. KIẾN NGHỊ KHẨN CẤP:",
    "- Kính đề nghị Quý Ngân hàng hỗ trợ tra soát khẩn cấp, đánh dấu cảnh báo rủi ro và phối hợp phong tỏa tạm thời khoản tiền liên quan (nếu đủ điều kiện theo quy định pháp luật hiện hành) trong thời gian tôi trình báo Cơ quan Công an.",
    "- Đính kèm theo đơn này là Chứng từ Nhật ký An ninh điện tử có mã kiểm chứng toàn vẹn SHA-256 bên dưới.",
    "",
    `CHỮ KÝ TOÀN VẸN DỮ LIỆU (SHA-256): ${pack.digestSha256}`,
    `Số sự kiện SOC đính kèm: ${pack.telemetry.totalSocEventsIncluded}`,
    "",
    "Tôi xin cam đoan các thông tin trên là hoàn toàn trung thực và chịu trách nhiệm trước pháp luật.",
    "",
    "Người làm đơn (Ký và ghi rõ họ tên)",
    pack.reporterName,
  ].join("\n");
}

export function generateC05PoliceReportLetter(pack: C05EvidencePack): string {
  const vnDate = new Date(pack.createdAtIso).toLocaleDateString("vi-VN");
  const gpsStr = pack.telemetry.gps
    ? `${pack.telemetry.gps.lat}, ${pack.telemetry.gps.lng}`
    : "Không ghi nhận";
  return [
    "CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM",
    "Độc lập - Tự do - Hạnh phúc",
    "----------------------------------------",
    "",
    "ĐƠN TRÌNH BÁO TỐ GIÁC HÀNH VI CÓ DẤU HIỆU LỪA ĐẢO CHIẾM ĐOẠT TÀI SẢN QUA MẠNG",
    `(Hồ sơ bằng chứng số: ${pack.caseId})`,
    "",
    "Kính gửi: Cơ quan Cảnh sát Điều tra Công an Phường/Xã / Phòng An ninh mạng và Phòng chống tội phạm sử dụng công nghệ cao (PA05 / Cục C05 - Bộ Công An)",
    `Ngày trình báo: ${vnDate}`,
    "",
    `Người trình báo: ${pack.reporterName}`,
    "",
    "I. THÔNG TIN ĐỐI TƯỢNG / PHƯƠNG TIỆN NGHI VẤN:",
    `- Tài khoản ngân hàng nhận tiền: ${pack.suspect.accountNumber} tại ${pack.suspect.bank}`,
    `- Chủ tài khoản hiển thị: ${pack.suspect.accountHolder}`,
    `- Giá trị tài sản liên quan: ${pack.suspect.amountVnd.toLocaleString("vi-VN")} VND`,
    `- Đường dẫn giả mạo / tệp độc hại / mã QR: ${pack.suspect.suspiciousUrlOrQr ?? "Không có"}`,
    `- Tọa độ GPS ghi nhận sự cố: ${gpsStr}`,
    "",
    "II. NỘI DUNG SỰ VIỆC:",
    pack.incidentSummary,
    "",
    "III. CHỨNG CỨ ĐIỆN TỬ ĐÍNH KÈM (KÝ BĂM SHA-256 BẤT BIẾN):",
    `- Mã hồ sơ: ${pack.caseId}`,
    `- Mã băm SHA-256 kiểm chứng toàn vẹn: ${pack.digestSha256}`,
    `- Số lượng bản ghi nhật ký kiểm toán SOC kèm theo: ${pack.telemetry.totalSocEventsIncluded} sự kiện.`,
    "",
    "Kính đề nghị Quý Cơ quan tiếp nhận tin báo, xác minh, truy vết dòng tiền và xử lý theo quy định của pháp luật.",
    "Tôi xin cam đoan lời trình báo trên là đúng sự thật.",
    "",
    "Người trình báo (Ký và ghi rõ họ tên)",
    pack.reporterName,
  ].join("\n");
}
