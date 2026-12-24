import { describe, it, expect, beforeAll, afterAll } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { admin, assertTestEnv, cleanupTestTenants, seedTenant, seedUser, type Tenant } from "./harness";

/**
 * D236 — Claude connector ฝั่งบาร์ กับฐานข้อมูลจริง (authenticate + buildServer ตัวจริง · token ผู้ใช้จริง · RLS เต็ม)
 * ★ ทุกการบันทึกพิสูจน์ 2 ทิศ: เข้าถูกจำนวน + กดการ์ดใบเดิมซ้ำแล้วไม่เข้าซ้ำ
 */
let T: Tenant;
let c: Client;
const token: Record<string, string> = {};
process.env.NEXT_PUBLIC_SUPABASE_URL = process.env.TENANT_TEST_SUPABASE_URL;
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = process.env.TENANT_TEST_ANON_KEY;

type R = { isError?: boolean; structuredContent?: Record<string, unknown>; content?: { type: string; text?: string }[] };
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;
const textOf = (r: R) => (r.content ?? []).map((x) => x.text ?? "").join(" ");

async function connect(role: string) {
  const { authenticate } = await import("@/lib/connector/session");
  const { buildServer } = await import("@/lib/connector/tools");
  const auth = await authenticate(token[role]);
  if (!auth.ok) throw new Error("ต่อไม่ได้: " + role);
  const server = buildServer({ db: auth.db, me: auth.me, entityDb: auth.entityDb });
  const [ct, st] = InMemoryTransport.createLinkedPair();
  await server.connect(st);
  const client = new Client({ name: "test", version: "1.0.0" });
  await client.connect(ct);
  return client;
}
const call = async (name: string, args: Record<string, unknown> = {}, cl = c) => (await cl.callTool({ name, arguments: args })) as R;
const read = async (name: string, args: Record<string, unknown> = {}, cl = c): Promise<Any> => {
  const r = await call(name, args, cl);
  if (r.isError) throw new Error(textOf(r));
  return JSON.parse(textOf(r));
};
const card = async (name: string, args: Record<string, unknown>): Promise<Any> => {
  const r = await call(name, args);
  if (r.isError) throw new Error(textOf(r));
  return r.structuredContent;
};
const save = async (d: Any, extra: Record<string, unknown> = {}): Promise<Any> => {
  const r = await call("bar_card_save", { tenant_slug: d.tenant_slug, entity_id: d.entity_id, kind: d.card, key: d.key ?? "", args: d.args, ...extra });
  return r.structuredContent ?? { saved: false, why: textOf(r) };
};
const stock = async (id: string) => {
  const r = await admin().from("bar_item").select("qty, cost_per_unit, low_qty").eq("tenant_id", T.tenantId).eq("item_id", id).single();
  if (r.error) throw new Error(r.error.message);
  return { qty: Number(r.data.qty), cost: Number(r.data.cost_per_unit), low: r.data.low_qty === null ? null : Number(r.data.low_qty) };
};

beforeAll(async () => {
  assertTestEnv();
  await cleanupTestTenants();
  T = await seedTenant("cbar");
  const db = admin();
  const mod = await db.from("tenants").update({ modules_enabled: ["production", "accounting", "sales", "payroll", "bar"] }).eq("id", T.tenantId);
  if (mod.error) throw new Error(mod.error.message);
  const base = { tenant_id: T.tenantId, entity_id: T.entityId };
  const ins = async (table: string, rows: Record<string, unknown>[]) => {
    const r = await db.from(table).insert(rows.map((x) => ({ ...base, ...x })));
    if (r.error) throw new Error(`${table}: ${r.error.message}`);
  };
  await ins("bar_item", [
    { item_id: "T-GIN", name: "ทดสอบ จิน", unit: "ml", qty: 1000, cost_per_unit: 1, pack_size: 700, pack_label: "ขวด (700 ml)", low_qty: 700 },
    { item_id: "T-LIME", name: "ทดสอบ มะนาว", unit: "g", qty: 5000, cost_per_unit: 0.05, pack_size: null, pack_label: null, low_qty: null },
    { item_id: "T-JUICE", name: "ทดสอบ น้ำมะนาว", unit: "ml", qty: 0, cost_per_unit: 0, pack_size: null, pack_label: null, low_qty: null },
    { item_id: "T-RYE", name: "ทดสอบ ไรย์", unit: "ml", qty: 300, cost_per_unit: 2, pack_size: 700, pack_label: "ขวด", low_qty: null },
  ]);
  await ins("bar_prep", [{ item_id: "T-JUICE", std_yield: 300 }]);
  await ins("bar_prep_input", [{ item_id: "T-JUICE", input_item_id: "T-LIME", line_no: 1, qty: 1000 }]);
  await ins("bar_category", [{ category_id: "T-CAT", name: "ทดสอบ ค็อกเทล" }]);
  await ins("bar_menu", [{ menu_id: "T-GIMLET", name: "ทดสอบ Gimlet", price: 250, category_id: "T-CAT", method: "Shake" }]);
  await ins("bar_recipe", [{ menu_id: "T-GIMLET", item_id: "T-GIN", qty: 60 }, { menu_id: "T-GIMLET", item_id: "T-JUICE", qty: 30 }]);
  for (const role of ["main", "general_staff", "viewer", "accounting"]) {
    const u = await seedUser(T, role);
    const g = await db.from("connector_users").insert({ user_id: u.userId, note: "zz-test D236" });
    if (g.error) throw new Error(g.error.message);
    token[role] = (await (u.client as SupabaseClient).auth.getSession()).data.session!.access_token;
  }
  c = await connect("main");
}, 300_000);

