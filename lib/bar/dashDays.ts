/**
 * lib/bar/dashDays — ตารางรายวัน + ช่วงเวลา + เทียบช่วงก่อน ของแดชบอร์ดบาร์ (golden B20 · D115)
 *
 * 🎯 ผู้ใช้ "งง" กับการ์ดลงบัญชีเดิม: เลือกวันในช่องแยก แล้วกล่อง "แยกตามวิธีรับเงิน"
 *    กลับโชว์ยอดของ **ทั้งช่วง** ไม่ใช่ของวันที่จะลง ⇒ ตัวเลขที่เห็นไม่ใช่ตัวเลขที่จะลง
 *    → ยุบเป็นตาราง 1 แถวต่อ 1 วันขาย ปุ่มลงบัญชีอยู่ติดกับตัวเลขของวันนั้นเอง
 *
 * 🚨 อ่านค่าที่แช่ไว้ในบิลเท่านั้น (กติกาเดียวกับ dashboard.ts · D75)
 */
import { countedSales, summarize, type SaleRow, type TopMenu } from "./dashboard";
import { shiftDateMonths, type PeriodKind } from "../shared/periodRange";

const round2 = (v: number) => Math.round(v * 100) / 100;

/**
 * สถานะลงบัญชีของวันขาย
 * · posted   = ลงแล้ว
 * · unposted = ผ่านไปแล้ว ยังไม่ลง → มีปุ่มลง
 * · selling  = วันขายปัจจุบัน (ร้านอาจยังเปิด) → ลงได้ แต่ต้องถามยืนยันก่อน
 *   🚨 หลังลงแล้วปิดบิลเข้าวันนั้นไม่ได้อีก (0083) — ต้องเตือนก่อนกด ไม่ใช่หลังกด
 */
export type DayState = "posted" | "unposted" | "selling";

export type DayRow = {
  date: string;
  bills: number;
  revenue: number;
  cost: number;
  profit: number;
  marginPct: number | null;
  /** ยอดแยกวิธีรับเงิน — เรียงยอดมากก่อน (= บิลบัญชีที่จะได้ 1 ใบต่อ 1 วิธี) */
  methods: { method: string; bills: number; revenue: number }[];
  state: DayState;
};

/**
 * ตารางรายวัน — เฉพาะวันที่มีบิลปิดแล้ว · เรียงวันใหม่ก่อน
 * @param currentDay วันขายปัจจุบัน (businessDate ของตอนนี้) — วันนี้หรือหลังจากนี้ = selling
 */
export function dailyRows(
  sales: readonly SaleRow[],
  postedDays: readonly string[],
  currentDay: string,
): DayRow[] {
  const posted = new Set(postedDays);
  const byDay = new Map<string, SaleRow[]>();
  for (const s of countedSales(sales)) {
    if (!s.businessDate) continue;
    const list = byDay.get(s.businessDate);
    if (list) list.push(s);
    else byDay.set(s.businessDate, [s]);
  }
  return [...byDay.entries()]
    .map(([date, rows]) => {
      const sum = summarize(rows);
      const m = new Map<string, { bills: number; revenue: number }>();
      for (const r of rows) {
        const key = r.method?.trim() || "ไม่ระบุ";
        const g = m.get(key) ?? { bills: 0, revenue: 0 };
        g.bills += 1;
        g.revenue = round2(g.revenue + r.grandTotal);
        m.set(key, g);
      }
      const state: DayState = posted.has(date) ? "posted" : date >= currentDay ? "selling" : "unposted";
      return {
        date,
        bills: sum.bills,
        revenue: sum.revenue,
        cost: sum.cost,
        profit: sum.profit,
        marginPct: sum.marginPct,
        methods: [...m.entries()].map(([method, g]) => ({ method, ...g })).sort((a, b) => b.revenue - a.revenue),
        state,
      };
    })
    .sort((a, b) => b.date.localeCompare(a.date));
}

// ── ช่วงเวลา ─────────────────────────────────────────────────────────────────
// ★ D201 — ปุ่มช่วงสำเร็จรูปของบาร์ (วันนี้/เมื่อวาน/7 วัน/30 วัน/เดือนนี้/เดือนก่อน) ย้ายไปตัวเลือกกลาง
//   lib/shared/periodRange.ts (วันนี้ · เดือนนี้ · ปีนี้ · ทั้งหมด · เลือกเอง + ‹ ›) · ที่นี่เหลือแค่ "ช่วงก่อนหน้า" ไว้เทียบ ▲▼

