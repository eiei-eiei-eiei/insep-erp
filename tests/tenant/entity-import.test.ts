import { describe, it, expect, beforeAll, afterAll } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { assertTestEnv, cleanupTestTenants, seedTenant, seedUser, signIn, admin, type Tenant } from "./harness";
import { ENTITY_HEADER, ENTITY_MISMATCH_HINT } from "../../lib/shared/entityWorkspace";
import { defaultWorkDayRows } from "../../lib/payroll/workDays";

/**
 * D194 — ทาง Y เฟส 7 "นำเข้าจากอีกกิจการ" (migration 0123) กับฐานข้อมูลจริง · พิสูจน์ 2 ทิศ (สเปก 8.2)
 *
 *   บาร์ทั้งชุด: พรีวิวไม่เขียนอะไร · พรีวิว = ผลจริง · ปลายทางได้ครบ + สูตรชี้ของในปลายทาง · ชื่อซ้ำ = ข้ามและไม่แตะของเดิม ·
 *                สต็อก/ทุน/ต้นทุนคงที่/ลำดับหน้าขายเป็นค่าเริ่มต้น · เมนูสร้างให้ลูกค้า = ข้าม · ต้นทางไม่ขยับ · รอบ 2 = ข้ามหมด
 *   กติกาเงินเดือน: ปลายทางว่าง (มีแค่สูตรวันทำงานตั้งต้น) = นำเข้าได้ครบทุกคอลัมน์ · บัญชีเงินของขาไม่พา ·
 *                   ค่าตั้งกติกาตาม · รอบ 2 (ปลายทางมีแล้ว) = บล็อก
 *   ด่าน: แท็บค้าง (ปลายทาง ≠ กิจการที่เลือก) · ไม่ใช่ main · ต้นทาง = ปลายทาง / ไม่มีอยู่ / ไม่ระบุ · หมวดที่ไม่รู้จัก
 */

const EA = "EID01";
const EB = "EID02";
const h = (id: string) => ({ [ENTITY_HEADER]: id });

let T: Tenant;
let cA: SupabaseClient; // main · เลือก A
let cB: SupabaseClient; // main · เลือก B (ปลายทาง)
let cBarMgr: SupabaseClient; // หัวหน้าบาร์ (ไม่ใช่ main) · เลือก B

type Row = { table: string; name: string; action: string; note?: string | null };
type Res = { ok: boolean; applied: boolean; rows: Row[]; counts: Record<string, number> };

const imp = async (c: SupabaseClient, kind: string, from: string | null, apply: boolean, to = EB) =>
  c.rpc("fn_import_from_entity", { p_to: to, p_kind: kind, p_from: from, p_apply: apply });
const ok = async (c: SupabaseClient, kind: string, apply: boolean): Promise<Res> => {
  const r = await imp(c, kind, EA, apply);
  if (r.error) throw new Error(r.error.message);
  return r.data as Res;
};
const rowsOf = async (table: string, e: string, order = "name") => {
  const { data, error } = await admin().from(table).select("*").eq("tenant_id", T.tenantId).eq("entity_id", e).order(order);
  if (error) throw new Error(`${table}: ${error.message}`);
  return (data ?? []) as Record<string, unknown>[];
};
const countOf = async (table: string, e: string) => (await rowsOf(table, e, "entity_id")).length;
const strip = (r: Record<string, unknown>, drop: string[]) =>
  Object.fromEntries(Object.entries(r).filter(([k]) => !["tenant_id", "entity_id", ...drop].includes(k)));

const BAR_TABLES = [
  "bar_category", "bar_item", "bar_house_slot", "bar_garnish", "bar_prep", "bar_prep_input",
  "bar_menu", "bar_recipe", "bar_recipe_slot", "bar_recipe_garnish", "bar_lab_category",
];
const PAY_TABLES = ["pay_inputs", "pay_components", "pay_variables", "pay_post_legs"];

