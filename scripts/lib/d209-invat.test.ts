import { describe, it, expect } from "vitest";
import { billPlan, lineKind, lineMismatch, FIXABLE } from "./d209-invat";

const L = (in_vat: number, ex_vat: number) => ({ in_vat, ex_vat });

describe("D209 — คัดบรรทัดบิลไม่มี VAT ที่ in_vat ≠ ex_vat", () => {
  it("in = ex ไม่นับว่าผิด", () => {
    expect(lineMismatch(1500, 1500)).toBe(false);
    expect(lineMismatch(1605, 1500)).toBe(true);
  });

  it("แบบ D207 ชัด ๆ (ex เลขกลม · in = ex×1.07) → แก้ได้ · เคส TR-20261029-0008", () => {
    expect(lineKind(1605, 1500)).toBe("fix");
    expect(billPlan("ui", [L(1605, 1500)])).toBe("fix");
    expect(billPlan("migration", [L(1605, 1500)])).toBe("fix");
  });

  it("in_vat ว่าง (0) → แก้ได้ แยกกลุ่ม", () => {
    expect(billPlan("migration", [L(0, 250)])).toBe("fix_zero");
  });

  it("🚨 แบบ D188 (in เลขกลมคือราคาที่พิมพ์ · ex = in÷1.07) → ห้ามแก้ ทั้งบิล", () => {
    expect(lineKind(100, 93.46)).toBe("d188");
    // บรรทัดอื่นแก้ได้ ก็ต้องกันทั้งใบ
    expect(billPlan("ui", [L(1605, 1500), L(100, 93.46)])).toBe("d188");
    expect(FIXABLE).not.toContain("d188");
  });

  it("กำกวม (ทศนิยม 2 ตำแหน่งทั้งคู่) จาก ui/migration → ไม่แก้ ให้คนดู · 739.65 ↔ 791.43", () => {
    expect(lineKind(791.43, 739.65)).toBe("unknown");
    expect(billPlan("ui", [L(791.43, 739.65)])).toBe("unknown");
    expect(billPlan("migration", [L(791.43, 739.65)])).toBe("unknown");
  });

  it("★ connector (claude) ไม่เคยมี D188 → กำกวมก็แก้ได้ · เคส TR-20261029-0007", () => {
    expect(billPlan("claude", [L(791.43, 739.65)])).toBe("fix");
    expect(billPlan("claude", [L(0, 500)])).toBe("fix_zero");
  });

  it("connector ที่เลขไม่เข้าสูตร ×1.07 → ไม่แก้ (มีอะไรแปลก ให้คนดู)", () => {
    expect(billPlan("claude", [L(800, 739.65)])).toBe("unknown");
  });

  it("บิลจากแอปขาย → ไม่แก้เสมอ", () => {
    expect(billPlan("sales", [L(1605, 1500)])).toBe("sales");
    expect(FIXABLE).not.toContain("sales");
  });
});
