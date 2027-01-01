"use client";

import { useDateFmt } from "@/lib/shared/dateFormatContext";
import { fmt } from "@/lib/shared/ui";

/** ภาพรวมทั้งปีบนมือถือ (D251) — ยอดเดียวตัวใหญ่ + แท่งรายเดือน · ยอดมาจาก `lib/payroll/report` */
export function YearOverview({ year, net, months }: { year: number; net: number; months: { periodId: string; month: number; net: number }[] }) {
  const df = useDateFmt();
  const max = Math.max(...months.map((m) => m.net), 1);
  return (
    <>
      <div className="rounded-xl border border-line bg-card p-4">
        <div className="text-sm text-muted">จ่ายสุทธิทั้งปี {months.length} งวด</div>
        <div className="tnum text-3xl font-bold text-ink">{fmt(net)}</div>
      </div>
      <div className="rounded-xl border border-line bg-card px-4 py-2">
        {months.map((m) => (
          <div key={m.periodId} className="flex min-h-[36px] items-center gap-3 text-sm">
            <span className="w-14 shrink-0 text-muted">{df.month(`${year}-${String(m.month).padStart(2, "0")}`)}</span>
            <span aria-hidden className="h-2.5 min-w-0 flex-1 overflow-hidden rounded-full bg-raised"><span className="block h-full rounded-full bg-brand" style={{ width: `${Math.max(0, (m.net / max) * 100)}%` }} /></span>
            <span className="tnum shrink-0 text-ink">{fmt(m.net)}</span>
          </div>
        ))}
      </div>
    </>
  );
}
