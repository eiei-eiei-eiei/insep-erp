"use client";

/** ชิ้นส่วนมือถือที่ใช้หลายหน้าของแอปบัญชี (D251) — วางอย่างเดียว ไม่อ่าน/เขียนข้อมูล · ของที่ใช้ทุกแอปอยู่ `lib/shared/phoneBits` */
import { useState } from "react";
import { createPortal } from "react-dom";
import { useDateFmt } from "@/lib/shared/dateFormatContext";
import { IconChevronDown, IconChevronLeft, IconChevronRight } from "@/lib/shared/icons";
import { Button } from "@/lib/shared/page";
import { PeriodPicker, type usePeriod } from "@/lib/shared/periodPicker";
import { anchorLabel, canStep, isCurrent, rangeText, shiftMonthYM, stepPeriod } from "@/lib/shared/periodRange";
import { BIG, Chips, DateChips, Lab } from "@/lib/shared/phoneBits";
import { Modal, TextBtn } from "@/lib/shared/ui";
import { useTopbar } from "@/lib/shared/useTopbar";
import { NumBox, TextInput } from "./ui";
export { Chips, DateChips, Lab };

/** บรรทัดยอดในแผ่นสรุป */
export function SumLine({ k, v, bold }: { k: React.ReactNode; v: React.ReactNode; bold?: boolean }) {
  return (
    <div className={`flex items-baseline justify-between gap-3 border-t border-line-soft py-2.5 first:border-t-0 ${bold ? "text-lg font-bold text-ink" : "text-muted"}`}>
      <span className="min-w-0">{k}</span><span className="tnum shrink-0 text-ink">{v}</span>
    </div>
  );
}
/** 🪤 อยู่นอก component เสมอ (D71/D179) — ประกาศข้างในแล้วเคอร์เซอร์หลุดทุกตัวอักษร */
export function NumLine({ k, value, onChange, blankZero, placeholder }: { k: string; value: number | ""; onChange: (v: number | "") => void; blankZero?: boolean; placeholder?: string }) {
  return (
    <label className="flex items-center justify-between gap-3 py-1.5 text-muted">
      <span className="min-w-0 text-sm">{k}</span>
      <span className="w-36 shrink-0"><NumBox value={value} blankZero={blankZero} placeholder={placeholder} onChange={onChange} className="min-h-[44px] text-right" /></span>
    </label>
  );
}

/** แถบที่ค้างใต้แถบบนตอนเลื่อน (เดือน · ชิปกรอง) */
export function StickyBar({ children }: { children: React.ReactNode }) {
  useTopbar();
  return <div className="sticky top-(--topbar) z-30 -mx-4 mb-2 border-b border-line-soft bg-page px-4 py-2">{children}</div>;
}

/** เดือนบรรทัดเดียว ‹ ธ.ค. 69 › — แตะตรงกลาง = เลือกช่วงอื่น (ตัวเลือกชุดเดียวกับจอคอม) */
export function PeriodBar({ period, dateLabel, children }: { period: ReturnType<typeof usePeriod>; dateLabel?: string; /** ปุ่มท้ายแถว (ค้นหา) */ children?: React.ReactNode }) {
  const d = useDateFmt();
  const [open, setOpen] = useState(false);
  const f = { fmt: d.fmt, date: d.date, month: d.month };
  const step = canStep(period.value);
  const arrow = "grid shrink-0 place-items-center";
  return (
    <div className="flex items-center gap-1">
      {step && <TextBtn tone="muted" aria-label="ช่วงก่อน" onClick={() => period.setValue(stepPeriod(period.value, -1))} className={arrow}><IconChevronLeft size={20} /></TextBtn>}
      <TextBtn tone="inherit" aria-label="เลือกช่วงเวลา" onClick={() => setOpen(true)} className={`flex min-w-0 flex-1 items-center justify-center gap-1 rounded-xl text-base font-semibold ${isCurrent(period.value, period.today) || period.value.kind === "all" ? "text-ink" : "text-brand"}`}>
        <span className="min-w-0 truncate">{step ? anchorLabel(period.value, f) : period.error ? "เลือกช่วงเวลา" : rangeText(period.range, f)}</span>
        <IconChevronDown size={16} className="shrink-0 text-faint" />
      </TextBtn>
      {step && <TextBtn tone="muted" aria-label="ช่วงถัดไป" onClick={() => period.setValue(stepPeriod(period.value, 1))} className={arrow}><IconChevronRight size={20} /></TextBtn>}
      {children}
      {/* แถบนี้ค้างอยู่ใน z-30 — แผ่นที่วาดข้างในถูกแถบล่างทับ จึงต้องออกไปอยู่ที่ body */}
      {open && createPortal(
        <Modal title="ช่วงเวลา" onClose={() => setOpen(false)} footer={<Button tone="primary" className={BIG} onClick={() => setOpen(false)}>ตกลง</Button>}>
          <PeriodPicker value={period.value} onChange={period.setValue} today={period.today} label="" dateLabel={dateLabel} />
        </Modal>,
        document.body,
      )}
    </div>
  );
}

