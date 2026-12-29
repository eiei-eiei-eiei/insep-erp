"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { mapDbError, thrownText } from "@/lib/shared/dbError";
import { DATE_FORMAT_KIND, DEFAULT_SCREEN_FORMAT, localizeSqlDates, toDateFormat } from "@/lib/shared/dateFormat";
import { barTotals } from "@/lib/bar/totals";
import { businessDate, businessDayStart } from "@/lib/bar/businessDate";
import { tonightPicks } from "@/lib/bar/countPlan";
import type { CountRpcRow } from "@/lib/bar/countDraft";
import { dayTotals, type DaySale } from "@/lib/bar/historyDays";
import { cleanPlace } from "@/lib/bar/places";
import { allowedCloseDates } from "@/lib/bar/billDay";
import { lineAmount } from "@/lib/bar/totals";
import { resolveLine } from "@/lib/bar/discount";
import { nextCategorySort, sortUpdates, categoryEditsError, categoryNameUpdates } from "@/lib/bar/categoryOrder";
import { menuOrderError, menuOrderUpdates, menuQtyMap, orderColumn, type OrderView } from "@/lib/bar/menuOrder";
import { fetchAllRows, fetchUpTo } from "@/lib/shared/paginate";
import { isoRangeError } from "@/lib/shared/periodRange";
import { LIST_STEP } from "@/lib/shared/loadMore";
import {
  unitLockReason, recipeUseCount, slotNamesByItem,
  type ReceiveRow, type NewItemRow, type ItemEditRow,
} from "@/lib/bar/stockBatch";
import type { BarGarnish, BarMenu, BarRecipeLine, CartLine, HouseSlot, SaleWindow } from "@/lib/bar/types";
import { recipeRpcLines } from "@/lib/bar/recipe";
import { buyerError, buyerFromForm, buyerMissingText, issueBlockReason, sellerMissingFields, type TaxBuyerForm } from "@/lib/bar/taxInvoice";
import { BAR_CN_COLS, bangkokDate, barCnCtx, barCnInputError, barCnTotals, type BarCnInput, type BarPriorCn } from "@/lib/bar/creditNote";
import { cnReasonText, type CnReason } from "@/lib/shared/creditNote";
import type { SlotDraft } from "@/lib/bar/houseSlot";
import { garnishPayload, type GarnishDraft } from "@/lib/bar/quickPick";
import type { ReceiveRecord } from "@/lib/bar/receiveHistory";
import { can } from "@/lib/shared/roles";
import { currentRole } from "@/lib/shared/guard";
import { getBarBootstrap, type BarBoot } from "./data";
import { guardScreenEntity } from "@/lib/shared/screenEntity";
import { cleanupLogoFiles } from "@/lib/shared/logoStorage";
import { sanitizeEntityId } from "@/lib/shared/entityWorkspace";
import { readSettings, saveEntitySetting, saveEntitySettingList, settingValue, type BarSettingKind } from "@/lib/shared/entitySettings";

/**
 * Server actions ของโมดูลบาร์ (D96)
 *
 * ── การแบ่งหน้าที่ระหว่าง TS กับ SQL (ตัดสินไว้ที่ migration 0065/0066) ──────
 * · `amount` ต่อบรรทัด  → **TS คิด** (`lineAmount` · golden B4) แล้วส่งให้ SQL
 *   🚨 แต่ SQL **บังคับกติกาซ้ำ** (ของแถม → 0 · ติดลบ → 0) เพราะนั่นเป็นกติกาธุรกิจ
 *      ไม่ใช่นโยบายหน้าจอ (0066)
 * · `cost` ต่อบรรทัด    → **SQL คิด** เพราะต้องอ่านราคาต้นทุนในจังหวะเดียวกับที่ตัดสต็อก
 * · `business_date`     → **TS คิด** (`businessDate` · golden B6) แล้วส่งให้ SQL
 *   🚨 ห้ามให้ SQL คิดเอง — สูตรจะมี 2 ที่แล้วเพี้ยนกันวันใดวันหนึ่ง (บทเรียน D79)
 *
 * 🚨 ทุก action ต้องส่งพารามิเตอร์ให้ครบทุกตัวที่ RPC ต้องการ — ละตัวที่ไม่มี default
 *    แล้ว PostgREST จะตอบ `PGRST202` ซึ่งอ่านแล้วเหมือน "ยังไม่ได้ลง migration"
 */

type Res = { ok: boolean; error?: string; data?: unknown };

/**
 * D198 — ข้อความ error ของ RPC บาร์มีวันที่จาก SQL (`to_char(…, 'DD/MM/YYYY')` ค.ศ. เช่น "ยอดวันที่ 26/11/2026 ลงบัญชีไปแล้ว")
 * → แปลงเป็นรูปแบบหน้าจอของ tenant (D161) ที่นี่ แทนการแก้ SQL ~6 ฟังก์ชัน (ไม่ต้องมี migration)
 * ★ อ่านรูปแบบเฉพาะตอนล้มและข้อความมีวันที่ (ทางสำเร็จไม่เสียรอบอ่าน)
 * ★ อ่านไม่ได้ = คืนข้อความเดิม — ข้อความ error ต้องถึงผู้ใช้เสมอ (วันที่รูปแบบเดิมดีกว่าไม่บอกเหตุ)
 */
async function withScreenDates(supabase: Awaited<ReturnType<typeof createClient>>, text: string): Promise<string> {
  if (!/\d{2}\/\d{2}\/\d{4}/.test(text)) return text;
  const { data, error } = await supabase
    .from("app_settings").select("value").eq("kind", DATE_FORMAT_KIND).is("entity_id", null).maybeSingle();
  if (error) return text;
  return localizeSqlDates(text, toDateFormat(data?.value, DEFAULT_SCREEN_FORMAT));
}

const okOf = (data: unknown): Res => ({ ok: true, data });

async function rpc(fn: string, args: Record<string, unknown>): Promise<Res> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc(fn, args);
  if (error) return { ok: false, error: await withScreenDates(supabase, mapDbError(error)) };
  revalidatePath("/bar");
  return okOf(data);
}

/**
 * กิจการของจอ (ทาง Y เฟส 4 · D191) — ทุก action รับ `entityId` ที่จอแสดงอยู่ (มาจาก page.tsx → boot.entityId)
 * 🚨 ห้ามให้ server คิดกิจการเอง (เดิมอ่านค่าตั้ง bar_entity — ยุบแล้ว Q9):
 *    แท็บที่ค้างจอกิจการ A ขณะอีกแท็บสลับเป็น B → ส่ง A มา → DB (bar_guard → entity_guard / RLS) บล็อกพร้อมบอกให้รีเฟรช
 *    ไม่บันทึกลง B เงียบ ๆ (Q8 · D187)
 */
function screenEntity(entityId: string | null | undefined): string | null {
  return sanitizeEntityId(entityId);
}

const NO_ENTITY = "ไม่รู้ว่าหน้านี้เป็นของกิจการไหน — รีเฟรชหน้านี้ก่อนบันทึก";

/**
 * ด่านก่อนเขียนตรงเข้าตาราง (ไม่ผ่าน RPC) — กิจการของจอยังเป็นกิจการที่เลือกอยู่ + มีสิทธิ์ `cap`
 * 🚨 RLS ปัดแถวของกิจการอื่นทิ้งเงียบ ๆ ⇒ update/delete ได้ 0 แถว ไม่มี error → จอขึ้น "บันทึกแล้ว" ทั้งที่ไม่ได้บันทึก
 */
async function writer(entityId: string | null | undefined, cap: "bar.write" | "bar.config") {
  const supabase = await createClient();
  const entity = screenEntity(entityId);
  const err = entity ? await guardScreenEntity(supabase, entity, cap) : NO_ENTITY;
  return { supabase, entity: entity ?? "", err };
}

/**
 * D233 — ด่านก่อน "อ่านเพื่อเตรียมเขียน" (อ่านบรรทัด/ใบ/บิล มาคิดยอดก่อนยิง RPC)
 * 🚨 จอค้างกิจการ A ขณะอีกแท็บ/อีกพอร์ตสลับเป็น B: RLS ปัดแถวของ A ทิ้งเงียบ ๆ ⇒ อ่านได้ 0 แถว
 *    ⇒ เดิมจอขึ้น "ไม่พบใบกำกับภาษีเลขที่ …" / "ไม่พบรายการนี้ในบิล" ชี้ผิดทาง (ของมีอยู่ แค่กิจการเปลี่ยน)
 *    ⇒ ถาม entity_guard ก่อนอ่าน ได้ประโยคเดียวกับด่านเขียน ("หน้านี้เป็นของกิจการ A แต่ตอนนี้คุณเลือกกิจการ B อยู่
 *       (อาจสลับในอีกแท็บ) — รีเฟรชหน้านี้ก่อนบันทึก" · ฝาแฝด ENTITY_MISMATCH_HINT) — ประโยคตัดสินที่ entity_guard ที่เดียว
 * ★ cap = bar.read (แค่เทียบกิจการ) — สิทธิ์ของงานจริงยังตรวจใน RPC (bar_guard) เหมือนเดิม
 */
async function reader(entityId: string | null | undefined) {
  const supabase = await createClient();
  const entity = screenEntity(entityId);
  const err = entity ? await guardScreenEntity(supabase, entity, "bar.read") : NO_ENTITY;
  return { supabase, entity: entity ?? "", err };
}

/** อ่านครบทุกแถว (PostgREST ตัดที่ 1,000 เงียบ ๆ · D212) — query ต้องมี .order ที่ไม่ซ้ำ · อ่านพลาด = throw ข้อความไทย */
type Rows = PromiseLike<{ data: unknown; error: { code?: string; message: string } | null }>;
function every(label: string, q: (from: number, to: number) => Rows): Promise<Record<string, unknown>[]> {
  return fetchAllRows(async (from, to) => {
    const { data, error } = await q(from, to);
    return { data: data as Record<string, unknown>[] | null, error: error ? { message: mapDbError(error) } : null };
  }, { label });
}

export async function openSaleAction(entityId: string, input: {
  tabName?: string | null;
  channel?: string | null;
  customerId?: string | null;
}): Promise<Res> {
  const entity = screenEntity(entityId);
  if (!entity) return { ok: false, error: NO_ENTITY };
  return rpc("fn_bar_open_sale", {
    p_entity: entity,
    p_tab_name: input.tabName?.trim() || null,
    p_channel: input.channel?.trim() || "บาร์",
    p_customer: input.customerId || null,
  });
}

export async function addLinesAction(entityId: string, input: { saleNo: string; lines: CartLine[] }): Promise<Res> {
  const entity = screenEntity(entityId);
  if (!entity) return { ok: false, error: NO_ENTITY };
  if (!input.lines.length) return { ok: false, error: "ยังไม่ได้เลือกเมนู" };
  return rpc("fn_bar_add_lines", {
    p_entity: entity,
    p_sale_no: input.saleNo,
    p_items: input.lines.map((l) => ({
      menu_id: l.menuId,
      menu_name: l.menuName,
      qty: l.qty,
      price: l.price,
      line_discount: l.lineDiscount ?? 0,
      // 🚨 % เป็นคำอธิบาย — ตัวเงินคือ `line_discount` ข้างบนที่ `lib/bar/discount.ts` คิดมาแล้ว
      line_discount_pct: l.lineDiscountPct ?? null,
      is_comp: Boolean(l.isComp),
      amount: lineAmount(l),
    })),
  });
}

export async function voidLineAction(entityId: string, input: {
  saleNo: string;
  lineNo: number;
  reason?: string;
}): Promise<Res> {
  const entity = screenEntity(entityId);
  if (!entity) return { ok: false, error: NO_ENTITY };
  return rpc("fn_bar_void_line", {
    p_entity: entity,
    p_sale_no: input.saleNo,
    p_line_no: input.lineNo,
    p_reason: input.reason?.trim() || "แก้บิล",
  });
}

/**
 * แก้ส่วนลด/แถม ของรายการที่ส่งเข้าบิลแล้ว (D112 · 0082) — เฉพาะบิลที่ยังเปิด
 * ★ ยอดรายการคิดที่นี่ด้วย `resolveLine` + `lineAmount` ตัวเดียวกับตอนส่งเข้าบิล
 *   จาก qty/ราคา **ที่อยู่ใน DB** (ไม่เชื่อตัวเลขจากหน้าจอ) · SQL แค่ตรวจว่าไม่ขัดกติกา
 */
export async function editLineAction(entityId: string, input: {
  saleNo: string;
  lineNo: number;
  lineDiscount: number;
  lineDiscountPct: number | null;
  isComp: boolean;
}): Promise<Res> {
  const { supabase, entity, err } = await reader(entityId);
  if (err) return { ok: false, error: err };
  const cur = await supabase
    .from("bar_sale_item")
    .select("menu_id, menu_name, qty, price")
    .eq("entity_id", entity)
    .eq("sale_no", input.saleNo)
    .eq("line_no", input.lineNo)
    .maybeSingle();
  if (cur.error) return { ok: false, error: mapDbError(cur.error) };
  if (!cur.data) return { ok: false, error: "ไม่พบรายการนี้ในบิล — รีเฟรชหน้าแล้วลองใหม่" };
  const line = resolveLine({
    menuId: (cur.data.menu_id as string) ?? null,
    menuName: cur.data.menu_name as string,
    qty: Number(cur.data.qty),
    price: Number(cur.data.price),
    lineDiscount: input.isComp ? 0 : input.lineDiscount,
    lineDiscountPct: input.isComp ? null : input.lineDiscountPct,
    isComp: input.isComp,
  });
  return rpc("fn_bar_edit_line", {
    p_entity: entity,
    p_sale_no: input.saleNo,
    p_line_no: input.lineNo,
    p_line_discount: line.lineDiscount ?? 0,
    p_line_discount_pct: line.lineDiscountPct ?? null,
    p_is_comp: input.isComp,
    p_amount: lineAmount(line),
  });
}

/** เปลี่ยนลูกค้า/ชื่อบิล ของบิลที่ยังเปิดอยู่ (D112 · 0082) — บิลที่ปิดแล้ว SQL ปฏิเสธ */
export async function setSaleCustomerAction(entityId: string, input: {
  saleNo: string;
  customerId: string | null;
  tabName: string;
}): Promise<Res> {
  const entity = screenEntity(entityId);
  if (!entity) return { ok: false, error: NO_ENTITY };
  return rpc("fn_bar_set_sale_customer", {
    p_entity: entity,
    p_sale_no: input.saleNo,
    p_customer_id: input.customerId,
    p_tab_name: input.tabName,
  });
}

/**
 * ปิดบิล
 * ★ `business_date` คิดฝั่งนี้ด้วย `lib/bar/businessDate.ts` แล้วส่งไป — SQL ไม่คิดเอง
 */
