import { describe, expect, it } from "vitest";
import { billDays, dayLabel } from "./billDays";

const r = (d: string, type: string, net: number, p = {}) => ({ transaction_date: d, type, net_amount: net, status: "ปกติ", ap_ar_status: null, ...p });
describe("billDays — กลุ่มวัน + ยอดวัน (D251)", () => {
  const rows = [r("2026-12-30", "รายรับ", 500), r("2026-12-30", "รายจ่าย", 200), r("2026-12-30", "รายจ่าย", 99, { status: "ยกเลิก" }), r("2026-12-29", "โอนระหว่างบัญชี", -5), r("2026-12-28", "รายจ่าย", 10)];
  it("รับ − จ่าย ของวัน · ไม่นับบิลที่ยกเลิก · วันที่มีแต่โอน = ไม่มียอด", () => {
    expect(billDays(rows, false).map((d) => [d.date, d.rows.length, d.net])).toEqual([["2026-12-30", 3, 300], ["2026-12-29", 1, null], ["2026-12-28", 1, -10]]);
  });
  it("🚨 ยังโหลดไม่ครบ: วันสุดท้ายอาจขาดแถว = ไม่บอกยอด · วันก่อนหน้านั้นครบแล้วบอกได้", () => {
    expect(billDays(rows, true).map((d) => d.net)).toEqual([300, null, null]);
    expect(billDays(rows, false).at(-1)!.net).toBe(-10);
  });
  it("หัวกลุ่ม", () => {
    const l = (d: string) => dayLabel(d, "2026-12-30", "2026-12-29", (x) => `[${x}]`);
    expect([l("2026-12-30"), l("2026-12-29"), l("2026-12-01"), l("")]).toEqual(["วันนี้", "เมื่อวาน", "[2026-12-01]", "ไม่มีวันที่"]);
  });
});
