import { describe, expect, it } from "vitest";
import type { BarCategory, BarMenu } from "./types";
import { chipMenus, groupMenus, menuChips, unsetBannerText } from "./menuList";

const cat = (categoryId: string, name: string, sort = 0): BarCategory => ({ categoryId, name, sort });
const menu = (menuId: string, categoryId: string, p: Partial<BarMenu> = {}): BarMenu => ({ menuId, name: menuId, price: 100, categoryId, recipe: [{ itemId: "I1", qty: 1 }], ...p });
const CATS = [cat("C2", "ไฮบอล"), cat("C1", "คลาสสิก"), cat("C9", "ว่าง")];
const MENUS = [
  menu("M1", "C1", { name: "Negroni" }),
  menu("M2", "C1", { name: "กาแฟ", recipe: [] }),
  menu("M3", "C2", { name: "ไฮบอล", recipe: [], fixedCost: 30 }),
  menu("M4", "C2", { name: "เลิกขาย", active: false, recipe: [] }),
];

describe("golden B38 · รายการเมนูบนมือถือ (D249)", () => {
  it("ชิปเรียง ทั้งหมด → ยังไม่ตั้งทุน → หมวดตามที่จัดไว้ → ปิดใช้ · หมวดว่างไม่ขึ้น", () => {
    expect(menuChips(MENUS, CATS).map((c) => [c.label, c.n])).toEqual([["ทั้งหมด", 3], ["ยังไม่ตั้งทุน", 1], ["ไฮบอล", 1], ["คลาสสิก", 2], ["ปิดใช้", 1]]);
  });
  it("ตัวเลขบนชิป = จำนวนที่กดแล้วเห็น", () => {
    for (const c of menuChips(MENUS, CATS)) expect(chipMenus(MENUS, c.value), c.label).toHaveLength(c.n);
  });
  it("🚨 ยังไม่ตั้งทุน ไม่นับเมนูที่ปิดใช้ และไม่นับเมนูต้นทุนตายตัว", () => {
    expect(chipMenus(MENUS, "unset").map((m) => m.menuId)).toEqual(["M2"]);
  });
  it("ไม่มีเมนูเลย ยังมีชิปทั้งหมด (จอไม่ว่างเปล่า)", () => {
    expect(menuChips([], CATS)).toEqual([{ value: "all", label: "ทั้งหมด", n: 0 }]);
  });
  it("จัดกลุ่มตามลำดับหมวด · ในกลุ่มเรียงชื่อ · หมวดที่ถูกลบไปแล้วอยู่ท้าย เมนูไม่หาย", () => {
    const g = groupMenus([...MENUS, menu("M5", "GONE")], CATS);
    expect(g.map((x) => x.name)).toEqual(["ไฮบอล", "คลาสสิก", "GONE"]);
    expect(g[1].menus.map((m) => m.name)).toEqual(["Negroni", "กาแฟ"].sort((a, b) => a.localeCompare(b, "th")));
    expect(g.flatMap((x) => x.menus)).toHaveLength(5);
  });
  it("แถบเตือนบอกผลที่ตามมา · ครบแล้ว = ไม่มีแถบ", () => {
    expect(unsetBannerText(3)).toBe("3 เมนูยังไม่ตั้งต้นทุน — ขายได้แต่ไม่ตัดสต็อก และกำไรจะเกินจริง");
    expect(unsetBannerText(0)).toBe("");
  });
});