export async function closeSaleAction(entityId: string, input: {
  saleNo: string;
  method: string;
  discount?: number;
  /** % ที่ผู้ใช้กรอก — แค่เก็บไว้พิมพ์บนสลิป ไม่ได้เอาไปคิดเงินซ้ำ */
  discountPct?: number | null;
  rounding?: number;
  window?: SaleWindow | null;
  /**
   * D163 — วันขายที่ผู้ใช้เลือกเอง (บิลเปิดตั้งแต่วันขายก่อน · `crossDayChoice`)
   * 🚨 รับได้แค่ "วันนี้" หรือ "วันที่เปิดบิล" — ส่งวันอื่นมา = ปฏิเสธ ไม่ใช่ลงตามที่ส่ง
   */
  businessDate?: string | null;
}): Promise<Res> {
  const entity = screenEntity(entityId);
  if (!entity) return { ok: false, error: NO_ENTITY };
  if (!input.method?.trim()) return { ok: false, error: "เลือกวิธีรับเงินก่อน" };
  let bdate = businessDate(new Date(), input.window ?? null);
  if (input.businessDate && input.businessDate !== bdate) {
    const { supabase, err } = await reader(entity);
    if (err) return { ok: false, error: err };
    const s = await supabase
      .from("bar_sale")
      .select("opened_at")
      .eq("entity_id", entity)
      .eq("sale_no", input.saleNo)
      .maybeSingle();
    if (s.error) return { ok: false, error: mapDbError(s.error) };
    const ok = allowedCloseDates((s.data?.opened_at as string | undefined) ?? null, new Date(), input.window ?? null);
    if (!ok.includes(input.businessDate)) {
      return { ok: false, error: "วันขายที่เลือกไม่ตรงกับวันที่เปิดบิลหรือวันนี้ — ปิดหน้าเก็บเงินแล้วเปิดใหม่" };
    }
    bdate = input.businessDate;
  }
  return rpc("fn_bar_close_sale", {
    p_entity: entity,
    p_sale_no: input.saleNo,
    p_method: input.method,
    p_discount: Math.max(0, input.discount ?? 0),
    p_discount_pct: input.discountPct ?? null,
    p_rounding: input.rounding ?? 0,
    p_business_date: bdate,
  });
}

/**
 * D163 — แก้วันขาย/วิธีรับเงินของบิลที่ปิดแล้ว (หัวหน้าบาร์ขึ้นไป · `bar.config`)
 * ★ ด่านจริงอยู่ใน `fn_bar_edit_sale` (0109) · หน้าจอเช็คซ้ำด้วย `editSaleProblem`
 */
export async function editSaleAction(entityId: string, input: {
  saleNo: string;
  businessDate: string;
  method: string;
}): Promise<Res> {
  const entity = screenEntity(entityId);
  if (!entity) return { ok: false, error: NO_ENTITY };
  return rpc("fn_bar_edit_sale", {
    p_entity: entity,
    p_sale_no: input.saleNo,
    p_business_date: input.businessDate,
    p_method: input.method,
  });
}

/** ขายเร็วที่บูธ — เปิด+เพิ่ม+ปิด ในทรานแซกชันเดียว */
export async function quickSaleAction(entityId: string, input: {
  lines: CartLine[];
  method: string;
  channel?: string | null;
  customerId?: string | null;
  discount?: number;
  discountPct?: number | null;
  roundCash?: boolean;
  window?: SaleWindow | null;
}): Promise<Res> {
  const entity = screenEntity(entityId);
  if (!entity) return { ok: false, error: NO_ENTITY };
  if (!input.lines.length) return { ok: false, error: "ยังไม่ได้เลือกเมนู" };
  if (!input.method?.trim()) return { ok: false, error: "เลือกวิธีรับเงินก่อน" };
  const t = barTotals(input.lines, { discount: input.discount, roundCash: input.roundCash });
  return rpc("fn_bar_quick_sale", {
    p_entity: entity,
    p_items: input.lines.map((l) => ({
      menu_id: l.menuId,
      menu_name: l.menuName,
      qty: l.qty,
      price: l.price,
      line_discount: l.lineDiscount ?? 0,
      line_discount_pct: l.lineDiscountPct ?? null,
      is_comp: Boolean(l.isComp),
      amount: lineAmount(l),
    })),
    p_method: input.method,
    p_channel: input.channel?.trim() || "บาร์",
    p_customer: input.customerId || null,
    p_discount: Math.max(0, input.discount ?? 0),
    p_discount_pct: input.discountPct ?? null,
    p_rounding: t.rounding,
    p_business_date: businessDate(new Date(), input.window ?? null),
  });
}

/** สร้าง/แก้เมนูพร้อมสูตรในทรานแซกชันเดียว — สูตรพัง = เมนูต้องไม่เกิด */
export async function saveMenuAction(entityId: string, input: {
  menuId?: string | null;
  name: string;
  price: number;
  categoryId?: string | null;
  fixedCost?: number | null;
  method?: string | null;
  glass?: string | null;
  note?: string | null;
  createdFor?: string | null;
  /** บรรทัดอ้างขวดตรง (itemId) · ช่องเหล้าประจำบ้าน (slotId · D127) · ชุดตกแต่ง (garnishId · D131) */
  recipe: BarRecipeLine[];
}): Promise<Res> {
  const entity = screenEntity(entityId);
  if (!entity) return { ok: false, error: NO_ENTITY };
  if (!input.name.trim()) return { ok: false, error: "ตั้งชื่อเมนูก่อน" };
  return rpc("fn_bar_save_menu", {
    p_entity: entity,
    p_menu: {
      menu_id: input.menuId || null,
      name: input.name.trim(),
      price: input.price,
      category_id: input.categoryId || null,
      fixed_cost: input.fixedCost ?? null,
      method: input.method?.trim() || null,
      glass: input.glass?.trim() || null,
      note: input.note?.trim() || null,
      created_for: input.createdFor || null,
    },
    p_recipe: recipeRpcLines(input.recipe),
  });
}

/**
 * D138 — รหัสเมนูที่เคยขาย/เคยใช้ทำคอนเทนต์ (ใช้บอกล่วงหน้าว่าเมนูไหนลบได้)
 * ★ คืนรหัสไม่ซ้ำจาก SQL (กันลิมิต 1000 แถวของ PostgREST · D82) · ตัวตัดสินจริงอยู่ใน fn_bar_delete_menu
 */
export async function getMenuUsageAction(entityId: string): Promise<Res> {
  const entity = screenEntity(entityId);
  if (!entity) return { ok: false, error: NO_ENTITY };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("bar_menu_used_ids", { p_entity: entity });
  if (error) return { ok: false, error: mapDbError(error) };
  return okOf((data ?? []) as string[]);
}

/**
 * D138 — ปิดใช้/เปิดใช้เมนู (ซ่อนจากหน้าขาย · ข้อมูลไม่หาย)
 * ★ สิทธิ์ `bar.write` เหมือนแก้เมนู (RLS update ของ 0096) · ไม่ต้องผ่านด่าน "เคยขาย" เพราะไม่มีอะไรหาย
 * 🚨 อ่านแถวที่แก้กลับมาเช็ค — RLS ตอบ 0 แถวเงียบ ๆ ไม่ใช่ error (D85)
 */
export async function setMenuActiveAction(entityId: string, menuId: string, active: boolean): Promise<Res> {
  // ★ D191: เขียนตรงเข้าตาราง ⇒ ด่านกิจการของจอก่อน (RLS ปัดแถวกิจการอื่นเป็น 0 แถวเงียบ ๆ)
  const { supabase, entity, err } = await writer(entityId, "bar.write");
  if (err) return { ok: false, error: err };
  const { data, error } = await supabase
    .from("bar_menu")
    .update({ active })
    .eq("entity_id", entity)
    .eq("menu_id", menuId)
    .select("menu_id");
  if (error) return { ok: false, error: mapDbError(error) };
  if (!data || data.length === 0) return { ok: false, error: "ไม่พบเมนูนี้ หรือไม่มีสิทธิ์แก้เมนู" };
  revalidatePath("/bar");
  return { ok: true };
}

/** D138 — ลบเมนูทิ้ง (เฉพาะที่ไม่เคยขาย · `bar.config`) — ด่านทั้งหมดอยู่ใน fn_bar_delete_menu (0096) */
export async function deleteMenuAction(entityId: string, menuId: string): Promise<Res> {
  const entity = screenEntity(entityId);
  if (!entity) return { ok: false, error: NO_ENTITY };
  return rpc("fn_bar_delete_menu", { p_entity: entity, p_menu_id: menuId });
}

/**
 * รับของเข้าบาร์หลายรายการในครั้งเดียว (D103) — ★ ราคาเป็นของล็อตจริง หน้าจอเติมค่าล่าสุดมาให้
 * 🚨 ทั้งชุดเป็น transaction เดียว — แถวไหนล้ม ไม่มีแถวไหนเข้าเลย
 *    `row` = เลขแถวบนจอ ให้ข้อความ error ชี้ถูกแถว (แถวว่างถูกข้ามไปก่อนแล้ว)
 * ★ D248 — `key` = รหัสของฟอร์มใบนี้: เน็ตหลุดก่อนได้คำตอบแล้วกดซ้ำ = ไม่รับเข้าซ้ำ (duplicate · RPC เดียวกับการ์ด Claude D236)
 */
export async function receiveBatchAction(entityId: string, input: {
  key: string;
  rows: ReceiveRow[];
  source?: string | null;
  note?: string | null;
  docDate?: string | null;
}): Promise<Res> {
  const entity = screenEntity(entityId);
  if (!entity) return { ok: false, error: NO_ENTITY };
  if (input.rows.length === 0) return { ok: false, error: "ยังไม่มีรายการให้รับเข้า" };
  return rpc("fn_bar_receive_card", {
    p_entity: entity,
    p_key: input.key,
    p_new: [],
    p_rows: input.rows.map((r) => ({
      row: r.row, item: r.itemId, qty: r.qty, qty_pack: r.qtyPack, cost_total: r.costTotal,
    })),
    p_date: input.docDate || null,
    p_source: input.source?.trim() || null,
    p_note: input.note?.trim() || null,
  });
}

/**
 * บันทึกการนับทั้งชุด (D248) — ยอดใหม่ = ที่นับได้ + ของที่เข้า/ออกหลังเวลาที่นับ (คิดใน fn_bar_count)
 * · ส่งซ้ำได้ผลเดิม (เน็ตหลุดก่อนได้คำตอบ = กดบันทึกอีกครั้งได้เลย)
 * · `dry` = ลองคิดให้ดูก่อนบันทึก ไม่เขียนอะไร (ไม่ต้องล้างแคชหน้า)
 */
export async function countAction(
  entityId: string,
  rows: (CountRpcRow & { reason?: string; note?: string })[],
  dry = false,
): Promise<Res> {
  const entity = screenEntity(entityId);
  if (!entity) return { ok: false, error: NO_ENTITY };
  if (rows.length === 0) return { ok: false, error: "ยังไม่มีรายการที่นับ" };
  const args = { p_entity: entity, p_rows: rows, p_dry: dry };
  if (!dry) return rpc("fn_bar_count", args);
  const { data, error } = await (await createClient()).rpc("fn_bar_count", args);
  return error ? { ok: false, error: mapDbError(error) } : okOf(data);
}

/**
 * คืนนี้ควรนับตัวไหน + ตัวไหนนับแล้วในวันขายนี้ (D248)
 * 🚨 คิดที่นี่เพราะใช้ทุน — ส่งออกเฉพาะรายชื่อกับเหตุผล (พนักงานบาร์ต้องไม่ได้ตัวเลขทุน · D126)
 */
export async function countPlanAction(entityId: string, window: SaleWindow | null): Promise<Res> {
  const { supabase, entity, err } = await reader(entityId);
  if (err) return { ok: false, error: err };
  const since = businessDayStart(new Date(), window);
  try {
    const [items, plan] = await Promise.all([
      every("วัตถุดิบ", (from, to) =>
        supabase.from("bar_item").select("item_id, cost_per_unit, active").eq("entity_id", entity).order("item_id").range(from, to)),
      every("ประวัติการนับ", (from, to) =>
        supabase.rpc("fn_bar_count_plan", { p_entity: entity, p_since: since.toISOString() }).order("item_id").range(from, to)),
    ]);
    const rows = plan.map((p) => ({
      itemId: p.item_id as string,
      used: Number(p.used) || 0,
      lastBefore: (p.last_before as string | null) ?? null,
      counted: (p.counted as string | null) ?? null,
      qtyStart: Number(p.qty_start) || 0,
    }));
    return okOf({
      picks: tonightPicks(
        items.map((i) => ({ itemId: i.item_id as string, costPerUnit: Number(i.cost_per_unit) || 0, active: i.active as boolean })),
        rows,
        since.getTime(),
      ),
      counted: rows.filter((r) => r.counted).map((r) => r.itemId),
    });
  } catch (e) {
    return { ok: false, error: thrownText(e, "โหลดรายการที่ควรนับไม่สำเร็จ") };
  }
}

/** หักของเสีย/ชิม เท่าจำนวนที่กรอก (D248) — `key` กันหักซ้ำเมื่อกดซ้ำ */
export async function wasteAction(entityId: string, input: {
  key: string; itemId: string; qty: number; reason: string; note?: string | null;
}): Promise<Res> {
  const entity = screenEntity(entityId);
  if (!entity) return { ok: false, error: NO_ENTITY };
  return rpc("fn_bar_waste", {
    p_entity: entity, p_key: input.key, p_item: input.itemId, p_qty: input.qty,
    p_reason: input.reason, p_note: input.note?.trim() || null,
  });
}

/** ตั้ง/ย้ายจุดเก็บหลายตัวทีเดียว (D248) · place ว่าง = เอาจุดเก็บออก */
export async function setPlaceAction(entityId: string, itemIds: string[], place: string | null): Promise<Res> {
  const { supabase, entity, err } = await writer(entityId, "bar.write");
  if (err) return { ok: false, error: err };
  if (itemIds.length === 0) return { ok: false, error: "ยังไม่ได้เลือกวัตถุดิบ" };
  let done = 0;
  for (let i = 0; i < itemIds.length; i += 150) {
    const { data, error } = await supabase.from("bar_item").update({ place: cleanPlace(place) })
      .eq("entity_id", entity).in("item_id", itemIds.slice(i, i + 150)).select("item_id");
    if (error) return { ok: false, error: `${mapDbError(error)}${done ? ` (ตั้งไปแล้ว ${done} ตัว)` : ""}` };
    done += data?.length ?? 0;
  }
  revalidatePath("/bar");
  // 🚨 ถูกลบจากอีกเครื่อง = ได้น้อยกว่าที่เลือกโดยไม่มี error — ต้องบอก ไม่ใช่ขึ้นว่าสำเร็จ
  if (done < itemIds.length) return { ok: false, error: `ตั้งจุดเก็บได้ ${done} จาก ${itemIds.length} ตัว — ที่เหลือไม่พบแล้ว รีเฟรชหน้าแล้วลองใหม่` };
  return okOf({ count: done });
}

/**
 * เพิ่มวัตถุดิบหลายรายการในครั้งเดียว (D103) — insert คำสั่งเดียว = เข้าหมดหรือไม่เข้าเลย
 * 🚨 ตรวจชื่อซ้ำกับของใน DB อีกรอบฝั่ง server — หน้าจออาจเปิดค้างไว้ขณะอีกเครื่องเพิ่มชื่อเดียวกัน
 */
export async function addItemsAction(entityId: string, rows: NewItemRow[]): Promise<Res> {
  // ★ D191: เขียนตรงเข้าตาราง ⇒ ด่านกิจการของจอก่อน (RLS ปัดแถวกิจการอื่นเป็น 0 แถวเงียบ ๆ)
  const { supabase, entity, err } = await writer(entityId, "bar.write");
  if (err) return { ok: false, error: err };
  if (rows.length === 0) return { ok: false, error: "ยังไม่มีรายการให้เพิ่ม" };
  if (rows.some((r) => !r.name.trim() || !r.unit.trim())) {
    return { ok: false, error: "ทุกรายการต้องมีชื่อและหน่วย" };
  }
  const key = (s: string) => s.trim().toLowerCase();
  let have: Set<string>;
  try {
    // D248 — อ่านครบทุกแถว (เกิน 1,000 ตัวเคยถูกตัด = เพิ่มชื่อซ้ำได้) · 🚨 อ่านไม่ได้ ≠ ไม่มีชื่อซ้ำ (D89)
    const cur = await every("วัตถุดิบ", (from, to) => supabase.from("bar_item").select("item_id, name").eq("entity_id", entity).order("item_id").range(from, to));
    have = new Set(cur.map((r) => key(r.name as string)));
  } catch (e) {
    return { ok: false, error: thrownText(e, "อ่านรายชื่อวัตถุดิบไม่สำเร็จ — ลองใหม่") };
  }
  const dup = rows.filter((r) => have.has(key(r.name))).map((r) => r.name);
  if (dup.length > 0) return { ok: false, error: `มีวัตถุดิบชื่อนี้อยู่แล้ว: ${dup.join(" · ")}` };

  const stamp = Date.now().toString(36).toUpperCase();
  const { error } = await supabase.from("bar_item").insert(
    rows.map((r, i) => ({
      entity_id: entity,
      // ★ ต่อท้ายเลขแถว — ทั้งชุดได้ Date.now() ค่าเดียวกัน ไม่ต่อ = รหัสชนกันเองทั้งชุด
      item_id: `I-${stamp}-${i + 1}`,
      name: r.name.trim(),
      unit: r.unit.trim(),
      pack_size: r.packSize,
      pack_label: r.packLabel,
      low_qty: r.lowQty,
      place: r.place,
      active: true,
    })),
  );
  if (error) return { ok: false, error: mapDbError(error) };
  revalidatePath("/bar");
  return { ok: true, data: { count: rows.length } };
}

