import { describe, expect, it } from "vitest";
import type { Installment } from "./installments";
import { orderRowActions, ORDER_LEAD } from "./rowActions";
import {
  CHIP_LABEL, GROUP_LABEL, groupOrders, isOpenOrder, matchOrder, orderChips, orderDueISO, orderGroup, orderSteps, orderTimeline, overdueDays, planProgress,
  type BoardOrder,
} from "./orderBoard";

const ORDER_STATUSES = ["รอคอนเฟิร์ม", "รอชำระมัดจำ", "รอชำระเงิน (จ่ายเต็ม)", "กำลังผ่อนชำระ", "รอคลังจัดส่ง", "ส่งของแล้วรอชำระยอดค้าง", "ส่งของแล้วรอชำระเงิน", "ปิดการขาย", "ยกเลิก"];
/** D251 — หน้าออเดอร์บนมือถือ: กลุ่ม · ปุ่มขั้นถัดไป · เส้นเวลา · เกินกำหนด */
const o = (p: Partial<BoardOrder> = {}): BoardOrder => ({
  quNo: "QU1", orderNo: "ORD1", customerName: "ลูกค้าทดสอบ", createdOn: "2026-12-01", status: "รอคอนเฟิร์ม",
  netPayable: 1070, grandTotal: 1070, outstandingBalance: 1070, deposit: 0,
  dueDate: "", depDueDate: "", depInvNo: "", depInvDate: "", invNo: "", docDate1: "", installments: [], ...p,
});
const inst = (seq: number, amount: number, p: Partial<Installment> = {}): Installment =>
  ({ seq, label: "", percent: 50, amount, shipPoint: false, invNo: "", invDate: "", dueDate: "", paid: false, ...p }) as Installment;
const acts = (x: BoardOrder, canWrite = true) => orderRowActions(x, { canWrite, canConfig: canWrite, isVat: true });
const steps = (x: BoardOrder, c: { canWrite?: boolean; credit?: boolean } = {}) =>
  orderSteps(x, acts(x, c.canWrite ?? true), { canWrite: c.canWrite ?? true, credit: c.credit ?? false });
const fmt = { money: (n: number) => n.toFixed(2), date: (s: string) => s };

describe("กลุ่มงานของออเดอร์", () => {
  it("ทุกสถานะที่ระบบมี เข้ากลุ่มครบและถูกกลุ่ม", () => {
    const want: Record<string, string> = {
      "รอคอนเฟิร์ม": "wait", "รอชำระมัดจำ": "money", "รอชำระเงิน (จ่ายเต็ม)": "money", "กำลังผ่อนชำระ": "money", "รอคลังจัดส่ง": "ship",
      "ส่งของแล้วรอชำระยอดค้าง": "owe", "ส่งของแล้วรอชำระเงิน": "owe", "ปิดการขาย": "done", "ยกเลิก": "void",
    };
    for (const s of ORDER_STATUSES) expect(orderGroup(o({ status: s })), s).toBe(want[s]);
    expect(Object.keys(want).sort()).toEqual([...ORDER_STATUSES].sort());
  });
  it("แบ่งงวด: ยังไม่ออกใบแจ้งหนี้ = รอลูกค้าตกลง · ออกใบแล้ว = รอรับเงิน (สถานะใน DB ยังเป็นรอคอนเฟิร์ม)", () => {
    expect(orderGroup(o({ installments: [inst(1, 535), inst(2, 535)] }))).toBe("wait");
    expect(orderGroup(o({ installments: [inst(1, 535, { invNo: "INV1" }), inst(2, 535)] }))).toBe("money");
  });
  it("รวมยอดค้างต่อกลุ่ม · กลุ่มที่จบแล้วไม่มียอดค้าง · กลุ่มว่างไม่ขึ้น", () => {
    const g = groupOrders([o({ status: "ปิดการขาย", outstandingBalance: 0 }), o({ status: "รอคลังจัดส่ง", outstandingBalance: 0.1 }), o({ status: "รอคลังจัดส่ง", outstandingBalance: 0.2 }), o()]);
    expect(g.map((x) => [x.label, x.orders.length, x.owe])).toEqual([["รอลูกค้าตกลง", 1, 1070], ["รอส่งของ", 2, 0.3], ["ปิดการขาย", 1, 0]]);
  });
  it("ชิปนับจากออเดอร์ที่ยังเปิด · ชื่อชิปปิด/ยกเลิก ตรงกับที่กล่องยกเลิกชี้ไป", () => {
    const chips = orderChips([o(), o({ status: "รอคลังจัดส่ง" }), o({ status: "ส่งของแล้วรอชำระเงิน" })], 7);
    expect(chips.map((c) => c.n)).toEqual([3, 1, 0, 1, 1, 7]);
    expect(CHIP_LABEL.end).toBe("ปิด / ยกเลิก");
    expect(new Set(Object.values(GROUP_LABEL)).size).toBe(6);
  });
  it("ค้น: เลขใบ · เลขออเดอร์ · ชื่อลูกค้า ไม่สนตัวพิมพ์", () => {
    for (const q of ["qu1", "ord1", "ทดสอบ", ""]) expect(matchOrder(o(), q), q).toBe(true);
    expect(matchOrder(o(), "ไม่มี")).toBe(false);
  });
});

