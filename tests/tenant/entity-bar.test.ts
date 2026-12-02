import { describe, it, expect, beforeAll, afterAll } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  assertTestEnv, cleanupTestTenants, seedTenant, signIn, seedUser, admin, type Tenant,
} from "./harness";
import { ENTITY_HEADER, ENTITY_MISMATCH_HINT } from "../../lib/shared/entityWorkspace";

/**
 * D191 — ทาง Y เฟส 4 (บาร์ · migration 0120) · พิสูจน์ 2 ทิศ ต่อทุกตารางบาร์ (สเปก ENTITY_WORKSPACE_SPEC 9.1)
 *
 *   1. A ไม่เห็นของ B — เลือก A: select ของ B = 0 · update/delete ของ B = 0 แถว (ของ B ยังอยู่) · insert ลง B = ถูกบล็อก
 *   2. A เห็นของตัวเองครบ (กันเทสผ่านเพราะ "ไม่เห็นอะไรเลย") + positive control: insert ลง B จาก "เลือก B" ผ่าน
 *   3. ไม่ส่ง header / header ขยะ / ผู้ใช้ถูกจำกัดส่ง B ⇒ ได้ A
 *   4. RPC บาร์ทุกตัว (bar_guard → entity_guard): กิจการ B ขณะเลือก A ⇒ บล็อก "รีเฟรช" · ของ B ไม่ขยับ
 *   5. ครบวงในกิจการ B: ขาย → ตัดสต็อกของ B → ลงบัญชีรายวันลงกิจการ B · ของ A ไม่ขยับ
 *   6. ค่าตั้งบาร์ต่อกิจการ: CHECK บังคับ · เห็นเฉพาะของกิจการที่เลือก · ปัดเศษ/บัญชีเงินสดใช้ของกิจการนั้น
 *   7. fn_bar_data_entities (ป้าย "บาร์อยู่กิจการอื่น") — คืนเฉพาะกิจการในสิทธิ์
 *
 * ★ ข้อมูลตั้งต้นสร้างผ่าน RPC จริงด้วยผู้ใช้ที่ "เลือกกิจการนั้นอยู่" (บทเรียนเฟส 3: เขียนของกิจการรองต้องใช้ผู้ใช้ที่เลือกกิจการนั้น)
 * 🚨 เทสสิทธิ์ต้องล็อกอินเป็นผู้ใช้จริง (anon key + JWT) — service role bypass RLS (ใช้แค่ seed/ตรวจผล)
 */

const EA = "EID01";
const EB = "EID02";
const h = (id: string) => ({ [ENTITY_HEADER]: id });
const DAY = "2026-09-20";
const ACC = (e: string) => `T-บัญชีบาร์-${e}`;
const CASH = (e: string) => `T-เงินสดบาร์-${e}`;

let T: Tenant;
let cA: SupabaseClient;    // main · เลือก A
let cB: SupabaseClient;    // main · เลือก B
let cNone: SupabaseClient; // main · ไม่มี header → กิจการหลัก (A)
let cJunk: SupabaseClient; // main · header กิจการที่ไม่มีใน tenant → ถูกข้าม → A
let cLim: SupabaseClient;  // bar_manager จำกัดเห็นแค่ A · ส่ง header B
const clientOf = (e: string) => (e === EA ? cA : cB);

/** ตารางบาร์ทุกตัว (สเปกส่วนที่ 3) */
const ALL = [
  "bar_category", "bar_item", "bar_customer", "bar_menu", "bar_recipe", "bar_customer_fav",
  "bar_house_slot", "bar_recipe_slot", "bar_garnish", "bar_recipe_garnish",
  "bar_lab_category", "bar_lab_recipe", "bar_lab_use", "bar_lab_use_line",
  "bar_prep", "bar_prep_input", "bar_prep_batch", "bar_prep_batch_line",
  "bar_receive", "bar_sale", "bar_sale_item", "bar_move", "bar_post",
] as const;
/** ตารางที่มี write policy (update/delete ตรง) — ที่เหลือเขียนผ่าน RPC definer เท่านั้น */
const WRITABLE = [
  "bar_category", "bar_item", "bar_customer", "bar_menu", "bar_recipe", "bar_customer_fav",
  "bar_house_slot", "bar_recipe_slot", "bar_garnish", "bar_recipe_garnish",
  "bar_receive", "bar_sale", "bar_sale_item", "bar_move",
] as const;
/** payload insert ตรง (ใช้ทั้งทิศ "ห้าม" และ positive control) */
const PAYLOAD: Record<string, (e: string, k: string) => Record<string, unknown>> = {
  bar_category: (e, k) => ({ entity_id: e, category_id: `T-CX-${k}`, name: `ทดสอบ หมวด ${k}`, sort: 50, is_system: false }),
  bar_item: (e, k) => ({ entity_id: e, item_id: `T-IX-${k}`, name: `ทดสอบ ของ ${k}`, unit: "ml" }),
  bar_customer: (e, k) => ({ entity_id: e, customer_id: `T-CUX-${k}`, name: `ทดสอบ ลูกค้า ${k}` }),
  bar_menu: (e, k) => ({ entity_id: e, menu_id: `T-MX-${k}`, name: `ทดสอบ เมนู ${k}`, price: 1, category_id: "T-cocktail" }),
};

