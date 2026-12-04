/**
 * รายการสินค้าในบิล → payload ที่ RPC รับ (`p_items` ของ fn_save_transaction / fn_edit_transaction)
 *
 * ★ ย้ายมาจาก app/(app)/accounting/_components/billItems.ts (D141) คำต่อคำ
 *   เพื่อให้ Claude connector (app/api/mcp · ฝั่ง server) ประกอบรายการด้วยตัวเดียวกับฟอร์ม
 *   ไม่ใช่ก๊อปไปอีกชุด (บทเรียน billItems D42: เลขตอนสร้าง ≠ เลขตอนแก้)
 * 🚨 ไฟล์นี้ต้องไม่ import React — ฝั่ง server ใช้ด้วย · billItems.ts re-export ต่อให้ฟอร์ม
 */
import { itemTotal, inVatFromExVat, allocateExTotals, type VatMode } from "./calc";

/** แถวรายการที่ RPC รับ */
export type TxItemInput = {
  item_name: string;
  quantity: number;
  in_vat: number;
  ex_vat: number;
  total_price: number;
  discount_pct?: number;
  discount_baht?: number;
  item_category?: string;
  item_job?: string;
};

/** หัวบิลที่ fn_save_transaction รับ (`p`) — ค่าเงินคำนวณจาก entryCalc แล้ว */
export type SaveTxInput = {
  transaction_date: string;
  type: string;
  account_name?: string;
  category?: string;
  contact_name?: string;
  contact_id?: string; // ระบุสาขาที่แน่นอน (multi-branch, D30)
  description?: string;
  base_amount: number;
  discount: number;
  amount_after_discount: number;
  vat_amount: number;
  wht_rate: number;
  wht_amount: number;
  /**
   * D179 — ยอดที่ใช้คิดหัก ณ ที่จ่าย (ค่าจาก whtBaseForSave) · null = ยอดหลังหักส่วนลดทั้งบิล
   * 🪤 ไม่ส่ง key ตอนแก้บิล = RPC คงค่าเดิม (ไม่ล้าง) — หน้าแก้บิลจึงต้องส่งเสมอ แม้เป็น null
   */
  wht_base?: number | null;
  net_amount: number;
  tax_invoice_no?: string;
  tax_invoice_date?: string;
  receipt_image_url?: string;
  entity_id: string;
  ap_ar_status?: "AP" | "AR" | "";
  due_date?: string;
  forward_material?: boolean;
  /** D119 — type สำรองจ่าย: กิจการที่ซื้อให้ (entity_id = กิจการของคนจ่าย) */
  advance_for_entity?: string;
  /** D141 — บิลจาก Claude connector · ไม่ส่ง = 'ui' (ค่าปริยายของ RPC) */
  source?: "claude";
};

export type Qty = number | "";
export type BillItem = {
  itemName: string;
  itemCategory: string;
  itemJob: string;
  quantity: Qty;
  exVat: number;
  inVat: number;
  discPct: number;
  discBaht: number;
};

/** แถวที่นับเป็น "มีของ" — ในโหมด in ผู้ใช้อาจกรอกเฉพาะช่องรวม VAT */
export function hasContent(it: BillItem, mode: VatMode = "ex"): boolean {
  return Boolean(it.itemName || it.exVat || (mode === "in" && it.inVat));
}

/**
 * D207 — ราคา/หน่วยรวม VAT (`in_vat`) ที่เก็บต่อบรรทัด
 * · บิลไม่มี VAT → เท่าราคาที่พิมพ์ (`ex_vat`) — ไม่มี VAT ให้บวก
 * · มี VAT + กรอกราคาไม่รวม VAT → ex × 1.07 (คิดใหม่ทุกครั้ง ไม่เชื่อค่าที่ค้างใน state:
 *   เปิดบิลเก่าที่ไม่มี VAT มาติ๊ก VAT แล้ว in_vat ต้องขยับตาม)
 * · มี VAT + กรอกราคารวม VAT → เลขที่พิมพ์ (ตามเดิม)
 * 🪤 ระบบเดิม (GAS) คูณ 1.07 เสมอแม้ไม่มี VAT ⇒ get_bill/ประวัติราคาบอก "ราคารวม VAT" ที่ไม่มีใครจ่าย
 * 🚨 ช่องนี้ไม่เข้าสูตรยอดบิล (entryCalc อ่านคอลัมน์ของโหมดที่มีผล · ไม่มี VAT = ex เสมอ) ⇒ ยอดเงินไม่ขยับ
 */
export function inVatForSave(it: Pick<BillItem, "exVat" | "inVat">, mode: VatMode, hasVat: boolean): number {
  if (!hasVat) return it.exVat;
  if (mode === "in") return it.inVat || inVatFromExVat(it.exVat);
  return inVatFromExVat(it.exVat);
}

/**
 * แถวรายการ → payload ที่ RPC รับ (ช่องว่าง = 1 ตอนบันทึก ตามเดิม)
 * 🚨 `hasVat` บังคับส่ง (D207) — ลืมส่ง = บิลไม่มี VAT ได้ in_vat ×1.07 กลับมาอีก
 */
export function buildItemInputs(items: BillItem[], mode: VatMode, baseAmount: number, hasVat: boolean): TxItemInput[] {
  const kept = items.filter((it) => hasContent(it, mode));
  const qtyOf = (it: BillItem) => (it.quantity === "" ? 1 : it.quantity);
  /**
   * total_price = ยอดบรรทัด **ก่อน VAT** (คอลัมน์นี้โผล่ในการ์ด "ดู" และแท็บประวัติราคา)
   * · โหมด ex: qty×ราคาไม่รวม VAT − ส่วนลด (เหมือนเดิมทุกตัวอักษร)
   * · โหมด in: ยอดบรรทัดที่กรอกเป็นยอด *รวม VAT* → ต้องถอดแล้วเกลี่ยให้ผลรวมเท่า
   *   baseAmount ของบิลเป๊ะ ไม่งั้นบวกคอลัมน์แล้วไม่ตรงกับยอดก่อน VAT ของบิลเดียวกัน
   */
  const totals = mode === "in"
    ? allocateExTotals(kept.map((it) => itemTotal(qtyOf(it), it.inVat, it.discBaht)), baseAmount)
    : kept.map((it) => itemTotal(qtyOf(it), it.exVat, it.discBaht));
  return kept.map((it, i) => ({
    item_name: it.itemName,
    quantity: qtyOf(it),
    in_vat: inVatForSave(it, mode, hasVat),
    ex_vat: it.exVat,
    total_price: totals[i] ?? 0,
    discount_pct: it.discPct,
    discount_baht: it.discBaht,
    item_category: it.itemCategory,
    item_job: it.itemJob,
  }));
}
