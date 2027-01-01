/**
 * lib/accounting/taxSteps — "งานภาษีของเดือน" บนมือถือเรียงเป็น 3 ขั้น (D251)
 * 1 ออก 50ทวิ → 2 ภงด.3/53 → 3 ภพ.30 · ป้ายของแต่ละขั้นตัดสินที่นี่ ไม่แต่งในจอ (D84)
 */
import { finalDueDate, type FilingMethod } from "./taxFiling";
import type { TaxDueRow } from "./taxPay";

export type StepBadge = { text: string; tone: "ok" | "warn" | "crit" | "neutral" };

export function whtStepBadge(pending: number, issued: number): StepBadge {
  if (pending > 0) return { text: `เหลือ ${pending} ใบ`, tone: "warn" };
  return issued > 0 ? { text: "ออกครบแล้ว", tone: "ok" } : { text: "ไม่มีรายการ", tone: "neutral" };
}

type Row = Pick<TaxDueRow, "kind" | "period" | "submitted" | "amount" | "liveAmount">;
/** ภพ.30 ต้องยื่นทุกเดือนแม้ไม่มียอด (D95) · ภงด. ไม่มียอดหัก = ไม่มีอะไรให้ยื่น */
export const mustFile = (r: Row) => r.kind === "vat" || r.amount > 0 || r.liveAmount > 0;

/** ป้ายกำหนดยื่นของขั้น (ภงด. มี 2 แบบในขั้นเดียว) — เลยกำหนดเตือนอย่างเดียว ไม่ปิดปุ่ม */
export function fileStepBadge(rows: readonly Row[], method: FilingMethod | null, today: string, day: (iso: string) => string): StepBadge {
  const need = rows.filter(mustFile);
  const left = need.filter((r) => !r.submitted);
  if (left.length === 0) return need.length > 0 || rows.some((r) => r.submitted) ? { text: "ยื่นแล้ว", tone: "ok" } : { text: "ไม่มียอด", tone: "neutral" };
  const due = finalDueDate(left[0].kind, left[0].period, method);
  return today > due ? { text: `เลยกำหนด ${day(due)}`, tone: "crit" } : { text: `ภายใน ${day(due)}`, tone: "neutral" };
}
/** ออก 50ทวิ ไม่ครบแล้วไปทำ ภงด. — เตือน ไม่บล็อก */
export const whtPendingNote = (n: number): string | null => (n > 0 ? `ยังมี ${n} บิลที่ยังไม่ได้ออก 50ทวิ` : null);