/** ทะเบียนตั้งต้นของกิจการ (service role) — ที่เหลือสร้างผ่าน RPC ด้วยผู้ใช้ที่เลือกกิจการนั้น */
async function seedMasters(e: string) {
  const db = admin();
  const b = { tenant_id: T.tenantId, entity_id: e };
  const must = (l: string, r: { error: { message: string } | null }) => {
    if (r.error) throw new Error(`seed ${e} ${l}: ${r.error.message}`);
  };
  must("หมวด", await db.from("bar_category").insert([
    { ...b, category_id: "T-cocktail", name: "ทดสอบ ค็อกเทล", sort: 1, is_system: false },
    { ...b, category_id: "custom", name: "เมนูเฉพาะกิจ", sort: 999, is_system: true },
  ]));
  must("วัตถุดิบ", await db.from("bar_item").insert([
    { ...b, item_id: "T-GIN", name: "ทดสอบ จิน", unit: "ml", qty: 2100, cost_per_unit: 1.2, pack_size: 700 },
    { ...b, item_id: "T-VER", name: "ทดสอบ เวอร์มุท", unit: "ml", qty: 750, cost_per_unit: 0.8 },
    { ...b, item_id: "T-LIME", name: "ทดสอบ มะนาว", unit: "ลูก", qty: 50, cost_per_unit: 5 },
    { ...b, item_id: "T-SUGAR", name: "ทดสอบ น้ำตาล", unit: "g", qty: 5000, cost_per_unit: 0.05 },
  ]));
  must("เมนู", await db.from("bar_menu").insert([
    { ...b, menu_id: "T-M1", name: "ทดสอบ Negroni", price: 260, category_id: "T-cocktail" },
  ]));
  must("สูตร", await db.from("bar_recipe").insert([
    { ...b, menu_id: "T-M1", item_id: "T-GIN", qty: 30 },
    { ...b, menu_id: "T-M1", item_id: "T-VER", qty: 30 },
  ]));
  must("ลูกค้า", await db.from("bar_customer").insert({ ...b, customer_id: "T-C1", name: "ทดสอบ ลูกค้าประจำ" }));
  must("ของโปรด", await db.from("bar_customer_fav").insert({ ...b, customer_id: "T-C1", menu_id: "T-M1" }));
  must("บัญชีเงิน", await db.from("bank_accounts").insert([
    { tenant_id: T.tenantId, account_id: `T-ACC-${e}`, account_name: ACC(e), entity_ids: [e], opening_balance: 0 },
    { tenant_id: T.tenantId, account_id: `T-CASH-${e}`, account_name: CASH(e), entity_ids: [e], opening_balance: 0 },
  ]));
}

const negroni = (qty = 1) => ({ menu_id: "T-M1", menu_name: "ทดสอบ Negroni", qty, price: 260, line_discount: 0, is_comp: false, amount: 260 * qty });

