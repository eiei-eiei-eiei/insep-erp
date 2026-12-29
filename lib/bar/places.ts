/**
 * lib/bar/places — จุดเก็บวัตถุดิบ (golden B37 · D248)
 *
 * ผู้ใช้เลือก: นับตามจุดเก็บ เดินไล่ทีละจุด แบ่งกันนับได้
 * · จุดเก็บ = ข้อความบนวัตถุดิบ (`bar_item.place`) ไม่มีตารางแยก — ชื่อที่เลือกได้ = ชื่อที่มีใช้อยู่ + 4 ชื่อเริ่มต้น
 * · ยังไม่ตั้ง (null) ไม่ใช่ความผิด: อยู่กลุ่มท้ายสุด นับได้ตามปกติ
 */
import type { BarItem } from "./types";

export const DEFAULT_PLACES = ["ชั้นเหล้า", "หน้าบาร์", "ตู้เย็น", "ห้องเก็บ"] as const;
export const NO_PLACE = "ยังไม่ตั้งจุดเก็บ";
/** ฝาแฝด CHECK bar_item_place_check (0145) */
export const PLACE_MAX = 40;

/** ข้อความที่พิมพ์ → ค่าที่เก็บ · ว่าง = ยังไม่ตั้ง (null) */
export function cleanPlace(text: string | null | undefined): string | null {
  return (text ?? "").trim().replace(/\s+/g, " ").slice(0, PLACE_MAX).trim() || null;
}

/** ลำดับจุดเก็บบนจอ: 4 ชื่อเริ่มต้นตามลำดับเดิน แล้วชื่อที่ตั้งเองตามตัวอักษร · ยังไม่ตั้ง = ท้ายสุด */
function rank(place: string | null): [number, string] {
  if (place === null) return [99, ""];
  const i = (DEFAULT_PLACES as readonly string[]).indexOf(place);
  return i >= 0 ? [i, ""] : [50, place];
}
export function comparePlaces(a: string | null, b: string | null): number {
  const [x, s] = rank(a);
  const [y, t] = rank(b);
  return x - y || s.localeCompare(t, "th");
}

/** รายชื่อจุดเก็บที่มีวัตถุดิบอยู่จริง (ไม่รวม "ยังไม่ตั้ง") */
export function placesInUse(items: readonly Pick<BarItem, "place">[]): string[] {
  return [...new Set(items.flatMap((i) => (i.place ? [i.place] : [])))].sort(comparePlaces);
}

/** รายชื่อให้เลือกตอนตั้งจุดเก็บ — ที่ใช้อยู่ + ชื่อเริ่มต้นที่ยังไม่ได้ใช้ */
export function placeOptions(items: readonly Pick<BarItem, "place">[]): string[] {
  return [...new Set([...placesInUse(items), ...DEFAULT_PLACES])].sort(comparePlaces);
}

export type PlaceGroup<T> = { place: string | null; label: string; items: T[] };
/** จัดกลุ่มตามจุดเก็บ — ลำดับในกลุ่มคงเดิม · ไม่มีใครตั้งจุดเก็บเลย = กลุ่มเดียว ไม่ต้องมีหัวกลุ่ม (ผู้เรียกดู `length`) */
export function groupByPlace<T extends Pick<BarItem, "place">>(items: readonly T[]): PlaceGroup<T>[] {
  const by = new Map<string | null, T[]>();
  for (const i of items) {
    const k = i.place || null;
    const list = by.get(k);
    if (list) list.push(i);
    else by.set(k, [i]);
  }
  return [...by].sort(([a], [b]) => comparePlaces(a, b)).map(([place, list]) => ({ place, label: place ?? NO_PLACE, items: list }));
}
