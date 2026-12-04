/**
 * D209 — คัดบรรทัดบิลไม่มี VAT ที่ `in_vat ≠ ex_vat` (ข้อมูลเก่าก่อน D207) ว่าบิลไหนแก้ `in_vat = ex_vat` ได้เลย
 * (ตัวช่วยล้วน ๆ ไม่มี side effect · เทสได้ · ใช้โดย `scripts/audit-d209-invat.ts`)
 *
 * ที่มา: ก่อน D207 ทุกช่องทาง (ฟอร์ม · connector · ระบบเดิม GAS) เก็บ in_vat = round2(ex_vat × 1.07) แม้บิลไม่มี VAT
 *   ⇒ ex_vat คือราคาที่พิมพ์ (ถูก) · in_vat เป็นแค่ค่าแสดงที่ผิด · ยอดบิลไม่ได้ใช้ in_vat เลย
 *
 * 🚨 ห้ามแก้เหมาทุกแถว — บิลที่โดนบั๊ก D188 ("รวม VAT แต่ไม่ติ๊ก VAT") กลับด้านกัน:
 *    in_vat = ราคาที่พิมพ์จริง · ex_vat = in ÷ 1.07 (ยอดบิลต่ำไป 6.54%) และ**ยังรอผู้ใช้เทียบใบจริง**
 *    แก้ in_vat = ex_vat ⇒ ราคาจริงหายไปจาก DB ⇒ ทั้งบิลต้องกันออกไปให้คนดู
 * ★ ตัดสินด้วย `classifyItem` ของ D188 ตัวเดิม (ไม่เขียนเกณฑ์ 1.07 ซ้ำอีกชุด)
 */
import { classifyItem } from "./d188-suspects";

/** กลุ่มของทั้งบิล */
export type BillPlan =
  /** ทุกบรรทัดที่ไม่เท่ากันเป็นแบบ in = ex × 1.07 (ex คือต้นฉบับ) ⇒ แก้ได้ */
  | "fix"
  /** in_vat ว่าง (0) แต่ ex_vat มีค่า — ไม่ใช่ ×1.07 แต่ in = ex ก็ถูกความหมาย ⇒ แก้ได้ (แยกนับให้เห็น) */
  | "fix_zero"
  /** มีบรรทัดที่ดูเหมือนบั๊ก D188 (in คือต้นฉบับ) ⇒ ห้ามแก้ ให้คนเทียบใบจริง */
  | "d188"
  /** มีบรรทัดที่แยกไม่ได้ว่าช่องไหนต้นฉบับ / เลขไม่เข้าสูตรทั้งสองทาง ⇒ ไม่แก้ ให้คนดู */
  | "unknown"
  /** บิลจากแอปขาย — ฝั่งขายตั้ง in = ex เองเมื่อไม่จด VAT · ไม่เท่ากันแปลว่ามีเหตุอื่น ⇒ ไม่แก้ */
  | "sales";

export const PLAN_LABEL: Record<BillPlan, string> = {
  fix: "แก้ได้ (in = ex×1.07)",
  fix_zero: "แก้ได้ (in_vat ว่าง)",
  d188: "ห้ามแก้ — สงสัยบั๊ก D188 ต้องเทียบใบจริง",
  unknown: "ไม่แก้ — ตัดสินไม่ได้ ให้คนดู",
  sales: "ไม่แก้ — บิลจากแอปขาย ให้คนดู",
};

/** แผนที่แก้อัตโนมัติได้ */
export const FIXABLE: readonly BillPlan[] = ["fix", "fix_zero"];

const same = (a: number, b: number) => Math.abs(a - b) < 0.005;
const r2 = (v: number) => Math.round((v + Number.EPSILON) * 100) / 100;

/** บรรทัดนี้ต้องแก้ไหม (in_vat ≠ ex_vat ระดับสตางค์) */
export function lineMismatch(inVat: number, exVat: number): boolean {
  return !same(Number(inVat) || 0, Number(exVat) || 0);
}

type LineKind = "fix" | "zero" | "d188" | "unknown";

/** ชนิดของบรรทัดที่ไม่เท่ากัน */
export function lineKind(inVat: number, exVat: number): LineKind {
  const i = Number(inVat) || 0;
  const e = Number(exVat) || 0;
  if (i === 0 && e > 0) return "zero";
  const v = classifyItem(i, e);
  if (v === "normal") return "fix";
  if (v === "sure" || v === "likely") return "d188";
  return "unknown";
}

/**
 * กลุ่มของทั้งบิล = บรรทัดที่อันตรายที่สุดชนะ
 * 🪤 ดูทุกบรรทัดของบิล ไม่ใช่เฉพาะบรรทัดที่ไม่เท่ากัน — บิลที่มีบรรทัด D188 แม้บรรทัดเดียว ต้องกันออกทั้งใบ
 *    (ผู้ใช้จะเปิดแก้ทั้งบิลจากใบเสร็จ ไม่ใช่ทีละบรรทัด)
 */
export function billPlan(source: string | null, lines: { in_vat: number; ex_vat: number }[]): BillPlan {
  if (source === "sales") return "sales";
  const bad = lines.filter((l) => lineMismatch(l.in_vat, l.ex_vat));
  /**
   * connector (source = 'claude') ไม่เคยมีบั๊ก D188 — บิลไม่มี VAT ใช้โหมด "ex" เสมอ ⇒ ex_vat = ราคาที่พิมพ์แน่นอน
   * (lib/connector/bill.ts ก่อน D207: `const mode = hasVat ? d.price_mode : "ex"`) ⇒ in = round2(ex × 1.07) คือแบบ D207 แท้
   * ★ แก้เคสกำกวมที่ตัวเลขอย่างเดียวแยกไม่ได้ เช่น 739.65 ↔ 791.43 (TR-20261029-0007)
   */
  if (source === "claude" && bad.length && bad.every((l) => Number(l.in_vat) === 0 || same(Number(l.in_vat), r2(Number(l.ex_vat) * 1.07)))) {
    return bad.some((l) => Number(l.in_vat) !== 0) ? "fix" : "fix_zero";
  }
  const kinds = bad.map((l) => lineKind(l.in_vat, l.ex_vat));
  if (kinds.includes("d188")) return "d188";
  if (kinds.includes("unknown")) return "unknown";
  if (kinds.includes("fix")) return "fix";
  return "fix_zero";
}