/** สร้างข้อมูลให้ครบทุกตารางบาร์ ผ่าน RPC ของจริง ด้วยผู้ใช้ที่เลือกกิจการ e อยู่ */
async function seedActivity(e: string) {
  const c = clientOf(e);
  const ok = async (l: string, p: PromiseLike<{ data: unknown; error: { message: string } | null }>) => {
    const r = await p;
    if (r.error) throw new Error(`กิจกรรม ${e} ${l}: ${r.error.message}`);
    return r.data as Record<string, unknown>;
  };
  // เหล้าประจำบ้าน + ชุดตกแต่ง (bar.config) → สูตรที่อ้างช่อง/ชุด (service role — ไม่มี RPC เฉพาะ)
  await ok("ช่องเหล้า", c.rpc("fn_bar_save_house_slots", { p_entity: e, p_slots: [{ name: "House Gin", item_id: "T-GIN" }] }));
  await ok("ชุดตกแต่ง", c.rpc("fn_bar_save_garnishes", {
    p_entity: e, p_rows: [{ name: "Lime Wheel", item_id: "T-LIME", qty: 1, qty_text: "1", qty_unit: "ลูก" }],
  }));
  const db = admin();
  const slot = await db.from("bar_house_slot").select("slot_id").eq("tenant_id", T.tenantId).eq("entity_id", e).single();
  const gar = await db.from("bar_garnish").select("garnish_id").eq("tenant_id", T.tenantId).eq("entity_id", e).single();
  if (slot.error || gar.error) throw new Error(`อ่านช่อง/ชุด ${e}: ${slot.error?.message ?? gar.error?.message}`);
  const b = { tenant_id: T.tenantId, entity_id: e };
  for (const r of [
    await db.from("bar_recipe_slot").insert({ ...b, menu_id: "T-M1", slot_id: slot.data.slot_id, qty: 5 }),
    await db.from("bar_recipe_garnish").insert({ ...b, menu_id: "T-M1", garnish_id: gar.data.garnish_id, qty: 1 }),
  ]) if (r.error) throw new Error(`สูตรอ้างช่อง/ชุด ${e}: ${r.error.message}`);

  // รับของ (bar_receive + bar_move) · ขาย (bar_sale + bar_sale_item + bar_move)
  await ok("รับของ", c.rpc("fn_bar_receive", { p_entity: e, p_item: "T-VER", p_qty: 750, p_cost_total: 600, p_qty_pack: 1, p_date: DAY, p_source: "ทดสอบ" }));
  await ok("ขาย", c.rpc("fn_bar_quick_sale", { p_entity: e, p_items: [negroni(1)], p_method: "เงินสด", p_business_date: DAY }));
  // ห้องทดลอง (bar_lab_category/recipe/use/use_line)
  await ok("ห้องทดลอง", c.rpc("fn_bar_lab_round", {
    p_entity: e, p_recipe_id: null, p_name: "ทดสอบ สูตรลอง", p_glasses: 1,
    p_lines: [{ item_id: "T-GIN", qty: 10 }], p_note: null, p_business_date: DAY,
  }));
  // ของทำเอง (bar_prep/input/batch/batch_line)
  const prep = await ok("ตั้งของทำเอง", c.rpc("fn_bar_prep_save", {
    p_entity: e, p_item_id: null, p_name: "ทดสอบ ไซรัป", p_unit: "ml", p_std_yield: 800,
    p_inputs: [{ item_id: "T-SUGAR", qty: 500 }], p_note: null,
  }));
  await ok("ทำของ", c.rpc("fn_bar_prep_start", {
    p_entity: e, p_item_id: prep.item_id, p_multiplier: 1, p_inputs: [{ item_id: "T-SUGAR", qty: 500 }],
    p_yield: 800, p_note: null, p_business_date: DAY,
  }));
  // ลงบัญชีรายวัน (bar_post + transactions)
  await ok("ลงบัญชี", c.rpc("fn_bar_post_day", { p_entity: e, p_date: DAY, p_account: ACC(e) }));
}

async function countAdmin(table: string, e: string): Promise<number> {
  const { count, error } = await admin().from(table).select("*", { count: "exact", head: true })
    .eq("tenant_id", T.tenantId).eq("entity_id", e);
  if (error) throw new Error(`${table}: ${error.message}`);
  return count ?? 0;
}
async function countAs(c: SupabaseClient, table: string, e: string): Promise<number> {
  const { count, error } = await c.from(table).select("*", { count: "exact", head: true }).eq("entity_id", e);
  if (error) throw new Error(`${table}: ${error.message}`);
  return count ?? 0;
}
const qtyOf = async (e: string, item: string) => {
  const { data, error } = await admin().from("bar_item").select("qty").eq("tenant_id", T.tenantId).eq("entity_id", e).eq("item_id", item).single();
  if (error) throw new Error(error.message);
  return Number(data.qty);
};

