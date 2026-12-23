/**
 * lib/sales/creditNote — ใบลดหนี้ตอนยกเลิกออเดอร์ (D159 · เฟส 1 = ลดทั้งออเดอร์)
 *
 * กฎหมาย (สรุปใน docs/CREDIT_NOTE_PLAN.md):
 * · ต้องเข้าเหตุตาม ม.82/10 + ประกาศอธิบดีฉบับที่ 82 → หน้าจอบังคับเลือกเหตุ
 * · ออกในเดือนภาษีที่เหตุเกิด · ภาษีขายที่ลดลงหักในเดือนที่ออกใบลดหนี้ — งวดเดิมไม่แก้
 * · ใบลดหนี้ 1 ใบอ้างใบกำกับเดิมได้หลายใบ (ป.80/2542 ข้อ 4)
 *
 * 🚨 ฝาแฝดฝั่ง SQL: `cancelMode()` ↔ ด่านใน `fn_cancel_order` (0106) — SQL คือตัวบังคับจริง
 *    (creditNote.test.ts อ่าน SQL มาเทียบ · test:tenant ยิงจริง)
 */

import { cnCommonError, type CnBill } from "../shared/creditNote";
// D228 — สูตร/ข้อความกลางย้ายไป lib/shared/creditNote (บาร์ใช้ร่วม) · re-export ชื่อเดิมให้โค้ด/เทสขายไม่ต้องแก้
export {
  CN_REASONS, CN_REASON_KEYS, cnReasonText, cnTotals, cnWhtNote, partialRemaining, partialTotals, cnInvoiceLines,
} from "../shared/creditNote";
export type {
  CnBill, CnReason, CnTotals, CnOrderItem, PriorCn, PartialInput, PartialCtx, PartialLine, PartialResult,
} from "../shared/creditNote";

const monthOf = (iso: string) => String(iso ?? "").slice(0, 7);

/**
 * ยกเลิกออเดอร์แบบไหน
 * · `void`        = ยกเลิกแบบเดิม (ไม่มีใบกำกับภาษีที่มี VAT ให้ลด — ใบเสนอราคา/ใบแจ้งหนี้ล้วน หรือผู้ไม่จด VAT)
 * · `choice`      = ใบกำกับทุกใบอยู่เดือนเดียวกับวันนี้ และเดือนนั้นยังไม่ติ๊กยื่น ภพ.30
 *                   → เลือกได้: เรียกใบเดิมคืนแล้วยกเลิก (ป.86/2542 ข้อ 25) หรือออกใบลดหนี้
 * · `credit_note` = มีใบกำกับเดือนก่อน หรือเดือนนั้นยื่น ภพ.30 แล้ว → ต้องออกใบลดหนี้
 *                   (ยกเลิกแบบเดิม = ภาษีขายหายจากงวดที่ยื่นไปแล้ว)
 */
export type CancelMode = "void" | "choice" | "credit_note";
export function cancelMode(bills: CnBill[], todayMonth: string, filedVatMonths: ReadonlySet<string>): CancelMode {
  const vatBills = bills.filter((b) => b.vat > 0);
  if (!vatBills.length) return "void";
  const locked = vatBills.some((b) => monthOf(b.date) !== todayMonth || filedVatMonths.has(monthOf(b.date)));
  return locked ? "credit_note" : "choice";
}

/** ตรวจก่อนออก · null = ผ่าน */
export function cnInputError(x: { reason: string; detail: string; date: string; bills: CnBill[]; today: string }): string | null {
  const latest = x.bills.map((b) => b.taxInvoiceDate || b.date).sort().at(-1);
  const common = cnCommonError({ reason: x.reason, detail: x.detail, date: x.date, today: x.today, latest });
  if (common) return common;
  if (!x.bills.some((b) => b.vat > 0)) return "ออเดอร์นี้ไม่มีใบกำกับภาษีให้ลดหนี้";
  return null;
}

/** ยกเลิกทั้งออเดอร์ไม่ได้เมื่อมีใบลดหนี้บางส่วนแล้ว (คืนสต็อก/ภาษีซ้ำ) — ฝาแฝดด่านใน fn_cancel_order (0107) */
export const CANCEL_AFTER_PARTIAL_TEXT =
  "ออเดอร์นี้มีใบลดหนี้บางส่วนแล้ว — ยกเลิกทั้งออเดอร์ไม่ได้ (สต็อกและภาษีจะคืนซ้ำ) ให้กด ออกใบลดหนี้ สำหรับส่วนที่เหลือแทน";

