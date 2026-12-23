/**
 * lib/bar/creditNote — ใบลดหนี้ / เปลี่ยนใบกำกับภาษีเต็มรูปของบาร์ ในเดือนที่ยื่น ภพ.30 แล้ว
 * (golden **B32** · D228 · แผน `docs/plans/BAR_CN_PLAN.md` · ต่อจาก D224)
 *
 * ── ⚖️ ไฟล์นี้คือ "ที่เดียว" ของกติกาที่เจ้าของสั่งให้ใช้ไปก่อน แล้วผู้ทำบัญชียืนยันทีหลัง ──
 *   Q1 ใบลดหนี้ลงวันที่ออกใบลดหนี้ · หักใน ภพ.30 เดือนนั้น (แบบ D159)
 *   Q2 ใบเขียนผิด ยอดเท่าเดิม = ยกเลิกแล้วออกใบใหม่ลงวันเดิม (ป.86/2542 ข้อ 25) — ไม่ใช่ใบลดหนี้
 *   Q3 ถอนบัญชีบาร์: เดือนที่ยื่น ภพ.30 แล้ว = **บล็อก** · เดือนก่อนที่ยังไม่ยื่น = เตือนเหลือง
 *   Q4 คืนเงินตอนออกเสมอ (ไม่มีค้างจ่าย — แถวบาร์ล็อกจากฝั่งบัญชี ปุ่มชำระแก้ไม่ได้)
 * 🚨 ฝาแฝด SQL อยู่ใน migration 0134 — `creditNote.test.ts` อ่านซอร์ส SQL มาเทียบข้อความ/เงื่อนไข
 */
import type { DateText } from "./taxInvoice";
import {
  cnCommonError, partialRemaining, partialTotals, type PartialCtx, type PartialResult,
} from "../shared/creditNote";

const dmy: DateText = (iso) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
/** 'yyyy-MM' → 'MM/yyyy' (รูปเดียวกับ `to_char(…, 'MM/YYYY')` ของด่าน SQL) */
export const mmYyyy = (period: string) => `${period.slice(5, 7)}/${period.slice(0, 4)}`;
const monthOf = (iso: string) => String(iso ?? "").slice(0, 7);

// ── ส่วน ค — ถอนการลงบัญชีบาร์ในเดือนที่ยื่น ภพ.30 แล้ว ─────────────────────────────
/**
 * 🔴 เดิม `fn_bar_unpost_day` (0065) ไม่เช็ค `tax_filings` ⇒ ถอนวันของเดือนที่ยื่นแล้วได้
 *    แถวรายรับวันนั้นกลายเป็น 'ยกเลิก' = ภาษีขายของงวดที่ยื่นไปแล้วหายย้อนหลังเงียบ ๆ (แบบที่ D159 อุดฝั่งขาย)
 * ★ ด่านจริงอยู่ใน SQL (0134) · ที่นี่ = ประโยคบนจอก่อนกด (D83) — ข้อความชุดเดียวกัน
 */
export const UNPOST_FILED_TAIL =
  "ยื่นแล้ว — ถอนการลงบัญชีไม่ได้ (ภาษีขายของงวดที่ยื่นไปแล้วจะหายย้อนหลัง) · " +
  "ยอดลด ให้ออกใบลดหนี้ · ข้อมูลผู้ซื้อผิด ให้เปลี่ยนใบกำกับภาษี (แท็บประวัติ) · " +
  "ถ้าต้องแก้วันนั้นจริง ให้ถอนการบันทึกยื่นที่การ์ด ยื่นและชำระภาษี ฝั่งบัญชีก่อน";