beforeAll(async () => {
  assertTestEnv();
  await cleanupTestTenants();
  T = await seedTenant("barY");
  const db = admin();
  const r = await db.from("entities").insert({ tenant_id: T.tenantId, entity_id: EB, name: "บาร์ทดสอบกิจการที่สอง", is_vat: true });
  if (r.error) throw new Error(`สร้าง ${EB}: ${r.error.message}`);
  cA = await signIn(T, h(EA));
  cB = await signIn(T, h(EB));
  cNone = await signIn(T);
  cJunk = await signIn(T, h("EID98"));
  const lim = await seedUser(T, "bar_manager", h(EB));
  const upd = await db.from("profiles").update({ allowed_entity_ids: [EA] }).eq("id", lim.userId);
  if (upd.error) throw new Error(`จำกัดกิจการ: ${upd.error.message}`);
  cLim = lim.client;
  await seedMasters(EA);
  await seedMasters(EB);
  await seedActivity(EA);
  await seedActivity(EB);
}, 300_000);

afterAll(async () => {
  for (const c of [cA, cB, cNone, cJunk, cLim]) await c?.auth.signOut().catch(() => {});
  await cleanupTestTenants();
}, 120_000);

// ─────────────────────────────────────────────────────────────────────────────
describe("① + ② ทุกตารางบาร์: A ไม่เห็นของ B · A เห็นของตัวเองครบ", () => {
  it.each(ALL)("%s — select", async (t) => {
    const seededA = await countAdmin(t, EA);
    const seededB = await countAdmin(t, EB);
    expect(seededA, "positive control: ต้องมีข้อมูลของ A").toBeGreaterThan(0);
    expect(seededB, "positive control: ต้องมีข้อมูลของ B").toBeGreaterThan(0);
    expect(await countAs(cA, t, EB), "เลือก A แล้วเห็นของ B").toBe(0);
    expect(await countAs(cA, t, EA), "เลือก A ต้องเห็นของ A ครบ").toBe(seededA);
    expect(await countAs(cB, t, EA), "เลือก B แล้วเห็นของ A").toBe(0);
    expect(await countAs(cB, t, EB), "เลือก B ต้องเห็นของ B ครบ").toBe(seededB);
    // ไม่กรองเองเลย (โค้ดลืมกรอง) ก็ยังเห็นแค่กิจการเดียว = "ลืมกรอง = มองไม่เห็น"
    const { data } = await cA.from(t).select("entity_id");
    expect(new Set((data ?? []).map((x) => x.entity_id))).toEqual(new Set([EA]));
  });

  it.each(WRITABLE)("%s — update/delete ของ B จากฝั่ง A = 0 แถว · ของ B ยังอยู่", async (t) => {
    const before = await countAdmin(t, EB);
    const u = await cA.from(t).update({ entity_id: EB }).eq("entity_id", EB).select();
    expect(u.error, u.error?.message).toBeNull();
    expect(u.data ?? []).toHaveLength(0);
    const d = await cA.from(t).delete().eq("entity_id", EB).select();
    expect(d.data ?? []).toHaveLength(0);
    expect(await countAdmin(t, EB)).toBe(before);
  });

  it.each(Object.keys(PAYLOAD))("%s — insert ลง B จากฝั่ง A ถูกบล็อก · จากฝั่ง B ผ่าน (positive control)", async (t) => {
    const bad = await cA.from(t).insert(PAYLOAD[t](EB, "a"));
    expect(bad.error, "เลือก A แต่ insert ลง B ต้องล้ม").not.toBeNull();
    const ok = await cB.from(t).insert(PAYLOAD[t](EB, "b"));
    expect(ok.error, ok.error?.message).toBeNull();
  });

  it("🚫 ไม่มีค่าปริยายของ entity_id — ลืมส่ง = ล้มดัง (ไม่ตกกิจการไหนเงียบ ๆ)", async () => {
    const r = await cA.from("bar_item").insert({ item_id: "T-NOENT", name: "ทดสอบ ไม่มีกิจการ", unit: "ml" });
    expect(r.error).not.toBeNull();
  });

  it.each(["bar_post", "bar_lab_use", "bar_prep_batch"])("%s — ไม่มี write policy: แม้เลือก B ก็แก้ตรงไม่ได้ (ผ่าน RPC เท่านั้น)", async (t) => {
    const before = await countAdmin(t, EB);
    const d = await cB.from(t).delete().eq("entity_id", EB).select();
    expect(d.data ?? []).toHaveLength(0);
    expect(await countAdmin(t, EB)).toBe(before);
  });
});

