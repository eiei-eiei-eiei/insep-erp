"use client";

import { useState } from "react";
import { Field, NumBox, Select, TextBtn, Help } from "@/lib/shared/ui";
import { Button } from "@/lib/shared/page";
import { usePhone } from "@/lib/shared/usePhone";
import { ratesOn } from "@/lib/payroll/sso";
import { allowanceRows, capsOf, copyAllowance, normalizeAllowance, overCapRows, previousAllowanceYear } from "@/lib/payroll/allowance";
import type { PayRates, TaxAllowance } from "@/lib/payroll/types";

/**
 * ค่าลดหย่อนรายคน แยกปีภาษี (D242) — กรอกตามแบบ ล.ย.01 ที่พนักงานยื่น
 * ★ กรอกเกินเพดานได้ แต่บอกข้างล่างว่าใช้ได้แค่ไหน (เจ้าของตัดสิน Q3)
 * 🚨 ไม่มีช่องประกันสังคมโดยตั้งใจ — ระบบนับจากยอดที่หักจริง
 */

type NumKey = Exclude<keyof TaxAllowance, "v" | "spouseNoIncome" | "outside" | "spouse" | "child" | "parent" | "otherIncome">;
type FieldDef = { key: NumKey; label: string };

const FAMILY: FieldDef[] = [
  { key: "children", label: "บุตร (คน)" },
  { key: "childrenPlus", label: "บุตรคนที่ 2 ขึ้นไป เกิดตั้งแต่ 2561 (คน)" },
  { key: "parents", label: "พ่อแม่ที่ดูแล (คน)" },
  { key: "disabled", label: "ผู้พิการที่ดูแล (คน)" },
];
const MONEY: FieldDef[] = [
  { key: "insLife", label: "ประกันชีวิต" },
  { key: "insHealth", label: "ประกันสุขภาพตนเอง" },
  { key: "insHealthParent", label: "ประกันสุขภาพพ่อแม่" },
  { key: "pension", label: "ประกันบำนาญ" },
  { key: "pvd", label: "กองทุนสำรองเลี้ยงชีพ" },
  { key: "rmf", label: "RMF" },
  { key: "esg", label: "Thai ESG" },
  { key: "homeLoan", label: "ดอกเบี้ยบ้าน" },
  { key: "donation", label: "บริจาคทั่วไป (ที่จ่ายแล้ว)" },
  { key: "donation2x", label: "บริจาคลดได้ 2 เท่า (ยอดที่จ่าย)" },
];
const OUTSIDE = [
  { key: "income", label: "เงินได้" },
  { key: "sso", label: "ประกันสังคมที่หัก" },
  { key: "wht", label: "ภาษีที่หัก" },
] as const;

