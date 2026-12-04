/**
 * lib/accounting/billSearch — D201 ค้นบิลฝั่ง server ทั้งช่วงเวลา
 *
 * ต้นเรื่อง: ผู้ใช้เห็น "แสดง 500 รายการแรก" + "ยอดนี้นับเฉพาะ 500 รายการแรกที่โหลดมา"
 * · เดิมยอดรวม (D139) คิดในเบราว์เซอร์จาก 500 แถวที่โหลด ⇒ เลือกช่วงยาวแล้วยอดขาด
 * · เดิมช่อง "ค้นจากรายละเอียดบิล" กรองแค่ 500 แถวนั้น ⇒ บิลเก่ากว่านั้นค้นไม่เจอเลย
 * ⇒ ค้นข้อความ + ยอดรวม ทำฝั่ง server ทั้งช่วง · ตารางยังโชว์แค่ 500 แถวล่าสุด (บอกบนจอว่า "จาก N")
 */

/** ตารางโชว์สูงสุดเท่านี้ (ยอดรวมนับครบทุกแถวเสมอ) */
export const BILL_LIST_CAP = 500;

import { isoRangeError } from "../shared/periodRange";

/** ตรวจวันที่ที่ส่งมาจากเบราว์เซอร์ (null/ว่าง = ไม่จำกัด) · ผิดรูป = throw · ตัวตรวจจริงอยู่ที่ isoRangeError (ที่เดียวทั้งแอป) */
export function checkIsoRange(from?: string | null, to?: string | null): void {
  const e = isoRangeError(from, to);
  if (e) throw new Error(e);
}

/** คอลัมน์ที่ช่องค้นข้อความค้น */
export const BILL_TEXT_COLS = ["description", "contact_name", "tax_invoice_no", "tx_id"] as const;

/**
 * ตัวกรอง `.or()` ของ PostgREST สำหรับช่องค้นข้อความ · null = ไม่กรอง
 * 🪤 ค่าใน `.or()` คั่นด้วย , และวงเล็บ — ห่อด้วย "…" แล้วตัด " กับ \ ทิ้ง (พิมพ์แล้วไม่ทำ query พัง)
 * ★ `%` `_` ของผู้ใช้ปล่อยเป็นตัวแทน LIKE ตามเดิม (ไม่มีใครพิมพ์ในชื่อบิล · ไม่อันตราย — RLS ยังคุมแถว)
 */
export function billTextOrFilter(text: string | null | undefined): string | null {
  const t = String(text ?? "").replace(/["\\]/g, "").trim();
  if (!t) return null;
  return BILL_TEXT_COLS.map((c) => `${c}.ilike."%${t}%"`).join(",");
}

/** ประโยคเหนือตารางเมื่อมีมากกว่าที่โชว์ · ว่าง = โชว์ครบ */
export function billCapNote(shown: number, total: number): string {
  if (total <= shown) return "";
  return `แสดง ${shown.toLocaleString("en-US")} รายการล่าสุด จากทั้งหมด ${total.toLocaleString("en-US")} รายการ — ยอดรวมด้านบนนับครบทุกรายการแล้ว · ดูต่อได้ที่ปุ่ม "โหลดเพิ่ม" ท้ายตาราง หรือพิมพ์ค้น`;
}