describe("③ header ไม่ใช่ด่าน — ไม่มี/ขยะ/นอกสิทธิ์ ⇒ ได้กิจการหลัก/ในสิทธิ์", () => {
  it.each([["ไม่มี header", () => cNone], ["header ขยะ", () => cJunk], ["ผู้ใช้จำกัด A ส่ง header B", () => cLim]] as const)(
    "%s ⇒ เห็นแค่ A", async (_l, c) => {
      expect(await countAs(c(), "bar_sale", EB)).toBe(0);
      expect(await countAs(c(), "bar_sale", EA)).toBe(await countAdmin("bar_sale", EA));
    });

  it("ผู้ใช้จำกัด A ขายลง B ไม่ได้ · ลง A ได้ (positive control — มี bar.write จริง)", async () => {
    const bad = await cLim.rpc("fn_bar_open_sale", { p_entity: EB });
    expect(bad.error?.message).toBeTruthy();
    const ok = await cLim.rpc("fn_bar_open_sale", { p_entity: EA, p_tab_name: "ทดสอบ ผู้ใช้จำกัด" });
    expect(ok.error, ok.error?.message).toBeNull();
  });
});

describe("④ RPC บาร์ทุกตัว: กิจการ B ขณะเลือก A ⇒ บล็อก (bar_guard → entity_guard)", () => {
  const J = [] as unknown[];
  /** ภาพของ B ก่อนโดนยิงทั้งชุด — ตรวจท้ายชุดว่าไม่มีอะไรขยับ */
  let snapB: Record<string, number> = {};
  const snapshotB = async () => {
    const out: Record<string, number> = {};
    for (const t of ALL) out[t] = await countAdmin(t, EB);
    out.gin = await qtyOf(EB, "T-GIN");
    out.ver = await qtyOf(EB, "T-VER");
    return out;
  };
  beforeAll(async () => {
    snapB = await snapshotB();
  }, 120_000);
  /** ทุกตัวเรียก bar_guard(p_entity, …) เป็นคำสั่งแรก ⇒ ค่าอื่นไม่ต้องถูกต้อง แค่ลายเซ็นตรง */
  const CALLS: [string, Record<string, unknown>][] = [
    ["fn_bar_open_sale", {}],
    ["fn_bar_save_menu", { p_menu: { name: "x", price: 1 }, p_recipe: J }],
    ["fn_bar_add_lines", { p_sale_no: "X", p_items: J }],
    ["fn_bar_void_line", { p_sale_no: "X", p_line_no: 1 }],
    ["fn_bar_close_sale", { p_sale_no: "X", p_method: "เงินสด", p_business_date: DAY }],
    ["fn_bar_void_sale", { p_sale_no: "X" }],
    ["fn_bar_receive", { p_item: "T-GIN", p_qty: 1, p_cost_total: 1 }],
    ["fn_bar_adjust", { p_item: "T-GIN", p_qty_after: 1 }],
    ["fn_bar_issue_receipt", { p_sale_no: "X" }],
    ["fn_bar_post_day", { p_date: DAY, p_account: "x" }],
    ["fn_bar_unpost_day", { p_date: DAY }],
    ["fn_bar_edit_line", { p_sale_no: "X", p_line_no: 1, p_line_discount: 0, p_line_discount_pct: null, p_is_comp: false, p_amount: 0 }],
    ["fn_bar_set_sale_customer", { p_sale_no: "X", p_customer_id: null, p_tab_name: null }],
    ["fn_bar_edit_sale", { p_sale_no: "X", p_business_date: DAY, p_method: "เงินสด" }],
    ["fn_bar_quick_sale", { p_items: [negroni(1)], p_method: "เงินสด", p_business_date: DAY }],
    ["fn_bar_save_house_slots", { p_slots: J }],
    ["fn_bar_save_garnishes", { p_rows: J }],
    ["fn_bar_save_pins", { p_items: J }],
    ["fn_bar_lab_round", { p_recipe_id: null, p_name: "x", p_glasses: 1, p_lines: J, p_note: null, p_business_date: DAY }],
    ["fn_bar_lab_use", { p_category_id: "content", p_event: null, p_note: null, p_menus: J, p_recipes: J, p_items: J, p_business_date: DAY }],
    ["fn_bar_lab_delete_use", { p_use_id: "X" }],
    ["fn_bar_lab_update_use", { p_use_id: "X", p_note: null, p_event: null }],
    ["fn_bar_lab_update_recipe", { p_recipe_id: "X", p_name: "x", p_status: "กำลังลอง" }],
    ["fn_bar_lab_promote", { p_recipe_id: "X", p_menu: { name: "x", price: 1 }, p_recipe: J }],
    ["fn_bar_lab_add_category", { p_name: "x" }],
    ["fn_bar_lab_save_categories", { p_rows: J }],
    ["fn_bar_prep_save", { p_item_id: null, p_name: "x", p_unit: "ml", p_std_yield: 1, p_inputs: J, p_note: null }],
    ["fn_bar_prep_delete", { p_item_id: "X" }],
    ["fn_bar_prep_start", { p_item_id: "X", p_multiplier: 1, p_inputs: J, p_yield: null, p_note: null, p_business_date: DAY }],
    ["fn_bar_prep_finish", { p_batch_id: "X", p_yield: 1, p_business_date: DAY }],
    ["fn_bar_prep_cancel", { p_batch_id: "X" }],
    ["fn_bar_delete_menu", { p_menu_id: "T-M1" }],
    ["fn_bar_receive_batch", { p_rows: [{ row: 1, item: "T-GIN", qty: 1, qty_pack: null, cost_total: 1 }], p_date: null, p_source: null, p_note: null }],
    ["fn_bar_adjust_batch", { p_rows: [{ row: 1, item: "T-GIN", qty_after: 1, reason: "ปรับยอด", note: null }] }],
  ];

  it.each(CALLS)("%s — ส่งกิจการ B ขณะเลือก A ⇒ บล็อก (ข้อความบอกให้รีเฟรช)", async (fn, args) => {
    const r = await cA.rpc(fn, { p_entity: EB, ...args });
    expect(r.error?.message ?? "", `${fn} ต้องถูกบล็อก`).toContain(ENTITY_MISMATCH_HINT);
  });

  it("ของ B ไม่ขยับหลังโดนบล็อกทั้งชุด (ทุกตารางบาร์ · สต็อก · ลงบัญชี)", async () => {
    expect(await snapshotB()).toEqual(snapB);
    const { data } = await admin().from("bar_post").select("status").eq("tenant_id", T.tenantId).eq("entity_id", EB);
    expect((data ?? []).map((x) => x.status)).toEqual(["ปกติ"]);
  }, 120_000);

  it("positive control: ส่งกิจการ A ขณะเลือก A ⇒ ผ่าน (ด่านไม่ได้บล็อกทุกอย่าง)", async () => {
    const r = await cA.rpc("fn_bar_open_sale", { p_entity: EA, p_tab_name: "ทดสอบ positive" });
    expect(r.error, r.error?.message).toBeNull();
  });

  it("ส่งกิจการว่าง ⇒ บอกให้รีเฟรช (ไม่ใช่ 'ไปตั้งกิจการของบาร์' แบบเดิม — ยุบ bar_entity แล้ว)", async () => {
    const r = await cA.rpc("fn_bar_open_sale", { p_entity: "" });
    expect(r.error?.message).toContain("รีเฟรชหน้านี้ก่อนบันทึก");
    expect(r.error?.message).not.toContain("ตั้งค่าบาร์");
  });
});

