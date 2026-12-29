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