export function TaxAllowanceEditor({
  value,
  onChange,
  rates,
  today,
}: {
  value: Record<string, TaxAllowance>;
  onChange: (v: Record<string, TaxAllowance>) => void;
  rates: PayRates[];
  today: string;
}) {
  const phone = usePhone();
  const thisYear = Number(today.slice(0, 4)) + 543;
  const [year, setYear] = useState(String(thisYear));
  const years = [...new Set([...Object.keys(value), String(thisYear), String(thisYear + 1)])].sort();
  const rate = ratesOn(rates, `${Number(year) - 543}-12-31`);
  const caps = capsOf(rate ?? {});
  const a = normalizeAllowance(value[year], caps);
  const prevYear = previousAllowanceYear(value, year);

  const put = (next: TaxAllowance | undefined) => {
    const all = { ...value };
    if (next) all[year] = { ...next, v: 2 }; else delete all[year];
    onChange(all);
  };
  const setNum = (key: NumKey, v: number | "") => {
    const next = { ...a };
    if (v === "") delete next[key]; else next[key] = v;
    put(next);
  };
  // ไม่รู้เงินได้ทั้งปีที่หน้านี้ จึงตรวจแค่เพดานที่เป็นบาท — เพดานที่เป็น % บอกในหน้างวด
  const over = rate && a ? overCapRows(allowanceRows(a, rate, Infinity, 0, 0)) : [];

  // มือถือ: ชื่อซ้าย ช่องขวา (17 ช่องเรียงแบบชื่ออยู่บนยาวเกือบเท่าตัว · D251)
  const num = (d: FieldDef) => phone ? (
    <label key={d.key} className="flex items-center gap-3 text-sm text-ink">
      <span className="min-w-0 flex-1">{d.label}</span>
      <NumBox value={a?.[d.key] ?? ""} blankZero onChange={(v) => setNum(d.key, v)} className="max-w-[8.5rem] shrink-0" />
    </label>
  ) : (
    <Field key={d.key} label={d.label}>
      <NumBox value={a?.[d.key] ?? ""} blankZero onChange={(v) => setNum(d.key, v)} />
    </Field>
  );

  return (
    <section className="mt-4 rounded-lg border border-line p-3">
      <div className="mb-3 flex flex-wrap items-end gap-3">
        <div className="mr-auto flex items-center gap-1.5 text-sm font-semibold text-ink">
          ค่าลดหย่อนภาษี
          <Help>
            กรอกตามแบบ ล.ย.01 ที่พนักงานยื่น แยกเป็นรายปี · ระบบประมาณเงินได้ทั้งปีแล้วเฉลี่ยภาษีลงแต่ละงวด
            งวดสุดท้ายของปีปรับให้เท่าภาษีจริง
          </Help>
        </div>
        <div className="w-32">
          <Field label="ปีภาษี (พ.ศ.)">
            <Select value={year} onChange={(e) => setYear(e.target.value)}>
              {years.map((y) => <option key={y} value={y}>{y}{value[y] ? "" : " (ยังไม่กรอก)"}</option>)}
            </Select>
          </Field>
        </div>
      </div>

      {!a ? (
        <div className="rounded-lg bg-warn-bg px-3 py-2 text-sm text-warn">
          ยังไม่ได้กรอกปี {year} — ตอนนี้คิดให้แค่ลดหย่อนส่วนตัวกับประกันสังคม
          <div className="mt-2 flex flex-wrap gap-2">
            {prevYear && (
              <Button tone="secondary" size="sm" onClick={() => put(copyAllowance(value[prevYear], caps))}>
                คัดลอกจากปี {prevYear}
              </Button>
            )}
            <Button tone="secondary" size="sm" onClick={() => put({ v: 2 })}>
              {prevYear ? "กรอกใหม่" : "เริ่มกรอก"} / ไม่มีรายการเพิ่ม
            </Button>
          </div>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="ส่วนตัว">
              <NumBox
                value={a.personal ?? ""}
                placeholder={rate ? rate.personalAllowance.toLocaleString() : undefined}
                onChange={(v) => setNum("personal", v)}
              />
            </Field>
            <label className="flex items-center gap-2 text-sm sm:mt-5 pointer-coarse:min-h-[44px]">
              <input
                type="checkbox"
                checked={a.spouseNoIncome ?? false}
                onChange={(e) => put({ ...a, spouseNoIncome: e.target.checked })}
              />
              คู่สมรสไม่มีเงินได้
            </label>
            {FAMILY.map(num)}
          </div>

          <p className="mb-2 mt-4 text-xs text-muted">
            ยอดที่จ่ายทั้งปี (บาท) · <b className="text-warn">ไม่ต้องกรอกประกันสังคม ระบบนับจากยอดที่หักจริงให้แล้ว</b>
          </p>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {MONEY.map(num)}
            {num({ key: "other", label: "อื่น ๆ (ไม่รวมประกันสังคม)" })}
          </div>

          <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field
              label="โบนัส / เงินพิเศษที่คาดว่าจะได้ทั้งปี"
              help={<>กรอกเพื่อเฉลี่ยภาษีของโบนัสไว้ล่วงหน้าทุกเดือน · เว้นว่าง = หักภาษีของโบนัสทั้งก้อนในเดือนที่จ่าย ·
                สิ้นปีระบบใช้ยอดที่จ่ายจริงเสมอ</>}
            >
              <NumBox value={a.expectedBonus ?? ""} blankZero onChange={(v) => setNum("expectedBonus", v)} />
            </Field>
          </div>

          <details className="mt-3" open={Boolean(a.outside)}>
            <summary className="cursor-pointer text-sm text-muted pointer-coarse:min-h-[44px]">
              เงินเดือนปีนี้ที่กิจการจ่ายไปแล้ว แต่ไม่มีงวดในระบบ
            </summary>
            <p className="mb-2 mt-1 text-xs text-muted">
              ใช้เมื่อเริ่มใช้แอปกลางปี — กรอกยอดรวมของเดือนที่ไม่มีในระบบเท่านั้น (เดือนที่มีงวดแล้วห้ามนับซ้ำ)
            </p>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              {OUTSIDE.map((o) => (
                <Field key={o.key} label={o.label}>
                  <NumBox
                    value={a.outside?.[o.key] ?? ""}
                    blankZero
                    onChange={(v) => {
                      put({ ...a, outside: { income: 0, sso: 0, wht: 0, ...a.outside, [o.key]: v === "" ? 0 : v } });
                    }}
                  />
                </Field>
              ))}
            </div>
          </details>

          {over.length > 0 && (
            <ul className="mt-3 list-disc space-y-0.5 rounded-lg bg-warn-bg py-2 pl-7 pr-3 text-sm text-warn">
              {over.map((r) => (
                <li key={r.key}>{r.label} กรอก {r.entered.toLocaleString()} ใช้ลดหย่อนได้ {r.used.toLocaleString()} (เกินเพดาน)</li>
              ))}
            </ul>
          )}
          <TextBtn tone="crit" className="mt-3 text-xs hover:underline" onClick={() => put(undefined)}>
            ล้างค่าลดหย่อนปี {year}
          </TextBtn>
        </>
      )}
    </section>
  );
}