/**
 * แก้วัตถุดิบหลายรายการแล้วบันทึกทีเดียว (D104) — upsert คำสั่งเดียว = เข้าหมดหรือไม่เข้าเลย
 * 🚨 ไม่ส่ง `qty` / `cost_per_unit` — upsert ของ PostgREST SET เฉพาะคอลัมน์ที่ส่งมา
 *    สองค่านั้นขยับได้ทางเดียวคือรับของ/นับสต็อก (มีร่องรอยใน bar_move · หลักเดียวกับ D93 ที่ไม่ให้แก้ตัวเลขบน log_distill ตรง ๆ)
 * 🚨 ตรวจล็อกหน่วยซ้ำฝั่ง server — หน้าจออาจเปิดค้างไว้ระหว่างที่อีกเครื่องรับของเข้า
 *    (ยอด 0 ตอนเปิดหน้า ≠ ยอด 0 ตอนกดบันทึก)
 */
export async function updateItemsAction(entityId: string, rows: ItemEditRow[]): Promise<Res> {
  // ★ D191: เขียนตรงเข้าตาราง ⇒ ด่านกิจการของจอก่อน (RLS ปัดแถวกิจการอื่นเป็น 0 แถวเงียบ ๆ)
  const { supabase, entity, err } = await writer(entityId, "bar.write");
  if (err) return { ok: false, error: err };
  if (rows.length === 0) return { ok: false, error: "ยังไม่มีรายการที่เปลี่ยน" };
  // 🐛 D248 — ตารางที่โตได้ต้องอ่านครบ: สูตรเกิน 1,000 แถวเคยถูกตัดเงียบ ๆ ⇒ ล็อกหน่วยหลุดในตัวที่ยังมีสูตรใช้อยู่
  let cur, rec, recSlot, recGarnish, slotRows, garnishRows;
  try {
  [cur, rec, recSlot, recGarnish, slotRows, garnishRows] = await Promise.all([
    every("วัตถุดิบ", (from, to) => supabase.from("bar_item").select("item_id, name, unit, qty").eq("entity_id", entity).order("item_id").range(from, to)),
    every("สูตรเมนู", (from, to) => supabase.from("bar_recipe").select("menu_id, item_id").eq("entity_id", entity).order("menu_id").order("item_id").range(from, to)),
    // ★ D127: ขวดที่ใช้ผ่านช่องเหล้าประจำบ้านก็ต้องนับ ไม่งั้นเปลี่ยนหน่วยได้แล้วทุกเมนูที่อ้างช่องตัดผิดหน่วย
    every("สูตรเมนู", (from, to) => supabase.from("bar_recipe_slot").select("menu_id, slot_id").eq("entity_id", entity).order("menu_id").order("slot_id").range(from, to)),
    // ★ D131: วัตถุดิบที่ใช้ผ่านชุดตกแต่ง ก็ล็อกหน่วยเหมือนกัน (จำนวนต่อชุดผูกกับหน่วยนั้น)
    every("สูตรเมนู", (from, to) => supabase.from("bar_recipe_garnish").select("menu_id, garnish_id").eq("entity_id", entity).order("menu_id").order("garnish_id").range(from, to)),
    every("เหล้าประจำบ้าน", (from, to) => supabase.from("bar_house_slot").select("slot_id, name, item_id, sort").eq("entity_id", entity).order("slot_id").range(from, to)),
    every("ชุดตกแต่ง", (from, to) => supabase.from("bar_garnish").select("garnish_id, name, item_id, qty, sort").eq("entity_id", entity).order("garnish_id").range(from, to)),
  ]);
  } catch (e) {
    return { ok: false, error: thrownText(e) }; // 🚨 อ่านไม่ได้ ≠ ไม่มีอะไรขวาง (D89)
  }

  const byId = new Map(cur.map((r) => [r.item_id as string, r]));
  const recipeOf = new Map<string, BarRecipeLine[]>();
  const push = (k: string, l: BarRecipeLine) => recipeOf.set(k, [...(recipeOf.get(k) ?? []), l]);
  for (const r of rec) push(r.menu_id as string, { itemId: r.item_id as string, qty: 1 });
  for (const r of recSlot) push(r.menu_id as string, { slotId: r.slot_id as string, qty: 1 });
  for (const r of recGarnish) push(r.menu_id as string, { garnishId: r.garnish_id as string, qty: 1 });
  const menus = [...recipeOf.values()].map((recipe) => ({ recipe }) as BarMenu);
  const slots: HouseSlot[] = slotRows.map((x) => ({
    slotId: x.slot_id as string, name: x.name as string, itemId: x.item_id as string, sort: Number(x.sort),
  }));
  const garnishes: BarGarnish[] = garnishRows.map((x) => ({
    garnishId: x.garnish_id as string, name: x.name as string,
    itemId: (x.item_id as string | null) ?? null, qty: x.qty === null ? null : Number(x.qty), sort: Number(x.sort),
  }));
  const refs = { slots, garnishes };
  const used = recipeUseCount(menus, refs);
  const via = slotNamesByItem(menus, refs);

  const key = (s: string) => s.trim().toLowerCase();
  const finalName = new Map([...byId].map(([id, r]) => [id, r.name as string]));
  for (const r of rows) finalName.set(r.itemId, r.name);
  const nameCount = new Map<string, number>();
  for (const n of finalName.values()) nameCount.set(key(n), (nameCount.get(key(n)) ?? 0) + 1);

  for (const r of rows) {
    const prev = byId.get(r.itemId);
    // ★ upsert บน id ที่ไม่มีอยู่ = insert วัตถุดิบใหม่เงียบ ๆ — ต้องกันไว้
    if (!prev) return { ok: false, error: `ไม่พบวัตถุดิบ ${r.name} (อาจถูกลบจากอีกเครื่อง) — รีเฟรชหน้าแล้วลองใหม่` };
    if (!r.name.trim() || !r.unit.trim()) return { ok: false, error: "ทุกรายการต้องมีชื่อและหน่วย" };
    // ฟ้องเฉพาะตัวที่เปลี่ยนชื่อ — ชื่อซ้ำที่มีอยู่แล้วในข้อมูลเก่าต้องไม่ล็อกการแก้ทั้งตาราง
    if (key(r.name) !== key(prev.name as string) && (nameCount.get(key(r.name)) ?? 0) > 1)
      return { ok: false, error: `ชื่อ "${r.name}" ซ้ำกับวัตถุดิบตัวอื่น` };
    if (r.unit.trim() !== prev.unit) {
      const lock = unitLockReason({ qty: Number(prev.qty), unit: prev.unit as string }, used.get(r.itemId) ?? 0, via.get(r.itemId));
      if (lock) return { ok: false, error: `${r.name}: ${lock}` };
    }
  }

  const { error } = await supabase.from("bar_item").upsert(
    rows.map((r) => ({
      entity_id: entity,
      item_id: r.itemId,
      name: r.name.trim(),
      unit: r.unit.trim(),
      pack_size: r.packSize,
      pack_label: r.packLabel,
      low_qty: r.lowQty,
      place: r.place,
      active: r.active,
    })),
    { onConflict: "tenant_id,entity_id,item_id" },
  );
  if (error) return { ok: false, error: mapDbError(error) };
  revalidatePath("/bar");
  return { ok: true, data: { count: rows.length } };
}

/**
 * เพิ่มหมวดเมนู · 🚨 ลบหมวดที่ยังมีเมนูอยู่ต้องล้ม (FK restrict ของ 0064)
 * · 🔄 D109: แก้ชื่อย้ายไป `saveCategoriesAction` (บันทึกพร้อมลำดับทีเดียว) — ทางเดียว ไม่ให้มีสองทาง (D81)
 * · หมวดใหม่ต่อท้ายด้วย max+1 คิดฝั่ง server — 🪤 ของเดิมรับ "จำนวนหมวด" จากหน้าจอ
 *   เคยลบหมวดไปแล้ว = เลขชนกัน ลำดับบนหน้าขายสลับไปมาเอง (D101)
 */
export async function saveCategoryAction(entityId: string, input: { name: string }): Promise<Res> {
  // ★ D191: เขียนตรงเข้าตาราง ⇒ ด่านกิจการของจอก่อน (RLS ปัดแถวกิจการอื่นเป็น 0 แถวเงียบ ๆ)
  const { supabase, entity, err } = await writer(entityId, "bar.write");
  if (err) return { ok: false, error: err };
  if (!input.name.trim()) return { ok: false, error: "ตั้งชื่อหมวดก่อน" };
  {
    const cur = await supabase.from("bar_category").select("sort").eq("entity_id", entity);
    // 🚨 อ่านไม่ได้ ≠ ไม่มีหมวด (D89) — เดาเป็น 0 = ไปชนหมวดแรก
    if (cur.error) return { ok: false, error: mapDbError(cur.error) };
    const id = `C-${Date.now().toString(36).toUpperCase()}`;
    const { error } = await supabase.from("bar_category").insert({
      entity_id: entity,
      category_id: id,
      name: input.name.trim(),
      sort: nextCategorySort((cur.data ?? []).map((r) => Number(r.sort) || 0)),
      is_system: false,
    });
    if (error) return { ok: false, error: mapDbError(error) };
  }
  revalidatePath("/bar");
  return { ok: true };
}

/**
 * บันทึกหมวดทีเดียว — ลำดับ + ชื่อที่แก้ (D109 · แทน reorderCategoriesAction + แก้ชื่อรายหมวดของ D101)
 * `order` = category_id ทั้งชุดตามลำดับใหม่ · `names` = เฉพาะหมวดที่ผู้ใช้แตะ
 * 🚨 ชุดหมวดต้องตรงกับใน DB พอดี ไม่งั้นแปลว่าอีกเครื่องเพิ่ม/ลบหมวดระหว่างนั้น → ไม่เดา ให้รีเฟรช
 * 🪤 ไม่ใช่ transaction (หมวดมีไม่กี่แถว) — ล้มกลางทาง บางส่วนค้าง แต่ไม่มีข้อมูลเสีย กดบันทึกอีกครั้งเขียนให้ครบ
 */
export async function saveCategoriesAction(entityId: string, input: {
  order: string[];
  names: Record<string, string>;
}): Promise<Res> {
  // ★ D191: เขียนตรงเข้าตาราง ⇒ ด่านกิจการของจอก่อน (RLS ปัดแถวกิจการอื่นเป็น 0 แถวเงียบ ๆ)
  const { supabase, entity, err } = await writer(entityId, "bar.write");
  if (err) return { ok: false, error: err };
  const cur = await supabase.from("bar_category").select("category_id, name, sort").eq("entity_id", entity);
  if (cur.error) return { ok: false, error: mapDbError(cur.error) };
  const rows = cur.data ?? [];
  const bad = categoryEditsError(
    input.order,
    input.names,
    rows.map((r) => r.category_id as string),
  );
  if (bad) return { ok: false, error: bad };
  const names = categoryNameUpdates(input.names, new Map(rows.map((r) => [r.category_id as string, r.name as string])));
  const sorts = sortUpdates(input.order, new Map(rows.map((r) => [r.category_id as string, Number(r.sort)])));
  for (const u of names) {
    const { error } = await supabase
      .from("bar_category")
      .update({ name: u.name })
      .eq("entity_id", entity)
      .eq("category_id", u.categoryId);
    if (error) return { ok: false, error: mapDbError(error) };
  }
  for (const u of sorts) {
    const { error } = await supabase
      .from("bar_category")
      .update({ sort: u.sort })
      .eq("entity_id", entity)
      .eq("category_id", u.categoryId);
    if (error) return { ok: false, error: mapDbError(error) };
  }
  revalidatePath("/bar");
  return { ok: true };
}

/**
 * จัดลำดับเมนูบนหน้าขาย (▲▼ · D108) — `view` = "all" (หน้า "ทั้งหมด" → sort_all) หรือ category_id (→ sort)
 * ★ แต่ละหน้าตั้งแยกกัน ไม่มีผลต่อกัน (ผู้ใช้เลือก) · คอลัมน์ตัดสินที่ `orderColumn()` ที่เดียว
 * 🪤 ไม่ใช่ transaction (แบบเดียวกับเรียงหมวด D101) — ล้มกลางทาง ลำดับค้างครึ่งเดียวแต่ไม่มีข้อมูลเสีย
 *    กดบันทึกอีกครั้งเขียนทั้งชุดใหม่ให้เอง
 */
export async function reorderMenusAction(entityId: string, view: OrderView, ids: string[]): Promise<Res> {
  // ★ D191: เขียนตรงเข้าตาราง ⇒ ด่านกิจการของจอก่อน (RLS ปัดแถวกิจการอื่นเป็น 0 แถวเงียบ ๆ)
  const { supabase, entity, err } = await writer(entityId, "bar.write");
  if (err) return { ok: false, error: err };
  const col = orderColumn(view);
  const cur = await supabase.from("bar_menu").select("menu_id, category_id, sort, sort_all").eq("entity_id", entity);
  // 🚨 อ่านไม่ได้ ≠ ไม่มีเมนู (D89)
  if (cur.error) return { ok: false, error: mapDbError(cur.error) };
  const rows = (cur.data ?? []).map((r) => ({
    menuId: r.menu_id as string,
    categoryId: r.category_id as string,
    pos: (col === "sort_all" ? r.sort_all : r.sort) as number | null,
  }));
  const bad = menuOrderError(ids, rows, view);
  if (bad) return { ok: false, error: bad };
  const current = new Map(rows.map((r) => [r.menuId, r.pos === null ? null : Number(r.pos)]));
  const results = await Promise.all(
    menuOrderUpdates(ids, current).map((u) =>
      supabase.from("bar_menu").update({ [col]: u.pos }).eq("entity_id", entity).eq("menu_id", u.menuId),
    ),
  );
  const failed = results.find((r) => r.error);
  if (failed?.error) return { ok: false, error: mapDbError(failed.error) };
  revalidatePath("/bar");
  return { ok: true };
}

/**
 * ยอดสั่งต่อเมนูย้อนหลัง N วัน — ใช้โชว์ข้างชื่อตอนจัดลำดับ (ช่วยตัดสินใจ ไม่ได้ใช้เรียง)
 * ไม่นับบรรทัดที่ยกเลิก และบิลที่ยกเลิกทั้งใบ
 * 🪤 PostgREST คืนแค่ 1,000 แถวเงียบ ๆ — บาร์ 30 วันเกินแน่ ต้องวน `.range()` (D82)
 */
/**
 * เมนูที่ "เป็นของ" ลูกค้าคนนี้ สำหรับชิปกรองหน้าขาย (D111) — ของโปรด + เคยสั่งจากบิลที่ปิดแล้ว ย้อนหลัง N วัน
 * (เมนูที่สร้างให้ + บิลที่ยังเปิด หน้าจอมีอยู่แล้วในข้อมูลหลัก)
 * ★ ไม่ใส่ในข้อมูลหลักของหน้า (bootstrap) — ประวัติทุกลูกค้า 90 วันหนักเกินไป ขอเฉพาะคนที่ใช้ชิปอยู่
 * ไม่นับบิลที่ยกเลิก / บรรทัดที่ยกเลิก
 */
