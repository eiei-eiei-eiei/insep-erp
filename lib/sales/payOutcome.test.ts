import { describe, expect, it } from "vitest";
import { processOrder, type OrderAction, type OrderState } from "./orders";
import type { Installment } from "./installments";
import { payOutcome } from "./payOutcome";

/** D251 — ประโยค "กดแล้วเกิดอะไรต่อ" ต้องตรงกับที่ processOrder ทำจริง */
const plan = (p: Partial<Installment> = {}) => [{ seq: 1, label: "", percent: 50, amount: 535, shipPoint: false, invNo: "", invDate: "", dueDate: "", paid: false, ...p }] as Installment[];
const st = (p: Partial<OrderState> = {}): OrderState => ({
  quNo: "QU1", orderNo: "ORD1", status: "รอคอนเฟิร์ม", deposit: 0, outstandingBalance: 1070, subTotal: 1000, discount: 0, whtPercent: 0,
  category: "รายได้ค่าสินค้า", customerName: "ทดสอบ", invNo: "", taxNo1: "", taxNo2: "", ...p,
});
const cases: [OrderAction, OrderState][] = [
  ["ISSUE_INVOICE_FULL", st()],
  ["ISSUE_INVOICE_DEPOSIT", st()],
  ["SEND_TO_WH", st()],
  ["DEPOSIT_AND_SEND", st({ status: "รอชำระมัดจำ" })],
  ["FULL_PAYMENT_AND_SEND", st({ status: "รอชำระเงิน (จ่ายเต็ม)" })],
  ["PAY_BALANCE", st({ status: "ส่งของแล้วรอชำระยอดค้าง", deposit: 535, outstandingBalance: 535 })],
  ["FULL_PAYMENT_LATER", st({ status: "ส่งของแล้วรอชำระเงิน" })],
  ["SHIP_PLAN", st({ status: "กำลังผ่อนชำระ", installments: plan() })],
  ["RECEIVE_INSTALLMENT", st({ installments: plan() })],
  ["RECEIVE_INSTALLMENT", st({ installments: plan({ shipPoint: true }) })],
  ["RECEIVE_INSTALLMENT", st({ status: "ส่งของแล้วรอชำระยอดค้าง", deposit: 535, outstandingBalance: 535, installments: plan() })],
  ["RECEIVE_INSTALLMENT", st({ status: "กำลังผ่อนชำระ", deposit: 535, outstandingBalance: 535, installments: plan() })],
];

describe("payOutcome", () => {
  it.each(cases)("%s", (action, order) => {
    const payload = { amount: 535, method: "โอนเงิน", docDate: "2026-12-30", creditDays: 30, installmentSeq: 1 };
    const r = processOrder(order, action, payload, [{ name: "ก", qty: 1, price: 1070 }], { invNo: "I", taxNo1: "T1", taxNo2: "T2" }, { taxId: "", branch: "", address: "" }, { accountName: "ธนาคาร", entityId: "EID01" });
    const text = payOutcome(action, order, { isVat: true, amount: 535, shipPoint: order.installments?.[0].shipPoint });
    expect(text.includes("ส่งเข้าคลังให้จัดของ"), text).toBe(r.newStatus === "รอคลังจัดส่ง");
    expect(text.includes("ปิดการขายให้"), text).toBe(r.newStatus === "ปิดการขาย");
    expect(text.includes("ใบกำกับภาษี/ใบเสร็จ"), text).toBe(r.revenue !== null);
    expect(payOutcome(action, order, { isVat: false, amount: 535 })).not.toContain("ใบกำกับ");
  });
});
