/**
 * lib/bar/historyDays — ประวัติบิลแยกตามวันขาย พร้อมยอดรวมของวัน (golden B36 · D248)
 *
 * · วัน = **วันขาย** (`business_date`) ไม่ใช่วันตามปฏิทินของเวลาปิดบิล — ตรงกับแดชบอร์ด/ลงบัญชี
 * · บิลที่ยังเปิดอยู่ยังไม่มีวันขาย = กลุ่ม "ยังไม่ปิดบิล" ไม่มียอดรวม (ยอดยังไม่นิ่ง)
 * · 🚨 ยอดรวมนับเฉพาะบิลสถานะ "ปกติ" และต้องเป็นยอด **ทั้งวัน** — รายการโหลดมาไม่ครบต้องใช้ยอดจาก server (`totals`)
 */
export type DaySale = { business_date: string | null; status: string; grand_total: number | string };
export type DayTotal = { bills: number; total: number };

const r2 = (v: number) => Math.round((v + Number.EPSILON) * 100) / 100;

export function dayTotals(sales: readonly DaySale[]): Map<string, DayTotal> {
  const out = new Map<string, DayTotal>();
  for (const s of sales) {
    if (!s.business_date || s.status !== "ปกติ") continue;
    const t = out.get(s.business_date) ?? { bills: 0, total: 0 };
    out.set(s.business_date, { bills: t.bills + 1, total: r2(t.total + (Number(s.grand_total) || 0)) });
  }
  return out;
}

export type DayGroup<T> = { day: string | null; sales: T[]; total: DayTotal | null };
/** จัดกลุ่มตามวันขาย ใหม่สุดก่อน · ลำดับในวันคงตามที่ส่งมา · `totals` ไม่มีวันนั้น = null (จอไม่โชว์ยอด ห้ามเดา) */
export function groupByDay<T extends DaySale>(sales: readonly T[], totals: ReadonlyMap<string, DayTotal>): DayGroup<T>[] {
  const by = new Map<string | null, T[]>();
  for (const s of sales) {
    const k = s.business_date || null;
    const list = by.get(k);
    if (list) list.push(s);
    else by.set(k, [s]);
  }
  return [...by]
    .sort(([a], [b]) => (a === null ? -1 : b === null ? 1 : b.localeCompare(a)))
    .map(([day, list]) => ({ day, sales: list, total: day ? (totals.get(day) ?? null) : null }));
}

/** หัววัน: วันนี้/เมื่อวาน + วันที่ตามรูปแบบหน้าจอ */
export function dayLabel(day: string | null, today: string, yesterday: string, fmtDate: (iso: string) => string): string {
  if (day === null) return "ยังไม่ปิดบิล";
  if (day === today) return `คืนนี้ · ${fmtDate(day)}`;
  return day === yesterday ? `เมื่อวาน · ${fmtDate(day)}` : fmtDate(day);
}