afterAll(async () => {
  await cleanupTestTenants();
});

describe("สิทธิ์", () => {
  it("viewer อ่านได้ เขียนไม่ได้ · พนักงานบัญชีไม่มีเครื่องมือบาร์ · พนักงานทุกฝ่ายไม่เห็นทุน", async () => {
    const names = async (r: string) => (await (await connect(r)).listTools()).tools.map((t) => t.name).filter((n) => n.startsWith("bar_"));
    const v = await names("viewer");
    expect(v).toContain("bar_recipes");
    for (const n of ["bar_receive_preview", "bar_add_to_bill", "bar_card_save", "bar_set_reorder_points"]) expect(v).not.toContain(n);
    expect(await names("accounting")).toEqual([]);
    const g = await connect("general_staff");
    expect(await names("general_staff")).toContain("bar_card_save");
    expect(JSON.stringify(await read("bar_items", {}, g))).not.toContain("cost_per_unit");
    expect(JSON.stringify(await read("bar_items"))).toContain("cost_per_unit");
    expect((await read("who_am_i")).bar_guide.length).toBeGreaterThan(3);
  });
});

describe("อ่าน", () => {
  it("สูตรครบ · ของที่นับหลัก = ที่เมนูใช้ + วัตถุดิบของของทำเอง · ไรย์อยู่กลุ่มนอกเมนู", async () => {
    const r = await read("bar_recipes", { search: "gimlet" });
    expect(r.menus[0]).toMatchObject({ price: 250, category: "ทดสอบ ค็อกเทล", method: "Shake" });
    expect(r.menus[0].recipe).toEqual(expect.arrayContaining([{ ingredient: "ทดสอบ จิน", qty: "60 ml" }, { ingredient: "ทดสอบ น้ำมะนาว", qty: "30 ml" }]));
    const ids = async (scope: string) => (await read("bar_items", { scope })).items.map((i: Any) => i.item_id).sort();
    expect(await ids("menu")).toEqual(["T-GIN", "T-JUICE", "T-LIME"]);
    expect(await ids("not_in_menu")).toEqual(["T-RYE"]);
  });
});

