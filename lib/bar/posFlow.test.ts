/**
 * D247 — ตรรกะของหน้าขายบาร์บนมือถือ: ส่งเข้าบิลไม่ต้องรอ · ถาด · ปุ่มแถบล่าง · เงินทอน
 */
import { describe, expect, it } from "vitest";
import { afterOf, arrived, inFlight, lastLineNo, restoreBatches, returnedText, settleBatches, settleWait, SETTLE_MS, UNSETTLED, type SavedLine, type SendBatch } from "./sendBatch";
import { addToTray, lineNames, putBack, quickNames, rememberName, returnToTray, servingsLeft, strandedTrays, takeFromTray, trayBar, type TrayBarState } from "./tray";
import { cashChange } from "./cash";
import { resolveLines } from "./discount";
import { barTotals } from "./totals";
import type { BarItem, BarMenu, CartLine } from "./types";

const L = (menuId: string, qty = 1, x: Partial<CartLine> = {}): CartLine => ({ menuId, menuName: `เมนู ${menuId}`, qty, price: 200, ...x });
/** บรรทัดที่ระบบเก็บ = สิ่งที่ `addLinesAction` ส่งไป (ผ่าน resolveLines แล้ว) */
const saved = (lineNo: number, l: CartLine): SavedLine => {
  const r = resolveLines([l])[0];
  return { lineNo, menuId: r.menuId, qty: r.qty, price: r.price, lineDiscount: r.lineDiscount ?? 0, isComp: Boolean(r.isComp) };
};
const B = (x: Partial<SendBatch> = {}): SendBatch => ({ id: "a", saleNo: "S1", lines: [L("n", 2)], after: 3, at: 0, state: "failed", rev: 5, ...x });

describe("ส่งเข้าบิล: ถึงหรือไม่ถึง", () => {
  const old = [saved(1, L("n", 2)), saved(3, L("g"))];
  it("นับเฉพาะบรรทัดใหม่กว่าตอนกดส่ง — ของเดิมที่เหมือนกันเป๊ะไม่นับว่าถึง", () => {
    expect(arrived(B(), old)).toBe(false);
    expect(arrived(B(), [...old, saved(4, L("n", 2))])).toBe(true);
  });
  it("ต้องครบทุกรายการ และบรรทัดเดียวนับได้ครั้งเดียว", () => {
    const b = B({ lines: [L("n"), L("n")] });
    expect(arrived(b, [...old, saved(4, L("n"))])).toBe(false);
    expect(arrived(b, [...old, saved(4, L("n")), saved(5, L("n"))])).toBe(true);
  });
  it("เทียบส่วนลดที่คิดจาก % แล้ว · แถม · จำนวน", () => {
    const pct = L("n", 3, { price: 185, lineDiscountPct: 7 });
    expect(arrived(B({ lines: [pct] }), [saved(4, pct)])).toBe(true);
    expect(arrived(B({ lines: [pct] }), [saved(4, L("n", 3, { price: 185 }))])).toBe(false);
    expect(arrived(B({ lines: [L("n", 1, { isComp: true })] }), [saved(4, L("n"))])).toBe(false);
  });
  it("เลขเริ่มนับรวมชุดก่อนหน้าที่ระบบรับแล้วแต่จอยังไม่โหลด", () => {
    expect(lastLineNo([])).toBe(0);
    const sent = B({ id: "p", state: "sent", lines: [L("n"), L("g")] });
    expect(afterOf({ saleNo: "S1", lines: old }, [sent])).toBe(5);
    expect(afterOf({ saleNo: "S1", lines: [...old, saved(4, L("n")), saved(5, L("g"))] }, [sent])).toBe(5);
    expect(afterOf({ saleNo: "S2", lines: [] }, [sent])).toBe(0);
  });
  it("แสดงเฉพาะชุดที่ยังไม่เห็นในบิล — ยอดไม่เบิ้ลตอนข้อมูลใหม่มาถึงก่อนเก็บกวาด", () => {
    const b = B({ state: "sent" });
    expect(inFlight([b, B({ id: "x", saleNo: "S2" })], { saleNo: "S1", lines: old })).toEqual([b]);
    expect(inFlight([b], { saleNo: "S1", lines: [...old, saved(4, L("n", 2))] })).toEqual([]);
  });
});