describe("เกินกำหนด", () => {
  const today = "2026-12-30";
  it("ครบวันนี้ = ยังไม่เกิน · เมื่อวาน = 1 วัน", () => {
    expect(overdueDays(o({ status: "ส่งของแล้วรอชำระเงิน", dueDate: "2026-12-30" }), today)).toBe(0);
    expect(overdueDays(o({ status: "ส่งของแล้วรอชำระเงิน", dueDate: "2026-12-29" }), today)).toBe(1);
  });
  it("ไม่มีวันครบกำหนด / ไม่มียอดค้าง / จบแล้ว = ไม่มีทางเกินกำหนด", () => {
    expect(overdueDays(o(), today)).toBe(0);
    expect(overdueDays(o({ status: "รอคลังจัดส่ง", dueDate: "2026-12-01", outstandingBalance: 0 }), today)).toBe(0);
    for (const status of ["ปิดการขาย", "ยกเลิก"]) expect(overdueDays(o({ status, dueDate: "2026-12-01" }), today)).toBe(0);
  });
  it("แบ่งงวดใช้วันของงวดถัดไป ไม่ใช่ของออเดอร์ · มัดจำเดิมใช้วันของใบมัดจำ", () => {
    const plan = [inst(1, 535, { paid: true, dueDate: "2026-12-01" }), inst(2, 535, { dueDate: "2026-12-25" })];
    expect(orderDueISO(o({ status: "กำลังผ่อนชำระ", dueDate: "2026-11-01", installments: plan }))).toBe("2026-12-25");
    expect(orderDueISO(o({ status: "รอชำระมัดจำ", depDueDate: "2026-12-20", dueDate: "" }))).toBe("2026-12-20");
  });
});

describe("ปุ่มขั้นถัดไป", () => {
  it("รอตกลง: ลูกค้าเงินสด = ออกใบแจ้งหนี้ก่อน · มีเครดิตเทอม = ส่งคลังก่อน — อีกทางยังอยู่", () => {
    expect(steps(o()).map((s) => s.key)).toEqual(["invoiceFull", "sendCredit"]);
    expect(steps(o(), { credit: true }).map((s) => s.key)).toEqual(["sendCredit", "invoiceFull"]);
  });
  it("ยอดบนปุ่ม = ยอดที่กล่องรับเงินใช้", () => {
    expect(steps(o({ status: "รอชำระเงิน (จ่ายเต็ม)", netPayable: 1040, grandTotal: 1070, outstandingBalance: 1040 }))).toEqual([{ key: "fullSend", label: "รับเต็ม & ส่งคลัง", amount: 1040 }]);
    expect(steps(o({ status: "ส่งของแล้วรอชำระยอดค้าง", deposit: 500, outstandingBalance: 570 }))[0]).toMatchObject({ key: "payBalance", amount: 570 });
    expect(steps(o({ status: "ส่งของแล้วรอชำระเงิน" }))[0]).toMatchObject({ key: "payLater", amount: 1070 });
  });
  it("แบ่งงวด = รับงวดถัดไปตามยอดในแผน · รอคลัง = ไปที่คลังก่อน แล้วค่อยรับงวด", () => {
    const plan = [inst(1, 535, { paid: true }), inst(2, 214), inst(3, 321)];
    expect(steps(o({ status: "กำลังผ่อนชำระ", installments: plan }))).toEqual([{ key: "receive", label: "รับงวดที่ 2/3", amount: 214 }]);
    expect(steps(o({ status: "รอคลังจัดส่ง", installments: plan })).map((s) => s.key)).toEqual(["warehouse", "receive"]);
  });
  it("จบแล้ว/ไม่มีสิทธิ์เขียน = ไม่มีปุ่ม · ทุกสถานะที่เปิดอยู่มีปุ่มให้ฝ่ายขายเสมอ", () => {
    for (const status of ORDER_STATUSES) {
      const x = o({ status, installments: status === "กำลังผ่อนชำระ" ? [inst(1, 535, { paid: true }), inst(2, 535)] : [] });
      expect(steps(x, { canWrite: false }), status).toEqual([]);
      expect(steps(x).length > 0, status).toBe(isOpenOrder(x));
    }
  });
  it("ปัดขวา = แผ่นเอกสาร (ไม่ชนชื่อปุ่มที่เขียนข้อมูล)", () => {
    for (const status of ORDER_STATUSES) expect(acts(o({ status })).some((a) => (a.key as string) === ORDER_LEAD)).toBe(false);
  });
});