describe("⑤ ครบวงในกิจการ B: ขาย → ตัดสต็อกของ B → ลงบัญชีรายวันของ B · A ไม่ขยับ", () => {
  const DAY2 = "2026-09-21";
  it("ขาย 2 แก้วในกิจการ B (เลือก B) → จินของ B ลด 60+10 (ช่อง House 5×2) · ของ A ไม่ขยับ", async () => {
    const a0 = await qtyOf(EA, "T-GIN");
    const b0 = await qtyOf(EB, "T-GIN");
    const r = await cB.rpc("fn_bar_quick_sale", { p_entity: EB, p_items: [negroni(2)], p_method: "QR", p_business_date: DAY2 });
    expect(r.error, r.error?.message).toBeNull();
    expect(await qtyOf(EB, "T-GIN")).toBe(b0 - 70);
    expect(await qtyOf(EA, "T-GIN")).toBe(a0);
  });

  it("ลงบัญชีรายวันของ B → บิลรายรับลงกิจการ B · บิลของ A ไม่เพิ่ม", async () => {
    const txOf = async (e: string) => (await admin().from("transactions").select("tx_id", { count: "exact", head: true })
      .eq("tenant_id", T.tenantId).eq("entity_id", e).eq("source", "bar")).count ?? 0;
    const a0 = await txOf(EA);
    const r = await cB.rpc("fn_bar_post_day", { p_entity: EB, p_date: DAY2, p_account: ACC(EB) });
    expect(r.error, r.error?.message).toBeNull();
    const ids = (r.data as { tx_ids: string[] }).tx_ids;
    expect(ids.length).toBe(1);
    const { data } = await admin().from("transactions").select("entity_id, account_name, net_amount, type")
      .eq("tenant_id", T.tenantId).in("tx_id", ids);
    expect(data).toEqual([expect.objectContaining({ entity_id: EB, account_name: ACC(EB), type: "รายรับ" })]);
    expect(Number(data![0].net_amount)).toBe(520);
    expect(await txOf(EA)).toBe(a0);
    // ฝั่ง A มองไม่เห็นการลงบัญชีของ B
    expect(await countAs(cA, "bar_post", EB)).toBe(0);
  });

  it("เลขบิลบาร์นับต่อกิจการ — 2 กิจการได้เลขชุดของตัวเอง (ไม่ชนกัน · PK พ่วงกิจการ)", async () => {
    const a = await cA.rpc("fn_bar_open_sale", { p_entity: EA });
    const b = await cB.rpc("fn_bar_open_sale", { p_entity: EB });
    expect(a.error ?? b.error).toBeNull();
    const na = (a.data as { sale_no: string }).sale_no;
    const nb = (b.data as { sale_no: string }).sale_no;
    expect(na).toMatch(/^B\d{6}-\d{3}$/);
    expect(nb).toMatch(/^B\d{6}-\d{3}$/);
    expect(await countAs(cA, "bar_sale", EA)).toBeGreaterThan(0);
    const { data } = await admin().from("bar_sale").select("entity_id").eq("tenant_id", T.tenantId).eq("sale_no", nb);
    expect((data ?? []).map((x) => x.entity_id)).toContain(EB);
  });
});