export async function getCustomerMenusAction(
  entityId: string,
  customerId: string,
  days = 90,
): Promise<{ ok: boolean; error?: string; data?: { fav: string[]; ordered: string[] } }> {
  const entity = screenEntity(entityId);
  if (!entity) return { ok: false, error: NO_ENTITY };
  const supabase = await createClient();
  const since = new Date(Date.now() - days * 86_400_000).toISOString();
  const [favs, sales] = await Promise.all([
    supabase.from("bar_customer_fav").select("menu_id").eq("entity_id", entity).eq("customer_id", customerId),
    supabase
      .from("bar_sale")
      .select("sale_no")
      .eq("entity_id", entity)
      .eq("customer_id", customerId)
      .neq("status", "ยกเลิก")
      .gte("opened_at", since)
      .limit(1000),
  ]);
  // 🚨 อ่านไม่ได้ ≠ ไม่มี (D89) — บอก แล้วชิปยังใช้ข้อมูลที่มีอยู่ได้
  if (favs.error || sales.error) return { ok: false, error: "อ่านของโปรด/ประวัติลูกค้าไม่สำเร็จ — ชิปกรองแสดงได้ไม่ครบ" };
  const saleNos = (sales.data ?? []).map((r) => r.sale_no as string);
  const ordered = new Set<string>();
  // .in() ทีละก้อน — URL ยาวเกินถ้าส่งเลขบิลหลายร้อยใบในคำขอเดียว
  for (let i = 0; i < saleNos.length; i += 150) {
    const items = await supabase
      .from("bar_sale_item")
      .select("menu_id")
      .eq("entity_id", entity)
      .in("sale_no", saleNos.slice(i, i + 150))
      .is("voided_at", null)
      .limit(5000);
    if (items.error) return { ok: false, error: "อ่านประวัติการสั่งของลูกค้าไม่สำเร็จ — ชิปกรองแสดงได้ไม่ครบ" };
    for (const r of items.data ?? []) if (r.menu_id) ordered.add(r.menu_id as string);
  }
  return { ok: true, data: { fav: (favs.data ?? []).map((r) => r.menu_id as string), ordered: [...ordered] } };
}

type SaleItemRow = { sale_no: string; menu_id: string | null; qty: number; voided_at: string | null };

export async function getMenuSalesAction(
  entityId: string,
  days = 30,
): Promise<{ ok: boolean; error?: string; data?: Record<string, number> }> {
  const entity = screenEntity(entityId);
  if (!entity) return { ok: false, error: NO_ENTITY };
  const supabase = await createClient();
  const since = new Date(Date.now() - days * 86_400_000).toISOString();
  try {
    const [items, cancelled] = await Promise.all([
      fetchAllRows<SaleItemRow>(
        async (from, to) => {
          const { data, error, count } = await supabase
            .from("bar_sale_item")
            .select("sale_no, menu_id, qty, voided_at", { count: from === 0 ? "exact" : undefined })
            .eq("entity_id", entity)
            .gte("added_at", since)
            .order("sale_no")
            .order("line_no")
            .range(from, to);
          return { data: (data ?? []) as SaleItemRow[], error, count };
        },
        { label: "ยอดขายเมนู" },
      ),
      fetchAllRows<{ sale_no: string }>(
        async (from, to) => {
          const { data, error, count } = await supabase
            .from("bar_sale")
            .select("sale_no", { count: from === 0 ? "exact" : undefined })
            .eq("entity_id", entity)
            .eq("status", "ยกเลิก")
            .gte("opened_at", new Date(Date.now() - (days + 2) * 86_400_000).toISOString())
            .order("sale_no")
            .range(from, to);
          return { data: (data ?? []) as { sale_no: string }[], error, count };
        },
        { label: "บิลที่ยกเลิก" },
      ),
    ]);
    const dead = new Set(cancelled.map((r) => r.sale_no));
    const qty = menuQtyMap(
      items
        .filter((r) => !dead.has(r.sale_no))
        .map((r) => ({ menuId: r.menu_id, qty: Number(r.qty) || 0, voided: r.voided_at != null })),
    );
    return { ok: true, data: Object.fromEntries(qty) };
  } catch {
    return { ok: false, error: "อ่านยอดขายไม่สำเร็จ — จัดลำดับได้ตามปกติ แค่ไม่มีตัวเลขช่วยดู" };
  }
}

export async function deleteCategoryAction(entityId: string, categoryId: string): Promise<Res> {
  // ★ D191: เขียนตรงเข้าตาราง ⇒ ด่านกิจการของจอก่อน (RLS ปัดแถวกิจการอื่นเป็น 0 แถวเงียบ ๆ)
  const { supabase, entity, err } = await writer(entityId, "bar.write");
  if (err) return { ok: false, error: err };
  const { error } = await supabase
    .from("bar_category")
    .delete()
    .eq("entity_id", entity)
    .eq("category_id", categoryId);
  // 🪤 FK restrict จะคืน 23503 — `mapDbError` แปลเป็นไทยให้แล้ว แต่ข้อความกลาง ๆ
  //    ตรงนี้บอกให้ชัดว่าต้องทำอะไรก่อน (ทุกครั้งที่ปิดทาง ต้องบอกว่ากดอะไรแทน · D88)
  if (error) {
    return {
      ok: false,
      error:
        error.code === "23503"
          ? "ลบไม่ได้ — ยังมีเมนูอยู่ในหมวดนี้ ย้ายเมนูไปหมวดอื่นก่อน"
          : mapDbError(error),
    };
  }
  revalidatePath("/bar");
  return { ok: true };
}

/**
 * ค้นบิลย้อนหลัง — ไม่โหลดมาใน bootstrap เพราะโตไม่จำกัด
 * 🚨 อ่านไม่สำเร็จต้องฟ้อง ไม่ใช่คืนลิสต์ว่าง (D89)
 */
/** D201 — ค้นบิลบาร์โชว์สูงสุดเท่านี้ต่อครั้ง (จอบอก "แสดง N จากทั้งหมด M") */
const SALE_SEARCH_CAP = 300;

