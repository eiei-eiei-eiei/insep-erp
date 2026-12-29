/**
 * lib/production/rowActions — ปุ่มต่อ 1 รายการของหน้าผลิต (D244 รอบ 3)
 *
 * ★ ที่เดียวที่ตัดสินว่า "คนนี้ กดอะไรกับรายการนี้ได้" — ตารางจอคอม · ปุ่มหลังการปัด · ปุ่ม ⋮ วาดจากลิสต์นี้เหมือนกัน
 *   · ดูอย่างเดียว (มี `prod.read` ไม่มี `prod.write`) = ไม่มีปุ่ม/ไม่มีฟอร์มกรอก + ประโยคเดียวใต้แท็บบอกเหตุผล
 *   · มี `prod.write` แต่ไม่มี `prod.config` = ปุ่มที่กระทบเลขยื่นสรรพสามิตเป็นสีเทา + เหตุผลบนจอ (D83/D86)
 * 🚨 ด่านจริงคือ `entity_guard` / RLS ฝั่ง DB — ที่นี่คือจอ
 */
import { capHolderText } from "@/lib/shared/roles";
import type { RowAction } from "@/lib/shared/rowAction";

/** ประโยคใต้แท็บของคนที่ดูได้อย่างเดียว · null = บันทึกได้ ไม่ต้องบอกอะไร */
export function prodReadOnlyText(canWrite: boolean): string | null {
  return canWrite ? null : `ดูได้อย่างเดียว — บันทึก แก้ไข หรือลบ ได้เฉพาะ ${capHolderText("prod.write")}`;
}

export type LogActionKey = "edit" | "delete";
/** รายการในสมุด (วัตถุดิบ · ริน · บรรจุ/จ่าย · ค่าวัดหมัก · ทะเบียน): แก้ไข · ลบ */
export function logRowActions(canWrite: boolean): RowAction<LogActionKey>[] {
  if (!canWrite) return [];
  return [
    { key: "edit", label: "แก้ไข" },
    { key: "delete", label: "ลบ", tone: "danger" },
  ];
}

/**
 * แถวปรุงที่ระบบสร้างจากล็อตกลั่นซ้ำ แก้/ลบที่แท็บปรุงไม่ได้ (D94) — ปุ่มเทา + บอกว่าต้องไปกดที่ไหน
 * เปิดให้แก้สองทาง = เลขในล็อตกับเลขบนฟอร์ม ภส. เถียงกันโดยไม่มีอะไรฟ้อง
 */
export const FROM_REDISTILL = "แถวนี้มาจากล็อตกลั่นซ้ำ — แก้หรือลบที่แท็บ กลั่นซ้ำ";
export function diluteRowActions(r: { redistill_lot?: unknown }, canWrite: boolean): RowAction<LogActionKey>[] {
  return logRowActions(canWrite).map((a) => ({ ...a, reason: r.redistill_lot ? FROM_REDISTILL : null }));
}

/** รายการที่ลบได้อย่างเดียว (batch หมัก · ค่าระหว่างกลั่น) */
export function deleteOnlyActions(canWrite: boolean, label = "ลบ"): RowAction<"delete">[] {
  return canWrite ? [{ key: "delete", label, tone: "danger" }] : [];
}

/** รอบของล็อตกลั่นซ้ำ — ล็อตที่ปิดแล้วไม่มีปุ่ม (ประโยคใต้รายการบอกให้ถอนการปิดก่อน) */
export function redistillRoundActions(closed: boolean, canWrite: boolean): RowAction<LogActionKey>[] {
  return closed ? [] : logRowActions(canWrite);
}

/**
 * ถอนการปิด batch — DB ต้องใช้ `prod.config` (ตัวเลขนี้ใช้ยื่นสรรพสามิต · `fn_reopen_distill_batch`)
 * · null = ไม่แสดงการ์ดเลย (ดูอย่างเดียว) · reason = ปุ่มเทา + เหตุผล
 */
export function reopenBatchState(canWrite: boolean, canConfig: boolean): { reason: string | null } | null {
  if (!canWrite) return null;
  return { reason: canConfig ? null : `ถอนการปิด batch ได้เฉพาะ ${capHolderText("prod.config")} (ตัวเลขนี้ใช้ยื่นสรรพสามิต)` };
}
