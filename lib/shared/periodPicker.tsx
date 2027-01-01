"use client";

/**
 * PeriodPicker — ตัวเลือกช่วงเวลาตัวเดียวทั้งแอป (D201)
 *
 * ปุ่ม: [วันนี้] · เดือนนี้ · ปีนี้ · ทั้งหมด · เลือกเอง  + ลูกศร ‹ › เลื่อนวัน/เดือน/ปี
 * ★ ตรรกะทั้งหมดอยู่ใน `periodRange.ts` (มีเทส) — ไฟล์นี้วาดอย่างเดียว
 * ★ แต่ละแท็บถือค่าของตัวเอง (ผู้ใช้เลือกข้อ 2ข) ⇒ ใช้ `usePeriod()` ในแท็บนั้น ๆ
 * ★ ปุ่ม "เดือนนี้/ปีนี้/วันนี้" สว่างเฉพาะตอนที่ดูปัจจุบันจริง — เลื่อนไปเดือนก่อนแล้ว
 *   ป้ายข้างลูกศรสว่างแทน (ไม่ให้ปุ่ม "เดือนนี้" สว่างค้างตอนดูเดือนอื่น)
 */

import { useMemo, useState } from "react";
import { useDateFmt } from "./dateFormatContext";
import { TextInput, TOUCH_44, toggleCls } from "./ui";
import {
  anchorLabel, canStep, initialPeriod, isCurrent, periodError, periodRange, pickPeriod, rangeText, shiftMonthYM, stepPeriod,
  type DateRange, type PeriodKind, type PeriodValue,
} from "./periodRange";

const LABEL: Record<Exclude<PeriodKind, "custom">, string> = {
  day: "วันนี้",
  month: "เดือนนี้",
  year: "ปีนี้",
  all: "ทั้งหมด",
};

const STEP_UNIT: Record<"day" | "month" | "year", string> = { day: "วัน", month: "เดือน", year: "ปี" };

/**
 * ค่าของตัวเลือก + ช่วงวันที่ที่ได้ · `clampToToday` = ตัดปลายช่วงไม่ให้เกินวันนี้ (บาร์ · เทียบ ▲▼ ยาวเท่ากัน)
 */
export function usePeriod(today: string, opts: { initial?: PeriodKind; clampToToday?: boolean } = {}) {
  const initial = opts.initial ?? "month";
  const [opened] = useState(today);
  // null = ผู้ใช้ยังไม่ได้เลือกเอง ⇒ ตามค่าตั้งต้น (จอที่ตั้งต้นต่างกันบนมือถือ: `usePhone` เพิ่งรู้หลังวาดครั้งแรก)
  const [picked, setValue] = useState<PeriodValue | null>(null);
  const value = useMemo(() => picked ?? initialPeriod(opened, initial), [picked, opened, initial]);
  const clamp = opts.clampToToday ? today : undefined;
  const range: DateRange = useMemo(() => periodRange(value, clamp), [value, clamp]);
  const error = periodError(value);
  return { value, setValue, range, error, today };
}

