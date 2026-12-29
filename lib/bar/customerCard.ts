/** lib/bar/customerCard — "เคยสั่ง" บนการ์ดลูกค้า: รวมจากบิลที่โหลดมา (จอคอม + มือถือใช้ตัวเดียวกัน · D249) */
export type CardSale = { sale_no: string; business_date: string | null };
export type CardLine = { sale_no: string; menu_id: string | null; menu_name: string; qty: number; voided_at: string | null };
export type OrderedMenu = { key: string; menuId: string | null; name: string; qty: number; last: string | null };

/** สั่งบ่อยสุดก่อน · รายการที่ยกเลิกไม่นับ · เมนูที่ลบไปแล้วรวมตามชื่อ */
export function orderedMenus(lines: readonly CardLine[], sales: readonly CardSale[]): OrderedMenu[] {
  const day = new Map(sales.map((s) => [s.sale_no, s.business_date]));
  const out = new Map<string, OrderedMenu>();
  for (const l of lines) {
    if (l.voided_at) continue;
    const key = l.menu_id ?? `name:${l.menu_name}`;
    const cur = out.get(key) ?? { key, menuId: l.menu_id, name: l.menu_name, qty: 0, last: null };
    cur.qty += Number(l.qty);
    cur.name = l.menu_name;
    const d = day.get(l.sale_no) ?? null;
    if (!cur.last || (d ?? "") > cur.last) cur.last = d ?? cur.last;
    out.set(key, cur);
  }
  return [...out.values()].sort((a, b) => b.qty - a.qty);
}

/** ปักหมุดขึ้นก่อน แล้วค่อยเรียงตามที่สั่งบ่อย (มือถือ — แก้วที่ปักไว้ต้องไม่ต้องเลื่อนหา) */
export function pinnedFirst(list: readonly OrderedMenu[], favs: ReadonlySet<string>): OrderedMenu[] {
  const pin = (o: OrderedMenu) => (o.menuId && favs.has(o.menuId) ? 0 : 1);
  return list.map((o, i) => ({ o, i })).sort((a, b) => pin(a.o) - pin(b.o) || a.i - b.i).map((x) => x.o);
}
