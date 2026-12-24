import { describe, it, expect } from "vitest";
import { usageByItem, stockForecast, forecastCaveat, type MoveRow } from "./forecast";
import type { BarItem } from "./types";

const item = (o: Partial<BarItem> & { itemId: string }): BarItem => ({ name: o.itemId, unit: "ml", qty: 0, costPerUnit: 0, ...o });
const m = (itemId: string, delta: number, reason: string, note?: string): MoveRow => ({ itemId, delta, reason, note });

describe("B33 — ใช้ของไปเท่าไร", () => {
  it("นับของออกทุกทาง หักที่คืน · ไม่นับรับเข้า · ปรับยอดแยกไว้", () => {
    const u = usageByItem([
      m("gin", -60, "ขาย"), m("gin", -60, "ขาย"), m("gin", 60, "แก้บิล"),
      m("gin", 700, "รับเข้า"), m("gin", -30, "เสียหาย"), m("gin", -25, "ปรับยอด"),
    ]).get("gin")!;
    expect(u).toEqual({ used: 90, adjusted: -25 });
  });
  it("🪤 ยกเลิกล็อตของทำเอง ไม่ใช่การใช้ (ถอนของที่เพิ่งเข้า) แต่คืนวัตถุดิบต้องหักออก", () => {
    const u = usageByItem([
      m("lime", -1000, "ทำของ"), m("lime", 1000, "ทำของ", "ยกเลิกล็อต"),
      m("juice", 300, "รับเข้า"), m("juice", -300, "ทำของ", "ยกเลิกล็อต"),
    ]);
    expect(u.get("lime")!.used).toBe(0);
    expect(u.get("juice")).toBeUndefined();
  });
});

describe("B33 — ควรซื้ออะไร", () => {
  const opts = { openDays: 5, coverDays: 4, leadDays: 2 };
  it("หารด้วยวันที่เปิดขาย ไม่ใช่วันปฏิทิน · ปัดขวดขึ้น", () => {
    const [r] = stockForecast([item({ itemId: "gin", qty: 200, packSize: 700 })], [m("gin", -1000, "ขาย")], new Set(), opts);
    expect(r).toMatchObject({ perOpenDay: 200, openDaysLeft: 1, need: 600, needPacks: 1, suggestedLow: 400 });
  });
  it("พอแล้ว = need 0 · ต้องซื้อพอดีขวดไม่ปัดเกิน", () => {
    const rows = stockForecast([item({ itemId: "a", qty: 800, packSize: 700 }), item({ itemId: "b", qty: 100, packSize: 700 })],
      [m("a", -1000, "ขาย"), m("b", -1000, "ขาย")], new Set(), opts);
    expect(rows.map((r) => [r.itemId, r.need, r.needPacks])).toEqual([["b", 700, 1], ["a", 0, 0]]);
  });
  it("ไม่มีการใช้ แต่ต่ำกว่าจุดเตือนที่ตั้งเอง → ยังขึ้นเตือน · ไม่ตั้งจุดเตือน = ไม่เดา", () => {
    const rows = stockForecast([item({ itemId: "rye", qty: 100, lowQty: 350, packSize: 700 }), item({ itemId: "x", qty: 0 })], [], new Set(), opts);
    expect(rows[0]).toMatchObject({ itemId: "rye", belowLow: true, need: 250, needPacks: 1, perOpenDay: null });
    expect(rows[1]).toMatchObject({ itemId: "x", belowLow: false, need: 0, openDaysLeft: null });
  });
  it("คืนจองแน่น (busy) ต้องการมากขึ้น · สต็อกติดลบต้องเติมส่วนที่ขาดด้วย · ปิดใช้ไม่ขึ้น", () => {
    const [r, ...rest] = stockForecast([item({ itemId: "g", qty: -100 }), item({ itemId: "off", active: false })], [m("g", -500, "ขาย")], new Set(["g"]), { ...opts, busy: 1.5 });
    expect(r).toMatchObject({ need: 700, needPacks: null, openDaysLeft: 0, homemade: true });
    expect(rest).toEqual([]);
  });
  it("ไม่มีวันขาย = ไม่หารด้วย 0 · บอกตรง ๆ ว่าข้อมูลน้อย", () => {
    expect(stockForecast([item({ itemId: "g", qty: 5 })], [m("g", -5, "เสียหาย")], new Set(), { ...opts, openDays: 0 })[0].perOpenDay).toBeNull();
    expect(forecastCaveat(0)).toContain("ยังคาดการณ์ไม่ได้");
    expect(forecastCaveat(2)).toContain("2 วัน");
    expect(forecastCaveat(8)).toBeNull();
  });
});