async function snapshot(tables: string[], e: string) {
  const out: Record<string, Record<string, unknown>[]> = {};
  for (const t of tables) out[t] = await rowsOf(t, e, "entity_id");
  return out;
}

beforeAll(async () => {
  assertTestEnv();
  await cleanupTestTenants();
  T = await seedTenant("y7");
  const db = admin();
  const must = (l: string, r: { error: { message: string } | null }) => {
    if (r.error) throw new Error(`seed ${l}: ${r.error.message}`);
  };
  must("กิจการ B", await db.from("entities").insert({ tenant_id: T.tenantId, entity_id: EB, name: "โรงนำเข้าทดสอบ", is_vat: true }));
  const a = { tenant_id: T.tenantId, entity_id: EA };
  const b = { tenant_id: T.tenantId, entity_id: EB };

  // ── บาร์ของ A (ต้นทาง) ─────────────────────────────────────────────────────
  must("หมวด A", await db.from("bar_category").insert([
    { ...a, category_id: "custom", name: "เมนูที่คิดหน้าบาร์", sort: 999, is_system: true },
    { ...a, category_id: "T-C1", name: "ทดสอบ ค็อกเทล", sort: 1, is_system: false },
  ]));
  must("วัตถุดิบ A", await db.from("bar_item").insert([
    { ...a, item_id: "T-GIN", name: "ทดสอบ จิน", unit: "ml", qty: 700, cost_per_unit: 1.2, pack_size: 700, pack_label: "ขวด", low_qty: 100, pin_sort: 1 },
    { ...a, item_id: "T-TON", name: "ทดสอบ โทนิค", unit: "ml", qty: 1000, cost_per_unit: 0.1 },
    { ...a, item_id: "T-LIME", name: "ทดสอบ มะนาว", unit: "ลูก", qty: 20, cost_per_unit: 3 },
    { ...a, item_id: "T-SUG", name: "ทดสอบ น้ำตาล", unit: "g", qty: 500, cost_per_unit: 0.05 },
    { ...a, item_id: "T-SYR", name: "ทดสอบ ไซรัป", unit: "ml", qty: 300, cost_per_unit: 0.04 },
  ]));
  must("ช่อง House A", await db.from("bar_house_slot").insert({ ...a, slot_id: "T-HS1", name: "ทดสอบ จินประจำบ้าน", item_id: "T-GIN", sort: 1 }));
  must("ชุดตกแต่ง A", await db.from("bar_garnish").insert([
    { ...a, garnish_id: "T-GN1", name: "ทดสอบ มะนาวฝาน", item_id: "T-LIME", qty: 0.25, sort: 1 },
    { ...a, garnish_id: "T-GN2", name: "ทดสอบ ใบโหระพา", item_id: null, qty: null, qty_text: "2 ใบ", sort: 2 },
  ]));
  must("ของทำเอง A", await db.from("bar_prep").insert({ ...a, item_id: "T-SYR", std_yield: 1000, note: "ทดสอบ ต้ม 10 นาที" }));
  must("ส่วนผสม A", await db.from("bar_prep_input").insert({ ...a, item_id: "T-SYR", input_item_id: "T-SUG", line_no: 1, qty: 500 }));
  must("ลูกค้าบาร์ A", await db.from("bar_customer").insert({ ...a, customer_id: "T-BC1", name: "ทดสอบ ลูกค้าบาร์" }));
  must("เมนู A", await db.from("bar_menu").insert([
    { ...a, menu_id: "T-M1", name: "ทดสอบ จินโทนิค", price: 180, fixed_cost: 30, category_id: "T-C1", method: "build", glass: "highball", note: "ทดสอบ", sort: 5, sort_all: 3 },
    { ...a, menu_id: "T-M2", name: "ทดสอบ เมนูคุณลูกค้า", price: 200, category_id: "custom", created_for: "T-BC1" },
  ]));
  must("สูตร A", await db.from("bar_recipe").insert({ ...a, menu_id: "T-M1", item_id: "T-TON", qty: 120 }));
  must("สูตรช่อง A", await db.from("bar_recipe_slot").insert({ ...a, menu_id: "T-M1", slot_id: "T-HS1", qty: 45 }));
  must("สูตรตกแต่ง A", await db.from("bar_recipe_garnish").insert([
    { ...a, menu_id: "T-M1", garnish_id: "T-GN1", qty: 1 },
    { ...a, menu_id: "T-M1", garnish_id: "T-GN2", qty: 1 },
  ]));
  must("หมวดห้องทดลอง A", await db.from("bar_lab_category").insert([
    { ...a, category_id: "trial", name: "ทดลองสูตร", sort: 0, is_system: true },
    { ...a, category_id: "T-LC1", name: "ทดสอบ งานอีเวนต์", sort: 3, is_system: false },
  ]));
  // ── บาร์ของ B: มี "โทนิค" อยู่แล้ว (ชื่อซ้ำ — ต้องไม่ถูกแตะ และสูตรที่นำเข้าต้องชี้ตัวนี้)
  must("วัตถุดิบเดิม B", await db.from("bar_item").insert({ ...b, item_id: "T-B-TON", name: "ทดสอบ โทนิค", unit: "ml", qty: 7, cost_per_unit: 9 }));

  // ── กติกาเงินเดือนของ A ────────────────────────────────────────────────────
  must("ช่องกรอก A", await db.from("pay_inputs").insert({ ...a, code: "ot", label: "ทดสอบ โอที", unit: "ชม.", sort: 1, carry_forward: true }));
  must("ตัวแปร A", await db.from("pay_variables").insert({ ...a, code: "hourly_rate", name: "ทดสอบ อัตรารายชั่วโมง", source: "base_wage", steps: [{ op: "/", value: 30 }], rounding: "dec2", sort: 1 }));
  must("รายการ A", await db.from("pay_components").insert({
    ...a, code: "ot_pay", name: "ทดสอบ ค่าโอที", kind: "earning", method: "variable", variable_code: "hourly_rate",
    input_keys: ["ot"], multiplier: 1.5, group_codes: ["ทดสอบ กลุ่มA"], wage_types: ["monthly"], sort: 2,
    regular: true, // D242 — ต่างจากค่าที่ระบบเดา (variable = จ่ายเป็นครั้ง) ⇒ ถ้าไม่ถูกคัดลอก เทสเทียบคอลัมน์แดง
  }));
  must("ขา A", await db.from("pay_post_legs").insert({
    ...a, code: "net", name: "ทดสอบ สุทธิ", amount_source: "net", split_by_employee: true, category: "ทดสอบ เงินเดือน",
    account_name: "T-บัญชีของโรง A", contact_name: "ทดสอบ คู่ค้า", suggest_day: 2, sort: 1,
  }));
  must("ค่าตั้ง A", await db.from("app_settings").insert([
    { ...a, kind: "pay_group", value: "ทดสอบ กลุ่มA", sort: 0 },
    { ...a, kind: "pay_group", value: "ทดสอบ กลุ่มB", sort: 1 },
    { ...a, kind: "payroll_hours_per_day", value: "9", sort: 0 },
  ]));
  // B มีแค่ "สูตรวันทำงานตั้งต้น" แบบที่ provision ใส่ (ผลเท่ากับไม่มีแถว) — ต้องไม่นับว่ามีกติกา
  must("สูตรวันทำงานตั้งต้น B", await db.from("pay_variables").insert(defaultWorkDayRows(T.tenantId, EB)));

  cA = await signIn(T, h(EA));
  cB = await signIn(T, h(EB));
  cBarMgr = (await seedUser(T, "bar_manager", h(EB))).client;
}, 300_000);