export async function searchSalesAction(entityId: string, input: {
  /** D201 — วันขาย ISO รวมทั้งสองข้าง · null = ไม่จำกัด ("ทั้งหมด") */
  from: string | null;
  to: string | null;
  q?: string;
  /** D202 — จำนวนบิลที่ต้องการ (โหลดเพิ่มทีละ SALE_SEARCH_CAP) */
  limit?: number;
  /** D248 — ขอยอดรวมรายวันมาด้วย (หัววันบนมือถือ) */
  days?: boolean;
}): Promise<Res> {
  const entity = screenEntity(entityId);
  if (!entity) return { ok: false, error: NO_ENTITY };
  const rangeErr = isoRangeError(input.from, input.to);
  if (rangeErr) return { ok: false, error: rangeErr };
  const supabase = await createClient();

  /**
   * ★ D201 — ข้อความค้นทำฝั่ง server ทั้งช่วง (เดิมกรองแค่ 300 บิลที่โหลด ⇒ บิลเก่าค้นไม่เจอ)
   *   + นับจำนวนจริงทั้งช่วง (count) ให้จอบอกได้ว่า "แสดง 300 จาก N"
   * 🪤 ค่าใน .or() คั่นด้วย , และวงเล็บ — ห่อ "…" แล้วตัด " กับ \ ทิ้ง (แบบเดียวกับค้นบิลบัญชี)
   */
  const q = (input.q ?? "").replace(/["\\]/g, "").trim();
  // ตัวกรองชุดเดียว ใช้ทั้งนับจำนวนและดึงรายการ (สองชุด = วันหนึ่งนับกับรายการไม่ตรงกัน · D81)
  const COLS = "sale_no, status, tab_name, customer_id, channel, opened_at, closed_at, business_date, method, sub_total, discount, rounding, grand_total, rcpt_no";
  const base = (head: boolean) => supabase.from("bar_sale").select(COLS, head ? { count: "exact", head: true } : undefined);
  const match = q ? ["sale_no", "tab_name", "rcpt_no", "channel"].map((c) => `${c}.ilike."%${q}%"`).join(",") : "";
  const filter = (x: ReturnType<typeof base>) => {
    let y = x.eq("entity_id", entity).not("business_date", "is", null);
    if (input.from) y = y.gte("business_date", input.from);
    if (input.to) y = y.lte("business_date", input.to);
    if (match) y = y.or(match);
    return y;
  };
  const cnt = await filter(base(true));
  if (cnt.error) return { ok: false, error: mapDbError(cnt.error) };
  const total = cnt.count ?? 0;

  // D163 — วันที่ลงบัญชีแล้วในช่วงนี้ (ปุ่มแก้บิลต้องบอกได้ว่าทำไมแก้ไม่ได้)
  let pq = supabase
    .from("bar_post")
    .select("post_date")
    .eq("entity_id", entity)
    .eq("status", "ปกติ");
  if (input.from) pq = pq.gte("post_date", input.from);
  if (input.to) pq = pq.lte("post_date", input.to);
  const posts = await pq;
  if (posts.error) return { ok: false, error: mapDbError(posts.error) };
  const postedDates = (posts.data ?? []).map((p) => p.post_date as string);

  try {
    // ★ D202 — ปุ่ม "โหลดเพิ่ม": limit โตทีละ SALE_SEARCH_CAP · เกิน 1,000 แถว fetchUpTo วนอ่านเป็นก้อน
    //   sale_no เป็นตัวตัดสินลำดับสุดท้าย ⇒ แบ่งก้อนแล้วไม่ซ้ำ/ไม่หล่น
    const limit = Math.max(SALE_SEARCH_CAP, Math.floor(input.limit ?? SALE_SEARCH_CAP));
    const { rows: filtered } = await fetchUpTo<Record<string, unknown>>(async (from, to) => {
      const { data, error } = await filter(base(false))
        .order("closed_at", { ascending: false })
        .order("sale_no", { ascending: false })
        .range(from, to);
      return { data: data ?? [], error: error ? { message: mapDbError(error) } : null };
    }, limit);

    if (!filtered.length) return okOf({ sales: [], lines: [], postedDates, total, taxInvoices: [], creditNotes: [] });

    // 🐛 D201 — รายการของหลายร้อยบิลเกิน 1,000 แถวได้ ⇒ อ่านแบบแบ่งหน้า · ★ D202 ส่ง sale_no ทีละ 150 (URL ไม่ยาวเกิน)
    const nos = filtered.map((r) => r.sale_no as string);
    const lines: Record<string, unknown>[] = [];
    for (let i = 0; i < nos.length; i += 150) {
      const chunk = nos.slice(i, i + 150);
      lines.push(
        ...(await fetchAllRows<Record<string, unknown>>(async (from, to) => {
          const { data, error, count } = await supabase
            .from("bar_sale_item")
            .select("sale_no, line_no, menu_id, menu_name, qty, price, line_discount, is_comp, amount, voided_at", from === 0 ? { count: "exact" } : undefined)
            .eq("entity_id", entity)
            .in("sale_no", chunk)
            .order("sale_no", { ascending: true })
            .order("line_no", { ascending: true })
            .range(from, to);
          return { data: data ?? [], error: error ? { message: mapDbError(error) } : null, count };
        }, { label: "รายการในบิล" })),
      );
    }
    // D224 — ใบกำกับภาษีเต็มรูปของบิลที่แสดง (ทั้งปกติและยกเลิก — ใบที่ยกเลิกพิมพ์ซ้ำได้ พร้อมตรา)
    const taxInvoices: Record<string, unknown>[] = [];
    for (let i = 0; i < nos.length; i += 150) {
      const chunk = nos.slice(i, i + 150);
      taxInvoices.push(
        ...(await fetchAllRows<Record<string, unknown>>(async (from, to) => {
          const { data, error } = await supabase
            .from("bar_tax_invoice")
            .select(TAX_INVOICE_COLS)
            .eq("entity_id", entity)
            .in("sale_no", chunk)
            .order("id", { ascending: true })
            .range(from, to);
          return { data: data ?? [], error: error ? { message: mapDbError(error) } : null };
        }, { label: "ใบกำกับภาษีเต็มรูป" })),
      );
    }
    // D228 — ใบลดหนี้ของบิลที่แสดง (ทั้งปกติและยกเลิก — พิมพ์ซ้ำได้ · ใบปกติล็อกปุ่มบนบิล)
    const creditNotes: Record<string, unknown>[] = [];
    for (let i = 0; i < nos.length; i += 150) {
      const chunk = nos.slice(i, i + 150);
      creditNotes.push(
        ...(await fetchAllRows<Record<string, unknown>>(async (from, to) => {
          const { data, error } = await supabase
            .from("bar_credit_note")
            .select(BAR_CN_COLS)
            .eq("entity_id", entity)
            .in("sale_no", chunk)
            .order("id", { ascending: true })
            .range(from, to);
          return { data: (data ?? []) as unknown as Record<string, unknown>[], error: error ? { message: mapDbError(error) } : null };
        }, { label: "ใบลดหนี้" })),
      );
    }
    // D248 — หัววันต้องเป็นยอด **ทั้งวัน** · โหลดบิลมาไม่ครบ = รวมจากแถวที่โหลดไม่ได้ ต้องถามทั้งช่วง (D201)
    let days: [string, { bills: number; total: number }][] | undefined;
    if (input.days) {
      const all = total <= filtered.length ? filtered : await every("ยอดรวมรายวัน", (from, to) => {
        let y = supabase.from("bar_sale").select("sale_no, business_date, status, grand_total")
          .eq("entity_id", entity).eq("status", "ปกติ").not("business_date", "is", null);
        if (input.from) y = y.gte("business_date", input.from);
        if (input.to) y = y.lte("business_date", input.to);
        if (match) y = y.or(match);
        return y.order("sale_no").range(from, to);
      });
      days = [...dayTotals(all as DaySale[])];
    }
    return okOf({ sales: filtered, lines, postedDates, total, taxInvoices, creditNotes, days });
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "โหลดบิลไม่สำเร็จ" };
  }
}

/** D224 — คอลัมน์ของใบที่ใบพิมพ์ใช้ (`taxInvoiceFromRow`) */
const TAX_INVOICE_COLS =
  "tax_no, sale_no, issue_date, status, buyer_name, buyer_address, buyer_tax_id, buyer_branch, gross, base, vat, abbr_no, replaces_no, void_reason, issued_at, voided_at";

/**
 * D224 Q3 — งวด ภพ.30 ที่ยื่นแล้ว (ยังไม่ถูกเปิดกลับ) ของกิจการบนจอ — ใช้แค่ "เตือนเหลือง" ในป๊อปอัพออกใบ
 * ★ `tax_filings` อ่านได้เฉพาะสิทธิ์ acct.read ⇒ ไม่มีสิทธิ์คืน `filedMonths: null` (= ไม่รู้ · จอบอกตรง ๆ)
 *   🚨 ห้ามคืน [] แทน — อ่านไม่ได้ ≠ ยังไม่ยื่น (D89)
 */
export async function vatFiledMonthsAction(entityId: string): Promise<Res> {
  const entity = screenEntity(entityId);
  if (!entity) return { ok: false, error: NO_ENTITY };
  if (!can(await currentRole(), "acct.read")) return okOf({ filedMonths: null });
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("tax_filings")
    .select("period")
    .eq("entity_id", entity)
    .eq("kind", "vat")
    .is("reopened_at", null);
  if (error) return { ok: false, error: mapDbError(error) };
  return okOf({ filedMonths: (data ?? []).map((r) => r.period as string) });
}

/**
 * D224 — ออกใบกำกับภาษีเต็มรูปให้บิลที่ปิดแล้ว
 * ★ ตรวจช่องผู้ซื้อด้วยกติกาเดียวกับป๊อปอัพ (`lib/bar/taxInvoice`) ก่อนยิง — ด่านจริงอยู่ใน RPC + CHECK ของตาราง
 * คืนแถวใบที่ออก (ค่าแช่) ให้จอพิมพ์ต่อได้ทันที
 */
export async function issueTaxInvoiceAction(entityId: string, input: {
  saleNo: string;
  buyer: TaxBuyerForm;
  /** บันทึกข้อมูลผู้ซื้อเข้าลูกค้าบาร์ของบิล (ไม่มี = สร้างใหม่แล้วผูกบิล) */
  saveCustomer: boolean;
}): Promise<Res> {
  const entity = screenEntity(entityId);
  if (!entity) return { ok: false, error: NO_ENTITY };
  const missing = buyerMissingText(input.buyer);
  if (missing) return { ok: false, error: missing };
  const buyer = buyerFromForm(input.buyer);
  const bad = buyerError(buyer);
  if (bad) return { ok: false, error: bad };
  // F2-5 — ฝาแฝดของปุ่มเทาบนจอ: ผู้ขายไม่มีที่อยู่/เลขภาษี = ใบที่ใช้ไม่ได้ (ม.86/4) · RPC 0132 ไม่ได้ตรวจ (แก้ SQL = migration)
  {
    const { supabase: sb, err } = await reader(entity);
    if (err) return { ok: false, error: err };
    const { data: ent, error } = await sb.from("entities").select("name, address, tax_id").eq("entity_id", entity).maybeSingle();
    if (error) return { ok: false, error: mapDbError(error) };
    const missing = sellerMissingFields(ent ? { name: ent.name, address: ent.address, taxId: ent.tax_id } : null);
    if (missing.length) {
      const why = issueBlockReason({
        isVat: true, canWrite: true, sellerMissing: missing, status: "ปกติ",
        dayPosted: false, hasLive: false, businessDate: null, grandTotal: 1,
      });
      return { ok: false, error: why ?? "ข้อมูลกิจการยังไม่ครบ" };
    }
  }
  const r = await rpc("fn_bar_issue_tax_invoice", {
    p_entity: entity,
    p_sale_no: input.saleNo,
    p_buyer: { name: buyer.name, address: buyer.address, tax_id: buyer.taxId, branch: buyer.branch },
    p_save_customer: input.saveCustomer,
  });
  if (!r.ok) return r;
  const taxNo = (r.data as { tax_no?: string } | null)?.tax_no;
  if (!taxNo) return { ok: false, error: "ออกใบแล้วแต่ไม่ได้เลขที่กลับมา — เปิดแท็บประวัติดูใบของบิลนี้" };
  const supabase = await createClient();
  const { data, error } = await supabase.from("bar_tax_invoice").select(TAX_INVOICE_COLS).eq("entity_id", entity).eq("tax_no", taxNo).maybeSingle();
  // ★ ใบออกแล้วจริง — อ่านกลับไม่ได้ก็ยังต้องบอกว่าออกแล้ว (ไม่งั้นผู้ใช้กดออกซ้ำ) · จอพิมพ์จากแท็บประวัติได้
  if (error || !data) return okOf({ taxNo, invoice: null, readError: error ? mapDbError(error) : "อ่านใบที่เพิ่งออกไม่ได้" });
  return okOf({ taxNo, invoice: data });
}

/** D224 — ยกเลิกใบเต็มรูป (หัวหน้าบาร์ขึ้นไป · Q8) · เหตุผลบังคับ */
export async function voidTaxInvoiceAction(entityId: string, input: { taxNo: string; reason: string }): Promise<Res> {
  const entity = screenEntity(entityId);
  if (!entity) return { ok: false, error: NO_ENTITY };
  const reason = input.reason.trim();
  if (!reason) return { ok: false, error: "ต้องระบุเหตุผลที่ยกเลิกใบกำกับภาษี" };
  return rpc("fn_bar_void_tax_invoice", { p_entity: entity, p_tax_no: input.taxNo, p_reason: reason });
}

// ── D228 ใบลดหนี้ / เปลี่ยนใบกำกับภาษีเต็มรูป ─────────────────────────────────────────
/**
 * ยอดใบลดหนี้จากสูตรกลาง (`barCnTotals` → `partialTotals` ตัวเดียวกับแอปขาย D160)
 * ★ อ่านใบ/บิล/บรรทัด/ใบลดหนี้เดิมจาก DB ทุกครั้ง — ไม่เชื่อยอดที่จอส่งมา (พรีวิวบนจอใช้สูตรตัวเดียวกัน · D75)
 */
async function cnTotalsFromDb(entity: string, taxNo: string, input: BarCnInput) {
  const supabase = await createClient();
  const inv = await supabase.from("bar_tax_invoice").select("tax_no, sale_no, issue_date, status, base, vat, gross")
    .eq("entity_id", entity).eq("tax_no", taxNo).maybeSingle();
  if (inv.error) return { error: mapDbError(inv.error) };
  if (!inv.data) return { error: `ไม่พบใบกำกับภาษีเลขที่ ${taxNo}` };
  const i = inv.data;
  const [sale, lines, prior] = await Promise.all([
    supabase.from("bar_sale").select("grand_total").eq("entity_id", entity).eq("sale_no", i.sale_no).maybeSingle(),
    supabase.from("bar_sale_item").select("line_no, menu_name, qty, amount, voided_at")
      .eq("entity_id", entity).eq("sale_no", i.sale_no).order("line_no"),
    supabase.from("bar_credit_note").select("diff_value, vat_amount, total_amount, items")
      .eq("entity_id", entity).eq("tax_no", taxNo).eq("status", "ปกติ"),
  ]);
  const bad = sale.error ?? lines.error ?? prior.error;
  if (bad) return { error: mapDbError(bad) };
  if (!sale.data) return { error: `ไม่พบบิล ${i.sale_no}` };
  const ctx = barCnCtx(
    { taxNo, saleNo: String(i.sale_no), issueDate: String(i.issue_date), base: Number(i.base), vat: Number(i.vat), gross: Number(i.gross) },
    (lines.data ?? []).map((l) => ({
      lineNo: Number(l.line_no), name: String(l.menu_name), qty: Number(l.qty), amount: Number(l.amount), voided: l.voided_at != null,
    })),
    (prior.data ?? []).map((c): BarPriorCn => ({
      diff: Number(c.diff_value), vat: Number(c.vat_amount), total: Number(c.total_amount),
      items: ((c.items as { id: number; qty: number }[] | null) ?? []).map((x) => ({ id: Number(x.id), qty: Number(x.qty) })),
    })),
    Number(sale.data.grand_total),
  );
  const t = barCnTotals(input, ctx);
  if (typeof t === "string") return { error: t };
  return { totals: t, issueDate: String(i.issue_date) };
}

/**
 * D228 — ออกใบลดหนี้ (หัวหน้าบาร์ขึ้นไป · Q8) · ลงบัญชีทันทีเป็นแถว 'ลดหนี้ขาย' ของวันที่ออก (Q1)
 * ★ ด่านจริงอยู่ใน RPC `fn_bar_credit_note` (วันลงบัญชีแล้ว · ยอดไม่เกินที่เหลือ · คืนไม่เกินที่ขาย)
 */
export async function creditNoteAction(entityId: string, input: {
  taxNo: string;
  kind: BarCnInput["kind"];
  /** kind='return' — { line_no: จำนวนที่คืน } */
  qtys?: Record<number, number>;
  /** kind='discount' — ยอดลดรวม VAT */
  gross?: number;
  reason: string;
  detail: string;
  date: string;
  refundAccount: string;
  restock: boolean;
}): Promise<Res> {
  const entity = screenEntity(entityId);
  if (!entity) return { ok: false, error: NO_ENTITY };
  const cnInput: BarCnInput =
    input.kind === "return" ? { kind: "return", qtys: input.qtys ?? {} }
      : input.kind === "discount" ? { kind: "discount", gross: Number(input.gross ?? 0) }
        : { kind: "full" };
  const g = await reader(entity);
  if (g.err) return { ok: false, error: g.err };
  const calc = await cnTotalsFromDb(entity, input.taxNo, cnInput);
  if (calc.error || !calc.totals) return { ok: false, error: calc.error ?? "คิดยอดใบลดหนี้ไม่สำเร็จ" };
  const bad = barCnInputError({
    reason: input.reason, detail: input.detail, date: input.date, today: bangkokDate(),
    issueDate: calc.issueDate, refundAccount: input.refundAccount,
  });
  if (bad) return { ok: false, error: bad };
  const t = calc.totals;
  const r = await rpc("fn_bar_credit_note", {
    p_entity: entity,
    p_tax_no: input.taxNo,
    p_cn: {
      kind: input.kind,
      reason: input.reason,
      detail: input.detail.trim(),
      reason_text: cnReasonText(input.reason as CnReason, input.detail),
      date: input.date,
      refund_account: input.refundAccount.trim(),
      restock: input.kind === "return" && input.restock,
      pre: t.diff, vat: t.vat, total: t.total,
      items: input.kind === "return" ? t.lines.map((l) => ({ id: l.id, qty: l.qty })) : [],
    },
  });
  if (!r.ok) return r;
  const cnNo = (r.data as { cn_no?: string } | null)?.cn_no;
  if (!cnNo) return { ok: false, error: "ออกใบลดหนี้แล้วแต่ไม่ได้เลขที่กลับมา — เปิดแท็บประวัติดูใบของบิลนี้" };
  const supabase = await createClient();
  const { data, error } = await supabase.from("bar_credit_note").select(BAR_CN_COLS).eq("entity_id", entity).eq("cn_no", cnNo).maybeSingle();
  // ★ ใบออกแล้วจริง — อ่านกลับไม่ได้ก็ต้องบอกว่าออกแล้ว (ไม่งั้นผู้ใช้กดออกซ้ำ)
  if (error || !data) return okOf({ cnNo, creditNote: null, readError: error ? mapDbError(error) : "อ่านใบที่เพิ่งออกไม่ได้" });
  return okOf({ cnNo, creditNote: data });
}

/** D228 — ยกเลิกใบลดหนี้ (เดือนของใบยังไม่ยื่น ภพ.30 · หัวหน้าบาร์ขึ้นไป) · เหตุผลบังคับ */
export async function voidCreditNoteAction(entityId: string, input: { cnNo: string; reason: string }): Promise<Res> {
  const entity = screenEntity(entityId);
  if (!entity) return { ok: false, error: NO_ENTITY };
  const reason = input.reason.trim();
  if (!reason) return { ok: false, error: "ต้องระบุเหตุผลที่ยกเลิกใบลดหนี้" };
  return rpc("fn_bar_void_credit_note", { p_entity: entity, p_cn_no: input.cnNo, p_reason: reason });
}

/**
 * D228 ส่วน ก (Q2) — ใบเขียนผิด ยอดเท่าเดิม บนวันที่ลงบัญชีแล้ว: ยกเลิกใบเดิม + ออกใบใหม่ลงวันเดิม
 * ★ ส่งเฉพาะช่องผู้ซื้อ 4 อย่าง (whitelist ฝาแฝด SQL `REPLACE_BUYER_KEYS`) — ยอด/วันที่ RPC ไม่รับ
 */
export async function replaceTaxInvoiceAction(entityId: string, input: {
  taxNo: string;
  buyer: TaxBuyerForm;
  reason: string;
  saveCustomer: boolean;
}): Promise<Res> {
  const entity = screenEntity(entityId);
  if (!entity) return { ok: false, error: NO_ENTITY };
  const reason = input.reason.trim();
  if (!reason) return { ok: false, error: "ต้องระบุเหตุผลที่เปลี่ยนใบกำกับภาษี" };
  const missing = buyerMissingText(input.buyer);
  if (missing) return { ok: false, error: missing };
  const buyer = buyerFromForm(input.buyer);
  const bad = buyerError(buyer);
  if (bad) return { ok: false, error: bad };
  const r = await rpc("fn_bar_replace_tax_invoice", {
    p_entity: entity,
    p_tax_no: input.taxNo,
    p_buyer: { name: buyer.name, address: buyer.address, tax_id: buyer.taxId, branch: buyer.branch },
    p_reason: reason,
    p_save_customer: input.saveCustomer,
  });
  if (!r.ok) return r;
  const taxNo = (r.data as { tax_no?: string } | null)?.tax_no;
  if (!taxNo) return { ok: false, error: "เปลี่ยนใบแล้วแต่ไม่ได้เลขที่ใบใหม่กลับมา — เปิดแท็บประวัติดูใบของบิลนี้" };
  const supabase = await createClient();
  const { data, error } = await supabase.from("bar_tax_invoice").select(TAX_INVOICE_COLS).eq("entity_id", entity).eq("tax_no", taxNo).maybeSingle();
  if (error || !data) return okOf({ taxNo, invoice: null, readError: error ? mapDbError(error) : "อ่านใบที่เพิ่งออกไม่ได้" });
  return okOf({ taxNo, invoice: data });
}

/**
 * เพิ่ม/แก้ลูกค้าบาร์
 *
 * 🚨 **ความยินยอมให้โรงกลั่นติดต่อ (PDPA)**
 *    · ค่าปริยาย `false` เสมอ — ความยินยอมที่ติ๊กไว้ล่วงหน้าไม่ใช่ความยินยอม
 *    · ติ๊กแล้วบันทึก `consent_at` · **ถอนแล้วต้องล้าง `consent_at` ด้วย**
 *      (CHECK `bar_customer_consent_pair` ใน 0064 บังคับให้สองค่านี้ตรงกันเสมอ)
 */
export async function saveCustomerAction(entityId: string, input: {
  customerId?: string | null;
  name: string;
  nickname?: string | null;
  phone?: string | null;
  taxId?: string | null;
  branch?: string | null;
  address?: string | null;
  note?: string | null;
  consentMarketing?: boolean;
  active?: boolean;
}): Promise<Res> {
  // ★ D191: เขียนตรงเข้าตาราง ⇒ ด่านกิจการของจอก่อน (RLS ปัดแถวกิจการอื่นเป็น 0 แถวเงียบ ๆ)
  const { supabase, entity, err } = await writer(entityId, "bar.write");
  if (err) return { ok: false, error: err };
  if (!input.name.trim()) return { ok: false, error: "ตั้งชื่อลูกค้าก่อน" };

  const consent = Boolean(input.consentMarketing);
  const row = {
    entity_id: entity,
    name: input.name.trim(),
    nickname: input.nickname?.trim() || null,
    phone: input.phone?.trim() || null,
    tax_id: input.taxId?.trim() || null,
    branch: input.branch?.trim() || null,
    address: input.address?.trim() || null,
    note: input.note?.trim() || null,
    consent_marketing: consent,
    // 🚨 ถอนความยินยอม = ล้างวันที่ ไม่ใช่ค้างไว้
    consent_at: consent ? new Date().toISOString() : null,
    active: input.active !== false,
  };

  if (input.customerId) {
    // ★ ถ้าเคยยินยอมอยู่แล้วและยังยินยอมอยู่ **อย่าเขียนวันที่ทับ** — วันที่ต้องเป็น
    //   ตอนที่ได้รับความยินยอมครั้งแรก ไม่ใช่ตอนที่เผลอกดบันทึกโปรไฟล์
    const { data: cur, error: curErr } = await supabase
      .from("bar_customer")
      .select("consent_marketing, consent_at")
      .eq("entity_id", entity)
      .eq("customer_id", input.customerId)
      .maybeSingle();
    // D245 — อ่านไม่ได้ = ไม่บันทึก (เดิมถือว่าเพิ่งยินยอม แล้วเขียนวันที่ยินยอมครั้งแรกทับ)
    if (curErr) return { ok: false, error: mapDbError(curErr) };
    if (consent && cur?.consent_marketing && cur.consent_at) row.consent_at = cur.consent_at as string;

    const { error } = await supabase
      .from("bar_customer")
      .update(row)
      .eq("entity_id", entity)
      .eq("customer_id", input.customerId);
    if (error) return { ok: false, error: mapDbError(error) };
    revalidatePath("/bar");
    return okOf({ customer_id: input.customerId });
  }

  const customerId = `BC-${Date.now().toString(36).toUpperCase()}`;
  const { error } = await supabase.from("bar_customer").insert({ ...row, customer_id: customerId });
  if (error) return { ok: false, error: mapDbError(error) };
  revalidatePath("/bar");
  return okOf({ customer_id: customerId });
}

/**
 * ลบลูกค้า — PDPA ต้องลบได้จริง ไม่ใช่แค่ปิดธง
 * 🪤 บิลเก่าอ้าง `customer_id` อยู่ · FK เป็น `on delete set null` (0064)
 *    ⇒ บิลไม่หาย แค่ไม่ผูกกับใครแล้ว ซึ่งถูกต้อง — ยอดขายที่เกิดขึ้นจริงต้องไม่หายไปกับคน
 */
export async function deleteCustomerAction(entityId: string, customerId: string): Promise<Res> {
  // ★ D191: เขียนตรงเข้าตาราง ⇒ ด่านกิจการของจอก่อน (RLS ปัดแถวกิจการอื่นเป็น 0 แถวเงียบ ๆ)
  const { supabase, entity, err } = await writer(entityId, "bar.write");
  if (err) return { ok: false, error: err };
  const { error } = await supabase
    .from("bar_customer")
    .delete()
    .eq("entity_id", entity)
    .eq("customer_id", customerId);
  if (error) return { ok: false, error: mapDbError(error) };
  revalidatePath("/bar");
  return { ok: true };
}

/** ปักหมุด/ถอนหมุดเมนูโปรดของลูกค้า */
export async function toggleFavAction(entityId: string, input: {
  customerId: string;
  menuId: string;
  on: boolean;
}): Promise<Res> {
  // ★ D191: เขียนตรงเข้าตาราง ⇒ ด่านกิจการของจอก่อน (RLS ปัดแถวกิจการอื่นเป็น 0 แถวเงียบ ๆ)
  const { supabase, entity, err } = await writer(entityId, "bar.write");
  if (err) return { ok: false, error: err };
  if (input.on) {
    const { error } = await supabase
      .from("bar_customer_fav")
      .insert({ entity_id: entity, customer_id: input.customerId, menu_id: input.menuId });
    // ปักซ้ำ = ไม่ใช่ความผิดพลาด (23505 = มีอยู่แล้ว)
    if (error && error.code !== "23505") return { ok: false, error: mapDbError(error) };
  } else {
    const { error } = await supabase
      .from("bar_customer_fav")
      .delete()
      .eq("entity_id", entity)
      .eq("customer_id", input.customerId)
      .eq("menu_id", input.menuId);
    if (error) return { ok: false, error: mapDbError(error) };
  }
  revalidatePath("/bar");
  return { ok: true };
}

/** การ์ดลูกค้า — เมนูโปรด + ประวัติที่เคยสั่ง (เรียงล่าสุดก่อน) */
export async function customerCardAction(entityId: string, customerId: string, limit: number = LIST_STEP.barCustomerSales): Promise<Res> {
  const entity = screenEntity(entityId);
  if (!entity) return { ok: false, error: NO_ENTITY };
  const supabase = await createClient();

  const favs = await supabase
    .from("bar_customer_fav")
    .select("menu_id")
    .eq("entity_id", entity)
    .eq("customer_id", customerId);
  if (favs.error) return { ok: false, error: mapDbError(favs.error) };

  try {
    /**
     * 🐛 D202 — เดิม "มา N ครั้ง · ยอดสะสม" คิดจาก 50 บิลล่าสุดที่โหลด ⇒ ลูกค้าประจำเกิน 50 ครั้ง ตัวเลขผิด (ค้างที่ 50)
     *    ⇒ จำนวนครั้ง + ยอดสะสม อ่านจาก**ทุกบิล** (แค่ 1 คอลัมน์ แบ่งหน้า) · รายการ "เคยสั่ง" ยังโหลดทีละ 50 บิล + ปุ่มโหลดเพิ่ม
     */
    const allTotals = await fetchAllRows<{ grand_total: number | string | null }>(async (from, to) => {
      const { data, error, count } = await supabase
        .from("bar_sale")
        .select("grand_total", from === 0 ? { count: "exact" } : undefined)
        .eq("entity_id", entity)
        .eq("customer_id", customerId)
        .eq("status", "ปกติ")
        .order("sale_no", { ascending: true })
        .range(from, to);
      return { data: (data ?? []) as { grand_total: number | string | null }[], error: error ? { message: mapDbError(error) } : null, count };
    }, { label: "ยอดสะสมของลูกค้า" });
    const visits = allTotals.length;
    const spend = Math.round(allTotals.reduce((s, r) => s + (Number(r.grand_total) || 0), 0) * 100) / 100;

    const { rows: sales, hasMore } = await fetchUpTo<Record<string, unknown>>(async (from, to) => {
      const { data, error } = await supabase
        .from("bar_sale")
        .select("sale_no, business_date, grand_total, status")
        .eq("entity_id", entity)
        .eq("customer_id", customerId)
        .eq("status", "ปกติ")
        .order("closed_at", { ascending: false })
        .order("sale_no", { ascending: false })
        .range(from, to);
      return { data: (data ?? []) as Record<string, unknown>[], error: error ? { message: mapDbError(error) } : null };
    }, Math.max(LIST_STEP.barCustomerSales, Math.floor(limit)));

    const saleNos = sales.map((s) => s.sale_no as string);
    const lines: Record<string, unknown>[] = [];
    for (let i = 0; i < saleNos.length; i += 150) {
      const chunk = saleNos.slice(i, i + 150);
      lines.push(
        ...(await fetchAllRows<Record<string, unknown>>(async (from, to) => {
          const { data, error, count } = await supabase
            .from("bar_sale_item")
            .select("sale_no, line_no, menu_id, menu_name, qty, voided_at", from === 0 ? { count: "exact" } : undefined)
            .eq("entity_id", entity)
            .in("sale_no", chunk)
            .order("sale_no", { ascending: true })
            .order("line_no", { ascending: true })
            .range(from, to);
          return { data: (data ?? []) as Record<string, unknown>[], error: error ? { message: mapDbError(error) } : null, count };
        }, { label: "รายการที่ลูกค้าเคยสั่ง" })),
      );
    }

    return okOf({ favMenuIds: (favs.data ?? []).map((f) => f.menu_id as string), sales, lines, visits, spend, hasMore });
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "โหลดการ์ดลูกค้าไม่สำเร็จ" };
  }
}