describe("เฟส 1 — รับของเข้า", () => {
  it("รับ 2 ขวด + ของใหม่ → สต็อก/ทุนถูก · กดซ้ำไม่เข้าซ้ำ · บิลเดิมเปิดการ์ดใหม่ต้องยืนยัน", async () => {
    const args = {
      bill_ref: "ZZ-1", source: "ร้านทดสอบ",
      lines: [
        { bill_text: "GIN 70CL", action: "receive", item: "ทดสอบ จิน", qty: 2, unit: "ขวด", cost_total: 2800 },
        { bill_text: "CAMPARI", action: "new", new_item: { name: "ทดสอบ คัมพารี", unit: "ml", pack_size: 750, pack_label: "ขวด" }, qty: 1, unit: "pack", cost_total: 900 },
        { bill_text: "ถุงขยะ", action: "skip" },
      ],
    };
    const d = await card("bar_receive_preview", args);
    expect(d).toMatchObject({ card: "bar_receive", errors: [], count: 2, added: 1, total: 3700, duplicates: [] });
    expect((await stock("T-GIN")).qty).toBe(1000); // ดูการ์ดเฉย ๆ ต้องไม่บันทึก
    expect(await save(d)).toMatchObject({ saved: true });
    expect(await stock("T-GIN")).toMatchObject({ qty: 2400, cost: expect.closeTo((1000 + 2800) / 2400, 3) });
    for (const x of [{}, { confirm_duplicate: true }]) expect((await save(d, x)).message).toContain("ไม่ได้บันทึกซ้ำ");
    expect((await stock("T-GIN")).qty).toBe(2400);
    const badCard = await card("bar_receive_preview", { lines: [args.lines[1], { bill_text: "RYE", action: "receive", item: "T-RYE", qty: 1, unit: "ml", cost_total: 2 }] });
    expect((await save(badCard)).why).toContain("อยู่แล้ว");
    expect((await stock("T-RYE")).qty).toBe(300);
    const again = await card("bar_receive_preview", { ...args, lines: [args.lines[0]] });
    expect(again.duplicates[0]).toContain("ZZ-1");
    expect((await save(again)).saved).toBe(false);
    expect((await stock("T-GIN")).qty).toBe(2400);
    const n = await admin().from("bar_item").select("qty").eq("tenant_id", T.tenantId).eq("name", "ทดสอบ คัมพารี");
    expect(n.data?.map((x) => Number(x.qty))).toEqual([750]);
  });
  it("การ์ดของกิจการ/ลูกค้าอื่น = ไม่บันทึก", async () => {
    const d = await card("bar_receive_preview", { lines: [{ bill_text: "x", action: "receive", item: "T-GIN", qty: 1, unit: "ml", cost_total: 1 }] });
    expect((await save({ ...d, tenant_slug: "someone-else" })).saved).toBe(false);
    expect((await save({ ...d, entity_id: "EID-NOPE" })).saved).toBe(false);
    expect((await stock("T-GIN")).qty).toBe(2400);
  });
});

describe("เฟส 2 — ของทำเอง", () => {
  it("มะนาว 3 กก. ได้ 900 ml → ตัด/เข้า/ทุนถูก · กดซ้ำไม่ซ้ำ · bar_prep_day รู้ว่าทำแล้ว", async () => {
    expect((await read("bar_prep_day")).not_recorded.map((x: Any) => x.item_id)).toEqual(["T-JUICE"]);
    const d = await card("bar_prep_preview", { item: "ทดสอบ น้ำมะนาว", inputs: [{ item: "ทดสอบ มะนาว", qty: 3, unit: "กก." }], yield_qty: 900, yield_unit: "ml" });
    expect(d).toMatchObject({ errors: [], multiplier: 3, std_yield: 900, cost: 150 });
    expect(await save(d)).toMatchObject({ saved: true });
    expect((await save(d, { confirm_duplicate: true })).message).toContain("ไม่ได้บันทึกซ้ำ");
    expect((await stock("T-LIME")).qty).toBe(2000);
    expect(await stock("T-JUICE")).toMatchObject({ qty: 900, cost: expect.closeTo(150 / 900, 3) });
    const day = await read("bar_prep_day");
    expect(day.recorded).toHaveLength(1);
    expect(day.not_recorded).toEqual([]);
  });
  it("แช่ → กรอง: วัตถุดิบตัดครั้งเดียว", async () => {
    const d = await card("bar_prep_preview", { item: "T-JUICE", mode: "soak", multiplier: 1 });
    expect(await save(d, { confirm_duplicate: true })).toMatchObject({ saved: true });
    expect((await stock("T-LIME")).qty).toBe(1000);
    const id = (await read("bar_prep_day")).soaking[0].batch_id;
    const f = await card("bar_prep_preview", { item: "T-JUICE", mode: "finish", batch_id: id, yield_qty: 280 });
    expect(await save(f)).toMatchObject({ saved: true });
    expect((await save(f)).saved).toBe(false);
    expect((await stock("T-LIME")).qty).toBe(1000);
    expect((await stock("T-JUICE")).qty).toBe(1180);
  });
});

