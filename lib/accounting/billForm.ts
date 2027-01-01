/**
 * lib/accounting/billForm — บิลที่บันทึกแล้ว → ค่าของช่องในฟอร์ม (D251)
 *
 * ★ ที่เดียวที่แปล "แถวใน DB" เป็น "ช่องบนจอ" — ใช้ทั้งหน้าแก้บิล (`billFormOf`) และ "ทำบิลแบบนี้อีก" (`billAgainForm`)
 *   ไม่งั้นบิลใบเดียวกันเปิดแก้กับทำซ้ำแล้วได้ยอดคนละยอด · ไม่มีสูตรเงินใหม่ — โหมดราคา/ยอดมาจาก `calc.ts`
 */
import { ADVANCE_TYPE } from "./advance";
import { detectVatMode, entryCalc, type VatMode } from "./calc";
import type { BillItem } from "./itemInputs";
import { PRICE_CHECK_TYPE, isPriceCheck } from "./priceCheck";

type Raw = Record<string, unknown>;
export type BillFormType = "รายรับ" | "รายจ่าย" | typeof ADVANCE_TYPE | typeof PRICE_CHECK_TYPE;

export type BillForm = {
  type: BillFormType; category: string; accountName: string; contactName: string; contactId: string; description: string;
  txDate: string; taxInvoiceNo: string; taxInvoiceDate: string; entityId: string; advanceFor: string;
  discount: number; hasVat: boolean; hasWht: boolean; whtRate: number; items: BillItem[]; vatMode: VatMode;
  /** ยอดที่บันทึกไว้ไม่ตรงสูตร (ปัดทศนิยม/แก้ยอดเอง) ⇒ เปิดในโหมดแก้ยอดเองเพื่อคงเลขเดิม */
  manualAmt: boolean; ovAfterDisc: number; ovVat: number; ovWht: number;
  /** D179 — "" = ตามยอดบิล */
  whtBaseInput: number | "";
};

const str = (v: unknown) => (v as string) ?? "";
const day = (v: unknown) => str(v).substring(0, 10);

