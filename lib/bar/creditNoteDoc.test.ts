import { describe, it, expect } from "vitest";
import { barCnFromRow, liveCnNos, priorOf, type BarCnRecord } from "./creditNote";
import { buildCreditNoteA4, creditNoteA4Document, creditNoteLines, creditNotePageHtml } from "./creditNoteDoc";

/**
 * golden **B32** (ต่อ) — ใบพิมพ์ใบลดหนี้ของบาร์ A4 (D228 · C3)
 * 🚨 ตัวเลขบนกระดาษ = ค่าแช่ใน `bar_credit_note` · ตารางรายการรวมได้เท่ายอดบนใบเสมอ
 * ★ ตัวอย่างเดียวกับเทส DB: บิล A 2×300 (สูตร 30 ml) + B 1×470 = 1,070 · ใบเต็มรูป 1,000 / 70
 */

const ROW: Record<string, unknown> = {
  cn_no: "BCN261223-001", tax_no: "BT261015-001", sale_no: "B261015-001", cn_date: "2026-12-23",
  kind: "return", reason: "return", detail: "", reason_text: "รับคืนสินค้า",
  buyer_name: "ทดสอบ D228 บริษัทผู้ซื้อ จำกัด", buyer_address: "1 ถนนทดสอบ", buyer_tax_id: "0105561111117", buyer_branch: "สำนักงานใหญ่",
  ref_date: "2026-10-15", ref_base: "1000.00", ref_vat: "70.00",
  original_value: "1000.00", correct_value: "719.63", diff_value: "280.37", vat_amount: "19.63", total_amount: "300.00",
  items: [{ id: 1, name: "A", qty: 1, price: 300 }], restocked: true, refund_account: "บัญชีบาร์", status: "ปกติ",
  void_reason: null, created_at: "2026-12-23T05:00:00Z",
};
const CN = barCnFromRow(ROW);
const SELLER = { name: "บริษัท ทดสอบ D228 จำกัด", address: "1 ถนนผู้ขาย", taxId: "0105500000001", branch: "00000", isVat: true };
const BILL = [{ name: "A", qty: 2, amount: 600 }, { name: "B", qty: 1, amount: 470 }];
const a4 = (over: Partial<BarCnRecord> = {}) =>
  buildCreditNoteA4({ cn: { ...CN, ...over }, seller: SELLER, billLines: BILL, dateFormat: "dd_mm_yyyy_be" });
const sum = (ls: { amount: number }[]) => Math.round(ls.reduce((t, l) => t + l.amount, 0) * 100) / 100;

describe("barCnFromRow — แถว DB → ค่าแช่", () => {
  it("numeric (string) เป็น number · items เป็น array · สถานะ", () => {
    expect([CN.refBase, CN.original, CN.correct, CN.diff, CN.vat, CN.total]).toEqual([1000, 1000, 719.63, 280.37, 19.63, 300]);
    expect(CN.items).toEqual([{ id: 1, name: "A", qty: 1, price: 300 }]);
    expect(CN.status).toBe("ปกติ");
    expect(barCnFromRow({ ...ROW, status: "ยกเลิก", void_reason: "ออกผิด" })).toMatchObject({ status: "ยกเลิก", voidReason: "ออกผิด" });
  });
  it("ใบยกเลิกไม่นับใน prior/ล็อก · ใบของใบกำกับอื่นไม่นับ", () => {
    const list = [CN, { ...CN, cnNo: "X2", status: "ยกเลิก" as const }, { ...CN, cnNo: "X3", taxNo: "อื่น" }];
    expect(liveCnNos(list, CN.taxNo)).toEqual(["BCN261223-001"]);
    expect(priorOf(list, CN.taxNo)).toEqual([{ diff: 280.37, vat: 19.63, total: 300, items: [{ id: 1, qty: 1 }] }]);
  });
});

describe("ตารางรายการรวมได้เท่ายอดบนใบเสมอ", () => {
  it("คืนบางรายการ: บรรทัดที่คืน (ราคารวม VAT)", () => {
    const ls = creditNoteLines(CN, BILL);
    expect(ls).toEqual([{ no: 1, name: "A", qty: 1, price: 300, amount: 300 }]);
  });
  it("ลดราคา: บรรทัดเดียว = ยอดรวมลดหนี้", () => {
    const ls = creditNoteLines({ kind: "discount", items: [], total: 107 }, BILL);
    expect(ls).toEqual([{ no: 1, name: "ลดราคาสินค้า/บริการตามใบกำกับภาษีเดิม", qty: 1, price: 107, amount: 107 }]);
  });
  it("ลดทั้งใบหลังลดหนี้ไปแล้ว: รายการทั้งบิล + บรรทัดหักยอดที่ลดไปแล้ว → รวม = ยอดใบ", () => {
    const ls = creditNoteLines({ kind: "full", items: [], total: 670 }, BILL);
    expect(ls.at(-1)).toEqual({ no: null, name: "หัก ส่วนลดท้ายบิล / ยอดที่ลดหนี้ไปแล้ว", qty: null, price: null, amount: -400 });
    expect(sum(ls)).toBe(670);
  });
  it("ปัดเศษขึ้น (ยอดใบมากกว่ารายการ) → บรรทัดปัดเศษบวก · บรรทัดที่ยกเลิกไม่แสดง", () => {
    const ls = creditNoteLines({ kind: "full", items: [], total: 1070.5 }, [...BILL, { name: "C", qty: 1, amount: 99, voided: true }]);
    expect(ls.map((l) => l.name)).toEqual(["A", "B", "ปัดเศษตามใบกำกับภาษีเดิม"]);
    expect(sum(ls)).toBe(1070.5);
  });
});

