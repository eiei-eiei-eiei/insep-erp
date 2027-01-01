/**
 * lib/payroll/filingTasks — เอกสารยื่นเป็น "งานของงวด" (มือถือ · D251)
 *
 * ★ ข้อความ/สถานะเท่านั้น — ยอดทุกตัวมาจาก `filings.ts` (ค่าที่แช่ไว้)
 * "ยื่นแล้ว" = แถวใน `tax_filings` (0146) ที่ผู้ใช้กดเอง — คนละเรื่องกับ "ลงบัญชีแล้ว" และ "เปิดเอกสารแล้ว"
 * 🚨 ไม่มีแถว = "ยังไม่ได้บันทึกว่ายื่น" ห้ามขึ้น "ค้างยื่น/เลยกำหนด": เดือนเก่าก่อนมีปุ่มนี้ยื่นไปแล้วแต่ไม่เคยถูกจด
 */
import { RD_ONLINE_UNTIL, rdOnlineExtended, type FilingMethod } from "@/lib/shared/filingMethod";
import { nextMonth } from "@/lib/shared/period";
import { countsForFiling, type PeriodFilingStatus } from "./filings";

export type FilingDoc = "pnd1" | "sso110" | "pnd1k" | "wht50";

const AFTER = "ของเดือนถัดจากเดือนที่จ่าย";
/**
 * กำหนดยื่นตามวิธียื่นของกิจการ (ตั้งค่า → กิจการ) — นับจาก**เดือนที่จ่าย** จึงบอกเป็นหลัก ไม่คำนวณเป็นวันที่ให้
 * 🚨 บอกวันของออนไลน์ได้เฉพาะเท่าที่มีประกาศรองรับ — ไม่รู้ = บอกวันตามกฎหมายซึ่งเร็วกว่าเสมอ (D95)
 * · ภ.ง.ด.1: ออนไลน์ +8 วัน เฉพาะแบบที่ครบกำหนดก่อนสิทธิหมด (`RD_ONLINE_UNTIL`)
 * · สปส.1-10: ยื่นผ่าน e-Service + จ่ายผ่าน e-Payment ได้อีก 7 วันทำการ (ประกาศกระทรวงแรงงาน · งวด ม.ค. 2568 – ธ.ค. 2572)
 * · ภ.ง.ด.1ก: ครบกำหนดเดือน ก.พ. เสมอ = พ้นสิทธิรอบปัจจุบันแล้ว ต้องรอประกาศต่ออายุ
 */
export function filingDue(doc: FilingDoc, o: { method: FilingMethod | null; payMonth: string; day: (iso: string) => string }): string {
  const online = o.method === "efiling";
  switch (doc) {
    case "pnd1": {
      if (!online) return `กำหนดยื่นกระดาษ ภายในวันที่ 7 ${AFTER}`;
      return rdOnlineExtended(`${nextMonth(o.payMonth)}-07`)
        ? `กำหนดยื่นออนไลน์ ภายในวันที่ 15 ${AFTER}`
        : `กำหนดยื่น ภายในวันที่ 7 ${AFTER} (ออนไลน์ถึงวันที่ 15 ประกาศไว้ถึง ${o.day(RD_ONLINE_UNTIL)} — เช็กประกาศต่ออายุก่อน)`;
    }
    case "sso110":
      return `กำหนดยื่น ภายในวันที่ 15 ${AFTER}${online ? " (ยื่นและจ่ายออนไลน์ได้อีก 7 วันทำการ)" : ""}`;
    case "pnd1k":
      return `กำหนดยื่น ภายในเดือน ก.พ. ของปีถัดไป${online ? " (ออนไลน์ถึง 8 มี.ค. ได้เมื่อมีประกาศต่ออายุ)" : ""}`;
    case "wht50":
      return "ให้พนักงานภายใน 15 ก.พ. ของปีถัดไป";
  }
}
/** ยังไม่ได้ตั้งวิธียื่น = ระบบเลือกกำหนดกระดาษให้ (เร็วกว่า) ต้องบอกว่าเลือกอะไรและเปลี่ยนที่ไหน (D92) */
export const filingMethodHint = (m: FilingMethod | null): string | null =>
  m === null ? "ยังไม่ได้ตั้งวิธียื่น จึงใช้กำหนดของกระดาษ — ถ้ายื่นออนไลน์ ตั้งที่ ตั้งค่า → กิจการ → วิธียื่นแบบภาษี" : null;

