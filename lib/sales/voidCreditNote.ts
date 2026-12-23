/**
 * lib/sales/voidCreditNote — ยกเลิกใบลดหนี้ขายที่ออกผิด · ออกใบใหม่แทน (D232 · migration 0137)
 *
 * ★ ทำไมต้องมี: D230 ล็อกแถว `ลดหนี้ขาย` จากฝั่งบัญชี ⇒ ใบลดหนี้ที่ออกผิดไม่มีทางยกเลิกในแอป
 * ★ ใบบางส่วน (คืนสินค้า/ลดราคา) = ยกเลิกใบ (ถอยสต็อกที่รับคืน) แล้วออกใบใหม่ด้วยปุ่มเดิม
 *   ใบยกเลิกทั้งออเดอร์ = "ออกใบใหม่แทน" ในคำสั่งเดียว (ออเดอร์ยกเลิกแล้ว ออกใบใหม่ทางอื่นไม่ได้ · Q1 = ก)
 * 🚨 ฝาแฝด SQL: `fn_sales_cn_void_row` (0137) คือด่านจริง — ลำดับด่าน/ประโยคที่นี่ = ใน SQL (voidCreditNoteSql.test.ts เทียบ)
 * 🚨 ประโยคบนจอตัดสินที่นี่ ไม่ใช่ในคอมโพเนนต์ (D84/D91) · ปุ่มเทาต้องบอกเหตุผลบนจอ (D83)
 * ★ ไม่แตะสูตรเงิน — ยกเลิกแถวเดิม · ใบใหม่ (ออกใบใหม่แทน) คัดลอกยอดจากใบเดิมใน SQL
 */
import { mmYyyy } from "./creditNote";
import { voidReasonError } from "./voidPayment";

export { voidReasonError };

const monthOf = (iso: string) => String(iso ?? "").slice(0, 7);

export type CnKind = "cancel" | "return" | "discount";

/** ใบลดหนี้ 1 ใบในมุมของการยกเลิก */
export type CnVoidRow = {
  cnNo: string;
  kind: CnKind;
  cnDate: string;
  /** เวลาที่ออก (ISO) — ตัดสิน "ใบล่าสุด" */
  createdAt: string;
  voided: boolean;
};

// ── ประโยค (🚨 ฝาแฝดข้อความ raise ใน fn_sales_cn_void_row / fn_sales_void_credit_note) ──────────
export const CN_VOID_NO_CAP = "ยกเลิกใบลดหนี้ได้เฉพาะหัวหน้าฝ่ายขายหรือเจ้าของ";
export const CN_VOIDED_TAIL = "ถูกยกเลิกไปแล้ว";
export const CN_NOT_LATEST_TAIL = "— ยกเลิกใบหลังก่อน (ใบหลังพิมพ์มูลค่าเดิมต่อจากใบนี้)";
export const CN_VOID_FILED_TAIL = "ยื่นแล้ว — ยกเลิกใบลดหนี้ไม่ได้ (ภาษีของงวดที่ยื่นไปแล้วจะเปลี่ยน)";
export const CN_CANCEL_KIND_TEXT =
  "ใบลดหนี้จากการยกเลิกทั้งออเดอร์ — ยกเลิกเฉย ๆ ไม่ได้ (ออเดอร์ยกเลิกไปแล้ว ออกใบใหม่ไม่ได้) ให้กด ออกใบใหม่แทน";
export const CN_REPLACE_PARTIAL_TEXT =
  "ออกใบใหม่แทนได้เฉพาะใบลดหนี้จากการยกเลิกทั้งออเดอร์ — ใบบางส่วนให้ยกเลิกใบ แล้วกด ออกใบลดหนี้ ใหม่";

export const cnVoidedText = (cnNo: string) => `ใบลดหนี้เลขที่ ${cnNo} ${CN_VOIDED_TAIL}`;
export const cnNotLatestText = (latest: string) => `ยกเลิกได้เฉพาะใบลดหนี้ใบล่าสุดของออเดอร์ (${latest}) ${CN_NOT_LATEST_TAIL}`;
export const cnVoidFiledText = (cnDate: string, fmtMonth: (period: string) => string = mmYyyy) =>
  `ภพ.30 เดือน ${fmtMonth(monthOf(cnDate))} ${CN_VOID_FILED_TAIL}`;

export const CN_VOID_BUTTON = "ยกเลิกใบลดหนี้";
export const CN_REPLACE_BUTTON = "ออกใบใหม่แทน";
export const CN_VOIDED_LABEL = "ยกเลิกแล้ว";

/**
 * ใบล่าสุดที่ยังไม่ยกเลิกของออเดอร์ — เรียง createdAt แล้ว cnNo (มากสุด)
 * ★ ไม่ใช้เลขอย่างเดียว: เลขรันตามวันที่ใบ และวันที่ใบลงย้อนได้ (ฝาแฝด order by ใน fn_sales_cn_void_row)
 */
export function latestLiveCn(rows: readonly CnVoidRow[]): string | null {
  const live = rows.filter((r) => !r.voided);
  if (!live.length) return null;
  return [...live].sort((a, b) =>
    a.createdAt !== b.createdAt ? (a.createdAt < b.createdAt ? 1 : -1) : a.cnNo < b.cnNo ? 1 : a.cnNo > b.cnNo ? -1 : 0,
  )[0].cnNo;
}

/**
 * ปุ่ม ยกเลิกใบลดหนี้ (`mode` void) / ออกใบใหม่แทน (`mode` replace) ของใบ `cnNo` เทาไหม · null = กดได้
 * ลำดับ = ด่านใน fn_sales_cn_void_row (เหตุผลที่พิมพ์ตรวจตอนกดยืนยัน — voidReasonError)
 * `filedMonths` null = อ่านไม่ได้ → ไม่บล็อกบนจอ (DB ตัดสิน)
 */