afterAll(async () => {
  for (const c of [cA, cB, cBarMgr]) await c?.auth.signOut().catch(() => {});
  await cleanupTestTenants();
}, 120_000);

// ─────────────────────────────────────────────────────────────────────────────
describe("ด่านของแกน", () => {
  it("🚨 แท็บค้าง: ปลายทาง B แต่เลือก A อยู่ = บล็อก 'รีเฟรช' · ไม่มีอะไรถูกเขียน", async () => {
    const before = await countOf("bar_item", EB);
    const r = await imp(cA, "bar", EA, true, EB);
    expect(r.error?.message ?? "").toContain(ENTITY_MISMATCH_HINT);
    expect(await countOf("bar_item", EB)).toBe(before);
  });
  it("ไม่ใช่ main (หัวหน้าบาร์) = ไม่มีสิทธิ์", async () => {
    const r = await imp(cBarMgr, "bar", EA, false);
    expect(r.error?.message ?? "").toContain("ไม่มีสิทธิ์");
  });
  it("ต้นทาง = ปลายทาง / ไม่มีอยู่ / ไม่ระบุ / หมวดที่ไม่รู้จัก = หยุดพร้อมเหตุผล", async () => {
    expect((await imp(cB, "bar", EB, false)).error?.message ?? "").toContain("กิจการเดียวกัน");
    expect((await imp(cB, "bar", "EID98", false)).error?.message ?? "").toContain("ไม่พบกิจการต้นทาง EID98");
    expect((await imp(cB, "bar", null, false)).error?.message ?? "").toContain("เลือกกิจการต้นทาง");
    expect((await imp(cB, "menu", EA, false)).error?.message ?? "").toContain("ไม่รู้จักหมวดนำเข้า");
  });
});

