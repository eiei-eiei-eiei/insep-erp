import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { mapDbError } from "@/lib/shared/dbError";
import { fetchAllRows, type PageResult } from "@/lib/shared/paginate";
import { BAR_SETTING_KINDS, readSettings, settingValue } from "@/lib/shared/entitySettings";
import type { BarGarnish, BarItem, BarMenu, BarRecipeLine, HouseSlot, RecipeRefs, SaleWindow } from "@/lib/bar/types";
import type { PrepDef } from "@/lib/bar/prep";
import { connectorDefault, entityDbFor, type Ctx, type EntityDb } from "./entityDb";
import type { BillLine } from "./bar";

/**
 * ตัวอ่านข้อมูลบาร์ของ connector (D236) — client ของผู้ใช้เอง (RLS เต็ม) · อ่านไม่ได้ = throw ไม่ใช่ลิสต์ว่าง (D89)
 * 🚨 ผู้เรียกต้องไม่ส่งต้นทุนออกไปถ้า access.barCost = false (แถวที่อ่านมีต้นทุนเสมอ — ใช้เตือนหน่วยผิดภายใน)
 */
type Row = Record<string, unknown>;
type Pageable = { range: (a: number, b: number) => PromiseLike<{ data: unknown; error: { message: string; code?: string } | null }> };
const all = (label: string, q: () => Pageable) =>
  fetchAllRows<Row>(async (a, b): Promise<PageResult<Row>> => {
    const r = await q().range(a, b);
    if (r.error) throw new Error(`อ่าน${label}ไม่สำเร็จ: ${mapDbError(r.error)}`);
    return { data: (r.data ?? []) as Row[] };
  }, { label });

/**
 * กิจการที่เครื่องมือบาร์จะทำ — ผู้ใช้ระบุ = ตามนั้น · เจ้าของตั้งกิจการเริ่มต้นของบาร์ไว้ (D240) = ตามนั้น · ไม่ได้ตั้ง = กิจการที่มีบาร์
 * (แถบบนอาจค้างที่กิจการขาย/บัญชี แต่บาร์มีกิจการเดียว ⇒ ไม่ต้องให้สลับก่อน) · มีบาร์หลายกิจการและแถบบนไม่ได้อยู่ที่บาร์ = ถาม
 */
export async function barEntityFor(ctx: Ctx, asked?: string | null): Promise<EntityDb | string> {
  if ((asked ?? "").trim() || connectorDefault(ctx.me, "bar")) return entityDbFor(ctx, asked, "bar");
  const r = await ctx.db.rpc("fn_bar_data_entities");
  if (r.error) return "อ่านกิจการที่มีบาร์ไม่สำเร็จ: " + mapDbError(r.error);
  const ids = (r.data ?? []) as string[];
  const cur = await entityDbFor(ctx);
  if (typeof cur === "string") return cur;
  if (!ids.length || ids.includes(cur.entity.id)) return cur;
  if (ids.length === 1) return entityDbFor(ctx, ids[0]);
  const names = ids.map((id) => `${id} (${ctx.me.entities.find((e) => e.entity_id === id)?.name ?? id})`).join(", ");
  return `มีบาร์หลายกิจการ: ${names} — ถามผู้ใช้ว่ากิจการไหน แล้วส่ง entity_id`;
}

export type BarCore = { items: BarItem[]; preps: PrepDef[]; homemade: Set<string> };

export async function loadBarItems(db: SupabaseClient, ent: string): Promise<BarCore> {
  const [items, preps, inputs] = await Promise.all([
    all("วัตถุดิบบาร์", () => db.from("bar_item").select("item_id, name, unit, qty, cost_per_unit, pack_size, pack_label, low_qty, active").eq("entity_id", ent).order("name").order("item_id")),
    all("ของทำเอง", () => db.from("bar_prep").select("item_id, std_yield, note").eq("entity_id", ent).order("item_id")),
    all("สูตรของทำเอง", () => db.from("bar_prep_input").select("item_id, input_item_id, line_no, qty").eq("entity_id", ent).order("item_id").order("input_item_id")),
  ]);
  return {
    items: items.map((i) => ({
      itemId: String(i.item_id), name: String(i.name), unit: String(i.unit), qty: Number(i.qty), costPerUnit: Number(i.cost_per_unit),
      packSize: i.pack_size === null ? null : Number(i.pack_size), packLabel: (i.pack_label as string) ?? null,
      lowQty: i.low_qty === null ? null : Number(i.low_qty), active: i.active !== false,
    })),
    preps: preps.map((p) => ({
      itemId: String(p.item_id), stdYield: Number(p.std_yield), note: (p.note as string) ?? null,
      inputs: inputs.filter((x) => x.item_id === p.item_id).map((x) => ({ itemId: String(x.input_item_id), qty: Number(x.qty), lineNo: Number(x.line_no) })),
    })),
    homemade: new Set(preps.map((p) => String(p.item_id))),
  };
}

