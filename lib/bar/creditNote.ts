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
import { liveInvoiceLockText, type DateText } from "./taxInvoice";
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

// ── D231 ข้อ 3 — เตือนตอน "ลงบัญชี" วันที่อยู่ในเดือนที่ยื่น ภพ.30 แล้ว (เตือน ไม่บล็อก) ─────────
/**
 * นโยบายทั้งแอป (D88/D132): ทางที่ *เพิ่ม* เงินไม่กันเดือนที่ยื่นแล้ว — มีแต่ทางถอน/ยกเลิกที่กัน
 * ⇒ `fn_bar_post_day` ไม่เช็ค `tax_filings` (ไม่แตะ DB) · จอเตือนในกล่องยืนยันเสมอเมื่อเดือนนั้นยื่นแล้ว
 * `filedMonths` null = อ่านไม่ได้ (ไม่มี acct.read / อ่านพลาด) → เตือนว่าเช็คไม่ได้ (D89 อ่านไม่ได้ ≠ ยังไม่ยื่น)
 */
export const POST_FILED_TAIL =
  "ยื่นไปแล้ว — ลงบัญชีแล้วยอด ภพ.30 ของเดือนนั้นจะต่างจากที่ยื่น ต้องยื่นเพิ่มเติม (ถามผู้ทำบัญชีก่อน)";
export const POST_FILED_UNKNOWN_TEXT =
  "เช็คไม่ได้ว่าเดือนนั้นยื่น ภพ.30 ไปแล้วหรือยัง — ถ้ายื่นแล้ว ลงบัญชีแล้วยอด ภพ.30 จะต่างจากที่ยื่น (ถามผู้ทำบัญชีก่อน)";
