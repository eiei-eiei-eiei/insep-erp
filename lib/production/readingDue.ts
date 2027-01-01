/**
 * lib/production/readingDue — จดค่าหมักวันนี้ครบหรือยัง (D251)
 * นิยามเดียวของ "จดค่าไล่ทีละ batch" · ชิปบนกระดาน · เลขแดงบนแถบล่าง
 */
import { shiftDay } from "@/lib/shared/periodRange";

/**
 * เงียบเกินเท่านี้วัน = เลิกทวง (เจ้าของสั่ง 2026-12-30) — batch เก่าที่ไม่เคยกดปิดเคยค้างในเลขแดงทุกวันไม่มีวันหมด
 * นับจาก**ความเคลื่อนไหวล่าสุด** (วันลงหมัก หรือวันที่จดค่าครั้งหลังสุด) ⇒ ถังที่หมักนานแต่ยังจดอยู่ยังถูกทวงตามปกติ
 */
export const READING_QUIET_DAYS = 60;

type ReadingState = { fermenting: boolean; fermentDate: string; readDates: readonly string[] };

/** วันแรกที่ยังนับว่า "ไม่เงียบ" */
export const readingSince = (today: string) => shiftDay(today, -READING_QUIET_DAYS);

/** ยังหมักค้างอยู่ในระบบ แต่ไม่มีความเคลื่อนไหวเกิน 60 วัน · ไม่รู้วันที่ = ไม่ถือว่าเงียบ (ห้ามซ่อนเพราะข้อมูลขาด) */
export function isReadingQuiet(b: ReadingState, today: string): boolean {
  const last = [b.fermentDate, ...b.readDates].filter(Boolean).sort().at(-1);
  return b.fermenting && !!last && last < readingSince(today);
}

/** batch ที่ต้องจดค่าวันนี้ = ยังหมักอยู่ (ยังไม่เริ่มกลั่น · ยังไม่ปิด/ริน) · วันนี้ยังไม่มีค่าที่จดไว้ · ไม่เงียบเกิน 60 วัน */
export function isReadingDue(b: ReadingState, today: string): boolean {
  return b.fermenting && !b.readDates.includes(today) && !isReadingQuiet(b, today);
}

export type ReadingKey = "brix" | "ph" | "temp";
export const READING_LABEL: Record<ReadingKey, string> = { brix: "Brix", ph: "pH", temp: "อุณหภูมิ" };
export const READING_UNIT: Record<ReadingKey, string> = { brix: "", ph: "", temp: "°C" };
/** ห่างจากครั้งก่อนเกินนี้ = น่าจะพิมพ์ผิด/วัดพลาด — เตือนอย่างเดียว ไม่กันบันทึก */
const JUMP: Record<ReadingKey, number> = { brix: 8, ph: 1, temp: 6 };
export function readingWarn(key: ReadingKey, typed: string, prev: number | null | undefined): string | null {
  const n = parseFloat(typed);
  if (typed.trim() === "" || !Number.isFinite(n) || prev == null) return null;
  return Math.abs(n - prev) > JUMP[key] ? `ต่างจากครั้งก่อนมาก (${prev}) — ลองดูอีกที` : null;
}

/** ค่าล่าสุดของแต่ละช่อง (บางครั้งจดไม่ครบ 3 ค่า — ดูย้อนไปถึงครั้งที่มีค่านั้น) · rows = เก่า→ใหม่ */
export function lastValue(rows: readonly { [k in ReadingKey]: number | null }[], key: ReadingKey): number | null {
  for (let i = rows.length - 1; i >= 0; i--) if (rows[i][key] != null) return Number(rows[i][key]);
  return null;
}