describe("เฟส 3 — บิล", () => {
  it("เปิดบิล → ลบ 1 บรรทัด → ยอดเปลี่ยนหลังเปิดการ์ดกดไม่ได้ → ปิด → ปิดซ้ำไม่ได้", async () => {
    const start = (await stock("T-GIN")).qty;
    const o = await read("bar_add_to_bill", { name: "โต๊ะ 1", lines: [{ menu: "ทดสอบ Gimlet", qty: 2 }, { menu: "T-GIMLET", qty: 1, free: true }] });
    expect(o.bill.total_before_bill_discount).toBe(500);
    expect((await stock("T-GIN")).qty).toBe(start - 180);
    const dup = await call("bar_add_to_bill", { name: "โต๊ะ 1", lines: [{ menu: "T-GIMLET", qty: 1 }] });
    expect(dup.isError).toBe(true);
    const no = o.bill.sale_no;
    const d = await card("bar_bill_card", { sale_no: no });
    expect(d.grand_total).toBe(500);
    const free = d.lines.find((l: Any) => l.free).line_no;
    expect((await call("bar_void_line", { tenant_slug: d.tenant_slug, entity_id: d.entity_id, sale_no: no, line_no: free })).isError).toBeFalsy();
    expect((await stock("T-GIN")).qty).toBe(start - 120);
    await read("bar_add_to_bill", { sale_no: no, lines: [{ menu: "T-GIMLET", qty: 1 }] });
    const stale = await save(d, { expected_total: d.grand_total });
    expect(stale).toMatchObject({ saved: false, card: { grand_total: 750 } });
    const pay = { ...stale.card, args: { ...stale.card.args, discount_mode: "pct", discount_value: 10, method: "เงินสด" } };
    expect(await save(pay, { expected_total: 675 })).toMatchObject({ saved: true });
    const s = await admin().from("bar_sale").select("status, method, grand_total, discount_pct").eq("tenant_id", T.tenantId).eq("sale_no", no).single();
    expect(s.data).toMatchObject({ status: "ปกติ", method: "เงินสด" });
    expect([Number(s.data!.grand_total), Number(s.data!.discount_pct)]).toEqual([675, 10]);
    expect((await save(pay, { expected_total: 675 })).why).toContain("ปิดไปแล้ว");
    expect((await read("bar_open_bills")).open).toEqual([]);
  });
});

describe("เฟส 4 — นับสต็อก + ควรซื้ออะไร", () => {
  it("นับ 1 ขวด + 300 ml → ตั้งยอด · ยอดขยับหลังเปิดการ์ด = ไม่ทับ · กดซ้ำไม่ซ้ำ", async () => {
    const lines = [{ item: "T-GIN", parts: [{ qty: 1, unit: "ขวด" }, { qty: 300, unit: "ml" }] }, { item: "T-RYE", parts: [{ qty: 300, unit: "ml" }] }];
    const d = await card("bar_count_preview", { lines });
    expect(d).toMatchObject({ errors: [], changed: 1, same: 1 });
    const before = Object.fromEntries(d.rows.map((r: Any) => [r.item_id, r.before]));
    const o = await read("bar_add_to_bill", { name: "คั่น", lines: [{ menu: "T-GIMLET", qty: 1 }] });
    expect(o.ok).toBe(true);
    const now = (await stock("T-GIN")).qty;
    const clash = await save(d, { expected_before: before });
    expect(clash.why).toContain("เปลี่ยน");
    expect((await stock("T-GIN")).qty).toBe(now);
    const fresh = Object.fromEntries(clash.card.rows.map((r: Any) => [r.item_id, r.before]));
    expect(await save(clash.card, { expected_before: fresh })).toMatchObject({ saved: true });
    expect((await stock("T-GIN")).qty).toBe(1000);
    expect((await save(clash.card, { expected_before: { ...fresh, "T-GIN": 1000 } })).message).toContain("ไม่ได้บันทึกซ้ำ");
  });
  it("ยอดขาย + แผนซื้อ + ตั้งจุดเตือน", async () => {
    const s = await read("bar_sales");
    expect(s).toMatchObject({ open_nights: 1, bills: 1, total: 675 });
    const p = await read("bar_stock_plan", { cover_days: 10, all: true });
    const gin = p.items.find((i: Any) => i.item_id === "T-GIN");
    expect(gin).toMatchObject({ used_per_open_night: 240, action: "buy", need: 1400, need_purchase_units: 2, suggested_reorder_point: 480 });
    // 1180 − 4 แก้ว × 30 = 1060 · ใช้คืนละ 120 × 10 คืน = 1200 → ต้องทำเพิ่ม 140 (ของทำเอง = make ไม่ใช่ buy)
    expect(p.items.find((i: Any) => i.item_id === "T-JUICE")).toMatchObject({ action: "make", need: 140 });
    expect(p.items.find((i: Any) => i.item_id === "T-RYE")?.action).toBe("ok");
    expect(p.caveat).toContain("1 วัน");
    const u = await read("bar_set_reorder_points", { points: [{ item: "T-GIN", qty: 2, unit: "ขวด" }] });
    expect(u.updated[0]).toMatchObject({ before: 700, after: 1400 });
    expect(await stock("T-GIN")).toMatchObject({ qty: 1000, low: 1400 });
  });
});
