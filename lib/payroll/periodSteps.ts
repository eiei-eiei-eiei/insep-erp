/**
 * lib/payroll/periodSteps — สถานะงวดเป็นขั้น + แถบขั้นถัดไป + เทียบเดือนก่อน (มือถือ · D251)
 *
 * ★ ไฟล์นี้ตัดสิน "บอกอะไรผู้ใช้" เท่านั้น ไม่คิดยอดเงินเดือน/ภาษีเอง — ยอดมาจาก `calcPayrollLine` / ค่าที่แช่ไว้
 */
import { legTotal, type LegLine } from "./legs";
import { round2 } from "./periodView";
import type { PayPostLeg } from "./types";

export type PeriodStatus = "draft" | "partial" | "posted";

export const PERIOD_STEPS = ["กรอก", "คำนวณ", "ลงบัญชี", "ยื่นเอกสาร"] as const;

/**
 * งวดนี้บันทึกครบแล้วหรือยัง — ทุกคนเคยบันทึก + ยอดบนจอเท่าที่บันทึกไว้ + ไม่มีช่องที่แก้ค้าง
 * ลงบัญชีใช้ยอดที่บันทึกไว้ ⇒ ถ้ายังไม่ครบ ขั้นถัดไปคือ "คำนวณและบันทึก" ไม่ใช่ "ลงบัญชี"
 */
export function periodSaved(rows: readonly { stored: boolean; differs: boolean }[], dirty: boolean): boolean {
  return rows.length > 0 && !dirty && rows.every((r) => r.stored && !r.differs);
}

/** ลำดับขั้นที่ต้องทำต่อ (0-3) */
export function periodStep(status: PeriodStatus, saved: boolean, allChecked: boolean): number {
  if (status === "posted") return 3;
  if (status === "partial" || saved) return 2;
  return allChecked ? 1 : 0;
}

export type LegState = { code: string; name: string; amount: number; posted: boolean };

/** ขาที่ยังต้องลง — ยอดศูนย์ลงไม่ได้ (ระบบปฏิเสธ) จึงไม่ใช่งานที่เหลือ */
export function legsLeft<L extends Pick<LegState, "amount" | "posted">>(legs: readonly L[]): L[] {
  return legs.filter((l) => !l.posted && round2(l.amount) !== 0);
}

export type OpenPeriod = { periodId: string; status: PeriodStatus; postState: Record<string, unknown> | null };
export type SavedLine = LegLine & { periodId: string };

/**
 * จำนวนงวดที่บันทึกยอดไว้แล้วแต่ยังลงบัญชีไม่ครบ (เลขแดงของหน้างวดจ่าย)
 * · งวดที่ยังไม่เคยบันทึกยอด = ยังไม่ถึงขั้นลงบัญชี ไม่นับ
 * · 🪤 เหลือแต่ขายอดศูนย์ = ลงต่อไม่ได้แล้ว (สถานะค้าง "บางส่วน" ตลอด) ไม่นับ ไม่งั้นเลขไม่มีวันหาย
 */
export function periodsToPost(periods: readonly OpenPeriod[], lines: readonly SavedLine[], legs: readonly PayPostLeg[]): number {
  return periods.filter((p) => {
    if (p.status === "posted") return false;
    const mine = lines.filter((l) => l.periodId === p.periodId);
    return legsLeft(legs.filter((l) => l.active !== false).map((l) => ({ amount: legTotal(l, mine), posted: Boolean(p.postState?.[l.code]) }))).length > 0;
  }).length;
}

/** ยอดรวมของขาที่เลือกไว้ */
export function legsSum(legs: readonly Pick<LegState, "amount">[]): number {
  return round2(legs.reduce((s, l) => s + l.amount, 0));
}

export type PeriodDock =
  | { kind: "walk"; button: string }
  | { kind: "save" | "post" | "slips"; title: "net" | "people"; note: string; button: string }
  | { kind: "rest"; title: "legs"; note: string; button: string };

