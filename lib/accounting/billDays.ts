/**
 * lib/accounting/billDays — จัดรายการบิลเป็นกลุ่มวันพร้อมยอดของวัน (ค้นบิลบนมือถือ · D251)
 * ★ ยอดวัน = `billTotals` ตัวเดียวกับยอดรวมของหน้า (ไม่นับยกเลิก/เช็คราคา/โอน) — ไม่มีสูตรใหม่
 */
import { billTotals, type BillTotalInput } from "./billTotals";

export type BillDay<T> = {
  date: string;
  rows: T[];
  /** รายรับ − รายจ่าย ของวัน · null = วันนั้นไม่มีรายรับ/รายจ่าย หรือยังโหลดไม่ครบวัน */
  net: number | null;
};

/**
 * `rows` เรียงวันที่ใหม่ → เก่ามาจาก server แล้ว · `more` = ยังมีแถวที่ไม่ได้โหลด
 * 🪤 วันสุดท้ายที่โหลดมาอาจมาไม่ครบ ⇒ ไม่บอกยอดวันนั้นจนกว่าจะโหลดครบ (ยอดขาดเงียบ ๆ แย่กว่าไม่มียอด)
 */
export function billDays<T extends BillTotalInput & { transaction_date?: unknown }>(rows: readonly T[], more: boolean): BillDay<T>[] {
  const out: BillDay<T>[] = [];
  for (const r of rows) {
    const date = String(r.transaction_date ?? "").slice(0, 10);
    const last = out[out.length - 1];
    if (last && last.date === date) last.rows.push(r);
    else out.push({ date, rows: [r], net: null });
  }
  out.forEach((d, i) => { if (!(more && i === out.length - 1)) d.net = billTotals(d.rows).incomeMinusExpense; });
  return out;
}

/** หัวกลุ่มวัน: วันนี้ · เมื่อวาน · นอกนั้นเป็นวันที่ */
export function dayLabel(date: string, today: string, yesterday: string, fmtDate: (iso: string) => string): string {
  return date === today ? "วันนี้" : date === yesterday ? "เมื่อวาน" : date ? fmtDate(date) : "ไม่มีวันที่";
}