describe("ส่งเข้าบิล: จบ / คืนถาด", () => {
  const sale = { saleNo: "S1", lines: [saved(3, L("g"))] };
  it("🚨 ยังไม่มีข้อมูลรอบใหม่กว่าตอนรู้ผล = ห้ามตัดสิน (ข้อมูลเก่าไม่มีรายการใหม่อยู่แล้ว จะคืนถาดแล้วส่งซ้ำ)", () => {
    expect(settleBatches([B()], 5, [sale])).toEqual({ done: [], back: [] });
    expect(settleBatches([B({ state: "sending" })], 9, [sale])).toEqual({ done: [], back: [] });
  });
  it("สำเร็จ = จบ ไม่คืนถาด", () => {
    expect(settleBatches([B({ state: "sent" })], 6, [sale])).toEqual({ done: ["a"], back: [] });
  });
  it("🚨 เน็ตหลุดแต่ถึงแล้ว = จบ ไม่คืนถาด (คืน = ตัดสต็อกซ้ำ)", () => {
    expect(settleBatches([B()], 6, [{ saleNo: "S1", lines: [...sale.lines, saved(4, L("n", 2))] }])).toEqual({ done: ["a"], back: [] });
  });
  it("🚨 อ่านเร็วไป = ยังสรุปว่าไม่ถึงไม่ได้ (คำสั่งเดิมอาจยังวิ่งอยู่) · แต่เห็นในบิลแล้ว = จบทันที", () => {
    const b = B({ rev: UNSETTLED });
    expect(settleBatches([b], 99, [sale])).toEqual({ done: [], back: [] });
    expect(settleBatches([b], 1, [{ saleNo: "S1", lines: [...sale.lines, saved(4, L("n", 2))] }])).toEqual({ done: ["a"], back: [] });
    expect(settleWait({ at: 1000 }, 1000)).toBe(SETTLE_MS);
    expect(settleWait({ at: 1000 }, 1000 + SETTLE_MS)).toBe(0);
    expect(settleWait({ at: 9e12 }, 1000)).toBe(SETTLE_MS); // นาฬิกาเครื่องเพี้ยน = รอไม่เกินนี้
  });
  it("ไม่ถึง = คืนถาด + บอกเหตุ · บิลปิดไปแล้ว = ชี้ไปประวัติบิล", () => {
    const r = settleBatches([B(), B({ id: "b", error: "ปิดไปแล้ว" }), B({ id: "c", saleNo: "S9" })], 6, [sale]);
    expect(r.done).toEqual(["a", "b", "c"]);
    expect(r.back.map((b) => [b.id, b.saleGone])).toEqual([["a", false], ["b", false], ["c", true]]);
    expect(returnedText(r.back[0])).toMatch(/ยังไม่ถึงบิล/);
    expect(returnedText(r.back[1])).toMatch(/ส่งไม่สำเร็จ: ปิดไปแล้ว/);
    expect(returnedText(r.back[2])).toMatch(/ประวัติบิล/);
  });
  it("แอปถูกปิดกลางคัน: ชุดที่กำลังส่งกลับมาเป็น 'ยังไม่รู้ผล' · ข้อมูลเสียถูกทิ้ง", () => {
    const r = restoreBatches([B({ state: "sending" }), B({ id: "s", state: "sent" }), null, { id: 1 }], 0);
    expect(r.map((b) => [b.id, b.state, b.rev])).toEqual([["a", "failed", UNSETTLED], ["s", "sent", 0]]);
    expect(restoreBatches(undefined, 0)).toEqual([]);
  });
});

describe("ถาด", () => {
  const sum = (t: CartLine[]) => barTotals(resolveLines(t), {}).subTotal;
  it("เมนูเดิมไม่มีส่วนลด = รวมบรรทัด · ของแถมรวมกับของแถม", () => {
    expect(addToTray([L("n", 2)], L("n"))).toEqual([L("n", 3)]);
    expect(addToTray([L("n", 1, { isComp: true })], L("n", 2, { isComp: true }))).toHaveLength(1);
    expect(addToTray([L("n", 1, { isComp: true })], L("n"))).toHaveLength(2);
  });
  it("🚨 บรรทัดที่มีส่วนลดห้ามรวม — ยอดต้องเท่ากับคิดแยก", () => {
    for (const d of [{ lineDiscount: 20 }, { lineDiscountPct: 10, lineDiscount: 0 }]) {
      const a = L("n", 1, d);
      expect(sum(addToTray([a], L("n")))).toBe(sum([a]) + 200);
      expect(sum(addToTray([a], { ...a }))).toBe(sum([a]) * 2);
    }
  });
  it("ไม่แก้ของเดิมในมือ (state ของ React)", () => {
    const t = [L("n")];
    addToTray(t, L("n"));
    takeFromTray(t, "n");
    expect(t).toEqual([L("n")]);
  });
  it("− ลดจากบรรทัดล่าสุด · เหลือ 0 = เอาออก", () => {
    expect(takeFromTray([L("n", 2), L("g")], "n")).toEqual([L("n", 1), L("g")]);
    expect(takeFromTray([L("n", 2), L("n", 1, { lineDiscount: 5 })], "n")).toEqual([L("n", 2)]);
    expect(takeFromTray([L("g")], "n")).toEqual([L("g")]);
  });
  it("เลิกทำ = กลับที่เดิม ไม่รวมกับบรรทัดที่มีส่วนลด", () => {
    expect(putBack([L("a"), L("b")], L("n"), 1).map((l) => l.menuId)).toEqual(["a", "n", "b"]);
    expect(putBack([L("n", 1)], L("n", 2), 0)).toEqual([L("n", 3)]);
  });
  it("ส่งไม่ถึง = กลับมาครบ รวมกับที่ใส่เพิ่มระหว่างนั้น", () => {
    expect(returnToTray([L("n"), L("g")], [L("n", 2)])).toEqual([L("n", 3), L("g")]);
  });
  it("ถาดของบิลที่ปิดไปแล้วต้องโผล่ให้เห็น (ไม่นับบูธ/ถาดว่าง)", () => {
    const t = { S1: [L("n")], S2: [L("g")], S3: [], __booth__: [L("g")] };
    expect(strandedTrays(t, new Set(["S1"]), "__booth__")).toEqual([{ saleNo: "S2", lines: [L("g")] }]);
  });
});