describe("เส้นเวลา", () => {
  const line = (x: BoardOrder) => orderTimeline(x, fmt).map((s) => `${s.label}:${s.state}`);
  it("เครดิต: ส่งของก่อน แล้วรับเงิน", () => {
    expect(line(o({ status: "ส่งของแล้วรอชำระเงิน", dueDate: "2026-12-31" }))).toEqual(["เสนอราคา:done", "ลูกค้าตกลง:done", "ส่งของ:done", "รับเงิน:now", "ปิดการขาย:todo"]);
  });
  it("จ่ายเต็มก่อน: รับเงินแล้วจึงส่งของ", () => {
    expect(line(o({ status: "รอชำระเงิน (จ่ายเต็ม)" }))).toEqual(["เสนอราคา:done", "ลูกค้าตกลง:done", "รับเงิน:now", "ส่งของ:todo", "ปิดการขาย:todo"]);
    expect(line(o({ status: "รอคลังจัดส่ง", outstandingBalance: 0 }))).toEqual(["เสนอราคา:done", "ลูกค้าตกลง:done", "รับเงิน:done", "ส่งของ:now", "ปิดการขาย:todo"]);
  });
  it("มัดจำเดิม: รับมัดจำ → ส่งของ → รับยอดที่เหลือ", () => {
    expect(line(o({ status: "ส่งของแล้วรอชำระยอดค้าง", deposit: 500, outstandingBalance: 570, dueDate: "2026-12-31" })))
      .toEqual(["เสนอราคา:done", "ลูกค้าตกลง:done", "รับมัดจำ:done", "ส่งของ:done", "รับยอดที่เหลือ:now", "ปิดการขาย:todo"]);
  });
  it("แบ่งงวด: ส่งของอยู่หลังงวดที่เป็นจุดส่งของ", () => {
    const plan = [inst(1, 535, { paid: true, label: "มัดจำ" }), inst(2, 214, { shipPoint: true }), inst(3, 321)];
    expect(line(o({ status: "กำลังผ่อนชำระ", installments: plan })))
      .toEqual(["เสนอราคา:done", "ลูกค้าตกลง:done", "รับงวดที่ 1 มัดจำ:done", "รับงวดที่ 2:now", "ส่งของ:todo", "รับงวดที่ 3:todo", "ปิดการขาย:todo"]);
  });
  it("รอตกลงยังไม่รู้ว่าทางไหน = ไม่เดา · ยกเลิก = จบที่ยกเลิก · ปิดแล้ว = ครบทุกขั้น", () => {
    expect(line(o())).toEqual(["เสนอราคา:done", "ลูกค้าตกลง:now", "ส่งของและรับเงิน:todo", "ปิดการขาย:todo"]);
    expect(line(o({ status: "ยกเลิก" }))).toEqual(["เสนอราคา:done", "ยกเลิก:void"]);
    expect(orderTimeline(o({ status: "ปิดการขาย", outstandingBalance: 0 }), fmt).every((s) => s.state === "done")).toBe(true);
  });
  it("มีขั้น 'ตอนนี้' ไม่เกิน 1 ขั้นทุกสถานะ", () => {
    for (const status of ORDER_STATUSES) expect(orderTimeline(o({ status }), fmt).filter((s) => s.state === "now").length, status).toBeLessThanOrEqual(1);
  });
});

it("แถบงวดบนการ์ดเรียงตามงวด", () => {
  expect(planProgress([inst(2, 1), inst(1, 1, { paid: true }), inst(3, 1)])).toEqual({ paid: 1, total: 3, marks: ["paid", "next", "later"] });
});