/** ยอดขายในช่วง — ใช้ทำแดชบอร์ด · อ่านค่าที่ **แช่ไว้ในบิล** เท่านั้น (D75) */
export async function dashboardAction(
  entityId: string,
  input: { from: string | null; to: string | null; prev?: { from: string; to: string } },
): Promise<Res> {
  const entity = screenEntity(entityId);
  if (!entity) return { ok: false, error: NO_ENTITY };
  // D201 — ตัวเลือกช่วงเวลาตัวกลาง: "ทั้งหมด" = from/to เป็น null (ไม่จำกัด)
  const rangeErr = isoRangeError(input.from, input.to);
  if (rangeErr) return { ok: false, error: rangeErr };
  const supabase = await createClient();

  /**
   * 🐛 D201 — เดิมอ่านแบบไม่แบ่งหน้า ⇒ PostgREST ส่งให้ไม่เกิน 1,000 แถว แล้ว**ตัดที่เหลือทิ้งเงียบ ๆ**
   *    (ร้านที่ขายเกินพันบิล/เดือน ยอดแดชบอร์ดขาดโดยไม่มีอะไรฟ้อง · "ปีนี้/ทั้งหมด" ชนแน่)
   *    ⇒ ทุกตารางที่โตตามเวลาอ่านผ่าน fetchAllRows (ตรวจยอดกับ count · ไม่ครบ = ฟ้อง ไม่ใช่โชว์ยอดขาด)
   */
  const ranged = <Q extends { gte: (c: string, v: string) => Q; lte: (c: string, v: string) => Q }>(q: Q, col: string, r: { from: string | null; to: string | null }) => {
    let x = q;
    if (r.from) x = x.gte(col, r.from);
    if (r.to) x = x.lte(col, r.to);
    return x;
  };
  const SALE_COLS = "sale_no, status, business_date, channel, method, grand_total, cost_total";
  const readSales = (r: { from: string | null; to: string | null }, label: string) =>
    fetchAllRows<Record<string, unknown>>(async (from, to) => {
      const q = ranged(
        supabase.from("bar_sale").select(SALE_COLS, from === 0 ? { count: "exact" } : undefined).eq("entity_id", entity),
        "business_date",
        r,
      );
      const { data, error, count } = await q.order("sale_no", { ascending: true }).range(from, to);
      return { data: data ?? [], error: error ? { message: mapDbError(error) } : null, count };
    }, { label });

  try {
    const sales = await readSales(input, "ยอดขาย");

    /**
     * D115 — ช่วงก่อนหน้า (ไว้เทียบ ▲▼ %) · ดึงแค่ยอดที่แช่ไว้ ไม่ดึงรายการเมนู
     * 🚨 อ่านพลาดต้องฟ้อง ไม่ใช่เทียบกับศูนย์ (= ทุกตัวขึ้น "ไม่มีข้อมูลเทียบ" เงียบ ๆ · D89)
     * ★ D201 — "ทั้งหมด" ไม่มีช่วงก่อนหน้า (หน้าจอไม่ส่ง prev)
     */
    const prevSales = input.prev ? await readSales(input.prev, "ยอดขายช่วงก่อน") : [];

    // รายการเมนูของบิลในช่วง — ★ D201 ส่ง sale_no ทีละก้อน (in(...) ยาวเกินขนาด URL เมื่อบิลเยอะ) + แบ่งหน้า
    const saleNos = sales.map((s) => s.sale_no as string);
    const lines: Record<string, unknown>[] = [];
    for (let i = 0; i < saleNos.length; i += 150) {
      const chunk = saleNos.slice(i, i + 150);
      lines.push(
        ...(await fetchAllRows<Record<string, unknown>>(async (from, to) => {
          const { data, error, count } = await supabase
            .from("bar_sale_item")
            .select("sale_no, line_no, menu_id, menu_name, qty, amount, cost, voided_at", from === 0 ? { count: "exact" } : undefined)
            .eq("entity_id", entity)
            .in("sale_no", chunk)
            .order("sale_no", { ascending: true })
            .order("line_no", { ascending: true })
            .range(from, to);
          return { data: data ?? [], error: error ? { message: mapDbError(error) } : null, count };
        }, { label: "รายการเมนูที่ขาย" })),
      );
    }

    const posts = await fetchAllRows<Record<string, unknown>>(async (from, to) => {
      const q = ranged(
        supabase.from("bar_post").select("post_date, status, tx_ids, totals, posted_at", from === 0 ? { count: "exact" } : undefined).eq("entity_id", entity).eq("status", "ปกติ"),
        "post_date",
        input,
      );
      const { data, error, count } = await q.order("post_date", { ascending: true }).range(from, to);
      return { data: data ?? [], error: error ? { message: mapDbError(error) } : null, count };
    }, { label: "การลงบัญชีรายวัน" });

    // 🐛 D249 — เดิมไม่แบ่งหน้า: ลูกค้าเกิน 1,000 คน รายชื่อ "ไม่ได้มานาน" ขาดเงียบ ๆ
    const customers = await fetchAllRows<Record<string, unknown>>(async (from, to) => {
      const { data, error, count } = await supabase
        .from("bar_customer")
        .select("customer_id, name, last_seen, visits, spend_total", from === 0 ? { count: "exact" } : undefined)
        .eq("entity_id", entity)
        .eq("active", true)
        .order("customer_id", { ascending: true })
        .range(from, to);
      return { data: data ?? [], error: error ? { message: mapDbError(error) } : null, count };
    }, { label: "ลูกค้าบาร์" });

    /**
     * 🐛 **เจอตอนเทสในเบราว์เซอร์ 2026-09-12** — บิลที่ยังเปิดอยู่ **ยังไม่มี `business_date`**
     *    (เซ็ตตอนปิดบิลเท่านั้น) → `gte/lte` ข้างบนคัดทิ้งหมด เพราะ null เทียบไม่ผ่านทั้งสองข้าง
     *    ⇒ ตัวนับบิลเปิดเป็น **0 เสมอ** และแถบเตือน "ยังไม่นับเป็นยอดขาย" ไม่เคยขึ้นเลย
     *    ซึ่งเป็นแถบที่ใส่ไว้เพื่อกันคนสงสัยว่ายอดหายไปไหนพอดี (ตระกูล D74/D77 —
     *    ของมีครบทุกชั้น ขาดชั้นที่เอามาใช้จริง)
     * ⇒ นับแยกโดย **ไม่กรองวันที่** เพราะบิลเปิดค้างไม่ได้สังกัดวันไหนจนกว่าจะปิด
     */
    const openBills = await supabase
      .from("bar_sale")
      .select("sale_no", { count: "exact", head: true })
      .eq("entity_id", entity)
      .eq("status", "เปิดอยู่");
    if (openBills.error) return { ok: false, error: mapDbError(openBills.error) };

    // D129 — ทุนที่ใช้ในห้องทดลอง (แยกบรรทัด · ไม่หักจากกำไรขั้นต้นของการขาย)
    const [labUses, labCats] = await Promise.all([
      fetchAllRows<Record<string, unknown>>(async (from, to) => {
        const q = ranged(
          supabase.from("bar_lab_use").select("use_id, business_date, category_id, cost_total", from === 0 ? { count: "exact" } : undefined).eq("entity_id", entity),
          "business_date",
          input,
        );
        const { data, error, count } = await q.order("use_id", { ascending: true }).range(from, to);
        return { data: data ?? [], error: error ? { message: mapDbError(error) } : null, count };
      }, { label: "ห้องทดลอง" }),
      supabase.from("bar_lab_category").select("category_id, name, sort, is_system").eq("entity_id", entity),
    ]);
    if (labCats.error) return { ok: false, error: mapDbError(labCats.error) };

    // D224 — ใบกำกับภาษีเต็มรูปต่อวันขาย (ป้าย "เต็มรูป n ใบ" ในตารางรายวัน) · อ่านพลาดต้องฟ้อง (D89)
    const taxFull = await fetchAllRows<Record<string, unknown>>(async (from, to) => {
      const q = ranged(
        supabase.from("bar_tax_invoice").select("tax_no, issue_date, status", from === 0 ? { count: "exact" } : undefined).eq("entity_id", entity).eq("status", "ปกติ"),
        "issue_date",
        input,
      );
      const { data, error, count } = await q.order("tax_no", { ascending: true }).range(from, to);
      return { data: data ?? [], error: error ? { message: mapDbError(error) } : null, count };
    }, { label: "ใบกำกับภาษีเต็มรูป" });

    // D228 — ใบลดหนี้ตามวันที่ออก (บรรทัด "ใบลดหนี้ −xxx" ในตารางรายวัน + สรุปช่วง) · อ่านพลาดต้องฟ้อง (D89)
    const creditNotes = await fetchAllRows<Record<string, unknown>>(async (from, to) => {
      const q = ranged(
        supabase.from("bar_credit_note").select("cn_no, cn_date, total_amount, status", from === 0 ? { count: "exact" } : undefined).eq("entity_id", entity).eq("status", "ปกติ"),
        "cn_date",
        input,
      );
      const { data, error, count } = await q.order("cn_no", { ascending: true }).range(from, to);
      return { data: data ?? [], error: error ? { message: mapDbError(error) } : null, count };
    }, { label: "ใบลดหนี้" });
    // D228 — ใบลดหนี้ปกติตามวันที่ใบกำกับเดิม (ปุ่ม "ถอน" ของวันนั้นเทา + เหตุผลบนจอ · ฝาแฝดด่าน fn_bar_unpost_day)
    const cnByRef = await fetchAllRows<Record<string, unknown>>(async (from, to) => {
      const q = ranged(
        supabase.from("bar_credit_note").select("cn_no, ref_date, status", from === 0 ? { count: "exact" } : undefined).eq("entity_id", entity).eq("status", "ปกติ"),
        "ref_date",
        input,
      );
      const { data, error, count } = await q.order("cn_no", { ascending: true }).range(from, to);
      return { data: data ?? [], error: error ? { message: mapDbError(error) } : null, count };
    }, { label: "ใบลดหนี้ตามวันที่ใบเดิม" });

    return okOf({
      taxFull,
      creditNotes,
      cnByRef,
      labUses,
      labCats: labCats.data ?? [],
      sales,
      prevSales,
      lines,
      posts,
      customers,
      openBills: openBills.count ?? 0,
    });
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "โหลดข้อมูลไม่สำเร็จ" };
  }
}

