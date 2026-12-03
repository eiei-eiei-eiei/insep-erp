import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { moveCategory, nextCategorySort, sortUpdates, sameCategorySet, categoryNameUpdates, categoryEditsError } from "./categoryOrder";

describe("moveCategory — ▲▼", () => {
  const ids = ["A", "B", "C"];
  it("เลื่อนขึ้น", () => expect(moveCategory(ids, "B", -1)).toEqual(["B", "A", "C"]));
  it("เลื่อนลง", () => expect(moveCategory(ids, "B", 1)).toEqual(["A", "C", "B"]));
  it("ตัวแรกเลื่อนขึ้นไม่ได้ — คืนเดิม", () => expect(moveCategory(ids, "A", -1)).toEqual(ids));
  it("ตัวท้ายเลื่อนลงไม่ได้ — คืนเดิม", () => expect(moveCategory(ids, "C", 1)).toEqual(ids));
  it("ไม่รู้จัก id — คืนเดิม", () => expect(moveCategory(ids, "X", 1)).toEqual(ids));
  it("ไม่แก้ array ต้นฉบับ", () => {
    moveCategory(ids, "A", 1);
    expect(ids).toEqual(["A", "B", "C"]);
  });
});

describe("nextCategorySort — ต่อท้ายสุดเสมอ", () => {
  it("ยังไม่มีหมวด = 0", () => expect(nextCategorySort([])).toBe(0));
  it("🪤 เคยลบหมวดกลาง ๆ ไปแล้ว ต้องไม่ชนเลขเดิม", () => {
    // เดิม 0,1,2 ลบตัว 1 ทิ้ง → เหลือ 0,2 · ของเก่าให้ length = 2 ชนกับตัวท้าย
    expect(nextCategorySort([0, 2])).toBe(3);
  });
  it("เลขซ้ำอยู่แล้วก็ยังต่อท้าย", () => expect(nextCategorySort([1, 1, 1])).toBe(2));
});

describe("sortUpdates — เขียนเป็น 0,1,2,… เฉพาะแถวที่เปลี่ยน", () => {
  it("สลับ 2 ตัว = เขียน 2 แถว", () => {
    const cur = new Map([["A", 0], ["B", 1], ["C", 2]]);
    expect(sortUpdates(["B", "A", "C"], cur)).toEqual([
      { categoryId: "B", sort: 0 },
      { categoryId: "A", sort: 1 },
    ]);
  });
  it("🪤 เลขซ้ำของเดิมถูกล้างเป็นลำดับต่อเนื่อง", () => {
    const cur = new Map([["A", 0], ["B", 2], ["C", 2]]);
    expect(sortUpdates(["A", "B", "C"], cur)).toEqual([
      { categoryId: "B", sort: 1 },
    ]);
  });
  it("ลำดับเดิมพอดี = ไม่ต้องเขียนอะไร", () => {
    const cur = new Map([["A", 0], ["B", 1]]);
    expect(sortUpdates(["A", "B"], cur)).toEqual([]);
  });
});

describe("sameCategorySet — กันเรียงทับตอนอีกเครื่องเพิ่ม/ลบหมวด", () => {
  it("ชุดเดียวกันต่างลำดับ = ผ่าน", () => expect(sameCategorySet(["B", "A"], ["A", "B"])).toBe(true));
  it("ขาดหมวด = ไม่ผ่าน", () => expect(sameCategorySet(["A"], ["A", "B"])).toBe(false));
  it("เกินหมวด = ไม่ผ่าน", () => expect(sameCategorySet(["A", "B", "C"], ["A", "B"])).toBe(false));
  it("id ซ้ำ = ไม่ผ่าน", () => expect(sameCategorySet(["A", "A"], ["A", "B"])).toBe(false));
});

describe("D109 — บันทึกหมวดทีเดียว (ลำดับ + ชื่อ)", () => {
  const cur = new Map([
    ["A", "ค็อกเทล"],
    ["B", "ช็อต"],
  ]);
  it("เขียนเฉพาะชื่อที่เปลี่ยน · ตัดช่องว่างหัวท้าย", () => {
    expect(categoryNameUpdates({ A: "ค็อกเทล", B: " ช็อตใหม่ " }, cur)).toEqual([{ categoryId: "B", name: "ช็อตใหม่" }]);
    expect(categoryNameUpdates({ A: " ค็อกเทล " }, cur)).toEqual([]);
  });
  it("หมวดที่ไม่มีแล้วไม่ถูกเขียน", () => {
    expect(categoryNameUpdates({ Z: "x" }, cur)).toEqual([]);
  });
  it("ตรวจก่อนบันทึก: ปกติผ่าน · ชื่อว่าง/ชุดหมวดไม่ตรง/หมวดถูกลบ = error ไทย", () => {
    expect(categoryEditsError(["B", "A"], { A: "ใหม่" }, ["A", "B"])).toBe("");
    expect(categoryEditsError(["A", "B"], { A: "  " }, ["A", "B"])).toMatch(/ว่างไม่ได้/);
    expect(categoryEditsError(["A"], {}, ["A", "B"])).toMatch(/รีเฟรช/);
    expect(categoryEditsError(["A", "B"], { Z: "x" }, ["A", "B"])).toMatch(/รีเฟรช/);
  });
});

describe("D198 — Enter ในช่องหมวด + วันที่ใน error ของ RPC บาร์ (อ่านซอร์ส)", () => {
  const code = (p: string) =>
    readFileSync(p, "utf8").split("\n").filter((l) => !l.trim().startsWith("//")).join("\n");
  it("จัดการหมวด: Enter ในช่องชื่อ = บันทึก · ช่องหมวดใหม่ = เพิ่ม (ตัวเดียวกับปุ่ม)", () => {
    const src = code("app/(app)/bar/_components/MenuTab.tsx");
    expect(src).toContain("onKeyDown={onEnter(saveAll)}");
    expect(src).toContain("onKeyDown={onEnter(addNew)}");
    expect(src).toMatch(/disabled=\{!canSave\} onClick=\{saveAll\}/);
    expect(src).toMatch(/disabled=\{!canAdd\} onClick=\{addNew\}/);
    expect(src).toContain("isComposing");
  });
  it("ห้องทดลอง: Enter ในช่องหมวดใหม่ = addCat ตัวเดียวกับปุ่ม", () => {
    const src = code("app/(app)/bar/_components/LabTab.tsx");
    expect(src).toContain("void addCat()");
    expect(src).toContain("onClick={addCat}");
  });
  it("rpc() ของบาร์แปลงวันที่ใน error ตามรูปแบบหน้าจอ", () => {
    const src = code("app/(app)/bar/actions.ts");
    expect(src).toContain("error: await withScreenDates(supabase, mapDbError(error))");
    expect(src).toContain("localizeSqlDates(");
  });
});