const parse = (iso: string) => new Date(iso + "T00:00:00Z");
const iso = (d: Date) => d.toISOString().slice(0, 10);
export function addDays(isoDate: string, n: number): string {
  const d = parse(isoDate);
  d.setUTCDate(d.getUTCDate() + n);
  return iso(d);
}

/**
 * ช่วงก่อนหน้าที่ใช้เทียบ — ยาวเท่ากัน ติดกันพอดี
 * ★ "เดือนนี้" (1-18) เทียบกับ 18 วันก่อนหน้า ไม่ใช่ทั้งเดือนก่อน
 *   ⇒ เทียบความยาวเท่ากันเสมอ ไม่งั้นต้นเดือนจะดูเหมือนยอดตกทุกครั้ง
 */
export function previousRange(from: string, to: string): { from: string; to: string } {
  const days = Math.round((parse(to).getTime() - parse(from).getTime()) / 86_400_000) + 1;
  return { from: addDays(from, -days), to: addDays(from, -1) };
}

/**
 * D201 (ผู้ใช้สั่ง 2026-12-04) — ช่วงที่ใช้เทียบ ▲▼ ตามปุ่มที่เลือก
 * · เดือน → **ช่วงเดียวกันของเดือนก่อน** (1–3 ธ.ค. เทียบ 1–3 พ.ย. · ทั้ง พ.ย. เทียบทั้ง ต.ค.)
 * · ปี → **ช่วงเดียวกันของปีก่อน** (1 ม.ค.–3 ธ.ค. 69 เทียบ 1 ม.ค.–3 ธ.ค. 68)
 * · วันนี้/เลือกเอง → ช่วงยาวเท่ากันติดกันก่อนหน้า (previousRange · กติกาเดิม D115)
 * 🪤 เดิมใช้ previousRange กับทุกแบบ ⇒ "ปีนี้" เทียบกับ 29 ม.ค. 68 – 31 ธ.ค. 68 (อ่านไม่ออก)
 */
export function comparisonRange(kind: PeriodKind, from: string, to: string): { from: string; to: string } {
  if (kind === "month") return { from: shiftDateMonths(from, -1), to: shiftDateMonths(to, -1) };
  if (kind === "year") return { from: shiftDateMonths(from, -12), to: shiftDateMonths(to, -12) };
  return previousRange(from, to);
}

/**
 * เปลี่ยนไปกี่ % จากช่วงก่อน — `null` เมื่อช่วงก่อนเป็น 0 (หารไม่ได้ ไม่ใช่ +100%)
 * 🪤 บอกว่า "+100%" ตอนช่วงก่อนไม่มียอดเลย = ตัวเลขที่ไม่มีความหมายแต่ดูน่าเชื่อ
 */
export function changePct(cur: number, prev: number): number | null {
  if (!prev) return null;
  return Math.round(((cur - prev) / Math.abs(prev)) * 1000) / 10;
}

// ── เมนูขายดี ────────────────────────────────────────────────────────────────
export type TopSort = "qty" | "revenue" | "profit";
export const TOP_SORT_LABEL: Record<TopSort, string> = { qty: "จำนวน", revenue: "ยอดขาย", profit: "กำไร" };

/** เรียงเมนูขายดีใหม่ · เสมอกัน = ตัดสินด้วยยอดขาย แล้วชื่อ (ลำดับไม่สลับเอง · บทเรียน D107) */
export function sortTopMenus(list: readonly TopMenu[], by: TopSort, limit = 10): TopMenu[] {
  return [...list]
    .sort((a, b) => b[by] - a[by] || b.revenue - a.revenue || a.menuName.localeCompare(b.menuName))
    .slice(0, limit);
}

/**
 * ข้อความถามยืนยันก่อนลงบัญชีวันขายปัจจุบัน — `null` = ไม่ต้องถาม (วันที่ผ่านไปแล้ว)
 * 🚨 หลังลงแล้วปิดบิลเข้าวันนั้นไม่ได้ (0083) — ต้องบอก **ก่อน** กด ไม่ใช่ให้ไปเจอตอนปิดบิล
 * ★ ตัดสินประโยคที่นี่ (มีเทสคุม) ไม่ใช่ในคอมโพเนนต์ (D84/D91)
 */
export function postConfirmText(state: DayState, openBills: number): string | null {
  if (state !== "selling") return null;
  const open = openBills > 0 ? ` และยังมีบิลเปิดอยู่ ${openBills} ใบ` : "";
  return `วันนี้ยังเป็นวันขายปัจจุบัน${open} — ลงบัญชีแล้วจะปิดบิลเข้าวันนี้ไม่ได้อีก จนกว่าจะกด ถอนการลงบัญชี · ถ้าร้านยังไม่ปิด แนะนำให้ลงพรุ่งนี้`;
}
