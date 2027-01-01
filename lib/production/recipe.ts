/**
 * lib/production/recipe — ลงหมักบนมือถือ (D251): เติมสูตรจาก batch ล่าสุดของสุราเดียวกัน + เตือนวัตถุดิบไม่พอ
 * · เติมเฉพาะวัตถุดิบกับจำนวน — ไม่เติมเลข batch · ถัง · วันที่ · แก้ทุกช่องได้ก่อนบันทึก
 * · 🚨 วัตถุดิบตัวแรก = วัตถุดิบหลัก = ฐานคิดส่าบนฟอร์ม ภส. ⇒ ลำดับต้องคงเดิมเสมอ
 */
import { stockDelta } from "./calc";

export type FermentRow = { batch: string; ferment_date: string; container_qty: number | null; material_ids: string | null; material_amounts: string | null };
/** แถวในฟอร์มลงหมัก (จำนวนเป็นข้อความที่พิมพ์) */
export type MatRow = { material_id: string; amount: string };
export type Recipe = { batch: string; date: string; tanks: number; rows: MatRow[]; /** จำนวนวัตถุดิบที่ไม่มีในทะเบียนแล้ว */ gone: number };

const list = (s: string | null) => String(s ?? "").split(",").map((x) => x.trim());
const round = (n: number) => Math.round(n * 1e6) / 1e6;

/** `rows` = ทุกแถวของ batch เดียว เรียงตามที่บันทึก (1 batch ลงได้หลายครั้ง — วัตถุดิบเดียวกันรวมยอด) · ไม่มีอะไรให้เติม = null */
export function recipeFrom(rows: readonly FermentRow[], known: ReadonlySet<string>): Recipe | null {
  const sum = new Map<string, number>();
  for (const r of rows) {
    const amounts = list(r.material_amounts);
    list(r.material_ids).forEach((id, i) => {
      const n = parseFloat(amounts[i] ?? "");
      if (id && Number.isFinite(n)) sum.set(id, (sum.get(id) ?? 0) + n);
    });
  }
  const all = [...sum].map(([id, n], i) => ({ id, main: i === 0, amount: String(round(n)) }));
  const has = all.filter((x) => known.has(x.id));
  if (has.length === 0) return null;
  // วัตถุดิบหลักถูกลบจากทะเบียน = คงแถวแรกไว้ให้เลือกใหม่ (ตัดทิ้งแล้วตัวที่สองจะกลายเป็นวัตถุดิบหลักเงียบ ๆ)
  const out = all.filter((x) => x.main || known.has(x.id)).map((x) => ({ material_id: known.has(x.id) ? x.id : "", amount: x.amount }));
  return {
    batch: rows[0].batch, date: String(rows[0].ferment_date).slice(0, 10),
    tanks: rows.reduce((n, r) => n + (Number(r.container_qty) || 0), 0), rows: out, gone: all.length - has.length,
  };
}

export const rowsKey = (rows: readonly MatRow[]) => JSON.stringify(rows.map((r) => [r.material_id, r.amount]));
export const isBlank = (rows: readonly MatRow[]) => rows.every((r) => !r.material_id && !r.amount);

/** คงเหลือต่อวัตถุดิบ (รับ + ที่เหลือลบ — นิยามเดียวกับฟอร์ม ภส.๐๗-๐๑/๑) */
export function materialOnHand(rows: readonly { material_id: string; trans_type: string; amount: number | string }[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const r of rows) out[r.material_id] = (out[r.material_id] ?? 0) + stockDelta(r.trans_type, r.amount);
  for (const k of Object.keys(out)) out[k] = round(out[k]);
  return out;
}

/** เตือนรายแถว: ใช้รวมทั้งฟอร์มมากกว่าที่เหลือ — เตือนอย่างเดียว ไม่กันบันทึก · อ่านคงเหลือไม่ได้ = ไม่เดา */
export function shortText(rows: readonly { material_id: string; amount: string }[], i: number, onHand: Record<string, number> | null, unit?: string | null): string | null {
  const id = rows[i]?.material_id;
  if (!id || !onHand || !(parseFloat(rows[i].amount) > 0)) return null;
  const need = rows.reduce((n, r) => n + (r.material_id === id ? parseFloat(r.amount) || 0 : 0), 0);
  const have = onHand[id] ?? 0;
  if (need <= have) return null;
  const u = unit ? ` ${unit}` : "";
  return `คงเหลือ ${have.toLocaleString("th-TH")}${u} ไม่พอ ${round(need - have).toLocaleString("th-TH")}${u} — บันทึกได้ ยอดจะติดลบ`;
}