/**
 * ลงบัญชียอดขายรายวัน — **จุดเชื่อมเดียวกับระบบเดิม**
 * 🚨 บัญชีรับเงินและหมวดรายรับต้องตั้งไว้ก่อน — ไม่เดาให้
 */
export async function postDayAction(entityId: string, date: string): Promise<Res> {
  const entity = screenEntity(entityId);
  if (!entity) return { ok: false, error: NO_ENTITY };
  const supabase = await createClient();
  // ★ D191: ค่าตั้งบาร์เป็นของกิจการ — อ่านของกิจการของจอ (ของกิจการอื่น = บัญชีผิดบริษัท)
  //   🚨 D89: อ่านไม่ได้ ≠ ยังไม่ได้ตั้ง (เดิมทิ้ง error แล้วบอก "ยังไม่ได้ตั้งบัญชี" ผิดเรื่อง)
  let rows: Awaited<ReturnType<typeof readSettings>>;
  try {
    rows = await readSettings(supabase, ["bar_revenue_account", "bar_income_cat"], entity);
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
  const account = settingValue(rows, "bar_revenue_account") || undefined;
  const category = settingValue(rows, "bar_income_cat") || undefined;
  if (!account) {
    return { ok: false, error: "ยังไม่ได้ตั้งบัญชีที่รายได้บาร์เข้า — ไปตั้งที่แท็บ ตั้งค่าบาร์ ก่อน" };
  }
  return rpc("fn_bar_post_day", {
    p_entity: entity,
    p_date: date,
    p_account: account,
    p_category: category || "รายได้บาร์",
  });
}

export async function unpostDayAction(entityId: string, date: string): Promise<Res> {
  const entity = screenEntity(entityId);
  if (!entity) return { ok: false, error: NO_ENTITY };
  return rpc("fn_bar_unpost_day", { p_entity: entity, p_date: date });
}

/**
 * ส่งออกรายชื่อลูกค้าที่ยินยอมให้โรงกลั่นติดต่อ (CSV)
 *
 * 🚨 **เฉพาะแถวที่ `consent_marketing = true`** — เป็น *การส่งมอบที่มองเห็นได้ ไม่ใช่ท่อลับ*
 *    ผู้ใช้กดเอง รู้ตัวว่ากำลังส่งอะไรให้ใคร · ไม่มี query ข้ามกิจการที่ไหนในระบบ
 */
export async function exportConsentedAction(entityId: string): Promise<Res> {
  const entity = screenEntity(entityId);
  if (!entity) return { ok: false, error: NO_ENTITY };
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("bar_customer")
    .select("name, nickname, phone, note, consent_at, last_seen, visits")
    .eq("entity_id", entity)
    .eq("consent_marketing", true)
    .order("name");
  if (error) return { ok: false, error: mapDbError(error) };
  return okOf(data ?? []);
}

/** ประวัติความเคลื่อนไหวสต็อกของวัตถุดิบตัวหนึ่ง */
export async function itemMovesAction(entityId: string, itemId: string, limit: number = LIST_STEP.barItemHistory): Promise<Res> {
  const entity = screenEntity(entityId);
  if (!entity) return { ok: false, error: NO_ENTITY };
  const supabase = await createClient();
  // D202 — ปุ่ม "โหลดเพิ่ม" ทีละ 100 · { rows, hasMore }
  try {
    return okOf(await fetchUpTo<Record<string, unknown>>(async (from, to) => {
      const { data, error } = await supabase
        .from("bar_move")
        .select("id, moved_at, delta, qty_after, reason, ref_no, note, counted_at")
        .eq("entity_id", entity)
        .eq("item_id", itemId)
        .order("moved_at", { ascending: false })
        .order("id", { ascending: false })
        .range(from, to);
      return { data: (data ?? []) as Record<string, unknown>[], error: error ? { message: mapDbError(error) } : null };
    }, Math.max(LIST_STEP.barItemHistory, Math.floor(limit))));
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "โหลดประวัติไม่สำเร็จ" };
  }
}

/**
 * ประวัติราคารับของของวัตถุดิบตัวหนึ่ง (D126) — อ่าน `bar_receive` ที่เก็บมาตั้งแต่ 0064
 * 🚨 **เฉพาะคนที่เห็นต้นทุน (`bar.config`)** — ตรวจที่นี่ ไม่ใช่ซ่อนปุ่มอย่างเดียว
 *    หลักเดียวกับ `stripCost()` ใน data.ts: พนักงานบาร์ต้องไม่ได้รับตัวเลขราคาตั้งแต่ชั้นข้อมูล
 */
export async function itemReceivesAction(entityId: string, itemId: string, limit: number = LIST_STEP.barItemHistory): Promise<Res> {
  if (!can(await currentRole(), "bar.config")) return { ok: false, error: "ไม่มีสิทธิ์ดูราคาต้นทุน" };
  const entity = screenEntity(entityId);
  if (!entity) return { ok: false, error: NO_ENTITY };
  const supabase = await createClient();
  // D202 — ปุ่ม "โหลดเพิ่ม" ทีละ 100 · { rows, hasMore }
  let got: { rows: Record<string, unknown>[]; hasMore: boolean };
  try {
    got = await fetchUpTo<Record<string, unknown>>(async (from, to) => {
      const { data, error } = await supabase
        .from("bar_receive")
        .select("id, doc_date, qty_pack, qty, cost_total, source, note")
        .eq("entity_id", entity)
        .eq("item_id", itemId)
        .order("doc_date", { ascending: false })
        .order("id", { ascending: false })
        .range(from, to);
      return { data: (data ?? []) as Record<string, unknown>[], error: error ? { message: mapDbError(error) } : null };
    }, Math.max(LIST_STEP.barItemHistory, Math.floor(limit)));
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "โหลดประวัติราคาไม่สำเร็จ" };
  }
  const rows: ReceiveRecord[] = got.rows.map((r) => ({
    id: Number(r.id),
    docDate: String(r.doc_date),
    qtyPack: r.qty_pack === null ? null : Number(r.qty_pack),
    qty: Number(r.qty),
    costTotal: Number(r.cost_total),
    source: (r.source as string) ?? null,
    note: (r.note as string) ?? null,
  }));
  return okOf({ rows, hasMore: got.hasMore });
}

export async function issueReceiptAction(entityId: string, saleNo: string): Promise<Res> {
  const entity = screenEntity(entityId);
  if (!entity) return { ok: false, error: NO_ENTITY };
  return rpc("fn_bar_issue_receipt", { p_entity: entity, p_sale_no: saleNo });
}

export async function voidSaleAction(entityId: string, saleNo: string): Promise<Res> {
  const entity = screenEntity(entityId);
  if (!entity) return { ok: false, error: NO_ENTITY };
  return rpc("fn_bar_void_sale", { p_entity: entity, p_sale_no: saleNo });
}

/**
 * โหลดข้อมูลทั้งหน้าใหม่ — ของกิจการของจอ (ไม่ใช่กิจการที่เลือกตอนนี้)
 * 🚨 D247 — ถามด่านกิจการก่อน: จอค้างกิจการเก่าอ่านได้ 0 แถวเงียบ ๆ (RLS) ⇒ เดิมทั้งจอว่าง
 *    และหน้าขายจะเข้าใจว่า "บิลถูกปิดจากอีกเครื่อง" — ตอนนี้โหลดเองบ่อยขึ้น (กลับเข้าแอป/ดึงลง) ยิ่งเจอง่าย
 * ★ คืนผล ไม่โยน — ข้อความไทยที่โยนจาก action ไปไม่ถึงจอตอน production (D245)
 */
export async function reloadBarAction(entityId: string): Promise<{ ok: true; data: BarBoot } | { ok: false; error: string }> {
  const { err } = await reader(entityId);
  if (err) return { ok: false, error: err };
  try {
    return { ok: true, data: await getBarBootstrap(entityId) };
  } catch (e) {
    return { ok: false, error: thrownText(e) };
  }
}

/**
 * บันทึกค่าตั้งค่าของบาร์ — **ของกิจการของจอ** (D191 · ค่าตั้งบาร์เป็นต่อกิจการ · 0120)
 * 🪤 `app_settings` มี CHECK whitelist + CHECK ต่อกิจการ และ `app_setting_cap()` คุมสิทธิ์รายคีย์ (bar_* = bar.config)
 * 🚨 ด่านกิจการของจอก่อน — แท็บค้างจอกิจการ A แล้วกดบันทึก ต้องไม่ไปลบ/เขียนค่าตั้งของกิจการ B
 *    (พร้อมเพย์/บัญชีรับเงินของบาร์ผิดกิจการ = เงินเข้าผิดบริษัท)
 * ★ ค่าที่เป็นลิสต์ (`bar_channels`) ลบทั้งชุดแล้วเขียนใหม่ · ค่าเดี่ยวลบแถวเดิมก่อน insert (ว่าง = ลบอย่างเดียว)
 * ★ เลิกช่อง "กิจการของบาร์" (bar_entity) — ยุบแล้ว (Q9) บาร์ = กิจการที่เลือกบนแถบบน
 */
export async function saveBarSettingsAction(entityId: string, input: {
  promptPayType?: string;
  promptPayId?: string;
  channels?: string[];
  dayStart?: string;
  dayEnd?: string;
  roundCash?: boolean;
  blockNegative?: boolean;
  footer?: string;
  revenueAccount?: string;
  cashAccount?: string;
  incomeCat?: string;
  /** ผังหน้าตาบิล — เก็บเป็น JSON ก้อนเดียว (ดูเหตุผลใน migration 0070) */
  layout?: unknown;
}): Promise<Res> {
  const { supabase, entity, err } = await writer(entityId, "bar.config");
  if (err) return { ok: false, error: err };

  const singles: [BarSettingKind, string | undefined][] = [
    ["bar_promptpay_type", input.promptPayType],
    ["bar_promptpay_id", input.promptPayId],
    ["bar_day_start", input.dayStart],
    ["bar_day_end", input.dayEnd],
    ["bar_round_cash", input.roundCash === undefined ? undefined : input.roundCash ? "1" : "0"],
    ["bar_block_negative", input.blockNegative === undefined ? undefined : input.blockNegative ? "1" : "0"],
    ["bar_receipt_footer", input.footer],
    ["bar_revenue_account", input.revenueAccount],
    ["bar_cash_account", input.cashAccount],
    ["bar_income_cat", input.incomeCat],
    ["bar_receipt_layout", input.layout === undefined ? undefined : JSON.stringify(input.layout)],
  ];

  for (const [kind, value] of singles) {
    if (value === undefined) continue;
    const e = await saveEntitySetting(supabase, entity, kind, value);
    if (e) return { ok: false, error: e };
  }

  if (input.channels) {
    const e = await saveEntitySettingList(supabase, entity, "bar_channels", input.channels);
    if (e) return { ok: false, error: e };
  }

  // D205 — ผังบิลบันทึกแล้ว ⇒ เก็บกวาดรูปโลโก้บิลที่อัปไว้แต่ไม่ได้ใช้ (หลังบันทึกสำเร็จเท่านั้น · ล้มเงียบ)
  if (input.layout !== undefined) {
    const logo = (input.layout as { logoUrl?: unknown } | null)?.logoUrl;
    await cleanupLogoFiles(supabase, { entityId: entity, purpose: "bar", keepUrl: typeof logo === "string" ? logo : null });
  }

  revalidatePath("/bar");
  return { ok: true };
}

// ── D127: เหล้าประจำบ้าน · ชุดตกแต่ง · วัตถุดิบใช้บ่อย (การ์ดในแท็บตั้งค่าบาร์) ──────────────
// ★ ด่านจริงอยู่ใน RPC (ทั้งชุดเป็น transaction เดียว · ตรวจชื่อซ้ำ/ขวดหาย/ลบช่องที่มีสูตรอ้าง/หน่วยไม่ตรง)
//   หน้าจอตรวจด้วยฟังก์ชันใน lib/bar ก่อนกด (golden B23/B24) — ที่นี่แค่ส่งต่อ

/** บันทึกช่องเหล้าประจำบ้านทั้งชุด (ลำดับ = ลำดับในลิสต์) */
export async function saveHouseSlotsAction(entityId: string, rows: SlotDraft[]): Promise<Res> {
  const entity = screenEntity(entityId);
  if (!entity) return { ok: false, error: NO_ENTITY };
  return rpc("fn_bar_save_house_slots", {
    p_entity: entity,
    p_slots: rows.map((r) => ({ slot_id: r.slotId || null, name: r.name.trim(), item_id: r.itemId || null })),
  });
}

/** บันทึกชุดตกแต่งทั้งชุด (ลำดับ = ลำดับในลิสต์) */
export async function saveGarnishesAction(entityId: string, rows: GarnishDraft[]): Promise<Res> {
  const entity = screenEntity(entityId);
  if (!entity) return { ok: false, error: NO_ENTITY };
  return rpc("fn_bar_save_garnishes", {
    p_entity: entity,
    // D131: qty_unit = หน่วยที่จำนวนนี้ถูกพิมพ์ไว้ — RPC ปฏิเสธถ้าไม่ตรงกับหน่วยของวัตถุดิบ
    p_rows: rows.map(garnishPayload),
  });
}

/** วัตถุดิบใช้บ่อย — ลำดับ item_id ทั้งชุด · ตัวที่ไม่อยู่ในลำดับ = ถอดหมุด */
export async function savePinsAction(entityId: string, itemIds: string[]): Promise<Res> {
  const entity = screenEntity(entityId);
  if (!entity) return { ok: false, error: NO_ENTITY };
  return rpc("fn_bar_save_pins", { p_entity: entity, p_items: itemIds });
}

// ── D129: ห้องทดลอง (ลองชงสูตรใหม่ · ใช้ทำคอนเทนต์) ──────────────────────────────
// ★ การเขียนทุกอย่างผ่าน RPC definer ใน 0091 (ตารางไม่มี policy เขียน) — ที่นี่แค่ส่งต่อ
// 🚨 ตัวเลขทุนส่งให้เฉพาะคนที่มี bar.config — พนักงานบาร์ได้ 0 ตั้งแต่ชั้นนี้ (ไม่ใช่ซ่อนด้วย CSS · D96)

