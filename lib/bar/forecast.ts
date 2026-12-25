/**
 * lib/bar/forecast — ใช้ของไปเท่าไร · เหลือพอกี่วันเปิดร้าน · ควรซื้ออะไร (golden B33 · D236)
 *
 * ── หลักคิด ─────────────────────────────────────────────────────────────────
 * · อัตราใช้ = ของที่ออกจริงใน `bar_move` ÷ **จำนวนวันที่มีการขาย** (ไม่ใช่วันปฏิทิน — ร้านไม่ได้เปิดทุกวัน
 *   หารด้วย 30 จะได้ตัวเลขต่ำเกินจริงแล้วของขาดคืนที่เปิด)
 * · นับ: ขาย · ทำของ · เสียหาย · ชิม · ห้องทดลอง หักรายการที่คืน (แก้บิล/ยกเลิกบิล/ยกเลิกล็อต)
 * · 🚨 **ไม่นับ** "รับเข้า" (ของเข้า) และ "ปรับยอด" (แก้ตัวเลขให้ตรงของจริง — ไม่รู้ว่าหายไปวันไหน)
 *   แต่บอกยอดปรับไว้แยก: ปรับลงบ่อย = สูตรใช้น้อยกว่าที่ตวงจริง อัตราใช้จึงต่ำกว่าจริง
 * · เป็น**คำแนะนำ** ไม่ใช่ตัวเลขบัญชี — ไม่เขียนอะไรลง DB เอง
 */
import type { BarItem } from "./types";

export type MoveRow = { itemId: string; delta: number; reason: string; note?: string | null };

const r2 = (v: number) => Math.round(v * 100) / 100;
/** ยอดฝั่งของออกที่ไม่ใช่การใช้ (ยกเลิกล็อตของทำเอง = ถอนของที่เพิ่งเข้า) */
const isBatchUndo = (m: MoveRow) => m.reason === "ทำของ" && m.note === "ยกเลิกล็อต" && m.delta < 0;

/** ใช้ไปเท่าไรต่อวัตถุดิบ (บวก = ใช้) + ยอดที่ปรับจากการนับ (ลบ = ของหายกว่าระบบ) */
export function usageByItem(moves: readonly MoveRow[]): Map<string, { used: number; adjusted: number }> {
  const out = new Map<string, { used: number; adjusted: number }>();
  for (const m of moves) {
    if (m.reason === "รับเข้า" || isBatchUndo(m)) continue;
    const u = out.get(m.itemId) ?? { used: 0, adjusted: 0 };
    if (m.reason === "ปรับยอด") u.adjusted += m.delta;
    else u.used -= m.delta;
    out.set(m.itemId, u);
  }
  for (const u of out.values()) {
    u.used = r2(Math.max(0, u.used));
    u.adjusted = r2(u.adjusted);
  }
  return out;
}

export type StockPlanRow = {
  itemId: string;
  name: string;
  unit: string;
  stock: number;
  used: number;
  adjusted: number;
  /** ใช้ต่อวันเปิดร้าน 1 วัน · null = ไม่มีข้อมูล */
  perOpenDay: number | null;
  /** พอใช้อีกกี่วันเปิดร้าน · null = ไม่มีการใช้ในช่วงที่ดู */
  openDaysLeft: number | null;
  lowQty: number | null;
  /** จุดเตือนที่แนะนำ = ใช้ต่อวันเปิด × วันเปิดก่อนของมาถึง */
  suggestedLow: number | null;
  /** ต้องหาเพิ่มกี่หน่วยฐาน ถึงพอใช้ตามจำนวนวันที่ขอ · 0 = พอแล้ว */
  need: number;
  /** ต้องซื้อกี่หน่วยซื้อ (ปัดขึ้น) · null = ไม่ได้ตั้งขนาดหน่วยซื้อ */
  needPacks: number | null;
  /** ต่ำกว่าจุดเตือนที่ตั้งไว้ */
  belowLow: boolean;
  homemade: boolean;
};

export type StockPlanOpts = {
  /** จำนวนวันที่มีการขายในช่วงที่ดู */
  openDays: number;
  /** เผื่อให้พอใช้อีกกี่วันเปิดร้าน */
  coverDays: number;
  /** จำนวนวันเปิดร้านระหว่างสั่งถึงของมา (ใช้คิดจุดเตือน) */
  leadDays: number;
  /** คูณอัตราใช้ — คืนที่จองแน่นกว่าปกติ (1 = ปกติ) */
  busy?: number;
};

export function stockForecast(
  items: readonly BarItem[],
  moves: readonly MoveRow[],
  homemade: ReadonlySet<string>,
  o: StockPlanOpts,
): StockPlanRow[] {
  const use = usageByItem(moves);
  const busy = o.busy && o.busy > 0 ? o.busy : 1;
  const rows = items.filter((i) => i.active !== false).map((i): StockPlanRow => {
    const u = use.get(i.itemId) ?? { used: 0, adjusted: 0 };
    const per = o.openDays > 0 && u.used > 0 ? u.used / o.openDays : null;
    const stock = i.qty;
    const target = per === null ? 0 : per * busy * o.coverDays;
    const low = i.lowQty ?? null;
    const belowLow = low !== null && stock <= low;
    // ไม่มีการใช้ในช่วงที่ดู แต่ต่ำกว่าจุดเตือนที่เจ้าของตั้งเอง → เติมให้ถึงจุดเตือน (ไม่เงียบ)
    const need = r2(Math.max(0, target - stock, belowLow ? low! - stock : 0));
    const size = i.packSize ?? 0;
    return {
      itemId: i.itemId,
      name: i.name,
      unit: i.unit,
      stock: r2(stock),
      used: u.used,
      adjusted: u.adjusted,
      perOpenDay: per === null ? null : r2(per),
      openDaysLeft: per === null ? null : Math.max(0, Math.floor((stock / (per * busy)) * 10) / 10),
      lowQty: low,
      suggestedLow: per === null ? null : Math.ceil(per * busy * o.leadDays),
      need,
      needPacks: size > 0 ? Math.ceil(r2(need / size)) : null,
      belowLow,
      homemade: homemade.has(i.itemId),
    };
  });
  // ของที่ใกล้หมดที่สุดก่อน · ไม่มีข้อมูลการใช้ไว้ท้าย
  return rows.sort((a, b) =>
    Number(b.need > 0 || b.belowLow) - Number(a.need > 0 || a.belowLow) ||
    (a.openDaysLeft ?? Infinity) - (b.openDaysLeft ?? Infinity) || a.name.localeCompare(b.name, "th"));
}

/** ข้อมูลน้อยเกินกว่าจะเชื่อไหม — บอกผู้ใช้ตรง ๆ แทนที่จะให้ตัวเลขดูแม่น */
export function forecastCaveat(openDays: number): string | null {
  if (openDays === 0) return "ช่วงที่ดูไม่มีวันขายเลย — ยังคาดการณ์ไม่ได้ ดูได้แค่จุดเตือนที่ตั้งไว้";
  if (openDays < 4) return `มีวันขายแค่ ${openDays} วันในช่วงที่ดู — ตัวเลขคาดการณ์ยังหยาบมาก`;
  return null;
}