describe("บาร์ทั้งชุด", () => {
  let srcBefore: Awaited<ReturnType<typeof snapshot>>;
  let preview: Res;

  it("พรีวิว: รายงานครบทุกแถว แต่ไม่เขียนอะไรเลย (ปลายทางเหมือนเดิมทุกตาราง)", async () => {
    srcBefore = await snapshot(BAR_TABLES, EA);
    const dstBefore = await snapshot(BAR_TABLES, EB);
    preview = await ok(cB, "bar", false);
    expect(preview.applied).toBe(false);
    expect(preview.counts.new, "positive control").toBeGreaterThan(0);
    expect(await snapshot(BAR_TABLES, EB)).toEqual(dstBefore);
    const by = (n: string) => preview.rows.find((r) => r.name === n)?.action;
    expect(by("ทดสอบ โทนิค")).toBe("skip_dup");
    expect(by("ทดสอบ เมนูคุณลูกค้า")).toBe("skip_custom");
    expect(by("ทดสอบ จินโทนิค")).toBe("new");
  });

  it("นำเข้าจริง: ผลเท่ากับพรีวิวทุกแถว (โค้ดเดียวกัน)", async () => {
    const r = await ok(cB, "bar", true);
    expect(r.applied).toBe(true);
    expect(r.rows).toEqual(preview.rows);
    expect(r.counts).toEqual(preview.counts);
  });

  it("ต้นทางไม่ขยับสักแถว", async () => {
    expect(await snapshot(BAR_TABLES, EA)).toEqual(srcBefore);
  });

  it("วัตถุดิบใหม่: สต็อก 0 · ทุน 0 · ไม่พาปุ่มลัด · คอลัมน์อื่นตรงต้นทาง · ของเดิมที่ชื่อซ้ำไม่ถูกแตะ", async () => {
    const src = await rowsOf("bar_item", EA);
    const dst = await rowsOf("bar_item", EB);
    expect(dst.map((x) => x.name)).toEqual(src.map((x) => x.name));
    for (const s of src) {
      const d = dst.find((x) => x.name === s.name)!;
      if (d.item_id === "T-B-TON") {
        expect(d).toMatchObject({ qty: 7, cost_per_unit: 9 }); // ของเดิมใน B
        continue;
      }
      expect(Number(d.qty)).toBe(0);
      expect(Number(d.cost_per_unit)).toBe(0);
      expect(d.pin_sort).toBeNull();
      expect(strip(d, ["item_id", "qty", "cost_per_unit", "pin_sort"])).toEqual(strip(s, ["item_id", "qty", "cost_per_unit", "pin_sort"]));
    }
  });

  it("เมนู: ราคา/วิธีทำตามต้นทาง · ต้นทุนคงที่/ลำดับหน้าขาย/ผูกลูกค้า เป็นค่าเริ่มต้น · สูตรชี้ของในปลายทาง (โทนิคเดิมของ B)", async () => {
    const m = (await rowsOf("bar_menu", EB)).filter((x) => String(x.name).startsWith("ทดสอบ"));
    expect(m.map((x) => x.name)).toEqual(["ทดสอบ จินโทนิค"]); // เมนูคุณลูกค้าไม่มา
    const g = m[0];
    expect(g).toMatchObject({ price: 180, method: "build", glass: "highball", fixed_cost: null, sort: null, sort_all: null, created_for: null });
    const cats = await rowsOf("bar_category", EB);
    expect(cats.find((c) => c.category_id === g.category_id)?.name).toBe("ทดสอบ ค็อกเทล");
    const rec = await rowsOf("bar_recipe", EB, "item_id");
    expect(rec.filter((x) => x.menu_id === g.menu_id).map((x) => [x.item_id, Number(x.qty)])).toEqual([["T-B-TON", 120]]);
    const slot = (await rowsOf("bar_recipe_slot", EB, "slot_id")).filter((x) => x.menu_id === g.menu_id);
    const slots = await rowsOf("bar_house_slot", EB);
    expect(slot.map((x) => slots.find((s) => s.slot_id === x.slot_id)?.name)).toEqual(["ทดสอบ จินประจำบ้าน"]);
    const items = await rowsOf("bar_item", EB);
    expect(items.find((i) => i.item_id === slots[0].item_id)?.name).toBe("ทดสอบ จิน");
    const gar = (await rowsOf("bar_recipe_garnish", EB, "garnish_id")).filter((x) => x.menu_id === g.menu_id);
    expect(gar).toHaveLength(2);
    const gs = await rowsOf("bar_garnish", EB);
    expect(gs.find((x) => x.name === "ทดสอบ ใบโหระพา")).toMatchObject({ item_id: null, qty: null, qty_text: "2 ใบ" });
    expect(items.find((i) => i.item_id === gs.find((x) => x.name === "ทดสอบ มะนาวฝาน")?.item_id)?.name).toBe("ทดสอบ มะนาว");
  });

  it("ของทำเอง: สูตรมาพร้อมส่วนผสมที่ชี้วัตถุดิบในปลายทาง · หมวดห้องทดลอง + หมวดระบบของปลายทาง", async () => {
    const items = await rowsOf("bar_item", EB);
    const syr = items.find((i) => i.name === "ทดสอบ ไซรัป")!;
    const prep = (await rowsOf("bar_prep", EB, "item_id")).find((p) => p.item_id === syr.item_id)!;
    expect(prep).toMatchObject({ std_yield: 1000, note: "ทดสอบ ต้ม 10 นาที" });
    const inp = (await rowsOf("bar_prep_input", EB, "item_id")).filter((x) => x.item_id === syr.item_id);
    expect(inp.map((x) => items.find((i) => i.item_id === x.input_item_id)?.name)).toEqual(["ทดสอบ น้ำตาล"]);
    const lab = (await rowsOf("bar_lab_category", EB)).map((x) => x.name);
    expect(lab).toEqual(expect.arrayContaining(["ทดลองสูตร", "ทดสอบ งานอีเวนต์"]));
  });

  it("นำเข้ารอบ 2 = ข้ามทั้งหมด (ไม่มีอะไรซ้ำ)", async () => {
    const before = await snapshot(BAR_TABLES, EB);
    const r = await ok(cB, "bar", true);
    expect(r.counts.new ?? 0).toBe(0);
    expect(await snapshot(BAR_TABLES, EB)).toEqual(before);
  });
});

