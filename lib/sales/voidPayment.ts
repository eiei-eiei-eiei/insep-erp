/**
 * lib/sales/voidPayment — ยกเลิกการรับเงินครั้งล่าสุดของออเดอร์ (D230 · Q1 = ก)
 *
 * ★ ทำไมต้องมี: D230 ล็อกบิลรายรับจากแอปขายไม่ให้ยกเลิกจากค้นบิล — ทางเดียวที่เหลือก่อนหน้านี้คือยกเลิกทั้งออเดอร์
 *   (คืนสต็อก · ออกเอกสารใหม่หมด) หนักเกินกับ "พิมพ์ยอดผิดหลักเดียว"
 * ★ วิธี: ตอนรับเงิน `fn_apply_order_action` แช่สถานะออเดอร์ก่อน/หลัง (`sales_payments.order_before/order_after`)
 *   ยกเลิก = คืนค่า `order_before` ได้เฉพาะเมื่อ "ไม่มีอะไรเกิดหลังจากนั้น" (สถานะตอนนี้ = `order_after`)
 * 🚨 ฝาแฝด SQL: `fn_sales_void_payment` (0135) คือด่านจริง — ลำดับด่านที่นี่ = ลำดับใน SQL (เทสอ่านซอร์สเทียบเมื่อไฟล์มา)
 * 🚨 ประโยคบนจอตัดสินที่นี่ ไม่ใช่ในคอมโพเนนต์ (D84/D91) · ปุ่มเทาต้องบอกเหตุผลบนจอ (D83)
 * ★ ไม่แตะสูตรเงิน — แค่ยกเลิกบิลของครั้งนั้น แล้วรับใหม่ผ่านโฟลว์เดิม
 */
import { cancelMode, type CnBill } from "./creditNote";

/**
 * ช่องของออเดอร์ที่ใช้ตัดสิน "ไม่มีอะไรเกิดหลังรับเงินครั้งนี้" (เทียบ `order_after` กับค่าตอนนี้)
 * = ช่องที่ `fn_apply_order_action` เขียน ยกเว้น payment_method/check_detail1/2 (แก้วิธีชำระหลังรับได้ D144) + แผนงวด
 * 🚨 ฝาแฝด SQL: `v_match` ใน `fn_sales_void_payment` (0135) ตามลำดับ — voidPaymentSql.test.ts เทียบ
 */
export const SNAPSHOT_MATCH_FIELDS = [
  "status", "deposit", "outstanding_balance", "due_date", "inv_no", "tax_no1", "tax_no2",
  "rcpt_no1", "rcpt_no2", "doc_to_print", "next_status", "doc_date1", "doc_date2",
  "dep_inv_no", "dep_inv_date", "dep_inv_amount", "dep_due_date", "inv_paid_before", "installments",
] as const;
export type SnapshotMatchField = (typeof SNAPSHOT_MATCH_FIELDS)[number];
/** ช่องออเดอร์ (ไม่รวมแผนงวด) — คอลัมน์ที่ตัวอ่านต้อง select มาเทียบ */
export const SNAPSHOT_ORDER_COLS = SNAPSHOT_MATCH_FIELDS.filter((f) => f !== "installments");
/** ช่องของงวดใน snapshot · 🚨 ฝาแฝด `fn_sales_order_snapshot` (0135) */
export const SNAPSHOT_INSTALLMENT_FIELDS = ["seq", "label", "percent", "amount", "due_date", "inv_no", "inv_date", "ship_point"] as const;
export type OrderSnap = Partial<Record<SnapshotMatchField, unknown>>;

const same = (a: unknown, b: unknown): boolean => {
  if (Array.isArray(a) || Array.isArray(b)) {
    const x = Array.isArray(a) ? a : [];
    const y = Array.isArray(b) ? b : [];
    return x.length === y.length && x.every((r, i) =>
      SNAPSHOT_INSTALLMENT_FIELDS.every((f) => same((r as Record<string, unknown>)?.[f], (y[i] as Record<string, unknown>)?.[f])));
  }
  if (typeof a === "number" || typeof b === "number") {
    if (a == null || b == null || a === "" || b === "") return (a ?? "") === (b ?? "");
    return Math.abs(Number(a) - Number(b)) < 0.005;
  }
  return String(a ?? "") === String(b ?? "");
};
/** สถานะออเดอร์ตอนนี้ยังเท่ากับหลังรับเงินครั้งนั้นไหม · ไม่มี snapshot = false */
export function snapshotMatches(after: OrderSnap | null | undefined, now: OrderSnap): boolean {
  if (!after) return false;
  return SNAPSHOT_MATCH_FIELDS.every((f) => same(after[f], now[f]));
}

/** การรับเงิน 1 ครั้ง ในมุมของการยกเลิก */
export type VoidPayRow = {
  seq: number;
  /** บิลรายรับของครั้งนี้ถูกยกเลิกแล้ว (หรือแถวถูกยกเลิกรายครั้งไปแล้ว) */
  voided: boolean;
  /** มี `order_before` (รับเงินหลัง 0135) */
  hasSnapshot: boolean;
  /** สถานะออเดอร์ตอนนี้ = `order_after` ของครั้งนี้ */
  afterMatches: boolean;
  /** บิลรายรับของครั้งนี้ (วันที่ + VAT) — ตัดสินด่าน VAT ร่วมกับ `cancelMode` (D159) */
  bill: Pick<CnBill, "date" | "vat"> | null;
};