export function billFormOf(tx: Raw, rawItems: Raw[]): BillForm {
  const type = ((tx.type as BillFormType) ?? "รายจ่าย");
  const items: BillItem[] = rawItems.map((r) => ({
    itemName: str(r.item_name), itemCategory: str(r.item_category), itemJob: str(r.item_job),
    quantity: Number(r.quantity) || 1, exVat: Number(r.ex_vat) || 0, inVat: Number(r.in_vat) || 0,
    discPct: Number(r.discount_pct) || 0, discBaht: Number(r.discount_baht) || 0,
  }));
  // ยอดที่บันทึกไว้ (บิลเจ้าอื่นอาจมีทศนิยมไม่ตรงสูตร) — เก็บไว้เป็นค่าแก้เอง
  const sAfter = Number(tx.amount_after_discount) || 0, sVat = Number(tx.vat_amount) || 0, sWht = Number(tx.wht_amount) || 0;
  // D179 — ยอดที่ใช้คิดหัก ณ ที่จ่าย (null = ตามยอดบิล) · ต้องเข้า calcIn ด้วย ไม่งั้นบิลที่ตั้งฐานเองถูกมองว่า "ยอดไม่ตรงสูตร"
  const sBase = tx.wht_base == null || tx.wht_base === "" ? null : Number(tx.wht_base);
  const whtRate = Number(tx.wht_rate) || 0, discount = Number(tx.discount) || 0;
  const hasWht = sWht > 0 || whtRate > 0;
  const form: BillForm = {
    type, category: str(tx.category), accountName: str(tx.account_name), contactName: str(tx.contact_name), contactId: str(tx.contact_id),
    description: str(tx.description), txDate: day(tx.transaction_date), taxInvoiceNo: str(tx.tax_invoice_no), taxInvoiceDate: day(tx.tax_invoice_date),
    entityId: str(tx.entity_id), advanceFor: str(tx.advance_for_entity),
    discount, hasVat: sVat > 0, hasWht, whtRate, items, vatMode: "ex",
    manualAmt: false, ovAfterDisc: sAfter, ovVat: sVat, ovWht: sWht, whtBaseInput: sBase ?? "",
  };
  // D218 — ใบเช็คราคาไม่มียอดให้เดาโหมด (ยอด 0 ทุกช่อง) · ex_vat คือราคาที่เก็บ ⇒ เปิดเป็น "ไม่รวม VAT"
  if (isPriceCheck(type)) return form;
  /**
   * D98 — บิลนี้ถูกกรอกด้วยโหมดไหน: ถามว่า "โหมดไหนคำนวณแล้วได้ยอดที่บันทึกไว้"
   * 🚨 ไม่เดาและไม่ต้องมีคอลัมน์ใหม่ · เสมอกัน/ไม่เข้าเลย → "ex" (พฤติกรรมเดิม)
   * 🪤 ต้องตัดสินโหมด **ก่อน** เช็คว่ายอดตรงสูตรไหม ไม่งั้นบิลที่กรอกแบบรวม VAT จะถูกมองว่า
   *    "ยอดไม่ตรงสูตร" แล้วเด้งเข้าโหมดแก้ยอดเองทุกครั้งที่เปิดมาแก้
   */
  const calcIn = {
    items: items.map((it) => ({ quantity: it.quantity === "" ? 0 : it.quantity, exVat: it.exVat, inVat: it.inVat, discBaht: it.discBaht })),
    discount, hasVat: sVat > 0, hasWht, whtRate, whtBase: sBase,
  };
  const vatMode = detectVatMode(calcIn, { amountAfterDiscount: sAfter, vatAmount: sVat, whtAmount: sWht });
  // ถ้ายอดที่บันทึกต่างจากสูตร (ปัดทศนิยม) → เปิดโหมดแก้เองไว้เลย เพื่อคงเลขเดิม
  const c = entryCalc({ ...calcIn, vatMode });
  const manualAmt = Math.abs(c.amountAfterDiscount - sAfter) > 0.005 || Math.abs(c.vatAmount - sVat) > 0.005 || Math.abs(c.whtAmount - sWht) > 0.005;
  return { ...form, vatMode, manualAmt };
}

/** บิลที่แบ่งงวดมี "(งวด 1/3)" ต่อท้ายรายละเอียด — บิลใหม่ไม่ใช่งวดของชุดนั้น */
const INST_TAIL = /\s*\(งวด \d+\/\d+\)\s*$/;

/**
 * "ทำบิลแบบนี้อีก" — ฟอร์มบิลใหม่ที่เติมจากบิลเดิม (ยังไม่บันทึก)
 * · วันที่ = วันนี้ · ไม่เอา: เลข/วันที่ใบกำกับ · ตั้งค้าง/แบ่งงวด/สถานะ · ยอดที่แก้เอง (คิดใหม่จากรายการ)
 * · `text` = บรรทัดบอกผู้ใช้ว่าเติมอะไรมา + เรื่องที่ต้องดูเป็นพิเศษ
 */
export function billAgainForm(tx: Raw, rawItems: Raw[], today: string, dateText: string): { form: BillForm; text: string } {
  const f = billFormOf(tx, rawItems);
  const warn = f.items.length === 0 ? " — บิลเดิมไม่มีรายการ กรอกรายการเอง"
    : f.manualAmt ? " — บิลเดิมแก้ยอดเอง ใบใหม่คิดจากรายการ ตรวจยอดก่อนบันทึก"
    : " — ตรวจยอดก่อนบันทึก";
  return {
    form: { ...f, description: f.description.replace(INST_TAIL, ""), txDate: today, taxInvoiceNo: "", taxInvoiceDate: "", manualAmt: false, ovAfterDisc: 0, ovVat: 0, ovWht: 0 },
    text: `เติมจากบิล ${str(tx.tx_id)} (${dateText})${warn}`,
  };
}
