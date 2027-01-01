import { describe, expect, it } from "vitest";
import { billAgainForm, billFormOf } from "./billForm";
import { entryCalc } from "./calc";

/** D251 — แถวใน DB → ช่องบนจอ (แก้บิล + ทำบิลแบบนี้อีก) */
const tx = (p: Record<string, unknown> = {}) => ({
  tx_id: "TX-1", type: "รายจ่าย", category: "ค่าของ", account_name: "ก", contact_name: "ร้าน", contact_id: "C-1", description: "ของ (งวด 2/3)",
  transaction_date: "2026-11-02", tax_invoice_no: "IV1", tax_invoice_date: "2026-11-02", entity_id: "EID01", advance_for_entity: null,
  discount: 0, amount_after_discount: 100, vat_amount: 7, wht_rate: 0, wht_amount: 0, wht_base: null, ap_ar_status: "AP", due_date: "2026-12-01", ...p,
});
const it1 = (p: Record<string, unknown> = {}) => ({ item_name: "ของ", item_category: "a", item_job: "b", quantity: 1, ex_vat: 100, in_vat: 107, discount_pct: 0, discount_baht: 0, ...p });
const net = (f: ReturnType<typeof billFormOf>) => entryCalc({ items: f.items.map((i) => ({ quantity: Number(i.quantity), exVat: i.exVat, inVat: i.inVat, discBaht: i.discBaht })), discount: f.discount, hasVat: f.hasVat, hasWht: f.hasWht, whtRate: f.whtRate, vatMode: f.vatMode, whtBase: f.whtBaseInput === "" ? null : f.whtBaseInput }).netAmount;

describe("billFormOf", () => {
  it("ยอดตรงสูตร = ไม่เข้าโหมดแก้ยอดเอง · บิลราคารวม VAT เปิดเป็น 'รวม VAT'", () => {
    expect(billFormOf(tx(), [it1()])).toMatchObject({ vatMode: "ex", manualAmt: false, hasVat: true, hasWht: false, txDate: "2026-11-02" });
    const inc = billFormOf(tx({ amount_after_discount: 280.37, vat_amount: 19.63 }), [it1({ quantity: 3, ex_vat: 93.46, in_vat: 100 })]);
    expect(inc).toMatchObject({ vatMode: "in", manualAmt: false });
    expect(net(inc)).toBe(300);
  });
  it("🚨 ยอดที่บันทึกไม่ตรงสูตร = โหมดแก้ยอดเอง คงเลขเดิม", () => {
    expect(billFormOf(tx({ amount_after_discount: 100.01 }), [it1()])).toMatchObject({ manualAmt: true, ovAfterDisc: 100.01, ovVat: 7, ovWht: 0 });
  });
  it("🚨 ฐานหักบางส่วน (D179) ไม่ถูกมองว่ายอดผิดสูตร · ไม่ตั้งฐาน = ตามยอดบิล", () => {
    expect(billFormOf(tx({ wht_rate: 3, wht_amount: 1.5, wht_base: 50 }), [it1()])).toMatchObject({ whtBaseInput: 50, manualAmt: false, hasWht: true });
    expect(billFormOf(tx({ wht_rate: 3, wht_amount: 3 }), [it1()]).whtBaseInput).toBe("");
  });
  it("ใบเช็คราคา (ยอด 0) เปิดเป็น 'ไม่รวม VAT' ไม่เข้าโหมดแก้ยอดเอง", () => {
    expect(billFormOf(tx({ type: "เช็คราคา", amount_after_discount: 0, vat_amount: 0 }), [it1()])).toMatchObject({ vatMode: "ex", manualAmt: false });
  });
});

describe("billAgainForm — ทำบิลแบบนี้อีก", () => {
  const again = (p = {}, items = [it1()]) => billAgainForm(tx(p), items, "2026-12-30", "2 พ.ย.");
  it("ได้: ประเภท คู่ค้า หมวด บัญชี ภาษี รายการ · วันที่ = วันนี้ · ไม่ได้: ใบกำกับ และเลขงวด", () => {
    const { form, text } = again({ wht_rate: 3, wht_amount: 3 });
    expect(form).toMatchObject({ type: "รายจ่าย", contactId: "C-1", category: "ค่าของ", accountName: "ก", hasVat: true, hasWht: true, whtRate: 3, txDate: "2026-12-30", taxInvoiceNo: "", taxInvoiceDate: "", description: "ของ" });
    expect(form.items).toHaveLength(1);
    expect(text).toBe("เติมจากบิล TX-1 (2 พ.ย.) — ตรวจยอดก่อนบันทึก");
  });
  it("🚨 บิลเดิมแก้ยอดเอง: ใบใหม่คิดจากรายการ (ไม่ติดยอดเก่า) และบอกผู้ใช้", () => {
    const { form, text } = again({ amount_after_discount: 100.01 });
    expect(form).toMatchObject({ manualAmt: false, ovAfterDisc: 0, ovVat: 0, ovWht: 0 });
    expect(text).toContain("บิลเดิมแก้ยอดเอง");
  });
  it("บิลเดิมไม่มีรายการ (ย้ายจากระบบเก่า) = บอกให้กรอกเอง ไม่แต่งรายการให้", () => {
    const { form, text } = again({}, []);
    expect(form.items).toEqual([]);
    expect(text).toContain("กรอกรายการเอง");
  });
});