describe("⑥ ค่าตั้งบาร์ต่อกิจการ (app_settings.entity_id · 0120)", () => {
  it("CHECK: ค่าตั้งบาร์ไม่มี entity_id = ล้ม (ลืมส่งกิจการไม่ตกเป็นค่ากลาง)", async () => {
    const r = await admin().from("app_settings").insert({ tenant_id: T.tenantId, kind: "bar_promptpay_id", value: "0812345678" });
    expect(r.error?.message ?? "").toMatch(/app_settings_entity_scope_check/);
  });

  it("แต่ละกิจการตั้งพร้อมเพย์ของตัวเอง · settings_for ได้ของกิจการที่เลือก (ไม่ปนกัน)", async () => {
    for (const [c, e, v] of [[cA, EA, "0811111111"], [cB, EB, "0822222222"]] as const) {
      const r = await c.from("app_settings").insert({ kind: "bar_promptpay_id", value: v, entity_id: e });
      expect(r.error, r.error?.message).toBeNull();
    }
    const a = await cA.rpc("settings_for", { p_kinds: ["bar_promptpay_id"], p_entity: EA });
    const b = await cB.rpc("settings_for", { p_kinds: ["bar_promptpay_id"], p_entity: EB });
    expect((a.data as { value: string }[]).map((x) => x.value)).toEqual(["0811111111"]);
    expect((b.data as { value: string }[]).map((x) => x.value)).toEqual(["0822222222"]);
    // select ตรงไม่กรองเอง (ลืมกรอง) ก็เห็นแค่ของกิจการที่เลือก
    const raw = await cA.from("app_settings").select("value, entity_id").eq("kind", "bar_promptpay_id");
    expect(raw.data).toEqual([{ value: "0811111111", entity_id: EA }]);
  });

  it("เลือก A แล้วเขียนค่าตั้งบาร์ของ B ไม่ได้ · ลบของ B ได้ 0 แถว", async () => {
    const ins = await cA.from("app_settings").insert({ kind: "bar_promptpay_id", value: "0899999999", entity_id: EB });
    expect(ins.error).not.toBeNull();
    const del = await cA.from("app_settings").delete().eq("kind", "bar_promptpay_id").eq("entity_id", EB).select();
    expect(del.data ?? []).toHaveLength(0);
    const { data } = await admin().from("app_settings").select("value").eq("tenant_id", T.tenantId).eq("entity_id", EB).eq("kind", "bar_promptpay_id");
    expect(data).toEqual([{ value: "0822222222" }]);
  });

  it("🚨 บัญชีเงินสดของบาร์ใช้ของกิจการนั้น — ตั้งไว้แค่ B แล้ว A ลงบัญชีเงินสดเข้าบัญชีหลักของ A (ไม่หยิบของ B)", async () => {
    const DAY3 = "2026-09-22";
    const set = await cB.from("app_settings").insert({ kind: "bar_cash_account", value: CASH(EB), entity_id: EB });
    expect(set.error, set.error?.message).toBeNull();
    for (const [c, e] of [[cA, EA], [cB, EB]] as const) {
      const s = await c.rpc("fn_bar_quick_sale", { p_entity: e, p_items: [negroni(1)], p_method: "เงินสด", p_business_date: DAY3 });
      expect(s.error, s.error?.message).toBeNull();
    }
    const pa = await cA.rpc("fn_bar_post_day", { p_entity: EA, p_date: DAY3, p_account: ACC(EA) });
    const pb = await cB.rpc("fn_bar_post_day", { p_entity: EB, p_date: DAY3, p_account: ACC(EB) });
    expect(pa.error ?? pb.error).toBeNull();
    const accOf = async (ids: string[]) =>
      (await admin().from("transactions").select("account_name").eq("tenant_id", T.tenantId).in("tx_id", ids)).data!.map((x) => x.account_name);
    expect(await accOf((pa.data as { tx_ids: string[] }).tx_ids)).toEqual([ACC(EA)]);
    expect(await accOf((pb.data as { tx_ids: string[] }).tx_ids)).toEqual([CASH(EB)]);
  });

  it("🚨 ปัดเศษ (bar_round_cash) ของกิจการ B ไม่มีผลกับการยกเลิกรายการของ A", async () => {
    const DAY4 = "2026-09-23";
    const set = await cB.from("app_settings").insert({ kind: "bar_round_cash", value: "1", entity_id: EB });
    expect(set.error, set.error?.message).toBeNull();
    // บิลของ A: 2 รายการ 70.25 + 29.50 (ไม่ปัด — A ไม่ได้เปิดปัดเศษ)
    const db = admin();
    const base = { tenant_id: T.tenantId, entity_id: EA };
    const sale = "T-RND-A";
    for (const r of [
      await db.from("bar_sale").insert({ ...base, sale_no: sale, status: "ปกติ", tab_name: "ทดสอบ", closed_at: "2026-09-23T12:00:00Z",
        business_date: DAY4, method: "เงินสด", sub_total: 99.75, discount: 0, rounding: 0, grand_total: 99.75 }, { defaultToNull: false }),
      await db.from("bar_sale_item").insert([
        { ...base, sale_no: sale, line_no: 1, menu_id: null, menu_name: "ทดสอบ ก", qty: 1, price: 70.25, amount: 70.25, cost: 0 },
        { ...base, sale_no: sale, line_no: 2, menu_id: null, menu_name: "ทดสอบ ข", qty: 1, price: 29.5, amount: 29.5, cost: 0 },
      ]),
    ]) if (r.error) throw new Error(r.error.message);
    const v = await cA.rpc("fn_bar_void_line", { p_entity: EA, p_sale_no: sale, p_line_no: 2, p_reason: "ทดสอบ" });
    expect(v.error, v.error?.message).toBeNull();
    const { data } = await db.from("bar_sale").select("grand_total, rounding").eq("tenant_id", T.tenantId).eq("entity_id", EA).eq("sale_no", sale).single();
    // ถ้าหยิบค่าตั้งของ B มา จะปัดเป็น 70 (rounding −0.25)
    expect([Number(data!.grand_total), Number(data!.rounding)]).toEqual([70.25, 0]);
  });
});

