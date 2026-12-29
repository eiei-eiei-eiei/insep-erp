/**
 * D246 — ตัวเลขบนวิดเจ็ตของแต่ละแอป (หน้ารวมแอป) · ประโยคอยู่ที่นี่ที่เดียว มีเทสคุม
 *
 * ★ แอปละ 1 เรื่องที่เปิดมาดูบ่อยที่สุด (ผู้ใช้เห็นตัวอย่างแล้วเลือกแบบคงที่ ไม่ต้องตั้งเอง)
 * 🚨 อ่านไม่ได้ ≠ 0 (D89) — `failed` แล้วจอบอกว่าอ่านไม่ได้ ห้ามโชว์เลข 0
 */
import type { NavKey } from "./navBar";
import { TH_MONTHS_ABBR } from "./dateFormat";

export type AppNumber = { big: string; note: string } | { failed: true };
export type AppNumbers = Partial<Record<NavKey, AppNumber>>;

const count = (n: number) => n.toLocaleString("en-US");
/** เงินบนวิดเจ็ต — ไม่มีเศษไม่ต้องโชว์ .00 (ที่แคบ) แต่มีเศษต้องโชว์ครบ ไม่ปัด */
const money = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 });

/** `night` = ร้านตั้งรอบขายข้ามคืนไว้ (ยอดนับตามรอบ ไม่ใช่ตามเที่ยงคืน) */
export const barNumber = (total: number, open: number, night: boolean): AppNumber => ({ big: money(total), note: `ยอด${night ? "คืนนี้" : "วันนี้"} · เปิดอยู่ ${count(open)} บิล` });
export const accountingNumber = (pending: number): AppNumber => ({ big: `${count(pending)} ใบ`, note: "รอออก 50ทวิ เดือนนี้" });
export const salesNumber = (waiting: number): AppNumber => ({ big: `${count(waiting)} ออเดอร์`, note: "รอส่งของ" });
export const productionNumber = (batches: number): AppNumber => ({ big: `${count(batches)} batch`, note: "กำลังหมัก" });
export const settingsNumber = (users: number): AppNumber => ({ big: `${count(users)} คน`, note: "ผู้ใช้ในระบบ" });

const POST_TEXT: Record<"draft" | "partial" | "posted", string> = {
  draft: "ยังไม่ลงบัญชี",
  partial: "ลงบัญชีบางส่วน",
  posted: "ลงบัญชีแล้ว",
};
/** งวดล่าสุด · ไม่มีงวดเลย = null */
export function payrollNumber(p: { month: number; status: string } | null): AppNumber {
  if (!p) return { big: "ยังไม่มีงวด", note: "กดเพื่อเริ่มงวดแรก" };
  return {
    big: `งวด ${TH_MONTHS_ABBR[p.month - 1] ?? p.month}`,
    note: POST_TEXT[p.status as keyof typeof POST_TEXT] ?? p.status,
  };
}

/** batch ที่ยังอยู่ในถัง = ยังไม่ปิด/ยังไม่ริน และยังไม่เริ่มกลั่น (ขั้นเดียวกับกระดาน batch: ลงหมัก + ติดตามหมัก) */
export function fermentingCount(fermented: Iterable<string>, ended: Iterable<string>, distilling: Iterable<string>): number {
  const out = new Set([...ended, ...distilling]);
  return [...new Set(fermented)].filter((b) => b && !out.has(b)).length;
}
