/**
 * lib/bar/menuList — รายการเมนูบนมือถือ (D249): ชิปกรอง + จัดกลุ่มตามหมวด
 *
 * · ชิป: ทั้งหมด · ยังไม่ตั้งทุน · หมวดต่าง ๆ · ปิดใช้ — ตัวเลขบนชิปต้องเท่ากับจำนวนที่กดแล้วเห็น
 * · 🚨 "ยังไม่ตั้งทุน" นับเฉพาะเมนูที่เปิดขาย (ปิดใช้ไม่ขึ้นหน้าขายแล้ว ไม่ต้องเตือน · D138) — ตัวเดียวกับแถบเตือนจอคอม
 * · เมนูที่ปิดใช้ไม่ปนในชิปหมวด · แต่การค้นหาเจอด้วยเสมอ (มีป้ายบอก) ไม่งั้นดูเหมือนเมนูหาย
 */
import type { BarCategory, BarMenu } from "./types";
import { unsetMenus } from "./recipe";

export type MenuChip = "all" | "unset" | "off" | `c:${string}`;

const live = (m: BarMenu) => m.active !== false;
const byName = (a: BarMenu, b: BarMenu) => a.name.localeCompare(b.name, "th") || (a.menuId < b.menuId ? -1 : 1);

export function chipMenus(menus: readonly BarMenu[], chip: MenuChip): BarMenu[] {
  const on = menus.filter(live);
  if (chip === "all") return on;
  if (chip === "off") return menus.filter((m) => !live(m));
  if (chip === "unset") return unsetMenus(on);
  return on.filter((m) => m.categoryId === chip.slice(2));
}

/** ชิปที่ไม่มีเมนูอยู่เลยไม่ขึ้น (ยกเว้น "ทั้งหมด") · หมวดเรียงตามที่ผู้ใช้จัดไว้ */
export function menuChips(menus: readonly BarMenu[], categories: readonly BarCategory[]): { value: MenuChip; label: string; n: number }[] {
  const all: { value: MenuChip; label: string }[] = [
    { value: "all", label: "ทั้งหมด" },
    { value: "unset", label: "ยังไม่ตั้งทุน" },
    ...categories.map((c) => ({ value: `c:${c.categoryId}` as MenuChip, label: c.name })),
    { value: "off", label: "ปิดใช้" },
  ];
  return all.map((c) => ({ ...c, n: chipMenus(menus, c.value).length })).filter((c) => c.value === "all" || c.n > 0);
}

/** กลุ่มตามหมวด ตามลำดับหมวดที่จัดไว้ · ในกลุ่มเรียงตามชื่อ · หมวดที่ไม่รู้จัก (ถูกลบระหว่างทาง) ไปอยู่ท้าย ไม่หาย */
export function groupMenus(menus: readonly BarMenu[], categories: readonly BarCategory[]): { id: string; name: string; menus: BarMenu[] }[] {
  const known = new Set(categories.map((c) => c.categoryId));
  const lost = [...new Set(menus.map((m) => m.categoryId).filter((id) => !known.has(id)))].sort();
  return [...categories.map((c) => ({ id: c.categoryId, name: c.name })), ...lost.map((id) => ({ id, name: id }))]
    .map((c) => ({ ...c, menus: menus.filter((m) => m.categoryId === c.id).sort(byName) }))
    .filter((g) => g.menus.length > 0);
}

/** แถบเตือนบนมือถือ — จำนวน + ผลที่ตามมา ("" = ตั้งครบแล้ว) */
export function unsetBannerText(n: number): string {
  return n > 0 ? `${n} เมนูยังไม่ตั้งต้นทุน — ขายได้แต่ไม่ตัดสต็อก และกำไรจะเกินจริง` : "";
}
