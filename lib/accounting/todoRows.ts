/** แถว "งานที่รออยู่" บนแดชบอร์ด (D251) — ตัวหนังสือ + หน้าที่ต้องไป (ตรรกะล้วน ฝั่งจอเรียกได้) */
import type { Todo } from "./todo";

/** ปลายทางของงาน: หน้าไหน + ส่วนไหนของหน้านั้น */
export type TodoGo = "wht" | "ap" | "ar" | "adv";
export function todoRows(t: Todo): { go: TodoGo; text: string }[] {
  const all: { go: TodoGo; n: number; text: string }[] = [
    { go: "ap", n: t.pay, text: `จ่ายบิลที่เกินกำหนด ${t.pay} ใบ` },
    { go: "ar", n: t.receive, text: `ตามเก็บเงินที่เกินกำหนด ${t.receive} ใบ` },
    { go: "wht", n: t.wht, text: `ออก 50ทวิ ของเดือนนี้ ${t.wht} ใบ` },
    { go: "adv", n: t.advance, text: `เคลียเงินสำรองจ่าย ${t.advance} รายการ` },
  ];
  return all.filter((r) => r.n > 0).map(({ go, text }) => ({ go, text }));
}
