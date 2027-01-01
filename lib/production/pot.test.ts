import { describe, expect, it } from "vitest";
import { closeBatchSummary } from "./calc";
import { endPotWarn, nextPhase, overText, potGroups } from "./pot";

describe("ค่าระหว่างกลั่นบนมือถือ (D251)", () => {
  const rows = [
    { id: 1, pot_no: 1, phase: "เริ่มกลั่น" }, { id: 2, pot_no: 1, phase: "กลาง" }, { id: 3, pot_no: 1, phase: "จบหม้อ" },
    { id: 4, pot_no: 2, phase: "เริ่มกลั่น" }, { id: 5, pot_no: 2, phase: "หัว" },
  ];
  it("หม้อล่าสุดอยู่บน · ค่าล่าสุดอยู่บน · รู้ว่าหม้อไหนจบแล้ว · ครบทุกแถว", () => {
    const g = potGroups(rows);
    expect(g.map((x) => [x.pot, x.ended])).toEqual([[2, false], [1, true]]);
    expect(g[0].rows.map((r) => r.id)).toEqual([5, 4]);
    expect(g.flatMap((x) => x.rows)).toHaveLength(rows.length);
    expect(potGroups([])).toEqual([]);
  });
  it("ช่วงถัดไป", () => {
    expect(nextPhase(null)).toBe("หัว");
    expect(nextPhase("เริ่มกลั่น")).toBe("หัว");
    expect(nextPhase("กลาง")).toBe("กลาง");
    expect(nextPhase("จบหม้อ")).toBe("กลาง");
  });
  it("จบหม้อแล้วขาดปริมาณ/ดีกรี = เตือน (สูตรสรุปนับเป็น 0 จริง) · ช่วงอื่นไม่เตือน", () => {
    expect(endPotWarn("จบหม้อ", "", 60)).toContain("ปริมาณสะสม");
    expect(endPotWarn("จบหม้อ", "12", null)).toContain("ดีกรีที่ 20°C");
    expect(endPotWarn("จบหม้อ", "12", 60)).toBeNull();
    expect(endPotWarn("กลาง", "", null)).toBeNull();
    expect(closeBatchSummary([{ cumVol: 0, abv20: 60 }]).totalVol).toBe(0);
  });
  it("เกินคงเหลือ = เตือน · พอดี/ไม่รู้คงเหลือ/ยังไม่กรอก = ไม่เตือน", () => {
    expect(overText("120.5", 100)).toBe("มากกว่าคงเหลือ 20.5 ล.");
    expect(overText("100", 100)).toBeNull();
    expect(overText("999", null)).toBeNull();
    expect(overText("", 0)).toBeNull();
  });
});