/** ปุ่ม "ถอน" ของวันขายเทาไหม · null = กดได้ · `filedMonths` null = อ่านไม่ได้ (ไม่บล็อกบนจอ — DB ตัดสิน) */
export function unpostBlockReason(
  date: string,
  filedMonths: readonly string[] | null,
  fmtMonth: (period: string) => string = mmYyyy,
): string | null {
  if (!filedMonths || !filedMonths.includes(monthOf(date))) return null;
  return `ภพ.30 เดือน ${fmtMonth(monthOf(date))} ${UNPOST_FILED_TAIL}`;
}

/**
 * Q3 — ประโยคเตือนในกล่องยืนยันการถอน (ไม่บล็อก)
 * · อ่าน `tax_filings` ไม่ได้ (ไม่มี acct.read) → บอกตรง ๆ (D89 อ่านไม่ได้ ≠ ยังไม่ยื่น)
 * · วันขายอยู่เดือนก่อนวันนี้ → ยอดของเดือนนั้นจะเปลี่ยน
 */
export const UNPOST_FILED_UNKNOWN_TEXT =
  "บัญชีผู้ใช้นี้ดูไม่ได้ว่าเดือนนั้นยื่น ภพ.30 ไปแล้วหรือยัง — ถ้ายื่นแล้ว ระบบจะไม่ให้ถอน";
export function unpostWarnText(
  date: string,
  today: string,
  filedMonths: readonly string[] | null,
  fmtMonth: (period: string) => string = mmYyyy,
): string | null {
  if (filedMonths === null) return UNPOST_FILED_UNKNOWN_TEXT;
  if (monthOf(date) < monthOf(today)) {
    return (
      `วันนี้อยู่เดือน ${fmtMonth(monthOf(date))} ซึ่งผ่านไปแล้ว — ถอนแล้วยอดภาษีขายของเดือนนั้นเปลี่ยน · ` +
      "ถ้าเดือนนั้นยื่น ภพ.30 ไปแล้ว (นอกระบบ) อย่าถอน ให้ออกใบลดหนี้ในเดือนนี้แทน"
    );
  }
  return null;
}

/** ประโยคในกล่องยืนยันการถอน (คงข้อความเดิม + ต่อท้ายคำเตือนถ้ามี) */
export const UNPOST_CONFIRM_BASE = "บิลบัญชีของวันนั้นจะถูกยกเลิก (ไม่ลบทิ้ง) แล้วลงบัญชีใหม่ได้";
export function unpostConfirmDetail(date: string, today: string, filedMonths: readonly string[] | null): string {
  const w = unpostWarnText(date, today, filedMonths);
  return w ? `${UNPOST_CONFIRM_BASE} · ⚠️ ${w}` : UNPOST_CONFIRM_BASE;
}



// ── ส่วน ข — ใบลดหนี้บาร์ ───────────────────────────────────────────────────────
/**
 * ★ สูตรยอดใช้ `partialTotals` ของกลาง (lib/shared/creditNote · ตัวเดียวกับแอปขาย D160) — ไม่มีสูตรชุดที่สอง (D86)
 *   บาร์แค่แปลงข้อมูลเข้า: ใบเต็มรูป 1 ใบ = CnBill 1 ใบ · บรรทัดบิล = CnOrderItem (ราคา = amount/qty หลังส่วนลดบรรทัด)
 *   ส่วนลดท้ายบิล + ปัดเศษ ถูกเฉลี่ยด้วยตัวคูณ grand_total/Σ(qty×price) ตัวเดิม
 * ★ RPC (`fn_bar_credit_note`) ตรวจแค่ขอบเขต ไม่คิดยอดเอง — server action คิดใหม่จาก DB ทุกครั้ง
 */

/** ชนิดใบลดหนี้บาร์ · `full` = ลดยอดที่เหลือทั้งหมด (ยกเลิกการขาย) ไม่แตะสต็อก */
export type BarCnKind = "full" | "return" | "discount";
export const BAR_CN_KIND_LABEL: Record<BarCnKind, string> = {
  full: "ลดทั้งใบ (ยกเลิกการขาย)",
  return: "คืนบางรายการ",
  discount: "ลดราคา",
};