/** แถบล่างของหน้างวด — ปุ่มเดียวที่ควรกดต่อ */
export function periodDock(a: { status: PeriodStatus; saved: boolean; people: number; checked: number; legs: readonly LegState[] }): PeriodDock | null {
  if (a.people === 0) return null;
  const left = legsLeft(a.legs);
  if (a.status !== "draft") {
    if (left.length > 0) return { kind: "rest", title: "legs", note: `เหลือ ${left.map((l) => l.name).join(" · ")}`, button: "ลงที่เหลือ" };
    return { kind: "slips", title: "people", note: "พิมพ์หรือแชร์ทีเดียว", button: "สลิปทั้งงวด" };
  }
  if (a.saved) return { kind: "post", title: "net", note: "คำนวณและบันทึกแล้ว", button: "ลงบัญชี" };
  const todo = a.people - a.checked;
  if (todo > 0) return { kind: "walk", button: a.checked > 0 ? `ตรวจต่อ เหลือ ${todo} คน` : "ตรวจไล่ทีละคน" };
  return { kind: "save", title: "net", note: "ตรวจครบทุกคนแล้ว", button: "คำนวณและบันทึก" };
}

/** สุทธิที่แช่ไว้ของงวดก่อนหน้า รายคน — แถวที่ยังไม่เคยบันทึกไม่มีตัวเลขให้เทียบ */
export function frozenNets(rows: readonly { empId: string; computed: Record<string, unknown> }[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const r of rows) if (typeof r.computed?.net === "number") out[r.empId] = r.computed.net;
  return out;
}

export type PrevNets = { state: "loading" | "ok" | "none" | "fail"; nets: Record<string, number> };

/** บอกว่าทำไมไม่มีตัวเลขเทียบ — null = เทียบได้ */
export function prevNote(p: PrevNets): string | null {
  if (p.state === "none") return "ไม่มียอดที่บันทึกไว้ของเดือนก่อน จึงไม่ได้เทียบให้";
  if (p.state === "fail") return "อ่านงวดเดือนก่อนไม่สำเร็จ จึงไม่ได้เทียบให้";
  return null;
}

/** "+1,200 จากเดือนก่อน" — null = ไม่มีของเดิม หรือเท่าเดิม */
export function netDiffText(net: number, prev: number | undefined): string | null {
  if (prev === undefined) return null;
  const d = round2(net - prev);
  if (d === 0) return null;
  return `${d > 0 ? "+" : "−"}${Math.abs(d).toLocaleString("en-US", { maximumFractionDigits: 2 })} จากเดือนก่อน`;
}

/** ผลของการลง/ถอนหลายขาในปุ่มเดียว — สำเร็จบางส่วน = เหลือง ไม่ใช่เขียว (D79) */
export function legsResult(
  verb: "ลงบัญชี" | "ถอน",
  done: readonly string[],
  stop: { name: string; error: string } | null,
): { ok: boolean; warn?: boolean; text: string } {
  if (!stop) return { ok: true, text: `${verb}แล้ว ${done.length} รายการ` };
  if (done.length === 0) return { ok: false, text: stop.error };
  return { ok: true, warn: true, text: `${verb}แล้วเฉพาะ ${done.join(" · ")} — หยุดที่ ${stop.name}: ${stop.error}` };
}

/** ประโยคต่อท้ายตัวเลขคุมของขาลงบัญชี (จอคอม + มือถือ) */
export function coverageNote(c: { ok: boolean; diff: number }, money: (x: number) => string): string {
  if (c.ok) return " — ตรงกันพอดี";
  return c.diff > 0
    ? ` — เกิน ${money(c.diff)} มีขาที่ยอดซ้อนกันอยู่ (จะลงรายจ่ายซ้ำ)`
    : ` — ขาด ${money(Math.abs(c.diff))} ยังมีส่วนที่ไม่ได้ลงบัญชี`;
}
