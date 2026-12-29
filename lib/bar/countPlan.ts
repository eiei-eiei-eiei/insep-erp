/**
 * lib/bar/countPlan — คืนนี้ควรนับตัวไหน (golden B34 · D248)
 *
 * ผู้ใช้ถาม: "ถ้าบาร์มีสต็อกหลักเป็นร้อยอย่างจะยากไหม" → เลือก: ระบบหยิบให้คืนละไม่กี่ตัว ที่เหลือวนมาเองจนครบ
 *
 * ── กติกา ─────────────────────────────────────────────────────────────────
 * · จัดชั้นตามมูลค่าที่หมุน = ทุนต่อหน่วย × (ใช้ไปใน 30 วัน + ที่เหลืออยู่) → A = 70% แรก · B = ถึง 90% · C = ที่เหลือ
 * · คะแนน = จำนวนวันที่ไม่ได้นับ × น้ำหนัก (A 4 · B 2 · C 1) · ไม่เคยนับ/นานเกิน 60 วัน = 60
 *   ⇒ ของแพง/ขายดีวนถี่กว่า แต่ของถูกก็ต้องถึงคิวเสมอ (วันที่ไม่ได้นับโตขึ้นเรื่อย ๆ — เทสจำลองพิสูจน์ว่าครบทุกตัว)
 * · คืนละ 1 ใน 7 ของทั้งหมด อย่างน้อย 5 ไม่เกิน 15
 * · 🚨 คิดจากข้อมูล **ก่อนเริ่มวันขายนี้** เท่านั้น — นับไปแล้ว/ขายไปแล้วระหว่างคืน รายชื่อต้องไม่เปลี่ยน และทุกเครื่องต้องเห็นเหมือนกัน
 * · ★ คิดฝั่ง server (ใช้ทุน) แล้วส่งเฉพาะรายชื่อ + เหตุผล — พนักงานบาร์ต้องไม่ได้ตัวเลขทุน (D126)
 */
import type { BarItem } from "./types";

const DAY_MS = 86_400_000;
const NEVER_DAYS = 60;
const WEIGHT = { A: 4, B: 2, C: 1 } as const;
type Grade = keyof typeof WEIGHT;

/** แถวจาก fn_bar_count_plan (0145) */
export type CountPlanRow = { itemId: string; used: number; lastBefore: string | null; counted: string | null; qtyStart: number };
export type TonightPick = { itemId: string; why: string };

export const picksPerNight = (n: number) => Math.min(n, Math.max(5, Math.min(15, Math.ceil(n / 7))));

/** ชั้น A/B/C ตามมูลค่าที่หมุน · ใช้อยู่แต่ยังไม่มีทุน = อย่างน้อย B (ไม่รู้ราคา ≠ ของถูก · D213) */
export function countGrades(rows: readonly { itemId: string; cost: number; used: number; qty: number }[]): Map<string, Grade> {
  const val = rows.map((r) => ({ ...r, v: Math.max(0, r.cost) * (Math.max(0, r.used) + Math.max(0, r.qty)) }))
    .sort((a, b) => b.v - a.v || a.itemId.localeCompare(b.itemId));
  const total = val.reduce((s, r) => s + r.v, 0);
  const out = new Map<string, Grade>();
  let sum = 0;
  for (const r of val) {
    const at = total > 0 ? sum / total : 1;
    sum += r.v;
    const g: Grade = r.v <= 0 ? "C" : at < 0.7 ? "A" : at < 0.9 ? "B" : "C";
    out.set(r.itemId, g === "C" && !(r.cost > 0) && r.used > 0 ? "B" : g);
  }
  return out;
}

/** กี่วันแล้วที่ไม่ได้นับ (ณ เวลาเริ่มวันขายนี้) · null = ไม่เคยนับ */
function daysSince(last: string | null, sinceMs: number): number | null {
  return last ? Math.max(0, (sinceMs - Date.parse(last)) / DAY_MS) : null;
}

export function tonightPicks(
  items: readonly Pick<BarItem, "itemId" | "costPerUnit" | "active">[],
  plan: readonly CountPlanRow[],
  sinceMs: number,
): TonightPick[] {
  const row = new Map(plan.map((p) => [p.itemId, p]));
  // เลิกใช้แล้ว หรือยอด 0 และไม่มีการใช้เลย (เพิ่งตั้งทะเบียน ยังไม่รับของ) = ไม่มีอะไรให้นับ
  const pool = items.flatMap((i) => {
    const p = row.get(i.itemId);
    return p && i.active !== false && (p.qtyStart !== 0 || p.used > 0) ? [{ ...p, cost: i.costPerUnit, qty: p.qtyStart }] : [];
  });
  const grade = countGrades(pool);
  return pool
    .map((p) => {
      const days = daysSince(p.lastBefore, sinceMs);
      const g = grade.get(p.itemId)!;
      return { itemId: p.itemId, days, g, score: Math.min(NEVER_DAYS, days ?? NEVER_DAYS) * WEIGHT[g] };
    })
    .sort((a, b) => b.score - a.score || a.itemId.localeCompare(b.itemId))
    .slice(0, picksPerNight(pool.length))
    .map((p) => ({ itemId: p.itemId, why: pickWhy(p.g, p.days) }));
}

function pickWhy(g: Grade, days: number | null): string {
  const when = days === null ? "ยังไม่เคยนับ" : days < 1 ? "นับเมื่อวาน" : `ไม่ได้นับ ${Math.round(days)} วัน`;
  return g === "A" ? `ตัวหลักของร้าน · ${when}` : when;
}
