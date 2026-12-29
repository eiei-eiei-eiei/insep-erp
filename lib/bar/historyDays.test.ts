import { describe, expect, it } from "vitest";
import { dayLabel, dayTotals, groupByDay } from "./historyDays";

/** golden B36 (D248) — ประวัติบิลแยกตามวันขาย */
const s = (no: string, business_date: string | null, status = "ปกติ", grand_total: number | string = 100) => ({ no, business_date, status, grand_total });

describe("ประวัติแยกตามวันขาย", () => {
  const sales = [s("4", null, "เปิดอยู่", 0), s("3", "2026-12-30", "ปกติ", "150.10"), s("2", "2026-12-30", "ยกเลิก", 999), s("1", "2026-12-29", "ปกติ", 0.1), s("0", "2026-12-30", "ปกติ", 0.2)];
  it("ยอดรวมนับเฉพาะบิลปกติ ไม่มีเศษทศนิยมลอย", () => {
    expect([...dayTotals(sales)]).toEqual([["2026-12-30", { bills: 2, total: 150.3 }], ["2026-12-29", { bills: 1, total: 0.1 }]]);
  });
  it("ยังไม่ปิดบิลขึ้นก่อน แล้ววันใหม่สุด · บิลยกเลิกยังอยู่ในรายการ", () => {
    const g = groupByDay(sales, dayTotals(sales));
    expect(g.map((x) => [x.day, x.sales.map((y) => y.no).join(""), x.total?.total ?? null])).toEqual([[null, "4", null], ["2026-12-30", "320", 150.3], ["2026-12-29", "1", 0.1]]);
  });
  it("🚨 ไม่รู้ยอดทั้งวัน = null ไม่ใช่ 0", () => expect(groupByDay(sales, new Map())[1].total).toBeNull());
  it("หัววัน", () => {
    const f = (d: string) => d.slice(8);
    expect(["2026-12-30", "2026-12-29", "2026-12-01", null].map((d) => dayLabel(d, "2026-12-30", "2026-12-29", f))).toEqual(["คืนนี้ · 30", "เมื่อวาน · 29", "01", "ยังไม่ปิดบิล"]);
  });
});
