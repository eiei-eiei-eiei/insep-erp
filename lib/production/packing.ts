/** บรรจุ/จ่ายขวด · รับ/จ่ายวัตถุดิบบนมือถือ (D251) — ยอดหลังบันทึกใช้ทิศทางสต็อกตัวเดียวกับระบบ (`stockDelta` · P2) */
import { stockDelta } from "./calc";

export const PACK_IN = "รับ";

/** ยอดหลังบันทึก · ติดลบ = เตือน ไม่กันบันทึก · ยังไม่กรอกจำนวน / ไม่รู้ยอดเดิม = `null` (ไม่เดา) */
export function stockAfter(balance: number | null, type: string, amount: string, unit = "ขวด"): { after: number; warn: string | null } | null {
  const n = parseFloat(amount);
  if (balance === null || !(n > 0)) return null;
  const after = Math.round((balance + stockDelta(type, n)) * 1000) / 1000;
  return { after, warn: after < 0 ? `สต็อกมีไม่พอ — ยอดจะติดลบ ${Math.abs(after).toLocaleString("th-TH")} ${unit}`.trim() : null };
}

/** ชื่อสินค้าเต็ม: ชื่อ + ดีกรี + ขนาดขวด (ชื่อเดียวกันหลายขนาดต้องแยกออก) */
export function bottleName(p: { name: string; degree: number | null; bottle_size_l: number | null }): string {
  return [p.name, p.degree ? `${p.degree}°` : "", p.bottle_size_l ? `${p.bottle_size_l} ล.` : ""].filter(Boolean).join(" ");
}