/** ใบกำกับเต็มรูปที่ใบลดหนี้อ้าง (ค่าแช่ใน `bar_tax_invoice`) */
export type BarCnInvoice = { taxNo: string; saleNo: string; issueDate: string; base: number; vat: number; gross: number };
/** บรรทัดของบิล (`bar_sale_item`) */
export type BarCnLine = { lineNo: number; name: string; qty: number; amount: number; voided?: boolean };
/** ใบลดหนี้ปกติที่ออกไปแล้วของใบกำกับนี้ */
export type BarPriorCn = { diff: number; vat: number; total: number; items: { id: number; qty: number }[] };

export type BarCnMode = "void" | "choice" | "credit_note";
/**
 * ทางที่จอเสนอสำหรับใบเต็มรูปใบหนึ่ง (ตารางข้อ 5 ของแผน)
 * · วันขายยังไม่ลงบัญชี → `void` (ยกเลิกใบ/บิลแบบเดิม D224 — ใบยังไม่อยู่ในบัญชี ไม่มีอะไรให้ลดหนี้)
 * · ลงแล้ว · เดือนก่อน หรือเดือนที่ยื่นแล้ว → `credit_note`
 * · ลงแล้ว · เดือนนี้ · ยังไม่ยื่น (หรืออ่านสถานะไม่ได้) → `choice` (ถอน→ยกเลิก→ออกใหม่ หรือใบลดหนี้)
 * 🚨 ฝาแฝด SQL: `fn_bar_credit_note` ปฏิเสธเมื่อวันขายยังไม่ลงบัญชี · `fn_bar_unpost_day` ปฏิเสธเมื่อเดือนยื่นแล้ว
 */
export function barCnMode(s: { dayPosted: boolean; issueDate: string; today: string; filedMonths: readonly string[] | null }): BarCnMode {
  if (!s.dayPosted) return "void";
  const m = monthOf(s.issueDate);
  if (m !== monthOf(s.today)) return "credit_note";
  if (s.filedMonths && s.filedMonths.includes(m)) return "credit_note";
  return "choice";
}

/** แปลงข้อมูลบาร์เป็นบริบทของสูตรกลาง */
export function barCnCtx(inv: BarCnInvoice, lines: readonly BarCnLine[], prior: readonly BarPriorCn[], grandTotal: number): PartialCtx {
  return {
    bills: [{
      txId: inv.taxNo, date: inv.issueDate, taxInvoiceNo: inv.taxNo, taxInvoiceDate: inv.issueDate,
      preVat: inv.base, vat: inv.vat, net: inv.gross, wht: 0,
    }],
    prior: prior.map((c) => ({ pre: c.diff, vat: c.vat, total: c.total, wht: 0, items: c.items })),
    items: lines
      .filter((l) => !l.voided && l.qty > 0)
      .map((l) => ({ id: l.lineNo, name: l.name, qty: l.qty, price: l.amount / l.qty })),
    grandTotal,
    whtPercent: 0,
    subject: "ใบกำกับภาษีนี้",
  };
}

export type BarCnInput =
  | { kind: "full" }
  | { kind: "return"; qtys: Record<number, number> }
  | { kind: "discount"; gross: number };

/** ยอดบนใบลดหนี้บาร์ · string = เหตุที่ออกไม่ได้ (ข้อความไทยพร้อมแสดง) */
export function barCnTotals(input: BarCnInput, ctx: PartialCtx): PartialResult | string {
  let r: PartialResult | string;
  if (input.kind === "full") {
    const rem = partialRemaining(ctx);
    // ★ ลดยอดที่เหลือพอดี → สูตรกลางปิดยอดด้วย pre/vat คงเหลือตรง ๆ (ไม่ถอดใหม่ · Σ ใบลดหนี้ = ใบเดิมทุกสตางค์)
    r = partialTotals({ mode: "discount", gross: rem.gross }, ctx);
  } else if (input.kind === "return") {
    r = partialTotals({ mode: "return", qtys: input.qtys }, ctx);
  } else {
    r = partialTotals({ mode: "discount", gross: input.gross }, ctx);
  }
  if (typeof r === "string") return r;
  // 🪤 ของแถม (ยอด 0) อย่างเดียว = ไม่มียอดให้ลด · RPC ปฏิเสธ pre ≤ 0 อยู่แล้ว แต่ต้องบอกบนจอก่อนกด (D83)
  if (r.diff <= 0) return "รายการที่เลือกไม่มียอดเงิน (ของแถม) — ไม่มียอดให้ลดหนี้";
  return r;
}