/** ข้อมูลห้องทดลองทั้งหมดของกิจการบาร์ (หมวด · การ์ดสูตร · รายการพร้อมบรรทัด) */
export async function labDataAction(entityId: string): Promise<Res> {
  const entity = screenEntity(entityId);
  if (!entity) return { ok: false, error: NO_ENTITY };
  const supabase = await createClient();
  const canSeeCost = can(await currentRole(), "bar.config");
  const { data: auth } = await supabase.auth.getUser();
  try {
    const [cats, recipes, uses, lines] = await Promise.all([
      supabase.from("bar_lab_category").select("category_id, name, sort, is_system").eq("entity_id", entity)
        .order("sort").order("category_id"),
      supabase.from("bar_lab_recipe").select("recipe_id, name, status, menu_id, created_at").eq("entity_id", entity),
      fetchAllRows<Record<string, unknown>>(
        async (from, to) => {
          const { data, error, count } = await supabase
            .from("bar_lab_use")
            .select("use_id, used_at, business_date, category_id, recipe_id, round_no, glasses, event_name, note, cost_total, created_by",
              { count: from === 0 ? "exact" : undefined })
            .eq("entity_id", entity)
            .order("use_id")
            .range(from, to);
          return { data, error, count };
        },
        { label: "รายการห้องทดลอง" },
      ),
      fetchAllRows<Record<string, unknown>>(
        async (from, to) => {
          const { data, error, count } = await supabase
            .from("bar_lab_use_line")
            .select("use_id, line_no, kind, item_id, slot_id, garnish_id, garnish_qty, menu_id, lab_recipe_id, label, unit, qty, cost",
              { count: from === 0 ? "exact" : undefined })
            .eq("entity_id", entity)
            .order("use_id")
            .order("line_no")
            .range(from, to);
          return { data, error, count };
        },
        { label: "บรรทัดห้องทดลอง" },
      ),
    ]);
    // 🚨 อ่านไม่ได้ ≠ ไม่มีข้อมูล (D89)
    if (cats.error) return { ok: false, error: mapDbError(cats.error) };
    if (recipes.error) return { ok: false, error: mapDbError(recipes.error) };
    const cost = (v: unknown) => (canSeeCost ? Number(v) || 0 : 0);
    const byUse = new Map<string, unknown[]>();
    for (const l of lines) {
      const k = l.use_id as string;
      const list = byUse.get(k) ?? [];
      list.push({
        lineNo: Number(l.line_no),
        kind: l.kind,
        itemId: (l.item_id as string) ?? null,
        slotId: (l.slot_id as string) ?? null,
        garnishId: (l.garnish_id as string) ?? null,
        garnishQty: l.garnish_qty == null ? null : Number(l.garnish_qty),
        menuId: (l.menu_id as string) ?? null,
        labRecipeId: (l.lab_recipe_id as string) ?? null,
        label: l.label,
        unit: (l.unit as string) ?? null,
        qty: Number(l.qty),
        cost: cost(l.cost),
      });
      byUse.set(k, list);
    }
    return okOf({
      me: auth.user?.id ?? null,
      canSeeCost,
      categories: (cats.data ?? []).map((c) => ({
        categoryId: c.category_id, name: c.name, sort: Number(c.sort), isSystem: Boolean(c.is_system),
      })),
      recipes: (recipes.data ?? []).map((r) => ({
        recipeId: r.recipe_id, name: r.name, status: r.status, menuId: r.menu_id ?? null, createdAt: r.created_at,
      })),
      uses: uses.map((u) => ({
        useId: u.use_id,
        usedAt: u.used_at,
        businessDate: u.business_date,
        categoryId: u.category_id,
        recipeId: u.recipe_id ?? null,
        roundNo: u.round_no == null ? null : Number(u.round_no),
        glasses: u.glasses == null ? null : Number(u.glasses),
        eventName: u.event_name ?? null,
        note: u.note ?? null,
        costTotal: cost(u.cost_total),
        createdBy: u.created_by ?? null,
        lines: byUse.get(u.use_id as string) ?? [],
      })),
    });
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "อ่านข้อมูลห้องทดลองไม่สำเร็จ" };
  }
}

/** บรรทัดสูตร (ขวดตรง/ช่อง House/ชุดตกแต่ง) → รูปที่ RPC รับ — ตัวเดียวกับบันทึกเมนู */
const recipeArg = (recipe: BarRecipeLine[]) => recipeRpcLines(recipe);

/** ลองชง 1 รอบ — recipeId ว่าง = สูตรใหม่ */
export async function labRoundAction(entityId: string, input: {
  recipeId: string | null;
  name: string;
  glasses: number;
  recipe: BarRecipeLine[];
  note?: string | null;
  /** รอบขายของร้าน — วันขายคิดฝั่ง TS (golden B6) แบบเดียวกับตอนปิดบิล */
  window?: SaleWindow | null;
}): Promise<Res> {
  const entity = screenEntity(entityId);
  if (!entity) return { ok: false, error: NO_ENTITY };
  return rpc("fn_bar_lab_round", {
    p_entity: entity,
    p_recipe_id: input.recipeId || null,
    p_name: input.name.trim(),
    p_glasses: input.glasses,
    p_lines: recipeArg(input.recipe),
    p_note: input.note?.trim() || null,
    p_business_date: businessDate(new Date(), input.window ?? null),
  });
}

/** ใช้เมนูที่มี / สูตรทดลอง / วัตถุดิบเดี่ยว (คอนเทนต์ และหมวดอื่น ๆ) */
export async function labUseAction(entityId: string, input: {
  categoryId: string;
  eventName?: string | null;
  note?: string | null;
  menus: { menuId: string; qty: number }[];
  recipes: { recipeId: string; qty: number }[];
  items: { itemId: string; qty: number }[];
  window?: SaleWindow | null;
}): Promise<Res> {
  const entity = screenEntity(entityId);
  if (!entity) return { ok: false, error: NO_ENTITY };
  return rpc("fn_bar_lab_use", {
    p_entity: entity,
    p_category_id: input.categoryId,
    p_event: input.eventName?.trim() || null,
    p_note: input.note?.trim() || null,
    p_menus: input.menus.map((m) => ({ menu_id: m.menuId, qty: m.qty })),
    p_recipes: input.recipes.map((r) => ({ recipe_id: r.recipeId, qty: r.qty })),
    p_items: input.items.map((i) => ({ item_id: i.itemId, qty: i.qty })),
    p_business_date: businessDate(new Date(), input.window ?? null),
  });
}

export async function labDeleteUseAction(entityId: string, useId: string): Promise<Res> {
  const entity = screenEntity(entityId);
  if (!entity) return { ok: false, error: NO_ENTITY };
  return rpc("fn_bar_lab_delete_use", { p_entity: entity, p_use_id: useId });
}

export async function labUpdateUseAction(entityId: string, input: { useId: string; note: string; eventName?: string | null }): Promise<Res> {
  const entity = screenEntity(entityId);
  if (!entity) return { ok: false, error: NO_ENTITY };
  return rpc("fn_bar_lab_update_use", {
    p_entity: entity, p_use_id: input.useId, p_note: input.note, p_event: input.eventName ?? null,
  });
}

export async function labUpdateRecipeAction(entityId: string, input: { recipeId: string; name: string; status: string }): Promise<Res> {
  const entity = screenEntity(entityId);
  if (!entity) return { ok: false, error: NO_ENTITY };
  return rpc("fn_bar_lab_update_recipe", {
    p_entity: entity, p_recipe_id: input.recipeId, p_name: input.name, p_status: input.status,
  });
}

/** ส่งขึ้นเมนูขาย — ข้อมูลชุดเดียวกับ saveMenuAction แล้วผูกการ์ดสูตร (transaction เดียวใน SQL) */
export async function labPromoteAction(entityId: string, recipeId: string, input: Parameters<typeof saveMenuAction>[1]): Promise<Res> {
  const entity = screenEntity(entityId);
  if (!entity) return { ok: false, error: NO_ENTITY };
  if (!input.name.trim()) return { ok: false, error: "ตั้งชื่อเมนูก่อน" };
  return rpc("fn_bar_lab_promote", {
    p_entity: entity,
    p_recipe_id: recipeId,
    p_menu: {
      menu_id: null,
      name: input.name.trim(),
      price: input.price,
      category_id: input.categoryId || null,
      fixed_cost: input.fixedCost ?? null,
      method: input.method?.trim() || null,
      glass: input.glass?.trim() || null,
      note: input.note?.trim() || null,
      created_for: input.createdFor || null,
    },
    p_recipe: recipeArg(input.recipe),
  });
}

export async function labAddCategoryAction(entityId: string, name: string): Promise<Res> {
  const entity = screenEntity(entityId);
  if (!entity) return { ok: false, error: NO_ENTITY };
  return rpc("fn_bar_lab_add_category", { p_entity: entity, p_name: name });
}

export async function labSaveCategoriesAction(entityId: string, rows: { categoryId: string; name: string }[]): Promise<Res> {
  const entity = screenEntity(entityId);
  if (!entity) return { ok: false, error: NO_ENTITY };
  return rpc("fn_bar_lab_save_categories", {
    p_entity: entity,
    p_rows: rows.map((r) => ({ category_id: r.categoryId, name: r.name.trim() })),
  });
}

// ── D130: ของทำเองในร้าน (ไซรัป · infused · cordial) ────────────────────────────
// ★ เขียนผ่าน RPC definer ใน 0092 (ไม่มี policy เขียน) · ทุนส่งให้เฉพาะ bar.config (D96)

/** ของทำเองทั้งหมด (สูตรมาตรฐาน) + ล็อตพร้อมบรรทัด + ธง "ล็อตนี้เป็นการเคลื่อนไหวล่าสุด" (ไว้ยกเลิก) */
export async function prepDataAction(entityId: string): Promise<Res> {
  const entity = screenEntity(entityId);
  if (!entity) return { ok: false, error: NO_ENTITY };
  const supabase = await createClient();
  const canSeeCost = can(await currentRole(), "bar.config");
  const [preps, inputs, batches, lines] = await Promise.all([
    supabase.from("bar_prep").select("item_id, std_yield, note").eq("entity_id", entity),
    supabase.from("bar_prep_input").select("item_id, input_item_id, line_no, qty").eq("entity_id", entity),
    supabase
      .from("bar_prep_batch")
      .select("batch_id, item_id, status, multiplier, started_at, start_date, finish_date, yield_qty, cost_total, receive_id, note")
      .eq("entity_id", entity),
    supabase.from("bar_prep_batch_line").select("batch_id, line_no, input_item_id, label, unit, qty, cost").eq("entity_id", entity),
  ]);
  // 🚨 อ่านไม่ได้ ≠ ไม่มีข้อมูล (D89)
  for (const r of [preps, inputs, batches, lines]) if (r.error) return { ok: false, error: mapDbError(r.error) };

  // การเคลื่อนไหวล่าสุดของของทำเองแต่ละตัว — ล็อตที่เสร็จแล้วยกเลิกย้อนเป๊ะได้เฉพาะตอนเป็นตัวล่าสุด (ตรงกับ fn_bar_prep_cancel)
  const prepIds = (preps.data ?? []).map((p) => p.item_id as string);
  const lastMove = new Map<string, { reason: string; ref: string | null }>();
  const lasts = await Promise.all(
    prepIds.map((id) =>
      // ★ D248 — แถว "นับแล้วตรง" (delta 0) ไม่ขยับยอด ไม่ขวางการยกเลิกล็อต (กติกาเดียวกับ SQL 0145)
      supabase.from("bar_move").select("item_id, reason, ref_no").eq("entity_id", entity).eq("item_id", id).neq("delta", 0)
        .order("id", { ascending: false }).limit(1),
    ),
  );
  for (const r of lasts) {
    if (r.error) return { ok: false, error: mapDbError(r.error) };
    const m = r.data?.[0];
    if (m) lastMove.set(m.item_id as string, { reason: m.reason as string, ref: (m.ref_no as string) ?? null });
  }

  const money = (v: unknown) => (canSeeCost ? Number(v) || 0 : 0);
  const linesOf = new Map<string, unknown[]>();
  for (const l of lines.data ?? []) {
    const list = linesOf.get(l.batch_id as string) ?? [];
    list.push({
      lineNo: Number(l.line_no), inputItemId: l.input_item_id, label: l.label, unit: l.unit ?? null,
      qty: Number(l.qty), cost: money(l.cost),
    });
    linesOf.set(l.batch_id as string, list);
  }
  return okOf({
    canSeeCost,
    preps: (preps.data ?? []).map((p) => ({
      itemId: p.item_id,
      stdYield: Number(p.std_yield),
      note: p.note ?? null,
      inputs: (inputs.data ?? [])
        .filter((i) => i.item_id === p.item_id)
        .map((i) => ({ itemId: i.input_item_id, qty: Number(i.qty), lineNo: Number(i.line_no) })),
    })),
    batches: (batches.data ?? []).map((b) => {
      const last = lastMove.get(b.item_id as string);
      return {
        batchId: b.batch_id,
        itemId: b.item_id,
        status: b.status,
        multiplier: Number(b.multiplier),
        startedAt: b.started_at,
        startDate: b.start_date,
        finishDate: b.finish_date ?? null,
        yieldQty: b.yield_qty == null ? null : Number(b.yield_qty),
        costTotal: money(b.cost_total),
        note: b.note ?? null,
        latest: b.receive_id != null && last?.reason === "รับเข้า" && last.ref === String(b.receive_id),
        lines: linesOf.get(b.batch_id as string) ?? [],
      };
    }),
  });
}

/** ตั้ง/แก้ของทำเอง — itemId ว่าง = สร้างวัตถุดิบใหม่ */
export async function prepSaveAction(entityId: string, input: {
  itemId: string | null;
  name: string;
  unit: string;
  stdYield: number;
  inputs: { itemId: string; qty: number }[];
  note?: string | null;
}): Promise<Res> {
  const entity = screenEntity(entityId);
  if (!entity) return { ok: false, error: NO_ENTITY };
  return rpc("fn_bar_prep_save", {
    p_entity: entity,
    p_item_id: input.itemId || null,
    p_name: input.name.trim(),
    p_unit: input.unit.trim(),
    p_std_yield: input.stdYield,
    p_inputs: input.inputs.map((i) => ({ item_id: i.itemId, qty: i.qty })),
    p_note: input.note?.trim() || null,
  });
}

export async function prepDeleteAction(entityId: string, itemId: string): Promise<Res> {
  const entity = screenEntity(entityId);
  if (!entity) return { ok: false, error: NO_ENTITY };
  return rpc("fn_bar_prep_delete", { p_entity: entity, p_item_id: itemId });
}

/** ทำล็อต — yieldQty มีค่า = ทำเสร็จแล้วเข้าสต็อกเลย · null = เริ่มแช่ */
export async function prepStartAction(entityId: string, input: {
  itemId: string;
  multiplier: number;
  inputs: { itemId: string; qty: number }[];
  yieldQty: number | null;
  note?: string | null;
  window?: SaleWindow | null;
}): Promise<Res> {
  const entity = screenEntity(entityId);
  if (!entity) return { ok: false, error: NO_ENTITY };
  return rpc("fn_bar_prep_start", {
    p_entity: entity,
    p_item_id: input.itemId,
    p_multiplier: input.multiplier,
    p_inputs: input.inputs.map((i) => ({ item_id: i.itemId, qty: i.qty })),
    p_yield: input.yieldQty,
    p_note: input.note?.trim() || null,
    p_business_date: businessDate(new Date(), input.window ?? null),
  });
}

export async function prepFinishAction(entityId: string, input: { batchId: string; yieldQty: number; window?: SaleWindow | null }): Promise<Res> {
  const entity = screenEntity(entityId);
  if (!entity) return { ok: false, error: NO_ENTITY };
  return rpc("fn_bar_prep_finish", {
    p_entity: entity,
    p_batch_id: input.batchId,
    p_yield: input.yieldQty,
    p_business_date: businessDate(new Date(), input.window ?? null),
  });
}

export async function prepCancelAction(entityId: string, batchId: string): Promise<Res> {
  const entity = screenEntity(entityId);
  if (!entity) return { ok: false, error: NO_ENTITY };
  return rpc("fn_bar_prep_cancel", { p_entity: entity, p_batch_id: batchId });
}
