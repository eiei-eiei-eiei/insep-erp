import { describe, expect, it } from "vitest";
import type { Installment } from "./installments";
import { closedDocTypes, docName, firstDocTypes, orderDocs } from "./orderDocs";
import { orderRowActions } from "./rowActions";

const ORDER_STATUSES = ["รอคอนเฟิร์ม", "รอชำระมัดจำ", "รอชำระเงิน (จ่ายเต็ม)", "กำลังผ่อนชำระ", "รอคลังจัดส่ง", "ส่งของแล้วรอชำระยอดค้าง", "ส่งของแล้วรอชำระเงิน", "ปิดการขาย", "ยกเลิก"];
/** D251 — ปุ่มพิมพ์ออกใบไหน + รายการเอกสารบนมือถือ */
const o = (p: object = {}) => ({
  status: "รอคอนเฟิร์ม", deposit: 0, dueDate: "", invNo: "", taxNo1: "", taxNo2: "", rcptNo1: "", rcptNo2: "", vatAmount: 70, grandTotal: 1070,
  outstandingBalance: 1070, netPayable: 1070, installments: [] as Installment[], ...p,
});
const inst = (seq: number, p: Partial<Installment> = {}) => ({ seq, label: "", percent: 50, amount: 535, shipPoint: false, invNo: "", invDate: "", dueDate: "", paid: false, ...p }) as Installment;
const ids = (x: ReturnType<typeof o>, c: Parameters<typeof orderDocs>[1] = { isVat: true }) => orderDocs(x, c).map((d) => (d.reason ? `(${d.id})` : d.id));

describe("ชนิดใบของปุ่มพิมพ์เดิม (ย้ายมาจาก OrdersTab — ผลต้องเท่าเดิม)", () => {
  it("พิมพ์ชุดแรก", () => {
    expect(firstDocTypes(o({ status: "รอชำระมัดจำ" }))).toEqual(["invoice-deposit"]);
    expect(firstDocTypes(o({ status: "รอคลังจัดส่ง", deposit: 500 }))).toEqual(["invoice", "tax-invoice-deposit"]);
    expect(firstDocTypes(o({ status: "รอชำระเงิน (จ่ายเต็ม)" }))).toEqual(["invoice-only"]);
    expect(firstDocTypes(o({ status: "ส่งของแล้วรอชำระเงิน" }))).toEqual(["invoice"]);
  });
  it("พิมพ์ใบกำกับฯ", () => {
    expect(closedDocTypes(o({ deposit: 500, dueDate: "2026-12-31" }))).toEqual(["tax-invoice-balance"]);
    expect(closedDocTypes(o())).toEqual(["tax-invoice-receipt-do"]);
    expect(closedDocTypes(o({ dueDate: "2026-12-31" }))).toEqual(["tax-invoice-receipt"]);
  });
});

describe("รายการเอกสาร", () => {
  it("ใบที่ยังออกไม่ได้เป็นปุ่มเทาพร้อมเหตุผล", () => {
    expect(ids(o())).toEqual(["quotation", "(first)", "(closed)"]);
    expect(ids(o({ status: "ส่งของแล้วรอชำระเงิน" }))).toEqual(["quotation", "first", "(closed)"]);
    expect(ids(o({ status: "ปิดการขาย" }))).toEqual(["quotation", "first", "closed"]);
    for (const d of orderDocs(o(), { isVat: true })) expect(d.reason === undefined || d.reason.length > 5).toBe(true);
  });
  it("🚨 เปิดได้เฉพาะใบที่จอคอมมีปุ่มพิมพ์ — ครบทุกสถานะ สองทิศ", () => {
    const button = { quotation: "printQuotation", first: "printFirst", closed: "printClosed", cancelled: "printCancelled", creditNotes: "creditNotes" } as const;
    for (const status of ORDER_STATUSES) for (const creditNotes of [undefined, [{ cnNo: "CN1", voided: false }], [{ cnNo: "CN1", voided: true }]]) {
      const x = o({ status });
      const keys = new Set<string>(orderRowActions(x, { canWrite: false, canConfig: false, isVat: true, creditNotes }).map((a) => a.key));
      const open = new Set(orderDocs(x, { isVat: true, creditNotes }).filter((d) => !d.reason).map((d) => d.id));
      for (const [id, key] of Object.entries(button)) expect(open.has(id), `${status} ${id}`).toBe(keys.has(key));
    }
  });
  it("แบ่งงวด: ใบแจ้งหนี้งวดที่ยังไม่รับ · ใบเสร็จงวดที่รับแล้ว · ใบส่งสินค้าเมื่อมีเลข", () => {
    expect(ids(o({ installments: [inst(1), inst(2)] }))).toEqual(["quotation", "(tax-invoice-installment)", "(invoice)"]);
    expect(ids(o({ status: "กำลังผ่อนชำระ", installments: [inst(1, { paid: true, invNo: "I1" }), inst(2, { invNo: "I2" })] })))
      .toEqual(["quotation", "tax-invoice-installment:1", "invoice-installment:2", "(invoice)"]);
    expect(ids(o({ status: "รอคลังจัดส่ง", invNo: "INV1", installments: [inst(1, { paid: true })] }))).toEqual(["quotation", "tax-invoice-installment:1", "invoice"]);
  });
  it("🚨 กิจการไม่จด VAT: ไม่มีคำว่าใบกำกับภาษีสักใบ ทุกสถานะ", () => {
    for (const status of ORDER_STATUSES) for (const installments of [[], [inst(1, { paid: true }), inst(2)]]) {
      const text = JSON.stringify(orderDocs(o({ status, vatAmount: 0, installments }), { isVat: false }));
      expect(text, status).not.toContain("ใบกำกับ");
    }
    expect(docName("tax-invoice-receipt", o(), true)).toContain("ใบกำกับภาษี");
  });
});