/** แถวติ๊กเลือก (ทั้งแถวแตะได้) — เคลียสำรองจ่าย · เลือกใบที่จะออก 50ทวิ */
export function CheckRow({ on, onChange, title, amount, sub }: { on: boolean; onChange: (on: boolean) => void; title: React.ReactNode; amount?: React.ReactNode; sub?: React.ReactNode }) {
  return (
    <label className="flex min-h-[52px] items-center gap-3 border-t border-line-soft py-2 first:border-t-0">
      <input type="checkbox" checked={on} onChange={(e) => onChange(e.target.checked)} className="shrink-0" />
      <span className="min-w-0 flex-1"><span className="block break-words text-ink">{title}</span>{sub && <span className="tnum block text-sm text-muted">{sub}</span>}</span>
      {amount !== undefined && <span className="tnum shrink-0 font-semibold text-ink">{amount}</span>}
    </label>
  );
}

/** เดือนเดียว ‹ งานภาษีของ ธ.ค. 69 › — เอกสารยื่นเป็นรายเดือนตามกฎหมาย (D201) */
export function MonthBar({ value, onChange, today, prefix = "" }: { value: string; onChange: (ym: string) => void; today: string; prefix?: string }) {
  const d = useDateFmt();
  const [open, setOpen] = useState(false);
  const arrow = "grid shrink-0 place-items-center";
  return (
    <div className="flex items-center gap-1">
      <TextBtn tone="muted" aria-label="เดือนก่อน" onClick={() => onChange(shiftMonthYM(value, -1))} className={arrow}><IconChevronLeft size={20} /></TextBtn>
      <TextBtn tone="inherit" aria-label="เลือกเดือน" onClick={() => setOpen(true)} className={`flex min-w-0 flex-1 items-center justify-center gap-1 rounded-xl text-base font-semibold ${value === today.slice(0, 7) ? "text-ink" : "text-brand"}`}>
        <span className="min-w-0 truncate">{prefix}{d.month(value)}</span>
        <IconChevronDown size={16} className="shrink-0 text-faint" />
      </TextBtn>
      <TextBtn tone="muted" aria-label="เดือนถัดไป" onClick={() => onChange(shiftMonthYM(value, 1))} className={arrow}><IconChevronRight size={20} /></TextBtn>
      {open && createPortal(
        <Modal title="เลือกเดือน" onClose={() => setOpen(false)} footer={<Button tone="primary" className={BIG} onClick={() => setOpen(false)}>ตกลง</Button>}>
          <TextInput type="month" aria-label="เดือน" value={value} onChange={(e) => e.target.value && onChange(e.target.value)} />
          <div className="mt-3"><Chips label="เลือกเร็ว" options={[{ value: today.slice(0, 7), label: "เดือนนี้" }, { value: shiftMonthYM(today.slice(0, 7), -1), label: "เดือนก่อน" }]} value={value} onChange={onChange} /></div>
        </Modal>,
        document.body,
      )}
    </div>
  );
}
