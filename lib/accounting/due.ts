/**
 * lib/accounting/due — วันครบกำหนดของบิลค้าง (D251)
 * ★ "เกินกำหนด" นิยามที่เดียว: ป้ายบนการ์ดลูกหนี้-เจ้าหนี้ กับเลขแดงบนแถบล่างต้องนับตรงกัน
 */
export type Dued = { dueDate?: string | null; date?: string | null };

/** เลยวันครบกำหนดแล้ว — ครบกำหนดวันนี้ยังไม่เกิน · ไม่ได้ตั้งวันไว้ = ไม่รู้ จึงไม่นับ */
export function isOverdue(dueDate: string | null | undefined, today: string): boolean {
  const due = (dueDate ?? "").slice(0, 10);
  return due !== "" && due < today;
}

const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000);

/** ป้ายบนการ์ด */
export function dueLabel(dueDate: string | null | undefined, today: string, fmtDate: (iso: string) => string): { text: string; tone: "crit" | "warn" | "neutral" } {
  const due = (dueDate ?? "").slice(0, 10);
  if (!due) return { text: "ไม่ได้ตั้งวันครบกำหนด", tone: "neutral" };
  if (isOverdue(due, today)) return { text: `เกินกำหนด ${daysBetween(due, today)} วัน`, tone: "crit" };
  if (due === today) return { text: "ครบกำหนดวันนี้", tone: "warn" };
  return { text: `ครบกำหนด ${fmtDate(due)}`, tone: "neutral" };
}

/** ครบกำหนดก่อนอยู่บน · ไม่ได้ตั้งวันไว้ลงท้าย (เรียงตามวันที่บิล) */
export function sortByDue<T extends Dued>(rows: readonly T[]): T[] {
  const key = (r: T) => `${r.dueDate ? r.dueDate.slice(0, 10) : "9999-99-99"}|${r.date ?? ""}`;
  return [...rows].sort((a, b) => key(a).localeCompare(key(b)));
}