/** ตรวจช่องก่อนออก · null = ผ่าน (เหตุ/คำอธิบาย/วันที่ใช้ตัวกลางของแอปขาย) */
export function barCnInputError(x: {
  reason: string; detail: string; date: string; today: string; issueDate: string; refundAccount: string;
}): string | null {
  const common = cnCommonError({ reason: x.reason, detail: x.detail, date: x.date, today: x.today, latest: x.issueDate });
  if (common) return common;
  // Q4 — คืนเงินตอนออกเสมอ (แถวบาร์ล็อกจากฝั่งบัญชี — ค้างจ่ายแล้วกดชำระไม่ได้)
  if (!x.refundAccount.trim()) return "เลือกบัญชีที่คืนเงินให้ลูกค้า";
  return null;
}

/** บัญชีคืนเงินค่าตั้งต้น — กติกาเดียวกับตอนลงบัญชีรายวัน (D116 · เงินสดไปบัญชีเงินสดถ้าตั้ง) */
export function defaultRefundAccount(method: string | null, revenueAccount: string, cashAccount: string | null): string {
  return method === "เงินสด" && cashAccount ? cashAccount : revenueAccount;
}

/** ข้อความด่าน — ฝาแฝด SQL 0134 (เทสอ่านซอร์สเทียบ) */
export const CN_NEEDS_POSTED_TAIL =
  "ยังไม่ลงบัญชี — ใบกำกับภาษียังไม่อยู่ในบัญชี ให้ยกเลิกใบกำกับภาษี/บิลแบบเดิมแทนการออกใบลดหนี้";
export function cnNeedsPostedText(issueDate: string, fmtDate: DateText = dmy): string {
  return `ยอดวันที่ ${fmtDate(issueDate)} ${CN_NEEDS_POSTED_TAIL}`;
}
export const CN_LIVE_LOCK_TAIL =
  "— ยกเลิกบิล ย้ายวันขาย หรือยกเลิก/เปลี่ยนใบกำกับภาษีไม่ได้ (สต็อกและภาษีจะคืนซ้ำ) · ต้องยกเลิกใบลดหนี้ก่อน";
export function cnLiveLockText(cnNos: readonly string[]): string {
  return `บิลนี้มีใบลดหนี้เลขที่ ${cnNos.join(", ")} ${CN_LIVE_LOCK_TAIL}`;
}
/**
 * ถอนการลงบัญชีวันที่มีใบลดหนี้ปกติ — แถวใบกำกับเดิมจะถูกยกเลิกแต่แถวลดหนี้ค้างอยู่ (VAT ติดลบไม่มีต้นทาง)
 * ⇒ ต้องยกเลิกใบลดหนี้ก่อน · ฝาแฝด fn_bar_unpost_day (0134)
 */
export const CN_UNPOST_LOCK_TAIL =
  "— ถอนการลงบัญชีไม่ได้ (ใบลดหนี้จะค้างในบัญชีโดยไม่มีใบกำกับภาษีเดิม) · ต้องยกเลิกใบลดหนี้ก่อน";
