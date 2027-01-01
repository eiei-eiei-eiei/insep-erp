import { describe, expect, it } from "vitest";
import { dueLabel, isOverdue, sortByDue } from "./due";

const T = "2026-12-30";
describe("วันครบกำหนด (D251)", () => {
  it("🚨 เกินกำหนด = เลยวันแล้วเท่านั้น · วันนี้/ไม่ได้ตั้งวัน = ไม่เกิน (ไม่รู้ ไม่ใช่เกิน)", () => {
    expect([isOverdue("2026-12-29", T), isOverdue("2026-12-30", T), isOverdue("2027-01-01", T), isOverdue("", T), isOverdue(null, T)]).toEqual([true, false, false, false, false]);
  });
  it("ป้าย", () => {
    const l = (x: string | null) => { const r = dueLabel(x, T, (d) => `[${d}]`); return `${r.tone}:${r.text}`; };
    expect(l("2026-12-28")).toBe("crit:เกินกำหนด 2 วัน");
    expect(l("2025-12-30")).toBe("crit:เกินกำหนด 365 วัน");
    expect(l(T)).toBe("warn:ครบกำหนดวันนี้");
    expect(l("2027-01-02")).toBe("neutral:ครบกำหนด [2027-01-02]");
    expect(l(null)).toBe("neutral:ไม่ได้ตั้งวันครบกำหนด");
  });
  it("เรียง: ครบกำหนดก่อนอยู่บน · ไม่มีวันลงท้าย · ไม่แก้ของเดิม", () => {
    const rows = [{ dueDate: "", date: "2026-12-02", n: 1 }, { dueDate: "2027-01-01", date: "2026-12-01", n: 2 }, { dueDate: "2026-12-01", date: "2026-11-01", n: 3 }, { dueDate: null, date: "2026-12-01", n: 4 }];
    expect(sortByDue(rows).map((r) => r.n)).toEqual([3, 2, 4, 1]);
    expect(rows[0].n).toBe(1);
  });
});
