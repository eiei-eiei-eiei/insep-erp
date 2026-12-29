import { describe, expect, it } from "vitest";
import { orderedMenus, pinnedFirst, type CardLine } from "./customerCard";

const line = (sale_no: string, menu_id: string | null, menu_name: string, qty: number, voided_at: string | null = null): CardLine => ({ sale_no, menu_id, menu_name, qty, voided_at });
const SALES = [{ sale_no: "S2", business_date: "2026-12-20" }, { sale_no: "S1", business_date: "2026-12-01" }];

describe("golden B39 · เคยสั่งของลูกค้า (D249)", () => {
  it("รวมต่อเมนู · สั่งบ่อยสุดก่อน · วันล่าสุดจากบิลใหม่สุดไม่ว่าแถวมาลำดับไหน", () => {
    const got = orderedMenus([line("S1", "M1", "Negroni", 1), line("S2", "M2", "Gin Tonic", 4), line("S2", "M1", "Negroni", 1), line("S1", "M1", "Negroni", 1)], SALES);
    expect(got).toEqual([
      { key: "M2", menuId: "M2", name: "Gin Tonic", qty: 4, last: "2026-12-20" },
      { key: "M1", menuId: "M1", name: "Negroni", qty: 3, last: "2026-12-20" },
    ]);
  });
  it("รายการที่ยกเลิกไม่นับ · เมนูที่ลบไปแล้วรวมตามชื่อ และปักหมุดไม่ได้ (ไม่มี menuId)", () => {
    const got = orderedMenus([line("S1", null, "เมนูเก่า", 1), line("S2", null, "เมนูเก่า", 2), line("S1", "M1", "Negroni", 9, "2026-12-01T00:00:00Z")], SALES);
    expect(got).toEqual([{ key: "name:เมนูเก่า", menuId: null, name: "เมนูเก่า", qty: 3, last: "2026-12-20" }]);
  });
  it("qty ที่มาเป็นข้อความต้องบวกเป็นตัวเลข", () => {
    expect(orderedMenus([line("S1", "M1", "ก", "2" as unknown as number), line("S2", "M1", "ก", "3" as unknown as number)], SALES)[0].qty).toBe(5);
  });
  it("ปักหมุดขึ้นก่อน ที่เหลือลำดับเดิม", () => {
    const list = orderedMenus([line("S1", "A", "ก", 5), line("S1", "B", "ข", 3), line("S1", "C", "ค", 1)], SALES);
    expect(pinnedFirst(list, new Set(["C"])).map((o) => o.key)).toEqual(["C", "A", "B"]);
    expect(pinnedFirst(list, new Set()).map((o) => o.key)).toEqual(["A", "B", "C"]);
  });
});