describe("ปุ่มแถบล่าง", () => {
  const s = (x: Partial<TrayBarState> = {}): TrayBarState => ({ canWrite: true, booth: false, hasSale: true, tray: [], flying: [], billed: [], ...x });
  it("ปุ่มเดียว = สิ่งที่ควรกดต่อ", () => {
    expect(trayBar(s({ hasSale: false })).action).toBe("open");
    expect(trayBar(s()).action).toBe("none");
    expect(trayBar(s({ tray: [L("n", 2), L("g")] }))).toMatchObject({ action: "send", label: "ส่งเข้าบิล 3", text: "รอส่ง: เมนู n ×2, เมนู g" });
    expect(trayBar(s({ billed: [{ qty: 2 }] }))).toMatchObject({ action: "pay", text: "ในบิล 2 รายการ" });
  });
  it("🚨 กำลังส่ง/ยังไม่รู้ผล = ยังไม่ให้เก็บเงิน · ระบบรับแล้ว = เก็บได้", () => {
    const f = (state: "sending" | "sent" | "failed") => [{ state, lines: [L("n")] }];
    expect(trayBar(s({ billed: [{ qty: 1 }], flying: f("sending") })).action).toBe("sending");
    expect(trayBar(s({ billed: [{ qty: 1 }], tray: [L("g")], flying: f("failed") })).action).toBe("check");
    expect(trayBar(s({ flying: f("sent") }))).toMatchObject({ action: "pay", text: "ในบิล 1 รายการ" });
  });
  it("บูธ: มีของ = เก็บเงินเลย · ดูอย่างเดียว = ไม่มีปุ่ม", () => {
    expect(trayBar(s({ booth: true, hasSale: false })).action).toBe("none");
    expect(trayBar(s({ booth: true, hasSale: false, tray: [L("n")] })).action).toBe("pay");
    for (const x of [{ hasSale: false }, { tray: [L("n")] }, { billed: [{ qty: 1 }] }, { booth: true, tray: [L("n")] }])
      expect(trayBar(s({ canWrite: false, ...x })).action).toBe("none");
  });
  it("ชื่อรายการ", () => expect(lineNames([L("n", 2), L("g")])).toBe("เมนู n ×2, เมนู g"));
});

describe("ทำได้อีกกี่ที่", () => {
  const item = (itemId: string, qty: number) => ({ itemId, name: itemId, unit: "ml", qty, costPerUnit: 0 }) as unknown as BarItem;
  const menu = (recipe: { itemId: string; qty: number }[]) => ({ menuId: "m", name: "m", price: 1, fixedCost: null, recipe }) as unknown as BarMenu;
  const refs = { slots: [], garnishes: [] };
  it("ตัวที่หมดก่อนเป็นตัวกำหนด · ปัดลง · ติดลบ = 0", () => {
    expect(servingsLeft(menu([{ itemId: "a", qty: 45 }, { itemId: "b", qty: 1 }]), [item("a", 200), item("b", 9)], refs)).toBe(4);
    expect(servingsLeft(menu([{ itemId: "a", qty: 0.1 }]), [item("a", 0.3)], refs)).toBe(3);
    expect(servingsLeft(menu([{ itemId: "a", qty: 45 }]), [item("a", -10)], refs)).toBe(0);
  });
  it("ไม่มีสูตร / อ้างของที่ไม่มีในทะเบียน = บอกไม่ได้ ไม่ใช่ 0", () => {
    expect(servingsLeft(menu([]), [], refs)).toBeNull();
    expect(servingsLeft(menu([{ itemId: "x", qty: 1 }]), [item("a", 5)], refs)).toBeNull();
  });
});

describe("เงินทอน + ชื่อบิล", () => {
  it("ทอน/ขาด ไม่มีเศษทศนิยมเพี้ยน", () => {
    expect(cashChange(370, 500)).toEqual({ change: 130, short: 0 });
    expect(cashChange(100.1, 100.3)).toEqual({ change: 0.2, short: 0 });
    expect(cashChange(370, 300)).toEqual({ change: 0, short: 70 });
  });
  it("ชื่อที่ใช้บ่อย: ล่าสุดก่อน ไม่ซ้ำ ไม่เสนอชื่อที่เปิดอยู่", () => {
    const r = rememberName(rememberName(["โต๊ะ 1", "โต๊ะ 2"], "โต๊ะ 2"), "  พี่โอ๊ต ");
    expect(r).toEqual(["พี่โอ๊ต", "โต๊ะ 2", "โต๊ะ 1"]);
    expect(rememberName(r, "  ")).toEqual(r);
    expect(quickNames(r, ["โต๊ะ 2", null])).toEqual(["พี่โอ๊ต", "โต๊ะ 1"]);
  });
});
