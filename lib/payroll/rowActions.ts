/**
 * lib/payroll/rowActions — ปุ่มของแถว/การ์ดในหน้าเงินเดือน (D244 รอบ 3)
 *
 * ★ ปุ่มแถวจอคอม · ปุ่มหลังการปัด · เมนู ⋮ วาดจากลิสต์เดียวกัน ห้ามเช็คสิทธิ์ซ้ำในคอมโพเนนต์
 * ★ ทุกบทบาทที่เข้าหน้าเงินเดือนได้ (`pay.read`) เขียนได้ด้วย (`pay.write`) — มีเทสคุมใน rowActions.test.ts
 *   ส่วนชุดอัตรา/การตั้งค่าอยู่ในแท็บที่เปิดได้เฉพาะ `pay.config`
 */
import type { RowAction } from "@/lib/shared/rowAction";

export type RateActionKey = "edit" | "delete";

/** ชุดอัตราตามกฎหมาย (แท็บตั้งค่าการคำนวณ) */
export function rateRowActions(canConfig: boolean): (RowAction & { key: RateActionKey })[] {
  if (!canConfig) return [];
  return [{ key: "edit", label: "แก้ไข" }, { key: "delete", label: "ลบ", tone: "danger" }];
}

export type PeriodActionKey = "edit" | "slip" | "remove";

/** ปัดขวา = เปิดสลิปของคนนั้น (เปิดเอกสารอย่างเดียว) */
export const PERIOD_LEAD: PeriodActionKey = "slip";
export const PERIOD_LOCKED_REASON = "งวดนี้ลงบัญชีแล้ว — ถอนการลงบัญชีก่อนถึงจะแก้ได้";

/** พนักงาน 1 คนในงวด (มือถือ · D251) — งวดที่ลงบัญชีแล้ว แก้/เอาออกไม่ได้ (server กันซ้ำอีกชั้น) */
export function periodRowActions(locked: boolean): (RowAction & { key: PeriodActionKey })[] {
  const reason = locked ? PERIOD_LOCKED_REASON : null;
  return [
    { key: "slip", label: "สลิป" },
    { key: "edit", label: "แก้ตัวเลข", reason },
    { key: "remove", label: "เอาออก", tone: "danger", reason },
  ];
}

export type EmployeeActionKey = "edit";

/** ปัดขวา = เปิดฟอร์มแก้ (เปิดฟอร์มอย่างเดียว) */
export const EMPLOYEE_LEAD: EmployeeActionKey = "edit";

/** พนักงาน (มือถือ · D251) — ไม่มีปุ่มลบโดยตั้งใจ: มีประวัติเงินเดือนผูกอยู่ ใช้ "พ้นสภาพ" แทน */
export function employeeRowActions(): (RowAction & { key: EmployeeActionKey })[] {
  return [{ key: "edit", label: "แก้ไข" }];
}