describe("⑦ fn_bar_data_entities — ป้าย 'บาร์อยู่กิจการอื่น'", () => {
  it("main เห็นทุกกิจการที่มีข้อมูลบาร์ (ไม่ขึ้นกับกิจการที่เลือก)", async () => {
    const a = await cA.rpc("fn_bar_data_entities");
    const b = await cB.rpc("fn_bar_data_entities");
    expect(a.error ?? b.error).toBeNull();
    expect(a.data).toEqual([EA, EB]);
    expect(b.data).toEqual([EA, EB]);
  });
  it("ผู้ใช้จำกัด A — ไม่รู้ว่ากิจการนอกสิทธิ์มีบาร์ (ไม่หลุดรายชื่อกิจการ)", async () => {
    const r = await cLim.rpc("fn_bar_data_entities");
    expect(r.error, r.error?.message).toBeNull();
    expect(r.data).toEqual([EA]);
  });
  it("กิจการที่ไม่มีข้อมูลบาร์ ไม่อยู่ในลิสต์", async () => {
    const r = await admin().from("entities").insert({ tenant_id: T.tenantId, entity_id: "EID03", name: "ไม่มีบาร์" });
    expect(r.error, r.error?.message).toBeNull();
    const x = await cA.rpc("fn_bar_data_entities");
    expect(x.data).toEqual([EA, EB]);
  });
});
