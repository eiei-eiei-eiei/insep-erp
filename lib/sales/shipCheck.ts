/**
 * ของในใบที่คลังจะส่ง เทียบกับสต็อก (D251) — บอกก่อนกด **ไม่บล็อก** (ระบบจริงให้ติดลบได้ทุกจุด)
 *
 * 🪤 จับคู่แบบเดียวกับ `fn_confirm_fulfillment`: trim(ชื่อเมนู) = trim(ชื่อรายการ) → สินค้าที่ผูก × ตัวคูณ
 *    เมนูที่ไม่ผูกสินค้า / ของนอกระบบ / สินค้าที่ไม่มีแถวสต็อก = ไม่รู้ยอด (null) ห้ามเดาเป็น 0
 */
export type ShipItem = { name: string; qty: number };
export type ShipMenu = { name: string; itemCode: string; multiplier: number };
export type ShipStock = { itemCode: string; itemName: string; unit: string; currentStock: number };

export type ShipLine = {
  name: string;
  qty: number;
  /** ยอดในคลังก่อนส่ง → หลังส่งทั้งใบ (หน่วยของสินค้า) · null = ใบนี้ไม่ตัดสต็อกรายการนี้ / ไม่รู้ยอด */
  stock: { before: number; after: number; unit: string } | null;
  short: boolean;
};

export function shipLines(items: readonly ShipItem[], menu: readonly ShipMenu[], stock: readonly ShipStock[]): ShipLine[] {
  const byName = new Map(menu.map((m) => [m.name.trim(), m]));
  const byCode = new Map(stock.map((s) => [s.itemCode, s]));
  const code = (i: ShipItem) => byName.get(i.name.trim())?.itemCode.trim() ?? "";
  // เมนูต่างชื่อที่ตัดสินค้าตัวเดียวกัน (ขวด + ลัง) — ต้องรวมกันก่อนเทียบ
  const need = new Map<string, number>();
  for (const i of items) if (code(i)) need.set(code(i), (need.get(code(i)) ?? 0) + i.qty * (byName.get(i.name.trim())!.multiplier || 1));
  return items.map((i) => {
    const s = byCode.get(code(i));
    if (!s) return { name: i.name, qty: i.qty, stock: null, short: false };
    const after = s.currentStock - need.get(code(i))!;
    return { name: i.name, qty: i.qty, stock: { before: s.currentStock, after, unit: s.unit }, short: after < 0 };
  });
}

/** คำเตือนก่อนยืนยันส่ง — [] = ไม่มีอะไรต้องเตือน */
export function shipWarnings(lines: readonly ShipLine[], ticked: readonly number[]): string[] {
  const out: string[] = [];
  const left = lines.length - new Set(ticked.filter((i) => i >= 0 && i < lines.length)).size;
  if (left > 0) out.push(`ยังไม่ได้ติ๊กว่าหยิบแล้ว ${left} จาก ${lines.length} รายการ`);
  const short = lines.filter((l) => l.short);
  if (short.length) out.push(`ของในคลังไม่พอ ${short.length} รายการ — ส่งได้ แต่ยอดคลังจะติดลบ`);
  return out;
}

/** ยังเทียบกับสต็อกไม่ได้ ต้องบอก — เงียบ = เข้าใจว่าของพอ (อ่านไม่ได้ ≠ ของพอ) · null = เทียบแล้ว */
export function stockUnknownText(s: { err: boolean; loaded: boolean }): string | null {
  if (s.err) return "อ่านยอดในคลังไม่ได้ — ส่งของได้ตามปกติ แต่ยังบอกไม่ได้ว่าของพอไหม";
  return s.loaded ? null : "กำลังเช็คยอดในคลัง…";
}

/** ใบเสนอราคา: จำนวนเกินของในคลัง — บอก ไม่บล็อก (ยังไม่ส่งของ) · เมนูที่ไม่ผูกสต็อก/ของนอกระบบ = ไม่บอก */
export function stockShortText(menu: readonly { name: string; stockQty: number | null }[], it: { name: string; qty: number }): string | undefined {
  const left = menu.find((m) => m.name === it.name)?.stockQty;
  return left !== null && left !== undefined && it.qty > left ? `ในคลังเหลือ ${left}` : undefined;
}

/** ปรับสต็อกมือ: ยอดหลังบันทึก (กติกาเดียวกับ `fn_manual_stock_move`) */
export function stockAfterMove(current: number, action: "IN" | "OUT" | "ADJUST", qty: number): number {
  const d = action === "IN" ? Math.abs(qty) : action === "OUT" ? -Math.abs(qty) : qty;
  return Math.round((current + d) * 1000) / 1000;
}
