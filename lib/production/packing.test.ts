import { describe, expect, it } from "vitest";
import { bottleName, stockAfter } from "./packing";

describe("ยอดหลังบรรจุ/จ่าย (D251)", () => {
  it("รับ = บวก · ประเภทอื่นทั้งหมด = ลบ (รวม อื่นๆ สองแบบ)", () => {
    expect(stockAfter(10, "รับ", "5")).toEqual({ after: 15, warn: null });
    for (const t of ["จ่าย", "จำหน่ายต่างประเทศ", "แตกหักเสียหาย", "เสียหาย", "อื่นๆ", "อื่น ๆ"]) expect(stockAfter(10, t, "4")!.after, t).toBe(6);
  });
  it("จ่ายจนหมดพอดีไม่เตือน · เกินไป 1 ขวดเตือนพร้อมยอดติดลบ · บรรจุเข้าไม่เตือนแม้ยอดเดิมติดลบ", () => {
    expect(stockAfter(10, "จ่าย", "10")!.warn).toBeNull();
    expect(stockAfter(10, "จ่าย", "11")!.warn).toContain("ติดลบ 1 ขวด");
    expect(stockAfter(-3, "รับ", "3")!.warn).toBeNull();
  });
  it("อ่านยอดเดิมไม่ได้ = ไม่บอกยอด ไม่เตือนมั่ว · หน่วยของวัตถุดิบ · เศษทศนิยมไม่ลาก", () => {
    expect(stockAfter(null, "จ่าย", "5")).toBeNull();
    expect(stockAfter(1, "จ่าย", "3", "กก.")!.warn).toMatch(/ติดลบ 2 กก\.$/);
    expect(stockAfter(0.3, "จ่าย", "0.1")!.after).toBe(0.2);
  });
  it("ยังไม่กรอก/ศูนย์ = ไม่มียอดให้โชว์", () => {
    expect([stockAfter(10, "จ่าย", ""), stockAfter(10, "จ่าย", "0")]).toEqual([null, null]);
  });
  it("ชื่อสินค้าแยกขนาดขวด", () => {
    expect(bottleName({ name: "สุราขาว", degree: 40, bottle_size_l: 0.7 })).toBe("สุราขาว 40° 0.7 ล.");
    expect(bottleName({ name: "สุราขาว", degree: null, bottle_size_l: null })).toBe("สุราขาว");
  });
});