export function cnUnpostLockText(date: string, cnNos: readonly string[]): string {
  return `ยอดวันที่ ${dmy(date)} มีใบลดหนี้เลขที่ ${cnNos.join(", ")} ${CN_UNPOST_LOCK_TAIL}`;
}
export const CN_VOID_FILED_TAIL = "ยื่นแล้ว — ยกเลิกใบลดหนี้ไม่ได้ (ภาษีของงวดที่ยื่นไปแล้วจะเปลี่ยน)";
export function cnVoidFiledText(cnDate: string, fmtMonth: (period: string) => string = mmYyyy): string {
  return `ภพ.30 เดือน ${fmtMonth(monthOf(cnDate))} ${CN_VOID_FILED_TAIL}`;
}

/** ปุ่ม "ออกใบลดหนี้" เทาไหม · null = กดได้ */
export function cnIssueBlockReason(s: {
  canConfig: boolean; dayPosted: boolean; issueDate: string; remainingGross: number; isVat: boolean; fmtDate?: DateText;
}): string | null {
  if (!s.canConfig) return "ออกใบลดหนี้ได้เฉพาะหัวหน้าบาร์หรือเจ้าของ";
  if (!s.isVat) return "กิจการนี้ไม่ได้จดทะเบียน VAT — ออกใบลดหนี้ไม่ได้";
  if (!s.dayPosted) return cnNeedsPostedText(s.issueDate, s.fmtDate);
  if (s.remainingGross <= 0) return "ใบกำกับภาษีนี้ลดหนี้ครบยอดแล้ว";
  return null;
}

/** ปุ่ม "ยกเลิกใบลดหนี้" เทาไหม */
export function cnVoidBlockReason(s: {
  canConfig: boolean; cnDate: string; filedMonths: readonly string[] | null; fmtMonth?: (period: string) => string;
}): string | null {
  if (!s.canConfig) return "ยกเลิกใบลดหนี้ได้เฉพาะหัวหน้าบาร์หรือเจ้าของ";
  if (s.filedMonths && s.filedMonths.includes(monthOf(s.cnDate))) return cnVoidFiledText(s.cnDate, s.fmtMonth);
  return null;
}

// ── ส่วน ก — เปลี่ยนใบกำกับภาษีเต็มรูปบนวันที่ลงบัญชีแล้ว (ยอดเท่าเดิม · Q2) ───────────
/**
 * ★ ทางของบาร์เท่านั้น (RPC definer `fn_bar_replace_tax_invoice`) — แก้แถวบัญชีที่ล็อกไว้ **เฉพาะ**
 *   คู่ค้า (contact_id/contact_name) + เลขใบ (tax_invoice_no) · ยอด/VAT/วันที่/สถานะไม่ขยับ (RPC ตรวจซ้ำหลัง update)
 * 🚨 ช่องผู้ซื้อที่ส่งเข้า RPC เป็น whitelist — ส่งคีย์อื่น (ยอด/วันที่) = ปฏิเสธ (ฝาแฝด SQL)
 */
export const REPLACE_BUYER_KEYS = ["name", "address", "tax_id", "branch"] as const;
export function replaceBlockReason(s: {
  canConfig: boolean; dayPosted: boolean; liveCnNos: readonly string[]; fmtDate?: DateText; issueDate: string;
}): string | null {
  if (!s.canConfig) return "เปลี่ยนใบกำกับภาษีได้เฉพาะหัวหน้าบาร์หรือเจ้าของ";
  if (s.liveCnNos.length) return cnLiveLockText(s.liveCnNos);
  // วันยังไม่ลงบัญชี = ใช้ "ยกเลิกใบ" แล้วออกใหม่แบบเดิม (D224) — ไม่ต้องแตะแถวบัญชี
  if (!s.dayPosted) return `ยอดวันที่ ${(s.fmtDate ?? dmy)(s.issueDate)} ยังไม่ลงบัญชี — ใช้ปุ่ม ยกเลิกใบกำกับภาษี แล้วออกใบใหม่ได้เลย`;
  return null;
}
