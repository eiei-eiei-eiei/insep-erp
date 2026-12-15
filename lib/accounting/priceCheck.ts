/**
 * lib/accounting/priceCheck — D218 ใบเช็คราคา (บันทึกจากหน้า "บันทึก" ประเภท เช็คราคา · แก้ได้ในค้นบิล)
 *
 * ใบเช็คราคา = จดราคาที่ร้านเสนอไว้ดูในแท็บประวัติราคา **ไม่ใช่เงินที่จ่ายจริง**
 * · ทุกรายงานเงิน/ภาษีกรองทิ้งด้วย type อยู่แล้ว (A13) — แต่ยอดเงินบนหัวบิลต้องเป็น 0 เสมอด้วย
 *   (ฟอร์มบันทึกใช้ state ร่วมกับบิลจริง: ติ๊ก VAT/ส่วนลด/ตั้งค้างค้างไว้แล้วสลับมาเป็นเช็คราคา
 *    ห้ามติดไปกับใบเช็คราคาเงียบ ๆ) ⇒ หัวบิลประกอบที่นี่ที่เดียว ทั้งตอนบันทึกและตอนแก้
 * · ส่วนลดไม่มีในใบเช็คราคา (ประวัติราคาอ่านราคาที่กรอกตรง ๆ · priceHistory.netLine)
 *   ⇒ ตัดส่วนลดรายบรรทัดทิ้งก่อนคิดยอดบรรทัด + แถวที่ไม่มีชื่อรายการไม่บันทึก (ไม่มีประโยชน์ในประวัติ)
 * ★ ไม่มีสูตรเงินในไฟล์นี้ — ยอดบรรทัด/ราคารวม VAT ยังมาจาก buildItemInputs ตัวเดียวกับบิลจริง
 */
import { PRICE_CHECK_TYPE } from "./billTotals";
import type { BillItem, SaveTxInput } from "./itemInputs";
import type { VatMode } from "./calc";

export { PRICE_CHECK_TYPE };

/** หมวดของหัวบิลเช็คราคา (ตามแท็บเช็คราคาเดิม) */
export const PRICE_CHECK_CATEGORY = "เช็คราคา";

/** slug ของแท็บ "เช็คราคา" เดิม — ลิงก์เก่า (?tab=price-check) พามาหน้าบันทึกที่เลือกประเภทนี้ไว้ */
export const PRICE_CHECK_LEGACY_SLUG = "price-check";

/** ป้ายในดร็อปดาวน์ประเภท */
export const PRICE_CHECK_OPTION_LABEL = "เช็คราคา (จดราคาไว้ดู ไม่กระทบบัญชี/ภาษี)";

/** ข้อความบนจอเมื่อเลือกประเภทเช็คราคา (D83 — บอกบนจอ ไม่ใช่ title=) */
export const PRICE_CHECK_NOTE =
  "เช็คราคา: จดราคาที่ร้านเสนอไว้ดูในแท็บ ประวัติราคา — ไม่ใช่เงินที่จ่ายจริง ไม่เข้าบัญชี ยอดเงิน หรือภาษีใด ๆ";

/** คำอธิบายใต้ตารางรายการของใบเช็คราคา (แทน itemsHintText ที่พูดถึงส่วนลด/ยอดบิล) */
export function priceCheckHint(mode: VatMode): string {
  return mode === "in"
    ? "ราคาที่กรอกเป็นราคารวม VAT — ประวัติราคาเก็บเป็นราคาก่อน VAT (÷ 1.07) · ใบเช็คราคาไม่มีส่วนลด"
    : "ราคาที่กรอกเป็นราคาไม่รวม VAT — ประวัติราคาเก็บตามที่กรอก · ใบเช็คราคาไม่มีส่วนลด";
}

export function isPriceCheck(type: string | null | undefined): boolean {
  return type === PRICE_CHECK_TYPE;
}

/** แถวที่จะบันทึกในใบเช็คราคา: มีชื่อรายการ + ไม่มีส่วนลด */
export function priceCheckItems(items: BillItem[]): BillItem[] {
  return items
    .filter((it) => it.itemName.trim() !== "")
    .map((it) => ({ ...it, discPct: 0, discBaht: 0 }));
}

/** หัวบิลใบเช็คราคา — ยอดเงินทุกช่อง 0 · ไม่มีบัญชี/ใบกำกับ/ตั้งค้าง/สำรองจ่าย/รับวัตถุดิบ */
export function priceCheckHeader(h: {
  transaction_date: string;
  contact_name: string;
  contact_id?: string;
  description: string;
  entity_id: string;
}): SaveTxInput {
  return {
    transaction_date: h.transaction_date,
    type: PRICE_CHECK_TYPE,
    account_name: "",
    category: PRICE_CHECK_CATEGORY,
    contact_name: h.contact_name,
    contact_id: h.contact_id,
    description: h.description,
    base_amount: 0,
    discount: 0,
    amount_after_discount: 0,
    vat_amount: 0,
    wht_rate: 0,
    wht_amount: 0,
    // 🪤 D179 — หน้าแก้บิลต้องส่ง key นี้เสมอ (ไม่ส่ง = RPC คงค่าเดิม)
    wht_base: null,
    net_amount: 0,
    tax_invoice_no: "",
    tax_invoice_date: "",
    entity_id: h.entity_id,
    ap_ar_status: "",
    due_date: "",
    forward_material: false,
    advance_for_entity: "",
  };
}