export function PeriodPicker({
  value,
  onChange,
  today,
  withDay = false,
  label = "ช่วงเวลา:",
  showRange = true,
  dateLabel,
  clampToToday = false,
  strip = false,
}: {
  value: PeriodValue;
  onChange: (v: PeriodValue) => void;
  today: string;
  /** บาร์ — มีปุ่ม "วันนี้" (ผู้ใช้เลือกข้อ 3ข) */
  withDay?: boolean;
  label?: string;
  /** บรรทัด "ช่วงที่ดู: …" ใต้ปุ่ม */
  showRange?: boolean;
  /** บอกว่ากรองด้วยวันที่อะไร เช่น "วันขาย" · "วันที่รายการ" */
  dateLabel?: string;
  /** ให้ป้าย "ช่วงที่ดู" ตรงกับ `usePeriod({ clampToToday })` */
  clampToToday?: boolean;
  /** มือถือ (D248): ชิปแถวเดียวเลื่อนข้างได้ · เดือนที่ดูอยู่แถวถัดไป — ไม่ตกบรรทัดกินครึ่งจอ */
  strip?: boolean;
}) {
  const d = useDateFmt();
  const f = { fmt: d.fmt, date: d.date, month: d.month };
  const kinds: Exclude<PeriodKind, "custom">[] = withDay ? ["day", "month", "year", "all"] : ["month", "year", "all"];
  const err = periodError(value);
  const range = periodRange(value, clampToToday ? today : undefined);
  const current = isCurrent(value, today);

  // D229 — ชิป/ลูกศรมาจากตัวกลาง (จอสัมผัส 44×44 · จอคอมหน้าตาเดิม)
  const chip = (on: boolean) => toggleCls("chip", on);
  const arrow = `rounded border border-line px-2.5 py-1 text-muted hover:bg-raised ${TOUCH_44}`;

  const chips = (
    <>
        {kinds.map((k) => {
          const on = value.kind === k && (k === "all" || current);
          return (
            <button key={k} type="button" onClick={() => onChange(pickPeriod(k, today))} aria-pressed={on} className={chip(on)}>
              {LABEL[k]}
            </button>
          );
        })}
        <button
          type="button"
          onClick={() => onChange(pickPeriod("custom", today, value))}
          aria-pressed={value.kind === "custom"}
          className={chip(value.kind === "custom")}
        >
          เลือกเอง
        </button>
    </>
  );
  const rest = (
    <>
        {canStep(value) && (
          <span className="flex items-center gap-1">
            <button type="button" onClick={() => onChange(stepPeriod(value, -1))} aria-label={`${STEP_UNIT[value.kind as "day"]}ก่อน`} className={arrow}>‹</button>
            <span className={`min-w-[5.5rem] text-center font-medium ${current ? "text-ink" : "rounded-full border border-brand-line bg-brand-soft px-2 py-0.5 text-brand"}`}>
              {anchorLabel(value, f)}
            </span>
            <button type="button" onClick={() => onChange(stepPeriod(value, 1))} aria-label={`${STEP_UNIT[value.kind as "day"]}ถัดไป`} className={arrow}>›</button>
          </span>
        )}

        {value.kind === "custom" && (
          <span className="flex flex-wrap items-center gap-1">
            จาก
            <div className="w-40"><TextInput type="date" aria-label="วันเริ่ม" value={value.from} onChange={(e) => onChange({ ...value, from: e.target.value })} className="py-1" /></div>
            ถึง
            <div className="w-40"><TextInput type="date" aria-label="วันสุดท้าย" value={value.to} onChange={(e) => onChange({ ...value, to: e.target.value })} className="py-1" /></div>
          </span>
        )}
    </>
  );

  return (
    <div>
      {strip ? (
        <>
          <div role="group" aria-label="ช่วงเวลา" className="tabbar flex gap-1.5 overflow-x-auto overscroll-x-contain text-sm [&>*]:shrink-0 [&>*]:whitespace-nowrap">{chips}</div>
          {value.kind !== "all" && <div className="mt-1.5 text-sm">{rest}</div>}
        </>
      ) : (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          {label && <span className="text-faint">{label}</span>}
          {chips}
          {rest}
        </div>
      )}
      {showRange && !err && (
        <p className="mt-1 text-xs text-faint">
          ช่วงที่ดู: {rangeText(range, f)}
          {dateLabel ? ` · นับตาม${dateLabel}` : ""}
          {value.kind === "custom" ? " · เว้นช่องไหนว่าง = ไม่จำกัดด้านนั้น" : ""}
        </p>
      )}
      {err && <p className="mt-1 text-sm text-warn">{err}</p>}
    </div>
  );
}

/**
 * MonthStepper — เลือก "เดือนเดียว" (‹ เดือน ›) สำหรับหน้าที่**ต้อง**เป็นรายเดือนตามกฎหมาย
 * (เอกสารสรรพากร ภพ.30/ภงด. · ฟอร์ม ภส.) — จงใจไม่ใช้ PeriodPicker เพราะ "ปีนี้/ทั้งหมด" ยื่นไม่ได้
 * ★ D201: เดิมอยู่บนหัวหน้าบัญชีและคุมทุกแท็บ → ย้ายมาอยู่ในแท็บที่ใช้มันจริง
 */
export function MonthStepper({ value, onChange, label = "เดือนภาษี:", today }: { value: string; onChange: (ym: string) => void; label?: string; today: string }) {
  const d = useDateFmt();
  const arrow = `rounded border border-line px-2.5 py-1 text-muted hover:bg-raised ${TOUCH_44}`;
  const thisMonth = today.slice(0, 7);
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      {label && <span className="text-faint">{label}</span>}
      <button type="button" onClick={() => onChange(shiftMonthYM(value, -1))} aria-label="เดือนก่อน" className={arrow}>‹</button>
      <div className="w-40"><TextInput type="month" aria-label="เดือน" value={value} onChange={(e) => e.target.value && onChange(e.target.value)} className="py-1" /></div>
      <button type="button" onClick={() => onChange(shiftMonthYM(value, 1))} aria-label="เดือนถัดไป" className={arrow}>›</button>
      <span className="font-medium text-ink">{d.month(value)}</span>
      {value !== thisMonth && (
        <button type="button" onClick={() => onChange(thisMonth)} className={toggleCls("chip", false)}>กลับเดือนนี้</button>
      )}
    </div>
  );
}