export function cnVoidBlockText(s: {
  canConfig: boolean;
  cnNo: string;
  rows: readonly CnVoidRow[];
  filedMonths: readonly string[] | null;
  mode: "void" | "replace";
  fmtMonth?: (period: string) => string;
}): string | null {
  if (!s.canConfig) return CN_VOID_NO_CAP;
  const row = s.rows.find((r) => r.cnNo === s.cnNo);
  if (!row || row.voided) return cnVoidedText(s.cnNo);
  const latest = latestLiveCn(s.rows);
  if (latest !== s.cnNo) return cnNotLatestText(latest ?? "-");
  if (s.filedMonths?.includes(monthOf(row.cnDate))) return cnVoidFiledText(row.cnDate, s.fmtMonth);
  if (s.mode === "void" && row.kind === "cancel") return CN_CANCEL_KIND_TEXT;
  if (s.mode === "replace" && row.kind !== "cancel") return CN_REPLACE_PARTIAL_TEXT;
  return null;
}

/** ใบนี้คืนเงินลูกค้าไปแล้วหรือยัง — คืนตอนออก (มีบัญชี) หรือ AP ที่เคลียแล้ว */
export type CnRefund = { account: string; amount: number; date: string } | null;
export function cnRefundOf(tx: {
  status: string; account_name: string | null; ap_ar_status: string | null;
  settled_on: string | null; transaction_date: string; net_amount: number;
} | null | undefined): CnRefund {
  if (!tx || tx.status === "ยกเลิก" || tx.ap_ar_status || !tx.account_name) return null;
  return { account: tx.account_name, amount: Number(tx.net_amount) || 0, date: tx.settled_on || tx.transaction_date };
}

/**
 * Q2 — กล่องเหลือง: ใบที่คืนเงินไปแล้ว ยกเลิกได้ แต่บิลทั้งแถวเป็นยกเลิก ⇒ เงินที่คืนหายจากยอดบัญชีด้วย
 * ★ ใบบางส่วน: ยกเลิกแล้วออกใบบางส่วนใหม่ · ใบยกเลิกทั้งออเดอร์: ใบใหม่ลงเงินคืนตามบัญชีที่เลือก
 */
export function cnRefundWarn(
  refund: CnRefund,
  kind: CnKind,
  fmtDate: (iso: string) => string,
  fmtMoney: (n: number) => string,
): string | null {
  if (!refund) return null;
  const head = `ใบนี้คืนเงิน ฿${fmtMoney(refund.amount)} จากบัญชี ${refund.account} วันที่ ${fmtDate(refund.date)} ไปแล้ว — เงินที่คืนจริงจะหายจากยอดบัญชี`;
  return kind === "cancel"
    ? `${head} · ใบใหม่ลงเงินคืนใหม่ตามบัญชีที่เลือก (วันที่เงินออก = วันที่ใบใหม่)`
    : `${head} · ถ้าคืนเงินจริงไปแล้ว ให้ออกใบใหม่แทนทันที (ยกเลิกใบนี้ แล้วกด ออกใบลดหนี้ ใหม่ — ยอดคืนเงินกลับมากับใบใหม่)`;
}

/** กล่องยืนยัน — บอกผลครบก่อนกด */
export function cnVoidConfirmText(cn: { cnNo: string; kind: CnKind; total: number; restocked: boolean }, fmtMoney: (n: number) => string): string {
  const stock = cn.restocked ? " · สินค้าที่รับคืนเข้าสต็อกจะถูกหักออก (คลัง + ฟอร์ม ภส.)" : "";
  return `ใบลดหนี้ ${cn.cnNo} · ฿${fmtMoney(cn.total)} — บิลลดหนี้ในบัญชีถูกยกเลิก ภาษีขายกลับเท่าก่อนออกใบ${stock} · เลขนี้ไม่ถูกใช้ซ้ำ · ถ้าส่งใบให้ลูกค้าแล้ว ให้เรียกใบเดิมคืน`;
}

/** ผลหลังยกเลิก → toast (เหลือง = มีเรื่องต้องรู้ · D79) */
export function cnVoidResultText(
  cnNo: string,
  r: { negative_stock?: { item: string; qty_after: number }[]; excise_locked_months?: string[] } | null | undefined,
  fmtMonth: (period: string) => string = mmYyyy,
  fmtQty: (n: number) => string = (n) => String(n),
): { warn: boolean; text: string } {
  const notes: string[] = [];
  const neg = r?.negative_stock ?? [];
  if (neg.length) notes.push(`คลังติดลบ: ${neg.map((x) => `${x.item} ${fmtQty(x.qty_after)}`).join(", ")} (สินค้าที่รับคืนถูกส่งออกไปแล้ว — ตรวจนับคลัง)`);
  const locked = r?.excise_locked_months ?? [];
  if (locked.length) notes.push(`เดือน ${locked.map(fmtMonth).join(", ")} ปิดบัญชีสรรพสามิตไปแล้ว — แถวหักกลับจะโผล่บนฟอร์ม ภส. ต้องถอนปิดเดือนแล้วยื่นใหม่ หรือแจ้งสรรพสามิต`);
  return notes.length
    ? { warn: true, text: `ยกเลิกใบลดหนี้ ${cnNo} แล้ว · ${notes.join(" · ")}` }
    : { warn: false, text: `ยกเลิกใบลดหนี้ ${cnNo} แล้ว` };
}
