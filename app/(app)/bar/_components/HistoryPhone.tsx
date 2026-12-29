"use client";

/**
 * ประวัติบิลบนมือถือ (D248 · รอบ 3) — แยกตามวันขาย หัววันมีจำนวนบิล + ยอดรวมของทั้งวัน
 * ข้อมูล/ปุ่ม/ป๊อปอัพทั้งหมดอยู่ `HistoryTab` (จอคอมกับมือถือใช้สมองเดียวกัน) ไฟล์นี้แค่วาง
 */
import { useState } from "react";
import { dayLabel, type DayGroup, type DaySale } from "@/lib/bar/historyDays";
import { IconSearch } from "@/lib/shared/icons";
import { SkeletonTable } from "@/lib/shared/page";
import { PeriodPicker, type usePeriod } from "@/lib/shared/periodPicker";
import { useDateFmt } from "@/lib/shared/dateFormatContext";
import { Empty, SearchInput, TextBtn, fmt } from "@/lib/shared/ui";
import { useTopbar } from "@/lib/shared/useTopbar";

export function HistoryPhone<T extends DaySale & { sale_no: string }>({
  period, today, yesterday, q, onQuery, onSearch, busy, loaded, groups, card, more,
}: {
  period: ReturnType<typeof usePeriod>;
  today: string;
  yesterday: string;
  q: string;
  onQuery: (q: string) => void;
  onSearch: () => void;
  busy: boolean;
  loaded: boolean;
  groups: DayGroup<T>[];
  card: (s: T, first: boolean) => React.ReactNode;
  /** ปุ่มโหลดเพิ่ม */
  more: React.ReactNode;
}) {
  useTopbar();
  const df = useDateFmt();
  const [finding, setFinding] = useState(q !== "");
  return (
    <div>
      <div className="mb-2 flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <PeriodPicker strip value={period.value} onChange={period.setValue} today={period.today} withDay clampToToday dateLabel="วันขาย" />
        </div>
        {!finding && (
          <TextBtn tone="muted" aria-label="ค้นบิล" onClick={() => setFinding(true)} className="grid shrink-0 place-items-center"><IconSearch size={20} /></TextBtn>
        )}
      </div>
      {finding && (
        <div className="mb-2 flex items-center gap-1">
          <SearchInput
            autoFocus
            value={q}
            onChange={onQuery}
            onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); e.currentTarget.blur(); onSearch(); } }}
            enterKeyHint="search"
            placeholder="เลขบิล · ชื่อโต๊ะ · ช่องทาง · เลขใบเสร็จ"
            aria-label="ค้นบิล"
            className="min-w-0 flex-1"
          />
          <TextBtn disabled={busy || Boolean(period.error)} onClick={onSearch} className="shrink-0 px-2 text-sm font-semibold">ค้น</TextBtn>
          <TextBtn tone="muted" onClick={() => { setFinding(false); if (q) onQuery(""); }} className="shrink-0 px-1 text-sm">ยกเลิก</TextBtn>
        </div>
      )}

      <div aria-busy={busy} className={busy && loaded ? "opacity-60 transition-opacity" : ""}>
        {!loaded && busy && <SkeletonTable rows={6} cols={3} what="ประวัติบิล" />}
        {groups.map((g, gi) => (
          <section key={g.day ?? "open"} aria-label={dayLabel(g.day, today, yesterday, df.date)} className="mb-4">
            <h3 className="sticky top-(--topbar) z-20 -mx-4 flex items-baseline justify-between gap-2 border-b border-line-soft bg-page px-5 py-2 text-sm">
              <span className="font-semibold text-ink">
                {dayLabel(g.day, today, yesterday, df.date)}
                {g.total && <span className="font-normal text-muted"> · {g.total.bills.toLocaleString("en-US")} บิล</span>}
              </span>
              {g.total && <b className="tnum shrink-0 text-ink">{fmt(g.total.total)}</b>}
            </h3>
            <div className="rounded-b-xl border border-t-0 border-line bg-card px-3">{g.sales.map((s, i) => card(s, gi === 0 && i === 0))}</div>
          </section>
        ))}
        {loaded && groups.length === 0 && <Empty>— ไม่พบบิลในช่วงนี้ —</Empty>}
        {more}
      </div>
      <p className="mt-2 text-xs text-faint">
        แยกตาม <b>วันขาย</b> (รอบขายที่ตั้งไว้) · ยอดของวันไม่รวมบิลที่ยกเลิก · บิลที่ <b>ยังเปิดอยู่</b> ดูที่แท็บ <b>ขาย</b>
      </p>
    </div>
  );
}