export type BarMenus = { menus: BarMenu[]; categories: Map<string, string>; refs: RecipeRefs };

export async function loadBarMenus(db: SupabaseClient, ent: string): Promise<BarMenus> {
  const [menus, cats, rec, recSlot, recGar, slots, gars] = await Promise.all([
    all("เมนูบาร์", () => db.from("bar_menu").select("menu_id, name, price, fixed_cost, category_id, method, glass, note, active").eq("entity_id", ent).order("name").order("menu_id")),
    all("หมวดเมนู", () => db.from("bar_category").select("category_id, name").eq("entity_id", ent).order("category_id")),
    all("สูตรเมนู", () => db.from("bar_recipe").select("menu_id, item_id, qty").eq("entity_id", ent).order("menu_id").order("item_id")),
    all("สูตรเมนู (เหล้าประจำบ้าน)", () => db.from("bar_recipe_slot").select("menu_id, slot_id, qty").eq("entity_id", ent).order("menu_id").order("slot_id")),
    all("สูตรเมนู (ชุดตกแต่ง)", () => db.from("bar_recipe_garnish").select("menu_id, garnish_id, qty").eq("entity_id", ent).order("menu_id").order("garnish_id")),
    all("เหล้าประจำบ้าน", () => db.from("bar_house_slot").select("slot_id, name, item_id, sort").eq("entity_id", ent).order("slot_id")),
    all("ชุดตกแต่ง", () => db.from("bar_garnish").select("garnish_id, name, item_id, qty, qty_text, sort").eq("entity_id", ent).order("garnish_id")),
  ]);
  const by = new Map<string, BarRecipeLine[]>();
  const push = (id: unknown, l: BarRecipeLine) => { const k = String(id); by.set(k, [...(by.get(k) ?? []), l]); };
  for (const x of recSlot) push(x.menu_id, { slotId: String(x.slot_id), qty: Number(x.qty) });
  for (const x of rec) push(x.menu_id, { itemId: String(x.item_id), qty: Number(x.qty) });
  for (const x of recGar) push(x.menu_id, { garnishId: String(x.garnish_id), qty: Number(x.qty) });
  return {
    menus: menus.map((m) => ({
      menuId: String(m.menu_id), name: String(m.name), price: Number(m.price), fixedCost: m.fixed_cost === null ? null : Number(m.fixed_cost),
      categoryId: String(m.category_id), recipe: by.get(String(m.menu_id)) ?? [], method: (m.method as string) ?? null, glass: (m.glass as string) ?? null,
      note: (m.note as string) ?? null, active: m.active !== false,
    })),
    categories: new Map(cats.map((c) => [String(c.category_id), String(c.name)])),
    refs: {
      slots: slots.map((s): HouseSlot => ({ slotId: String(s.slot_id), name: String(s.name), itemId: String(s.item_id), sort: Number(s.sort) })),
      garnishes: gars.map((g): BarGarnish => ({
        garnishId: String(g.garnish_id), name: String(g.name), itemId: (g.item_id as string) ?? null, qty: g.qty === null ? null : Number(g.qty),
        qtyText: (g.qty_text as string) ?? null, sort: Number(g.sort),
      })),
    },
  };
}

export async function loadBarSettings(db: SupabaseClient, ent: string): Promise<{ window: SaleWindow; roundCash: boolean }> {
  const s = await readSettings(db, BAR_SETTING_KINDS, ent);
  return {
    window: { start: settingValue(s, "bar_day_start") || "00:00", end: settingValue(s, "bar_day_end") || "00:00" },
    roundCash: settingValue(s, "bar_round_cash") === "1",
  };
}

export type OpenBill = { saleNo: string; tabName: string; openedAt: string; status: string; lines: BillLine[] };

export async function loadBills(db: SupabaseClient, ent: string, saleNo?: string): Promise<OpenBill[]> {
  const base = () => db.from("bar_sale").select("sale_no, tab_name, opened_at, status").eq("entity_id", ent);
  const sales = await all("บิล", () => (saleNo ? base().eq("sale_no", saleNo) : base().eq("status", "เปิดอยู่")).order("opened_at").order("sale_no"));
  if (!sales.length) return [];
  const nos = sales.map((s) => String(s.sale_no));
  const lines = await all("รายการในบิล", () =>
    db.from("bar_sale_item").select("sale_no, line_no, menu_id, menu_name, qty, price, line_discount, line_discount_pct, is_comp, voided_at")
      .eq("entity_id", ent).in("sale_no", nos).order("sale_no").order("line_no"));
  return sales.map((s) => ({
    saleNo: String(s.sale_no), tabName: String(s.tab_name ?? ""), openedAt: String(s.opened_at), status: String(s.status),
    lines: lines.filter((l) => l.sale_no === s.sale_no).map((l) => ({
      lineNo: Number(l.line_no), menuId: (l.menu_id as string) ?? null, menuName: String(l.menu_name), qty: Number(l.qty), price: Number(l.price),
      lineDiscount: Number(l.line_discount), lineDiscountPct: l.line_discount_pct === null ? null : Number(l.line_discount_pct),
      isComp: Boolean(l.is_comp), voided: l.voided_at !== null,
    })),
  }));
}

