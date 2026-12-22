/**
 * lib/accounting/txLock — บิลที่ระบบอื่นสร้างและ**ล็อกที่ DB** แล้ว: ปุ่มแก้ไข/ยกเลิกในค้นบิลต้องเทา + บอกเหตุผลบนจอ (D224 · Q11 ทาง ก)
 *
 * 🚨 ด่านตัวจริง: trigger `trg_bar_tx_guard` (migration 0132) — แถว `source='bar'` แก้ยอด/วันที่/คู่ค้า/ภาษี/สถานะ
 *    หรือลบ จากฝั่งบัญชีไม่ได้ (ยกเว้นทางของบาร์เอง: ลงบัญชี/ถอน) · ที่นี่คือคำอธิบายบนจอเท่านั้น
 * ★ ล็อกแค่ `bar` ตอนนี้ — source อื่นที่ระบบสร้าง (sales/payroll/tax) ยังไม่มีด่าน DB = งานแยก (NEXT_STEPS)
 *   ห้ามเติม source ที่นี่โดยไม่มี trigger รองรับ (จอบอกว่าล็อก แต่ทางอื่นยังแก้ได้ = โกหก)
 * ★ ประโยคบนจอตัดสินที่นี่ ไม่ใช่ในคอมโพเนนต์ (D84/D91)
 */
import { sourceFixText } from "./entityMove";

/** source ที่ DB ล็อกแล้ว — ฝาแฝดของเงื่อนไข `old.source = 'bar'` ใน `fn_bar_tx_guard` (0132) */
export const DB_LOCKED_SOURCES = ["bar"] as const;

/** เหตุผลที่แก้/ยกเลิกบิลนี้จากค้นบิลไม่ได้ · null = ทำได้ (ตามกติกาเดิมของจอ) */
export function systemTxLock(tx: { source?: string | null }): string | null {
  const src = String(tx.source ?? "");
  if (!(DB_LOCKED_SOURCES as readonly string[]).includes(src)) return null;
  return `แก้ยอด/ยกเลิกจากหน้านี้ไม่ได้ — ${sourceFixText(src)}`;
}