describe("ชุดกติกาเงินเดือน", () => {
  it("ปลายทางมีแค่สูตรวันทำงานตั้งต้น = นำเข้าได้ · ทุกคอลัมน์ตรงต้นทาง (รหัสเดิม) · บัญชีเงินของขาไม่พา", async () => {
    const r = await ok(cB, "payroll_rules", true);
    expect(r.counts.new, "positive control").toBeGreaterThan(0);
    for (const t of PAY_TABLES) {
      const src = await rowsOf(t, EA, "code");
      const dst = (await rowsOf(t, EB, "code")).filter((x) => src.some((s) => s.code === x.code));
      expect(dst.length, t).toBe(src.length);
      const drop = t === "pay_post_legs" ? ["account_name"] : [];
      expect(dst.map((x) => strip(x, drop)), t).toEqual(src.map((x) => strip(x, drop)));
    }
    const leg = (await rowsOf("pay_post_legs", EB, "code"))[0];
    expect(leg.account_name).toBeNull();
    // สูตรวันทำงานตั้งต้นของ B ยังอยู่ (ต้นทางไม่มีรหัสนี้ — ไม่ถูกลบ)
    expect((await rowsOf("pay_variables", EB, "code")).filter((x) => x.work_days_for !== null)).toHaveLength(2);
  });

  it("ค่าตั้งกติกาตามมา (กลุ่ม 2 แถว · ชั่วโมงต่อวัน) — บัญชีจ่ายเงินเดือนไม่มา", async () => {
    const { data } = await admin().from("app_settings").select("kind, value").eq("tenant_id", T.tenantId).eq("entity_id", EB)
      .in("kind", ["pay_group", "payroll_hours_per_day", "payroll_pay_account"]).order("kind").order("sort");
    expect(data).toEqual([
      { kind: "pay_group", value: "ทดสอบ กลุ่มA" },
      { kind: "pay_group", value: "ทดสอบ กลุ่มB" },
      { kind: "payroll_hours_per_day", value: "9" },
    ]);
  });

  it("🚨 รอบ 2: ปลายทางมีกติกาแล้ว = บล็อก ไม่ผสม 2 ชุด · ไม่มีอะไรถูกเขียน", async () => {
    const before = await snapshot(PAY_TABLES, EB);
    const r = await imp(cB, "payroll_rules", EA, true);
    expect(r.error?.message ?? "").toContain("มีกติกาเงินเดือนแล้ว");
    expect(await snapshot(PAY_TABLES, EB)).toEqual(before);
  });
});