export type ClosedBill = { saleNo: string; date: string; total: number };
export type SoldLine = { saleNo: string; menuId: string | null; menuName: string; qty: number; amount: number; isComp: boolean };

/** บิลที่ปิดแล้วในช่วงวันขาย (ไม่รวมที่ยกเลิก) + รายการที่ไม่ถูกยกเลิก */
export async function loadSales(db: SupabaseClient, ent: string, from: string, to: string): Promise<{ bills: ClosedBill[]; lines: SoldLine[] }> {
  const bills = (await all("บิลที่ปิดแล้ว", () =>
    db.from("bar_sale").select("sale_no, business_date, grand_total").eq("entity_id", ent).eq("status", "ปกติ")
      .gte("business_date", from).lte("business_date", to).order("business_date").order("sale_no")))
    .map((b) => ({ saleNo: String(b.sale_no), date: String(b.business_date), total: Number(b.grand_total) }));
  const lines: SoldLine[] = [];
  for (let i = 0; i < bills.length; i += 150) {
    const nos = bills.slice(i, i + 150).map((b) => b.saleNo); // แบ่งก้อน — รายชื่อยาวเกินทำให้ URL ล้น
    const got = await all("รายการขาย", () =>
      db.from("bar_sale_item").select("sale_no, line_no, menu_id, menu_name, qty, amount, is_comp").eq("entity_id", ent).in("sale_no", nos)
        .is("voided_at", null).order("sale_no").order("line_no"));
    lines.push(...got.map((l) => ({ saleNo: String(l.sale_no), menuId: (l.menu_id as string) ?? null, menuName: String(l.menu_name), qty: Number(l.qty), amount: Number(l.amount), isComp: Boolean(l.is_comp) })));
  }
  return { bills, lines };
}

export async function loadMoves(db: SupabaseClient, ent: string, sinceISO: string) {
  return (await all("ประวัติสต็อก", () =>
    db.from("bar_move").select("id, item_id, delta, reason, note").eq("entity_id", ent).gte("moved_at", `${sinceISO}T00:00:00+07:00`).order("id")))
    .map((m) => ({ itemId: String(m.item_id), delta: Number(m.delta), reason: String(m.reason), note: (m.note as string) ?? null }));
}

export type BatchRow = { batchId: string; itemId: string; status: string; startDate: string; finishDate: string | null; yieldQty: number | null; note: string | null; lines: { itemId: string; label: string; unit: string; qty: number }[] };

/** ล็อตของทำเองที่ทำ/เสร็จในวันนั้น + ที่ยังแช่อยู่ทั้งหมด (ไม่รวมที่ยกเลิก) */
export async function loadBatches(db: SupabaseClient, ent: string, date: string): Promise<BatchRow[]> {
  const cols = "batch_id, item_id, status, start_date, finish_date, yield_qty, note";
  const rows = await all("ล็อตของทำเอง", () =>
    db.from("bar_prep_batch").select(cols).eq("entity_id", ent).neq("status", "ยกเลิก")
      .or(`start_date.eq.${date},finish_date.eq.${date},status.eq.กำลังแช่`).order("batch_id"));
  if (!rows.length) return [];
  const lines = await all("วัตถุดิบของล็อต", () =>
    db.from("bar_prep_batch_line").select("batch_id, line_no, input_item_id, label, unit, qty").eq("entity_id", ent)
      .in("batch_id", rows.map((r) => String(r.batch_id))).order("batch_id").order("line_no"));
  return rows.map((r) => ({
    batchId: String(r.batch_id), itemId: String(r.item_id), status: String(r.status), startDate: String(r.start_date), finishDate: (r.finish_date as string) ?? null,
    yieldQty: r.yield_qty === null ? null : Number(r.yield_qty), note: (r.note as string) ?? null,
    lines: lines.filter((l) => l.batch_id === r.batch_id).map((l) => ({ itemId: String(l.input_item_id), label: String(l.label), unit: String(l.unit ?? ""), qty: Number(l.qty) })),
  }));
}
