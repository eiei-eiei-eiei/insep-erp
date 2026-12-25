import { describe, it, expect, beforeAll, afterAll } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { admin, assertTestEnv, cleanupTestTenants, seedTenant, seedUser, type Tenant } from "./harness";

/**
 * D239 — การ์ดหนึ่งใบบันทึกได้บิลเดียว + เปิดซ้ำรู้สถานะ (migration 0141) กับฐานข้อมูลจริง
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;
let T: Tenant;
let c: Client;
let staff: Client;
process.env.NEXT_PUBLIC_SUPABASE_URL = process.env.TENANT_TEST_SUPABASE_URL;
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = process.env.TENANT_TEST_ANON_KEY;

async function connect(role: string) {
  const { authenticate } = await import("@/lib/connector/session");
  const { buildServer } = await import("@/lib/connector/tools");
  const u = await seedUser(T, role);
  const g = await admin().from("connector_users").insert({ user_id: u.userId, note: "zz-test D239" });
  if (g.error) throw new Error(g.error.message);
  const token = (await (u.client as SupabaseClient).auth.getSession()).data.session!.access_token;
  const auth = await authenticate(token);
  if (!auth.ok) throw new Error("ต่อไม่ได้");
  const [ct, st] = InMemoryTransport.createLinkedPair();
  await buildServer({ db: auth.db, me: auth.me, entityDb: auth.entityDb }).connect(st);
  const client = new Client({ name: "test", version: "1.0.0" });
  await client.connect(ct);
  return client;
}
const call = async (name: string, args: Record<string, unknown>, cl = c): Promise<Any> => {
  const r: Any = await cl.callTool({ name, arguments: args });
  if (r.isError && !r.structuredContent) throw new Error(`${name}: ${(r.content ?? []).map((x: Any) => x.text).join(" ")}`);
  return r;
};
const bill = (price: number) => ({
  entity_id: T.entityId, type: "รายจ่าย", transaction_date: "2026-12-20", contact_name: "ทดสอบ ร้านการ์ด", category: "ทดสอบ หมวด", unpaid: true, has_vat: false, total_on_bill: price,
  items: [{ name: "ทดสอบ ของ", quantity: 1, unit_price: price, job_none: true }],
});
const open = async (card: Any, cl = c) => call("card_open", { tenant_slug: card.tenant_slug, kind: "bill", entity_id: T.entityId, key: card.key, args: card.draft }, cl);
const save = async (card: Any, extra: Any = {}) => (await call("save_bill", { tenant_slug: card.tenant_slug, key: card.key, ...card.draft, ...extra })).structuredContent;
const count = async (key: string) => (await admin().from("transactions").select("tx_id").eq("tenant_id", T.tenantId).eq("idempotency_key", "claude-card:" + key)).data!.length;

beforeAll(async () => {
  assertTestEnv();
  await cleanupTestTenants();
  T = await seedTenant("ccard");
  const db = admin();
  const mod = await db.from("tenants").update({ modules_enabled: ["production", "accounting", "sales", "payroll", "bar"] }).eq("id", T.tenantId);
  const cat = await db.from("app_settings").insert({ tenant_id: T.tenantId, kind: "expense_cat", value: "ทดสอบ หมวด", sort: 1 });
  const it = await db.from("bar_item").insert({ tenant_id: T.tenantId, entity_id: T.entityId, item_id: "T-GIN", name: "ทดสอบ จิน", unit: "ml", qty: 0, cost_per_unit: 0 });
  for (const r of [mod, cat, it]) if (r.error) throw new Error(r.error.message);
  c = await connect("main");
  staff = await connect("general_staff");
}, 300_000);
afterAll(async () => { await cleanupTestTenants(); });

describe("การ์ดลงบิล", () => {
  it("ใบใหม่: ลิสต์ไม่ติดมากับ preview · card_open คืนลิสต์ · บันทึกแล้วคืนแค่สถานะ+เลข · กดซ้ำได้เลขเดิม · ยกเลิกแล้วบอกตามจริงและกดซ้ำไม่ได้", async () => {
    const card = (await call("preview_bill", bill(111))).structuredContent;
    expect(card.key.length).toBeGreaterThan(20);
    expect(card.categories_all).toEqual([]);
    const o = (await open(card)).structuredContent;
    expect(o.state).toBe("none");
    expect(o.card.categories_all).toContain("ทดสอบ หมวด");
    const s = await save(card);
    expect(s).toMatchObject({ ok: true });
    expect((await open(card)).structuredContent).toEqual({ state: "saved", ref: s.tx_id });
    // แก้ยอดในการ์ดแล้วกดอีก (เดิมด่านหน้าตาบิลมองไม่เห็น) ก็ยังเป็นใบเดิม
    expect(await save({ ...card, draft: bill(999) }, { confirm_not_duplicate: true })).toMatchObject({ ok: true, tx_id: s.tx_id, already_saved: true });
    expect(await count(card.key)).toBe(1);
    const v = await admin().from("transactions").update({ status: "ยกเลิก" }).eq("tenant_id", T.tenantId).eq("tx_id", s.tx_id);
    expect(v.error).toBeNull();
    expect((await open(card)).structuredContent).toEqual({ state: "void", ref: s.tx_id });
    expect((await save(card, { confirm_not_duplicate: true })).ok).toBe(false);
    expect(await count(card.key)).toBe(1);
  });
  it("🚨 กดพร้อมกันสองเครื่อง = บิลใบเดียว ทั้งคู่ได้เลขเดียวกัน", async () => {
    const card = (await call("preview_bill", bill(222))).structuredContent;
    const [a, b] = await Promise.all([save(card, { confirm_not_duplicate: true }), save(card, { confirm_not_duplicate: true })]);
    expect(a.tx_id).toBeTruthy();
    expect(a.tx_id).toBe(b.tx_id);
    expect(await count(card.key)).toBe(1);
  });
  it("การ์ดใหม่ของบิลหน้าตาเดียวกัน ยังต้องยืนยันก่อน แล้วลงเป็นใบใหม่ได้ (เหมือนเดิม)", async () => {
    const one = (await call("preview_bill", bill(333))).structuredContent;
    const two = (await call("preview_bill", bill(333))).structuredContent;
    expect((await save(one)).ok).toBe(true);
    expect((await save(two)).ok).toBe(false);
    expect((await save(two, { confirm_not_duplicate: true })).ok).toBe(true);
  });
  it("ไม่มีรหัสการ์ด = ไม่บันทึก · บิลจากหน้าเว็บไม่เก็บรหัส", async () => {
    const card = (await call("preview_bill", bill(444))).structuredContent;
    expect((await save({ ...card, key: "" })).ok).toBe(false);
  });
});

describe("การ์ดบาร์", () => {
  it("รับของ: พนักงานเช็กสถานะได้ (แถวทะเบียนอ่านตรง ๆ ไม่ได้) · ได้เลขรับเข้า", async () => {
    const card = (await call("bar_receive_preview", { lines: [{ bill_text: "gin", action: "receive", item: "T-GIN", qty: 700, unit: "ml", cost_total: 500 }] }, staff)).structuredContent;
    const ask = () => call("card_open", { tenant_slug: card.tenant_slug, kind: "bar_receive", entity_id: card.entity_id, key: card.key, args: {} }, staff);
    expect((await ask()).structuredContent).toEqual({ state: "none", ref: null });
    const s = (await call("bar_card_save", { tenant_slug: card.tenant_slug, entity_id: card.entity_id, kind: "bar_receive", key: card.key, args: card.args }, staff)).structuredContent;
    expect(s.saved).toBe(true);
    const id = (await admin().from("bar_receive").select("id").eq("tenant_id", T.tenantId).single()).data!.id;
    expect((await ask()).structuredContent).toEqual({ state: "saved", ref: `รับเข้า #${id}` });
  });
});
