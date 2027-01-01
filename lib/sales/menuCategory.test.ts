import { expect, it } from "vitest";
import { menuCategoryOptions } from "./productionText";

it("D251 หมวดเดิมที่ไม่ใช่ สุรา/ทั่วไป ต้องอยู่ในลิสต์ตอนแก้ — ไม่งั้นช่องโชว์เป็นหมวดอื่น", () => {
  expect(menuCategoryOptions(true, "บริการ").map((o) => o.value)).toEqual(["สุรา", "ทั่วไป", "บริการ"]);
  expect(menuCategoryOptions(true, "ทั่วไป").map((o) => o.value)).toEqual(["สุรา", "ทั่วไป"]);
  expect(menuCategoryOptions(false, "").map((o) => o.value)).toEqual(["ทั่วไป"]);
});