export type VoidPayCtx = {
  orderStatus: string;
  hasCreditNote: boolean;
  rows: VoidPayRow[];
  /** yyyy-MM ของวันนี้ (เวลาไทย) */
  todayMonth: string;
  /** เดือนที่ยื่น ภพ.30 แล้ว (ยังไม่เปิดใหม่) ของกิจการของออเดอร์ */
  filedVatMonths: ReadonlySet<string>;
};

export const VOID_PAY_BUTTON = "ยกเลิกการรับเงินครั้งนี้";
export const VOIDED_PAY_LABEL = "ยกเลิกแล้ว";

/** ประโยคของแต่ละด่าน — Record ตาม key (D84) · 🚨 ฝาแฝดข้อความ raise ใน `fn_sales_void_payment` */
export const VOID_PAY_BLOCK = {
  cancelled: "ออเดอร์นี้ยกเลิกแล้ว",
  voided: "การรับเงินครั้งนี้ยกเลิกไปแล้ว",
  credit_note: "ออเดอร์นี้มีใบลดหนี้แล้ว (ใบลดหนี้อ้างบิลรับเงิน) — ยกเลิกการรับเงินรายครั้งไม่ได้",
  not_latest: "ยกเลิกได้เฉพาะการรับเงินครั้งล่าสุด — ยกเลิกครั้งหลังก่อน",
  no_snapshot: "การรับเงินครั้งนี้บันทึกก่อนระบบรองรับการยกเลิกรายครั้ง — ใช้ ยกเลิกออเดอร์ หรือ ออกใบลดหนี้ แทน",
  changed: "ออเดอร์เปลี่ยนไปหลังรับเงินครั้งนี้แล้ว (เช่น คลังจัดส่ง หรือออกเอกสารอื่น) — ใช้ ยกเลิกออเดอร์ หรือ ออกใบลดหนี้ แทน",
  vat_locked: "ใบกำกับภาษีของครั้งนี้อยู่เดือนก่อน หรือเดือนนั้นยื่น ภพ.30 แล้ว — ต้องออกใบลดหนี้แทน (ยกเลิก = ภาษีขายหายจากงวดที่ผ่านไปแล้ว)",
} as const;
export type VoidPayBlockKey = keyof typeof VOID_PAY_BLOCK;

/**
 * ยกเลิกการรับเงินครั้ง `seq` ได้ไหม — null = ได้ · ไม่ได้ = key ของเหตุผล (ประโยคอยู่ `VOID_PAY_BLOCK`)
 * ลำดับด่าน = ลำดับใน `fn_sales_void_payment`
 */
export function voidPaymentBlock(ctx: VoidPayCtx, seq: number): VoidPayBlockKey | null {
  if (ctx.orderStatus === "ยกเลิก") return "cancelled";
  const row = ctx.rows.find((r) => r.seq === seq);
  if (!row || row.voided) return "voided";
  if (ctx.hasCreditNote) return "credit_note";
  const latest = Math.max(...ctx.rows.filter((r) => !r.voided).map((r) => r.seq));
  if (seq !== latest) return "not_latest";
  if (!row.hasSnapshot) return "no_snapshot";
  if (!row.afterMatches) return "changed";
  if (row.bill) {
    const bill: CnBill = { txId: "", taxInvoiceNo: "", taxInvoiceDate: "", preVat: 0, net: 0, wht: 0, ...row.bill };
    if (cancelMode([bill], ctx.todayMonth, ctx.filedVatMonths) === "credit_note") return "vat_locked";
  }
  return null;
}

/** ประโยคบนจอของด่าน (null = ยกเลิกได้) */
export function voidPaymentBlockText(ctx: VoidPayCtx, seq: number): string | null {
  const k = voidPaymentBlock(ctx, seq);
  return k ? VOID_PAY_BLOCK[k] : null;
}

/** เหตุผลยกเลิก (บังคับกรอก — เก็บลง `sales_payments.void_reason` + edit_log) */
export function voidReasonError(reason: string): string | null {
  return reason.trim().length < 3 ? "พิมพ์เหตุผลที่ยกเลิก (อย่างน้อย 3 ตัวอักษร)" : null;
}

/** คำอธิบายในกล่องยืนยัน — บอกผลครบก่อนกด */
export function voidPaymentConfirmText(p: { seq: number; label: string; amount: number; docNo: string }, fmt: (n: number) => string): string {
  const doc = p.docNo ? ` · เอกสาร ${p.docNo} จะถือว่ายกเลิก (เลขนี้ไม่ถูกใช้ซ้ำ — รับใหม่ได้เลขถัดไป)` : "";
  return `ครั้งที่ ${p.seq} · ${p.label} · ฿${fmt(p.amount)} — บิลรายรับของครั้งนี้ถูกยกเลิก และออเดอร์กลับไปเป็นสถานะก่อนรับเงินครั้งนี้${doc} · ถ้าส่งใบให้ลูกค้าแล้ว ให้เรียกใบเดิมคืน`;
}

/** บรรทัดอธิบายบนหัวหน้าต่างรับเงิน — ทางแก้ยอด/วันที่ (บิลรายรับแก้จากฝั่งบัญชีไม่ได้แล้ว · D230) */
export const VOID_PAY_HINT =
  "รับเงินผิดยอด/ผิดวันที่: ยกเลิกการรับเงินครั้งล่าสุด แล้วรับใหม่ (บิลรายรับของแอปขายแก้/ยกเลิกจากฝั่งบัญชีไม่ได้)";