/** เอกสารที่กด "ยื่นแล้ว" ได้ — 50 ทวิ ไม่ใช่แบบที่ยื่นราชการ (ให้พนักงาน) */
export const FILED_DOCS = ["pnd1", "sso110", "pnd1k"] as const;
export type FiledDoc = (typeof FILED_DOCS)[number];
export const FILED_LABEL: Record<FiledDoc, string> = { pnd1: "ภ.ง.ด.1", sso110: "สปส.1-10", pnd1k: "ภ.ง.ด.1ก" };
export type DocFiling = { kind: FiledDoc; period: string; filedOn: string | null };
export const isFiledDoc = (d: FilingDoc): d is FiledDoc => (FILED_DOCS as readonly string[]).includes(d);

/** งวดที่เก็บใน DB: รายเดือน = 'yyyy-MM' · ภ.ง.ด.1ก = 'yyyy' (ค.ศ. ทั้งคู่) */
export const filedPeriodOf = (doc: FiledDoc, periodId: string, year: number) => (doc === "pnd1k" ? String(year) : periodId.replace(/^PR-/, ""));
export const filingOf = (list: readonly DocFiling[], kind: FiledDoc, period: string) => list.find((f) => f.kind === kind && f.period === period) ?? null;

export const UNFILE_REASON = "ถอนการบันทึกยื่นได้เฉพาะหัวหน้าฝ่ายบุคคลหรือเจ้าของ";
export function filedOnError(date: string, today: string): string | null {
  if (!date) return "เลือกวันที่ยื่น";
  return date > today ? "วันที่ยื่นเป็นวันล่วงหน้าไม่ได้" : null;
}

/** ก่อนถอนการลงบัญชี: งวดนี้อยู่ในแบบไหนที่ยื่นไปแล้วบ้าง — "" = ไม่มี (แก้ตัวเลขแล้วแบบที่ยื่นไปจะไม่ตรง) */
export function filedBeforeUnpost(list: readonly DocFiling[], periodId: string): string {
  const year = Number(periodId.slice(3, 7));
  const hit = FILED_DOCS.filter((k) => filingOf(list, k, filedPeriodOf(k, periodId, year)));
  return hit.length === 0 ? "" : `งวดนี้บันทึกว่ายื่น ${hit.map((k) => FILED_LABEL[k]).join(" · ")} แล้ว — ถ้าแก้ตัวเลข แบบที่ยื่นไปจะไม่ตรง ต้องยื่นเพิ่มเติม`;
}

/** งวดที่ยังไม่ลงบัญชีสักขา — ไม่มีตัวเลขให้ยื่น ต้องบอก ไม่ใช่หายไปเงียบ ๆ (D81) */
export function draftNotice(periods: readonly { status: PeriodFilingStatus; year: number; month: number }[], monthOf: (p: { year: number; month: number }) => string): string | null {
  const draft = periods.filter((p) => !countsForFiling(p.status));
  if (draft.length === 0) return null;
  return `งวด ${draft.map(monthOf).join(" · ")} ยังไม่ลงบัญชี — เอกสารนับเฉพาะงวดที่ลงบัญชีแล้ว`;
}

/** 50 ทวิ: ออกแล้วกี่คนจากทั้งหมดที่มีงวดในปีนั้น (ใบของคนที่ไม่มีงวดในปีไม่นับ) */
export function certProgress(empIds: readonly string[], certs: readonly { empId: string }[]): { done: number; total: number } {
  const all = new Set(empIds), have = new Set(certs.map((c) => c.empId));
  return { done: [...all].filter((id) => have.has(id)).length, total: all.size };
}