export function postFiledWarn(
  date: string,
  filedMonths: readonly string[] | null,
  fmtMonth: (period: string) => string = mmYyyy,
): string | null {
  if (filedMonths === null) return POST_FILED_UNKNOWN_TEXT;
  if (!filedMonths.includes(monthOf(date))) return null;
  return `ภพ.30 เดือน ${fmtMonth(monthOf(date))} ${POST_FILED_TAIL}`;
}
/** ปุ่มลงบัญชีรายวัน: ประโยคเดิม (วันขายปัจจุบัน/บิลเปิด) + เตือนเดือนที่ยื่นแล้ว · null = ไม่ต้องถาม */
export function postDayConfirmDetail(
  openWarn: string | null,
  date: string,
  filedMonths: readonly string[] | null,
  fmtMonth: (period: string) => string = mmYyyy,
): string | null {
  const w = postFiledWarn(date, filedMonths, fmtMonth);
  if (!openWarn && !w) return null;
  return [openWarn, w && `⚠️ ${w}`].filter(Boolean).join(" · ");
}
/** ปุ่ม "ลงบัญชีย้อนหลังทุกวันที่ค้าง" — เดิมไม่ถามเลย · มีวันในเดือนที่ยื่นแล้ว/อ่านไม่ได้ = ถามครั้งเดียวพร้อมลิสต์วัน */
export function postAllFiledWarn(
  dates: readonly string[],
  filedMonths: readonly string[] | null,
  fmtMonth: (period: string) => string = mmYyyy,
  fmtDate: DateText = dmy,
): string | null {
  if (!dates.length) return null;
  if (filedMonths === null) return POST_FILED_UNKNOWN_TEXT;
  const hit = [...dates].filter((d) => filedMonths.includes(monthOf(d))).sort();
  if (!hit.length) return null;
  const months = [...new Set(hit.map(monthOf))].map(fmtMonth).join(", ");
  return `ภพ.30 เดือน ${months} ${POST_FILED_TAIL} · วันที่อยู่ในเดือนนั้น: ${hit.map(fmtDate).join(", ")}`;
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
export function cnUnpostLockText(date: string, cnNos: readonly string[], fmtDate: (iso: string) => string = dmy): string {
  return `ยอดวันที่ ${fmtDate(date)} มีใบลดหนี้เลขที่ ${cnNos.join(", ")} ${CN_UNPOST_LOCK_TAIL}`;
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

/**
 * D231 ข้อ 2 — ยกเลิกได้เฉพาะใบลดหนี้ที่ออกล่าสุดของใบกำกับเดียวกัน (ฝาแฝด fn_bar_void_credit_note · 0136)
 * ใบที่ออกทีหลังพิมพ์ "หัก ลดหนี้ครั้งก่อน" ด้วยยอดของใบนี้ไว้แล้ว
 */
export const CN_VOID_LATER_TAIL = "ก่อน — ใบนั้นหักยอดของใบนี้ไว้แล้ว (ยกเลิกจากใบล่าสุดย้อนลงมา)";
export function cnVoidLaterText(laterNos: readonly string[]): string {
  return `ยกเลิกใบลดหนี้เลขที่ ${laterNos.join(", ")} ${CN_VOID_LATER_TAIL}`;
}
/**
 * ใบลดหนี้ปกติของใบกำกับเดียวกันที่ออก **หลัง** ใบนี้ — เรียงใบล่าสุดก่อน (= ลำดับที่ต้องยกเลิก)
 * "หลัง" = `id` มากกว่า (bigserial = ลำดับที่ออกจริง) · 🚨 ห้ามเทียบ cn_no: เลขรันตามวันที่ใบที่เลือกย้อนได้
 */
export function laterLiveCnNos(cns: readonly BarCnRecord[], cn: Pick<BarCnRecord, "id" | "taxNo">): string[] {
  return cns
    .filter((c) => c.taxNo === cn.taxNo && c.status === "ปกติ" && c.id > cn.id)
    .sort((a, b) => b.id - a.id)
    .map((c) => c.cnNo);
}

/** ปุ่ม "ยกเลิกใบลดหนี้" เทาไหม (ลำดับเดียวกับด่าน SQL: สิทธิ์ → เดือนยื่นแล้ว → มีใบหลังยังปกติ) */
export function cnVoidBlockReason(s: {
  canConfig: boolean; cnDate: string; filedMonths: readonly string[] | null; fmtMonth?: (period: string) => string;
  laterLiveCnNos?: readonly string[];
}): string | null {
  if (!s.canConfig) return "ยกเลิกใบลดหนี้ได้เฉพาะหัวหน้าบาร์หรือเจ้าของ";
  if (s.filedMonths && s.filedMonths.includes(monthOf(s.cnDate))) return cnVoidFiledText(s.cnDate, s.fmtMonth);
  if (s.laterLiveCnNos?.length) return cnVoidLaterText(s.laterLiveCnNos);
  return null;
}

// ── ส่วน ก — เปลี่ยนใบกำกับภาษีเต็มรูปบนวันที่ลงบัญชีแล้ว (ยอดเท่าเดิม · Q2) ───────────
/**
 * ★ ทางของบาร์เท่านั้น (RPC definer `fn_bar_replace_tax_invoice`) — แก้แถวบัญชีที่ล็อกไว้ **เฉพาะ**
 *   คู่ค้า (contact_id/contact_name) + เลขใบ (tax_invoice_no) · ยอด/VAT/วันที่/สถานะไม่ขยับ (RPC ตรวจซ้ำหลัง update)
 * 🚨 ช่องผู้ซื้อที่ส่งเข้า RPC เป็น whitelist — ส่งคีย์อื่น (ยอด/วันที่) = ปฏิเสธ (ฝาแฝด SQL)
 */
export const REPLACE_BUYER_KEYS = ["name", "address", "tax_id", "branch"] as const;
/**
 * D231 ข้อ 4 — ค่า `p_save_customer` ที่ส่งตอนเปลี่ยนใบ
 * 🪤 SQL (fn_bar_issue_tax_invoice · 0132) ตีความ true + บิลไม่มีลูกค้าบาร์ = **สร้างลูกค้าใหม่แล้วผูกบิล**
 *   บิลที่ไม่มีลูกค้าตอนเปลี่ยนใบ = ตอนออกใบเดิมมีคนเอาติ๊กออก ⇒ จอไม่แสดงช่อง และต้องส่ง false
 *   (ซ่อนช่องแต่ค่ายังเป็น true = สร้างลูกค้าเงียบ ๆ)
 */
export function replaceSaveCustomer(hasBarCustomer: boolean, ticked: boolean): boolean {
  return hasBarCustomer && ticked;
}
export function replaceBlockReason(s: {
  canConfig: boolean; dayPosted: boolean; liveCnNos: readonly string[]; fmtDate?: DateText; issueDate: string;
}): string | null {
  if (!s.canConfig) return "เปลี่ยนใบกำกับภาษีได้เฉพาะหัวหน้าบาร์หรือเจ้าของ";
  if (s.liveCnNos.length) return cnLiveLockText(s.liveCnNos);
  // วันยังไม่ลงบัญชี = ใช้ "ยกเลิกใบ" แล้วออกใหม่แบบเดิม (D224) — ไม่ต้องแตะแถวบัญชี
  if (!s.dayPosted) return `ยอดวันที่ ${(s.fmtDate ?? dmy)(s.issueDate)} ยังไม่ลงบัญชี — ใช้ปุ่ม ยกเลิกใบกำกับภาษี แล้วออกใบใหม่ได้เลย`;
  return null;
}

/**
 * D231 ข้อ 1 — รายละเอียดของแถวบัญชีหลังเปลี่ยนใบ (ฝาแฝด fn_bar_replace_tax_invoice · 0136)
 *   '… ใบกำกับภาษีเต็มรูป <เดิม> (บิล …)' → '… ใบกำกับภาษีเต็มรูป <ใหม่> (ออกแทน <เดิม>) (บิล …)'
 * 🚨 จับท่อนแบบตัวอักษรตรง ห้าม `new RegExp(เลข)` — รูปแบบเลขตั้งเองได้ (D100 · `PREFIX_RE` ใน `lib/shared/docNumbering.ts`)
 *    มี `.` ได้ (regex = อักขระอะไรก็ได้) และ `/` · ไม่มี `(` `+` (PREFIX_RE ไม่ยอม) — คอมเมนต์ใน 0136 เขียนเกินจริง (ไฟล์ลง DB แล้ว ห้ามแก้)
 * · ต้องตามด้วยช่องว่างหรือจบข้อความ (BT-1 ไม่ไปเจอใน BT-10)
 * · ตัดท่อน " (ออกแทน <oldReplacesNo>)" ของรอบก่อน (เปลี่ยนซ้ำไม่พอกวงเล็บ) — ใช้เลขที่แช่ไว้ ไม่เดาจากวงเล็บ
 * · ไม่เจอ (คนแก้ผ่าน "แก้หมวด" แล้ว) = คงข้อความที่คนเขียน
 */
export const FULL_INVOICE_DESC_LABEL = "ใบกำกับภาษีเต็มรูป ";
export function replacedDescription(desc: string | null, oldNo: string, newNo: string, oldReplacesNo: string | null): string | null {
  if (desc == null) return desc;
  const find = FULL_INVOICE_DESC_LABEL + oldNo;
  const pos = desc.indexOf(find);
  if (pos < 0) return desc;
  let tail = desc.slice(pos + find.length);
  if (!(tail === "" || tail.startsWith(" "))) return desc;
  const prev = ` (ออกแทน ${oldReplacesNo})`;
  if (oldReplacesNo != null && tail.startsWith(prev)) tail = tail.slice(prev.length);
  return `${desc.slice(0, pos)}${FULL_INVOICE_DESC_LABEL}${newNo} (ออกแทน ${oldNo})${tail}`;
}

// ── ค่าแช่ของใบลดหนี้ (แถว `bar_credit_note`) ───────────────────────────────────────
/** คอลัมน์ที่จอ/ใบพิมพ์ใช้ (server action อ่านด้วยรายการนี้) */
export const BAR_CN_COLS =
  "id, cn_no, tax_no, sale_no, cn_date, kind, reason, detail, reason_text, buyer_name, buyer_address, buyer_tax_id, buyer_branch, " +
  "ref_date, ref_base, ref_vat, original_value, correct_value, diff_value, vat_amount, total_amount, items, restocked, " +
  "refund_account, status, void_reason, created_at";

export type BarCnRecord = {
  /** ลำดับที่ออกจริง (bigserial) — ตัดสิน "ใบล่าสุด" ตอนยกเลิก (D231) */
  id: number;
  cnNo: string;
  taxNo: string;
  saleNo: string;
  cnDate: string;
  kind: BarCnKind;
  reasonText: string;
  buyer: { name: string; address: string; taxId: string; branch: string };
  refDate: string;
  refBase: number;
  refVat: number;
  /** มูลค่าที่ยังลดได้ก่อนใบนี้ (ก่อน VAT) — refBase − original = ลดหนี้ครั้งก่อน */
  original: number;
  correct: number;
  diff: number;
  vat: number;
  total: number;
  /** kind='return' — ราคาต่อหน่วยรวม VAT หลังส่วนลดบรรทัด (ก่อนส่วนลดท้ายบิล) */
  items: { id: number; name: string; qty: number; price: number }[];
  restocked: boolean;
  refundAccount: string;
  status: "ปกติ" | "ยกเลิก";
  voidReason: string | null;
};

/** แถว DB (snake_case · numeric เป็น string) → ค่าแช่ */
export function barCnFromRow(r: Record<string, unknown>): BarCnRecord {
  const num = (k: string) => Number(r[k] ?? 0);
  const items = Array.isArray(r.items) ? (r.items as Record<string, unknown>[]) : [];
  const kind = String(r.kind ?? "");
  return {
    id: Number(r.id ?? 0),
    cnNo: String(r.cn_no ?? ""),
    taxNo: String(r.tax_no ?? ""),
    saleNo: String(r.sale_no ?? ""),
    cnDate: String(r.cn_date ?? ""),
    kind: (kind === "full" || kind === "return" ? kind : "discount") as BarCnKind,
    reasonText: String(r.reason_text ?? ""),
    buyer: {
      name: String(r.buyer_name ?? ""),
      address: String(r.buyer_address ?? ""),
      taxId: String(r.buyer_tax_id ?? ""),
      branch: String(r.buyer_branch ?? ""),
    },
    refDate: String(r.ref_date ?? ""),
    refBase: num("ref_base"),
    refVat: num("ref_vat"),
    original: num("original_value"),
    correct: num("correct_value"),
    diff: num("diff_value"),
    vat: num("vat_amount"),
    total: num("total_amount"),
    items: items.map((i) => ({ id: Number(i.id), name: String(i.name ?? ""), qty: Number(i.qty), price: Number(i.price) })),
    restocked: Boolean(r.restocked),
    refundAccount: String(r.refund_account ?? ""),
    status: r.status === "ยกเลิก" ? "ยกเลิก" : "ปกติ",
    voidReason: r.void_reason == null ? null : String(r.void_reason),
  };
}

/** ใบลดหนี้ปกติ → ข้อมูลที่สูตรกลางใช้หักยอดที่เหลือ (ใบที่ยกเลิกไม่นับ) */
export function priorOf(cns: readonly BarCnRecord[], taxNo: string): BarPriorCn[] {
  return cns
    .filter((c) => c.taxNo === taxNo && c.status === "ปกติ")
    .map((c) => ({ diff: c.diff, vat: c.vat, total: c.total, items: c.items.map((i) => ({ id: i.id, qty: i.qty })) }));
}

/** เลขใบลดหนี้ปกติของใบกำกับ — ตัวล็อกบิลบนจอ (ฝาแฝด CN_LIVE_LOCK ของ SQL) */
export function liveCnNos(cns: readonly BarCnRecord[], taxNo: string): string[] {
  return cns.filter((c) => c.taxNo === taxNo && c.status === "ปกติ").map((c) => c.cnNo);
}

/** ตราบนใบลดหนี้ที่ยกเลิกแล้วพิมพ์ซ้ำ */
export const CN_VOID_STAMP = "ใบลดหนี้นี้ถูกยกเลิก";
/** 🚨 หัวเอกสารต้องเป็นคำว่า "ใบลดหนี้" (ม.86/10(1) · ข้อหารือ 0811/พ.10090 — "ใบหักหนี้" = ผิด) */
export const CN_TITLE = "ใบลดหนี้";
export function cnDocTitle(cnNo: string): string {
  return `${CN_TITLE} ${cnNo}`.trim();
}

// ── ประโยคบนจอ (D84 — ตัดสินที่นี่ ไม่แต่งในคอมโพเนนต์) ──────────────────────────────
/** วันนี้ตามปฏิทินไทย — ตรงกับด่าน SQL `(now() at time zone 'Asia/Bangkok')::date` (ไม่ใช่วันขายตามรอบขาย) */
export function bangkokDate(d: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Bangkok" }).format(d);
}

/**
 * ปุ่ม "ยกเลิกใบ" ของใบเต็มรูปเทาไหม — แทน `voidBlockReason` เดิมบนจอประวัติ (D228)
 * · มีใบลดหนี้ปกติ → ต้องยกเลิกใบลดหนี้ก่อน (ฝาแฝดด่าน SQL)
 * · วันลงบัญชีแล้ว → ชี้ทางตาม `barCnMode`: เดือนผ่าน/ยื่นแล้ว = ใบลดหนี้/เปลี่ยนใบเท่านั้น · เดือนนี้ = ถอนได้หรือใช้ใบลดหนี้
 */
export function barVoidInvoiceReason(s: {
  canConfig: boolean; dayPosted: boolean; businessDate: string | null; today: string;
  filedMonths: readonly string[] | null; liveCnNos: readonly string[]; fmtDate?: DateText;
}): string | null {
  if (!s.canConfig) return "ยกเลิกใบกำกับภาษีได้เฉพาะหัวหน้าบาร์หรือเจ้าของ";
  if (s.liveCnNos.length) return cnLiveLockText(s.liveCnNos);
  if (!s.dayPosted) return null;
  const d = s.businessDate ? (s.fmtDate ?? dmy)(s.businessDate) : "ของบิลนี้";
  const mode = barCnMode({ dayPosted: true, issueDate: s.businessDate ?? s.today, today: s.today, filedMonths: s.filedMonths });
  const way = "ยอดลด/คืนของ ให้กด ออกใบลดหนี้ · ข้อมูลผู้ซื้อผิด ให้กด เปลี่ยนใบกำกับภาษี";
  if (mode === "credit_note") {
    const filed = s.filedMonths?.includes(monthOf(s.businessDate ?? "")) ?? false;
    return `ยอดวันที่ ${d} ลงบัญชีแล้ว และเดือนนั้น${filed ? "ยื่น ภพ.30 แล้ว" : "ผ่านไปแล้ว"} — ยกเลิกใบไม่ได้ · ${way}`;
  }
  return `ยอดวันที่ ${d} ลงบัญชีไปแล้ว — ${way} (หรือถอนการลงบัญชีวันนั้นก่อน แล้วยกเลิกใบ แล้วลงบัญชีใหม่)`;
}

/**
 * D231 ข้อ 5 — ประโยคท้ายกล่องรายละเอียดบิล (บิลที่มีใบกำกับเต็มรูปปกติ): ทำไมยกเลิกบิล/ย้ายวันขายไม่ได้ และต้องทำอะไร
 * ตัดสินตามสาเหตุจริง (เดิมขึ้น "ให้หัวหน้าบาร์ยกเลิกใบกำกับก่อน" เสมอ — ผิดเมื่อมีใบลดหนี้/เดือนยื่นแล้ว):
 *   1. มีใบลดหนี้ปกติ → ข้อความเดียวกับด่าน SQL (cnLiveLockText)
 *   2. วันลงบัญชีแล้ว + เดือนยื่น ภพ.30 แล้ว → ยกเลิก/ย้ายไม่ได้ ชี้ไปใบลดหนี้/เปลี่ยนใบ
 *   3. วันลงบัญชีแล้ว → ต้องถอนการลงบัญชีก่อน แล้วยกเลิกใบ (หรือใช้ใบลดหนี้/เปลี่ยนใบ)
 *   4. อื่น ๆ → ประโยคเดิม (ฝาแฝด fn_bar_void_sale · B31)
 * `filedMonths` null (อ่านไม่ได้) = ไม่สรุปว่ายื่นแล้ว (DB ตัดสินตอนถอน)
 */
export function saleLockText(s: {
  taxNo: string; liveCnNos: readonly string[]; dayPosted: boolean; businessDate: string | null;
  filedMonths: readonly string[] | null; fmtDate?: DateText; fmtMonth?: (period: string) => string;
}): string {
  if (s.liveCnNos.length) return cnLiveLockText(s.liveCnNos);
  if (!s.dayPosted || !s.businessDate) return liveInvoiceLockText(s.taxNo);
  const head = `บิลนี้มีใบกำกับภาษีเต็มรูปเลขที่ ${s.taxNo} และยอดวันที่ ${(s.fmtDate ?? dmy)(s.businessDate)} ลงบัญชีแล้ว`;
  const way = "ยอดลด/คืนของ ให้กด ออกใบลดหนี้ · ข้อมูลผู้ซื้อผิด ให้กด เปลี่ยนใบกำกับภาษี";
  const keep = "(เปลี่ยนวิธีรับเงินยังทำได้)";
  const m = monthOf(s.businessDate);
  if (s.filedMonths?.includes(m)) {
    return `${head} และ ภพ.30 เดือน ${(s.fmtMonth ?? mmYyyy)(m)} ยื่นแล้ว — ยกเลิกทั้งบิลหรือย้ายวันขายไม่ได้ · ${way} ${keep}`;
  }
  return `${head} — ยกเลิกทั้งบิลหรือย้ายวันขาย ต้องถอนการลงบัญชีวันนั้น แล้วให้หัวหน้าบาร์ยกเลิกใบกำกับภาษีก่อน · หรือ ${way} ${keep}`;
}

/** เตือนเหลืองในป๊อปอัพใบลดหนี้: วันที่ที่เลือกอยู่ในเดือนที่ยื่น ภพ.30 แล้ว (ไม่บล็อก — DB ไม่บล็อกการออก) */
export function cnDateFiledWarn(date: string, filedMonths: readonly string[] | null, fmtMonth: (p: string) => string = mmYyyy): string | null {
  if (!filedMonths || !date || !filedMonths.includes(monthOf(date))) return null;
  return (
    `ภพ.30 เดือน ${fmtMonth(monthOf(date))} ยื่นแล้ว — ใบลดหนี้ลงวันที่นี้จะเข้าเดือนที่ยื่นไปแล้ว (ต้องยื่นแบบเพิ่มเติม) · ` +
    "ปกติให้ลงวันที่วันนี้"
  );
}

/** Q2 — เตือนเหลืองในป๊อปอัพเปลี่ยนใบ: เดือนของใบยื่นแล้ว ยอดเท่าเดิมแต่แถวผู้ซื้อในรายงานภาษีขายเปลี่ยน */
export function replaceFiledWarn(issueDate: string, filedMonths: readonly string[] | null, fmtMonth: (p: string) => string = mmYyyy): string | null {
  if (!filedMonths || !filedMonths.includes(monthOf(issueDate))) return null;
  return (
    `ภพ.30 เดือน ${fmtMonth(monthOf(issueDate))} ยื่นแล้ว — ยอดภาษีไม่เปลี่ยน แต่ชื่อผู้ซื้อในรายงานภาษีขายของเดือนนั้นจะเปลี่ยน · ` +
    "แจ้งผู้ทำบัญชีว่าต้องยื่นแบบเพิ่มเติมหรือไม่"
  );
}

/** ป้ายบนบิลในประวัติ: "ลดหนี้ 2 ใบ −1,070.00" (ใบปกติเท่านั้น) · null = ไม่มี */
export function cnBadgeText(cns: readonly BarCnRecord[], saleNo: string, money: (n: number) => string): string | null {
  const live = cns.filter((c) => c.saleNo === saleNo && c.status === "ปกติ");
  if (!live.length) return null;
  const sum = Math.round(live.reduce((t, c) => t + c.total, 0) * 100) / 100;
  return `ลดหนี้ ${live.length} ใบ −${money(sum)}`;
}

// ── แดชบอร์ด — ใบลดหนี้ไม่ซ่อนในยอดขาย (ยอดขายของวันขายคงเดิม · ลดหนี้แยกบรรทัดตามวันที่ออก) ──────
export type CnDashRow = { cn_date: string; total_amount: number | string; status: string };
/** ใบลดหนี้ปกติต่อวันที่ออก */
export function cnByDay(rows: readonly CnDashRow[]): Map<string, { n: number; total: number }> {
  const m = new Map<string, { n: number; total: number }>();
  for (const r of rows) {
    if (r.status !== "ปกติ") continue;
    const x = m.get(r.cn_date) ?? { n: 0, total: 0 };
    x.n += 1;
    x.total = Math.round((x.total + Number(r.total_amount)) * 100) / 100;
    m.set(r.cn_date, x);
  }
  return m;
}
/** บรรทัดในตารางรายวัน · null = วันนั้นไม่มีใบลดหนี้ */
export function cnDayText(x: { n: number; total: number } | undefined, money: (n: number) => string): string | null {
  return x && x.n > 0 ? `ใบลดหนี้ ${x.n} ใบ −${money(x.total)}` : null;
}
/** บรรทัดใต้การ์ดสรุปของช่วง · null = ไม่มี */
export function cnPeriodText(rows: readonly CnDashRow[], money: (n: number) => string): string | null {
  let n = 0;
  let t = 0;
  for (const x of cnByDay(rows).values()) {
    n += x.n;
    t += x.total;
  }
  if (!n) return null;
  return (
    `หัก ใบลดหนี้ ${n} ใบ −${money(Math.round(t * 100) / 100)} (ลงบัญชีตามวันที่ออกใบลดหนี้ · ` +
    "ยอดขายข้างบนยังเป็นยอดตามวันขาย ไม่ได้หักให้)"
  );
}

/**
 * ด่านปุ่ม "ถอน" บนแดชบอร์ด — ใบลดหนี้ปกติของใบกำกับที่ลงวันที่ (ref_date) วันนั้น
 * 🐛 เจอตอนเทสเบราว์เซอร์ D228: เดิมปุ่มกดได้แล้วค่อยแดงจาก server ⇒ บอกเหตุผลบนจอก่อน (D83)
 *    ฝาแฝดด่าน `fn_bar_unpost_day` (0134) — ใบลดหนี้ที่ออกวันหลังก็ล็อกวันของใบเดิม (ไม่ใช่วันที่ออกใบลดหนี้)
 */
export type CnRefRow = { cn_no: string; ref_date: string; status: string };
export function cnNosByRefDay(rows: readonly CnRefRow[]): Map<string, string[]> {
  const m = new Map<string, string[]>();
  for (const r of rows) {
    if (r.status !== "ปกติ") continue;
    const a = m.get(r.ref_date) ?? [];
    a.push(r.cn_no);
    m.set(r.ref_date, a.sort());
  }
  return m;
}