describe("🐞 0124 — ต้นทางที่มีแค่สูตรวันทำงานตั้งต้น = ยังไม่มีกติกาให้นำเข้า", () => {
  it("กิจการ C (ว่าง) นำเข้าจาก D (มีแค่แถวตั้งต้นของ provision) = หยุด 'ยังไม่มีกติกา' · ไม่มีอะไรถูกเขียน", async () => {
    const db = admin();
    for (const e of ["EID03", "EID04"]) {
      const r = await db.from("entities").insert({ tenant_id: T.tenantId, entity_id: e, name: `ทดสอบ กิจการ ${e}`, is_vat: true });
      if (r.error) throw new Error(r.error.message);
    }
    const d = await db.from("pay_variables").insert(defaultWorkDayRows(T.tenantId, "EID04"));
    if (d.error) throw new Error(d.error.message);
    const cC = await signIn(T, h("EID03"));
    try {
      const r = await imp(cC, "payroll_rules", "EID04", false, "EID03");
      expect(r.error?.message ?? "").toContain("EID04 ยังไม่มีกติกาเงินเดือนให้นำเข้า");
      expect(await countOf("pay_variables", "EID03")).toBe(0);
      // positive control: ต้นทาง A (มีกติกาจริง) เข้า C ได้
      const ok2 = await imp(cC, "payroll_rules", EA, false, "EID03");
      expect(ok2.error, ok2.error?.message).toBeNull();
    } finally {
      await cC.auth.signOut().catch(() => {});
    }
  });
});