describe("A4 — buildCreditNoteA4 / creditNotePageHtml", () => {
  it("🚨 เนื้อหาบังคับครบ (ม.86/10): คำว่า ใบลดหนี้ · ผู้ขาย+เลขภาษี+สาขา · ผู้ซื้อ · เลขที่ · วันที่ · อ้างใบเดิม · มูลค่าเดิม/ถูกต้อง/ผลต่าง/VAT · เหตุ", () => {
    const html = creditNotePageHtml(a4(), "ต้นฉบับ / Original");
    for (const t of [
      ">ใบลดหนี้<", SELLER.name, "เลขประจำตัวผู้เสียภาษี 0105500000001 (สำนักงานใหญ่)",
      CN.buyer.name, CN.buyer.address, "เลขประจำตัวผู้เสียภาษี 0105561111117 (สำนักงานใหญ่)",
      "BCN261223-001", "วันที่ 23/12/2569", "อ้างอิงใบกำกับภาษีเลขที่ BT261015-001 ลงวันที่ 15/10/2569",
      "มูลค่าตามใบกำกับภาษีเดิม", "1,000.00", "มูลค่าที่ถูกต้อง", "719.63", "ผลต่าง (มูลค่าที่ลดลง)", "280.37",
      "19.63", "รวมลดหนี้ทั้งสิ้น", "300.00", "เหตุที่ออกใบลดหนี้:</b> รับคืนสินค้า", "คืนเงินให้ลูกค้าแล้ว จากบัญชี: บัญชีบาร์",
      "ผู้รับใบลดหนี้",
    ]) expect(html, t).toContain(t);
    expect(html).not.toContain("ใบหักหนี้");
    expect(html).not.toContain("หัก ลดหนี้ครั้งก่อน"); // ใบแรก — ไม่มีบรรทัดครั้งก่อน
  });
  it("ใบที่สอง: บรรทัด 'หัก ลดหนี้ครั้งก่อน' = มูลค่าเดิม − มูลค่าที่ลดได้ก่อนใบนี้", () => {
    const d = a4({ original: 719.63, correct: 626.18, diff: 93.45, vat: 6.55, total: 100, kind: "discount" });
    expect(d.prior).toBe(280.37);
    expect(creditNotePageHtml(d, "x")).toContain("-280.37");
  });
  it("ต้นฉบับ + สำเนา = 2 หน้า .ti-page มี data-doc-title/copy/no (D219) · @page A4", () => {
    const doc = creditNoteA4Document(a4());
    expect(doc.match(/class="ti-page"/g)?.length).toBe(2);
    expect(doc).toContain('data-doc-title="ใบลดหนี้ BCN261223-001" data-doc-copy="ต้นฉบับ / Original" data-doc-no="BCN261223-001"');
    expect(doc).toContain('data-doc-copy="สำเนา / Copy"');
    expect(doc).toContain("<title>ใบลดหนี้ BCN261223-001</title>");
    expect(doc).toContain("@page { size: A4");
  });
  it("ใบยกเลิก: ตรา + เหตุผล · escape ชื่อผู้ซื้อ", () => {
    const html = creditNotePageHtml(a4({ status: "ยกเลิก", voidReason: "ออกผิด", buyer: { ...CN.buyer, name: "<b>X</b>" } }), "x");
    expect(html).toContain("ใบลดหนี้นี้ถูกยกเลิก");
    expect(html).toContain("เหตุผลที่ยกเลิก: ออกผิด");
    expect(html).toContain("&lt;b&gt;X&lt;/b&gt;");
  });
  it("ผู้ซื้อไม่ระบุสาขา (บุคคล) → ไม่พิมพ์วงเล็บสาขา (D223)", () => {
    const html = creditNotePageHtml(a4({ buyer: { ...CN.buyer, branch: "" } }), "x");
    expect(html).toContain("เลขประจำตัวผู้เสียภาษี 0105561111117</div>");
  });
});
