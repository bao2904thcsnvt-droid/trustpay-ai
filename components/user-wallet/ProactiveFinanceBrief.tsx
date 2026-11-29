"use client";

import { useMemo, useState } from "react";
import {
  TrendingUp,
  Sparkles,
  CalendarClock,
  PiggyBank,
  CheckCircle2,
  AlertTriangle,
  ArrowRightLeft,
} from "lucide-react";
import type {
  BudgetCategory,
  BudgetReallocationPlan,
  RecurringSubscription,
} from "@/types/trustpay";
import { isSubscriptionFlagged } from "@/lib/agents/subscription-guard";
import { useI18n } from "@/components/i18n/I18nProvider";

export interface ProactiveFinanceBriefProps {
  budgets: BudgetCategory[];
  subscriptions: RecurringSubscription[];
  onReallocateBudget: (plan: BudgetReallocationPlan) => void;
  onCancelSubscription: (sub: RecurringSubscription) => void;
}

export default function ProactiveFinanceBrief({
  budgets,
  subscriptions,
  onReallocateBudget,
  onCancelSubscription,
}: ProactiveFinanceBriefProps) {
  const { money } = useI18n();
  const [optimizedMessage, setOptimizedMessage] = useState<string | null>(null);

  const insights = useMemo(() => {
    const totalLimit = budgets.reduce((s, b) => s + b.limit, 0);
    const totalSpent = budgets.reduce((s, b) => s + b.spent, 0);
    const utilizationPct = totalLimit > 0 ? Math.round((totalSpent / totalLimit) * 100) : 0;

    // Danh mục có tỷ lệ sử dụng cao nhất
    const sortedByRatio = [...budgets].sort((a, b) => {
      const ra = a.limit > 0 ? a.spent / a.limit : 0;
      const rb = b.limit > 0 ? b.spent / b.limit : 0;
      return rb - ra;
    });
    const hottest = sortedByRatio[0] ?? null;
    const hottestPct = hottest && hottest.limit > 0 ? Math.round((hottest.spent / hottest.limit) * 100) : 0;

    // Danh mục còn dư nhiều nhất để điều chuyển dự phòng
    const sortedByRemaining = [...budgets].sort(
      (a, b) => b.limit - b.spent - (a.limit - a.spent),
    );
    const donor = sortedByRemaining.find((b) => b.name !== hottest?.name && b.limit - b.spent >= 500_000) ?? null;

    // Các gói định kỳ đang hoạt động nhưng ít dùng hoặc sắp hết hạn dùng thử
    const flaggedSubs = subscriptions.filter((sub) => isSubscriptionFlagged(sub));
    const recoverableMonthlyVnd = flaggedSubs.reduce((s, sub) => s + sub.monthlyAmount, 0);

    // Dự báo số ngày chạm trần danh mục nóng nhất (giả định tốc độ trung bình 15 ngày đầu tháng)
    const daysToCap =
      hottest && hottest.spent > 0
        ? Math.max(1, Math.round(((hottest.limit - hottest.spent) / (hottest.spent / 15))))
        : 30;

    return {
      totalLimit,
      totalSpent,
      utilizationPct,
      hottest,
      hottestPct,
      donor,
      flaggedSubs,
      recoverableMonthlyVnd,
      daysToCap,
    };
  }, [budgets, subscriptions]);

  const handleOneClickOptimize = () => {
    const actions: string[] = [];

    if (insights.flaggedSubs.length > 0) {
      insights.flaggedSubs.forEach((sub) => onCancelSubscription(sub));
      actions.push(
        `Đã hủy ${insights.flaggedSubs.length} gói định kỳ lãng phí/dùng thử (tiết kiệm +${money(insights.recoverableMonthlyVnd)}/tháng)`,
      );
    }

    if (
      insights.hottest &&
      insights.donor &&
      insights.hottestPct >= 55 &&
      insights.donor.limit - insights.donor.spent >= 500_000
    ) {
      const transferAmt = 500_000;
      onReallocateBudget({
        from: insights.donor.name,
        to: insights.hottest.name,
        amount: transferAmt,
        feasible: true,
        availableInSource: insights.donor.limit - insights.donor.spent,
      });
      actions.push(
        `Đã tự động điều chuyển dự phòng ${money(transferAmt)} từ mục "${insights.donor.name}" sang "${insights.hottest.name}"`,
      );
    }

    if (actions.length === 0) {
      setOptimizedMessage("Danh mục ngân sách và gói định kỳ của bạn đã ở trạng thái tối ưu nhất trong tháng này.");
    } else {
      setOptimizedMessage(actions.join(" · "));
    }
  };

  return (
    <section
      aria-label="Trợ lý CFO Tài chính & Nhắc việc Cá nhân Chủ động"
      className="rounded-3xl border border-indigo-500/30 bg-gradient-to-r from-slate-900/95 via-indigo-950/90 to-slate-900/95 p-4 text-slate-100 shadow-lg sm:p-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-indigo-500/20 text-indigo-300 ring-1 ring-indigo-400/40">
            <TrendingUp className="h-5 w-5" />
          </span>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-extrabold text-white">
                Trợ lý CFO Tài chính &amp; Nhắc việc Cá nhân Chủ động (Proactive AI CFO)
              </h2>
              <span className="rounded-full bg-indigo-500/25 px-2.5 py-0.5 text-[10px] font-bold text-indigo-200 ring-1 ring-indigo-400/30">
                Dự báo Burn-rate &amp; Gói cước
              </span>
            </div>
            <p className="mt-0.5 text-xs text-slate-300">
              AI tự động dự báo tốc độ chạm trần ngân sách, phát hiện gói dùng thử sắp trừ tiền ngầm và tối ưu dòng tiền 1 chạm.
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={handleOneClickOptimize}
          className="inline-flex cursor-pointer items-center gap-1.5 rounded-2xl bg-gradient-to-r from-indigo-500 to-emerald-500 px-4 py-2.5 text-xs font-extrabold text-white shadow-md transition-all hover:brightness-110 active:scale-[0.99]"
        >
          <Sparkles className="h-4 w-4 shrink-0" />
          <span>Tự động Tối ưu Ngân sách &amp; Chặn Rò rỉ 1-Chạm</span>
        </button>
      </div>

      {/* 3 Thẻ chỉ số dự báo chủ động */}
      <div className="mt-3.5 grid grid-cols-1 gap-2.5 sm:grid-cols-3">
        <div className="rounded-2xl border border-white/10 bg-white/5 p-3">
          <div className="flex items-center gap-1.5 text-[11px] font-bold text-indigo-300">
            <CalendarClock className="h-3.5 w-3.5" />
            <span>Dự báo Tốc độ Chi tiêu (Burn-rate)</span>
          </div>
          <p className="mt-1 text-xs font-bold text-white">
            {insights.hottest
              ? `Mục "${insights.hottest.name}" đã dùng ${insights.hottestPct}% (${money(insights.hottest.spent)}/${money(insights.hottest.limit)})`
              : "Chưa phát sinh chi tiêu vượt ngưỡng"}
          </p>
          <p className="mt-0.5 text-[11px] text-slate-300">
            {insights.hottest && insights.hottest.spent > 0
              ? `Dự kiến chạm trần sau ~${insights.daysToCap} ngày nếu giữ nhịp chi hiện tại.`
              : "Dòng tiền hiện tại hoàn toàn trong vùng an toàn."}
          </p>
        </div>

        <div className="rounded-2xl border border-white/10 bg-white/5 p-3">
          <div className="flex items-center gap-1.5 text-[11px] font-bold text-amber-300">
            <AlertTriangle className="h-3.5 w-3.5" />
            <span>Nhắc việc Gói cước sắp tự trừ tiền</span>
          </div>
          <p className="mt-1 text-xs font-bold text-white">
            {insights.flaggedSubs.length > 0
              ? `Phát hiện ${insights.flaggedSubs.length} gói dùng thử / ít dùng cần hủy`
              : "0 gói cước rò rỉ ngầm"}
          </p>
          <p className="mt-0.5 text-[11px] text-slate-300">
            {insights.flaggedSubs.length > 0
              ? `Hủy ngay để giữ lại +${money(insights.recoverableMonthlyVnd)}/tháng.`
              : "Tất cả gói đăng ký định kỳ đã được kiểm soát."}
          </p>
        </div>

        <div className="rounded-2xl border border-white/10 bg-white/5 p-3">
          <div className="flex items-center gap-1.5 text-[11px] font-bold text-emerald-300">
            <PiggyBank className="h-3.5 w-3.5" />
            <span>Đề xuất Điều phối Quỹ Dự phòng</span>
          </div>
          <p className="mt-1 text-xs font-bold text-white">
            {insights.donor && insights.hottest
              ? `Có thể trích ${money(500_000)} từ "${insights.donor.name}" → "${insights.hottest.name}"`
              : `Tổng đã chi: ${insights.utilizationPct}% hạn mức tháng`}
          </p>
          <p className="mt-0.5 flex items-center gap-1 text-[11px] text-slate-300">
            <ArrowRightLeft className="h-3 w-3 shrink-0 text-emerald-400" />
            <span>Giúp giao dịch mua sắm &amp; thanh toán không bị gián đoạn.</span>
          </p>
        </div>
      </div>

      {optimizedMessage && (
        <div
          role="status"
          className="mt-3 flex items-center gap-2 rounded-xl border border-emerald-400/40 bg-emerald-500/15 px-3.5 py-2 text-xs font-semibold text-emerald-200"
        >
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
          <span>{optimizedMessage}</span>
        </div>
      )}
    </section>
  );
}
