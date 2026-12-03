import { describe, it, expect, beforeAll, afterAll } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { admin, assertTestEnv, cleanupTestTenants, seedTenant, seedUser, signIn, type Tenant } from "./harness";
import { ENTITY_HEADER } from "../../lib/shared/entityWorkspace";
import { lineTargetFor, type LineRow } from "../../lib/shared/lineTarget";

/**
 * D193 — ทาง Y เฟส 6 (migration 0122 · บัญชี + Claude connector + LINE) กับ **ฐานข้อมูลจริง** · พิสูจน์ 2 ทิศ
 *
 *   LINE (Q10 · 0122)
 *     1. CHECK: LINE เป็นได้ทั้งค่ากลางและของกิจการ · kind ต่อกิจการเดิมยังบังคับ · kind อื่นยังห้ามมีกิจการ
 *     2. RLS: เลือก A เห็นกลุ่มกลาง + ของ A ไม่เห็นของ B · เขียนของ B ไม่ได้ · พนักงานที่ไม่ใช่ admin ไม่เห็นค่า LINE เลย
 *     3. ปลายทางจริงจากแถวใน DB: B ได้กลุ่มของ B + โทเคนกลาง · A ได้กลุ่มกลาง
 *   connector (Q14)
 *     4. who_am_i.current_entity = กิจการล่าสุดที่เลือกในแอป (profiles.last_entity_id)
 *     5. ไม่ระบุกิจการ = กิจการล่าสุด · ระบุ B = เห็นของ B เท่านั้น · กิจการที่ไม่มี/นอกสิทธิ์ = หยุดพร้อมบอกรายชื่อ
 *     6. 🚨 header นอกสิทธิ์ถูก DB ข้ามเงียบ ๆ — entityDbFor ต้องจับได้ (ไม่ทำในกิจการล่าสุดแทน)
 *     7. การ์ดขายผูกกิจการที่เปิด: เปิดการ์ด B (แอปอยู่ A) → สลับแอปไป A อีกที → กดขาย = ออเดอร์/สต็อก B · A ไม่ขยับ
 *     8. บิลหมวดรับวัตถุดิบ: client ของกิจการบิล = สต็อกรับ · client กิจการล่าสุด (คนละกิจการ) = DB บล็อก (เหตุที่ save_bill ต้องสลับ)
 *
 * ★ ข้อมูลตั้งต้นสร้างด้วย service role · ทุกข้อสิทธิ์ยิงด้วยผู้ใช้จริง (anon key + JWT) · connector เรียก authenticate()+buildServer() ตัวจริง
 */

const EA = "EID01";
const EB = "EID02";
const h = (id: string) => ({ [ENTITY_HEADER]: id });
const P2 = "T-P2-โรงสอง";
const MENU_B = "เมนูโรงสอง";

let T: Tenant;
let cA: SupabaseClient; // main · เลือก A
let cB: SupabaseClient; // main · เลือก B
let cSaleB: SupabaseClient; // sales (ไม่ใช่ admin) · เลือก B
const token: Record<string, string> = {};
const userId: Record<string, string> = {};

// tokenClient() ใน session.ts อ่าน env ของแอป — ชี้ไป DB ทดสอบ
process.env.NEXT_PUBLIC_SUPABASE_URL = process.env.TENANT_TEST_SUPABASE_URL;
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = process.env.TENANT_TEST_ANON_KEY;

async function connect(who: string) {
  const { authenticate } = await import("@/lib/connector/session");
  const { buildServer } = await import("@/lib/connector/tools");
  const auth = await authenticate(token[who]);
  if (!auth.ok) throw new Error(`connect ${who}: ${auth.message}`);
  const server = buildServer({ db: auth.db, me: auth.me, entityDb: auth.entityDb });
  const [ct, st] = InMemoryTransport.createLinkedPair();
  await server.connect(st);
  const client = new Client({ name: "test", version: "1.0.0" });
  await client.connect(ct);
  return { auth, client };
}
type CallResult = { isError?: boolean; structuredContent?: Record<string, unknown>; content?: { type: string; text?: string }[] };
const textOf = (r: CallResult) => (r.content ?? []).map((c) => c.text ?? "").join(" ");
const call = async (c: Client, name: string, args: Record<string, unknown> = {}) =>
  (await c.callTool({ name, arguments: args })) as CallResult;
const setLast = async (who: string, e: string) => {
  const r = await admin().from("profiles").update({ last_entity_id: e }).eq("id", userId[who]);
  if (r.error) throw new Error(r.error.message);
};
const stockOf = async (e: string, pid: string) => {
  const r = await admin().from("stock_product").select("balance").eq("tenant_id", T.tenantId).eq("entity_id", e).eq("product_id", pid).maybeSingle();
  if (r.error) throw new Error(r.error.message);
  return Number(r.data?.balance ?? 0);
};

beforeAll(async () => {
  assertTestEnv();
  await cleanupTestTenants();
  T = await seedTenant("y6");
  const db = admin();
  const must = (l: string, r: { error: { message: string } | null }) => {
    if (r.error) throw new Error(`seed ${l}: ${r.error.message}`);
  };
  must("กิจการ B", await db.from("entities").insert({ tenant_id: T.tenantId, entity_id: EB, name: "โรงทดสอบที่สอง", is_vat: true }));
  const b = { tenant_id: T.tenantId, entity_id: EB };
  // ขายของกิจการ B: สินค้า + สต็อก + เมนู + ค่าตั้งขาย (D190 ต่อกิจการ)
  must("สินค้า B", await db.from("products").insert({ ...b, product_id: P2, name: "สุราโรงสอง", degree: 40, bottle_size_l: 0.7 }));
  must("สต็อก B", await db.from("log_product").insert({ ...b, doc_date: "2026-01-01", trans_type: "รับ", product_id: P2, amount: 30 }));
  must("เมนู B", await db.from("sale_menu").insert({ ...b, menu_name: MENU_B, price: 150, category: "สุรา", product_id: P2 }));
  must("วัตถุดิบ B", await db.from("materials").insert({ ...b, material_id: "T-MAT-B1", name: "ข้าวโรงสอง", unit: "กก." }));
  const set = (e: string, kind: string, value: string) => ({ tenant_id: T.tenantId, entity_id: e, kind, value });
  must("ค่าตั้งขาย", await db.from("app_settings").insert([
    set(EA, "sales_revenue_account", "บัญชีทดสอบ"), set(EA, "pos_walkin_contact", T.contactId),
    set(EB, "sales_revenue_account", "บัญชีโรงสอง"), set(EB, "pos_walkin_contact", T.contactId),
  ]));
  // LINE: กลุ่มกลาง (โทเคน + กลุ่ม) · B ตั้งแค่กลุ่มแยก (ใช้โทเคนกลาง) — ผ่าน service role (CHECK ใหม่ต้องยอม)
  must("LINE", await db.from("app_settings").insert([
    { tenant_id: T.tenantId, entity_id: null, kind: "line_channel_token", value: "T-TOK-กลาง" },
    { tenant_id: T.tenantId, entity_id: null, kind: "line_group_id", value: "T-GRP-กลาง" },
    { tenant_id: T.tenantId, entity_id: EB, kind: "line_group_id", value: "T-GRP-โรงสอง" },
  ]));

  cA = await signIn(T, h(EA));
  cB = await signIn(T, h(EB));
  const sale = await seedUser(T, "sales", h(EB));
  cSaleB = sale.client;

  // ผู้ใช้ connector: พนักงานทุกฝ่าย (เห็นทุกกิจการ) + ฝ่ายขายที่ถูกจำกัดให้เห็นแค่ A
  for (const [who, role] of [["staff", "general_staff"], ["limited", "sales_manager"]] as const) {
    const u = await seedUser(T, role);
    userId[who] = u.userId;
    must(`connector ${who}`, await db.from("connector_users").insert({ user_id: u.userId, note: "zz-test D193" }));
    const s = await (u.client as SupabaseClient).auth.getSession();
    token[who] = s.data.session!.access_token;
  }
  must("จำกัดกิจการ", await db.from("profiles").update({ allowed_entity_ids: [EA] }).eq("id", userId.limited));
  await setLast("staff", EA);
}, 300_000);

afterAll(async () => {
  for (const c of [cA, cB, cSaleB]) await c?.auth.signOut().catch(() => {});
  await cleanupTestTenants();
}, 120_000);

// ─────────────────────────────────────────────────────────────────────────────
describe("LINE ① CHECK 0122 — 3 กลุ่ม kind", () => {
  it("LINE ของกิจการ / ค่ากลาง ใส่ได้ทั้งคู่ (seed ผ่านแล้ว) · ของกิจการ A ใส่ได้อีกแถว", async () => {
    const r = await admin().from("app_settings").insert({ tenant_id: T.tenantId, entity_id: EA, kind: "line_channel_token", value: "T-TOK-A-ชั่วคราว" });
    expect(r.error, r.error?.message).toBeNull();
    await admin().from("app_settings").delete().eq("tenant_id", T.tenantId).eq("value", "T-TOK-A-ชั่วคราว");
  });
  it("🚨 kind ต่อกิจการเดิมยังบังคับ (ไม่มีกิจการ = ล้ม) · kind อื่นยังห้ามมีกิจการ", async () => {
    const a = await admin().from("app_settings").insert({ tenant_id: T.tenantId, entity_id: null, kind: "sales_revenue_account", value: "T-ผิด" });
    expect(a.error?.message ?? "").toMatch(/app_settings_entity_scope_check/);
    const b = await admin().from("app_settings").insert({ tenant_id: T.tenantId, entity_id: EB, kind: "brand_name", value: "T-ผิด" });
    expect(b.error?.message ?? "").toMatch(/app_settings_entity_scope_check/);
    const c = await admin().from("app_settings").insert({ tenant_id: T.tenantId, entity_id: null, kind: "bar_promptpay_id", value: "T-ผิด" });
    expect(c.error?.message ?? "").toMatch(/app_settings_entity_scope_check/);
  });
});

describe("LINE ② RLS — เห็น/เขียนเฉพาะค่ากลาง + กิจการที่เลือก · admin เท่านั้น", () => {
  const lineRows = async (c: SupabaseClient) => {
    const { data, error } = await c.from("app_settings").select("kind, value, entity_id").in("kind", ["line_channel_token", "line_group_id"]);
    if (error) throw new Error(error.message);
    return (data ?? []) as LineRow[];
  };
  it("เลือก A: เห็นกลุ่มกลาง 2 แถว ไม่เห็นกลุ่มของ B · เลือก B: เห็นกลาง + ของ B", async () => {
    const a = await lineRows(cA);
    expect(a.map((r) => r.entity_id)).toEqual([null, null]);
    const b = await lineRows(cB);
    expect(b.filter((r) => r.entity_id === EB).map((r) => r.value)).toEqual(["T-GRP-โรงสอง"]);
    expect(b.filter((r) => r.entity_id === null)).toHaveLength(2);
  });
  it("เลือก A เขียนกลุ่มของ B ไม่ได้ · ของ A ได้ (positive control)", async () => {
    const bad = await cA.from("app_settings").insert({ kind: "line_group_id", value: "T-GRP-แอบ", entity_id: EB });
    expect(bad.error, "เลือก A แต่เขียนของ B ต้องล้ม").not.toBeNull();
    const ok = await cA.from("app_settings").insert({ kind: "line_group_id", value: "T-GRP-A", entity_id: EA });
    expect(ok.error, ok.error?.message).toBeNull();
    const del = await cA.from("app_settings").delete().eq("kind", "line_group_id").eq("entity_id", EA).select();
    expect(del.data ?? []).toHaveLength(1);
  });
  it("ลบกลุ่มกลางแบบกรอง entity_id is null ไม่แตะกลุ่มของกิจการ (ทางที่หน้าตั้งค่าใช้)", async () => {
    // ใส่กลุ่มกลางชั่วคราวเพิ่ม แล้วลบด้วยตัวกรองเดียวกับ saveLineAction — ของ B ต้องอยู่ครบ
    const ins = await cB.from("app_settings").insert({ kind: "line_group_id", value: "T-GRP-กลาง2", entity_id: null });
    expect(ins.error, ins.error?.message).toBeNull();
    const del = await cB.from("app_settings").delete().eq("kind", "line_group_id").eq("value", "T-GRP-กลาง2").is("entity_id", null).select();
    expect(del.data ?? []).toHaveLength(1);
    const left = await admin().from("app_settings").select("value").eq("tenant_id", T.tenantId).eq("entity_id", EB).eq("kind", "line_group_id");
    expect(left.data?.map((x) => x.value)).toEqual(["T-GRP-โรงสอง"]);
  });
  it("🚨 พนักงานขาย (ไม่ใช่ admin) เลือก B: ไม่เห็นค่า LINE สักแถว (โทเคน = ค่าลับ)", async () => {
    expect(await lineRows(cSaleB)).toEqual([]);
  });
});

describe("LINE ③ ปลายทางจริงจากแถวใน DB (ตัวเดียวกับ lib/line)", () => {
  it("B = กลุ่มของ B + โทเคนกลาง · A = กลุ่มกลาง · ข้อความไม่ผูกกิจการ = กลุ่มกลาง", async () => {
    const { data, error } = await admin().from("app_settings").select("kind, value, entity_id")
      .eq("tenant_id", T.tenantId).in("kind", ["line_channel_token", "line_group_id"]);
    expect(error).toBeNull();
    const rows = (data ?? []) as LineRow[];
    expect(lineTargetFor(rows, EB)).toMatchObject({ token: "T-TOK-กลาง", groupId: "T-GRP-โรงสอง" });
    expect(lineTargetFor(rows, EA)).toMatchObject({ token: "T-TOK-กลาง", groupId: "T-GRP-กลาง" });
    expect(lineTargetFor(rows, null)).toMatchObject({ groupId: "T-GRP-กลาง" });
  });
});

// ─────────────────────────────────────────────────────────────────────────────
describe("connector ④⑤ — กิจการล่าสุดในแอป + สั่งกิจการอื่นในแชท", () => {
  it("who_am_i.current_entity = กิจการล่าสุดที่เลือกในแอป (สลับในแอป → connector ตาม)", async () => {
    await setLast("staff", EA);
    let j = JSON.parse(textOf(await call((await connect("staff")).client, "who_am_i")));
    expect(j.current_entity).toBe(EA);
    await setLast("staff", EB);
    j = JSON.parse(textOf(await call((await connect("staff")).client, "who_am_i")));
    expect(j.current_entity).toBe(EB);
    expect(j.current_entity_name).toBe("โรงทดสอบที่สอง");
    await setLast("staff", EA);
  });

  it("sales_menu: ไม่ระบุ = กิจการล่าสุด (A) · ระบุ B = เมนูของ B เท่านั้น · ผลลัพธ์บอกกิจการ", async () => {
    const { client } = await connect("staff");
    const a = JSON.parse(textOf(await call(client, "sales_menu")));
    expect(a.entity.id).toBe(EA);
    expect(a.items.map((i: { name: string }) => i.name)).toEqual(["เมนูทดสอบ"]);
    const b = JSON.parse(textOf(await call(client, "sales_menu", { entity_id: EB })));
    expect(b.entity).toEqual({ id: EB, name: "โรงทดสอบที่สอง" });
    expect(b.items.map((i: { name: string }) => i.name)).toEqual([MENU_B]);
  });

  it("กิจการที่ไม่มี = หยุดพร้อมบอกรายชื่อที่ใช้ได้ (ไม่ทำในกิจการล่าสุดแทน)", async () => {
    const { client } = await connect("staff");
    const r = await call(client, "sales_menu", { entity_id: "EID98" });
    expect(r.isError).toBe(true);
    expect(textOf(r)).toContain("ไม่พบกิจการ EID98");
    expect(textOf(r)).toContain(EB);
  });

  it("ผู้ใช้ถูกจำกัดเห็นแค่ A ขอ B = หยุด · ไม่ระบุ = A (positive control)", async () => {
    const { client } = await connect("limited");
    const r = await call(client, "receivables", { entity_id: EB });
    expect(r.isError).toBe(true);
    expect(textOf(r)).toContain(`ไม่พบกิจการ ${EB}`);
    const ok = await call(client, "receivables");
    expect(ok.isError, textOf(ok)).toBeFalsy();
    expect(JSON.parse(textOf(ok)).entity.id).toBe(EA);
  });
});

describe("connector ⑥ — 🚨 header นอกสิทธิ์ถูก DB ข้ามเงียบ ๆ · entityDbFor ต้องจับได้", () => {
  it("ปลอมรายชื่อกิจการฝั่ง server ให้มี B (ผู้ใช้ถูกจำกัด A) → DB ได้ A ไม่ใช่ B → หยุด", async () => {
    const { authenticate } = await import("@/lib/connector/session");
    const { entityDbFor } = await import("@/lib/connector/entityDb");
    const auth = await authenticate(token.limited);
    if (!auth.ok) throw new Error(auth.message);
    // ชั้นแรก (รายชื่อกิจการ) ถูกหลอก — เหลือชั้นที่สองคือถาม DB ว่าได้กิจการที่ขอจริงไหม
    const me = { ...auth.me, entities: [...auth.me.entities, { entity_id: EB, name: "ปลอม", is_vat: true }] };
    const r = await entityDbFor({ db: auth.db, me, entityDb: auth.entityDb }, EB);
    expect(typeof r).toBe("string");
    expect(String(r)).toContain(`ไม่พบกิจการ ${EB}`);
    // positive control: ขอ A ได้ A
    const ok = await entityDbFor({ db: auth.db, me, entityDb: auth.entityDb }, EA);
    expect(typeof ok === "string" ? ok : ok.entity.id).toBe(EA);
  });
});

describe("connector ⑦ — การ์ดขายผูกกิจการที่เปิด", () => {
  it("เปิดการ์ด B ขณะแอปอยู่ A → สลับแอปไป A อีกที → กดขาย = ขายใน B · A ไม่ขยับ", async () => {
    await setLast("staff", EA);
    const beforeA = await stockOf(EA, T.productId);
    const beforeB = await stockOf(EB, P2);
    expect(beforeB, "positive control").toBe(30);

    const { client } = await connect("staff");
    const pv = await call(client, "pos_preview", { items: [{ menu: MENU_B, quantity: 1 }], entity_id: EB });
    expect(pv.isError, textOf(pv)).toBeFalsy();
    const card = pv.structuredContent!;
    expect(card.entity_id).toBe(EB);
    expect(card.entity_name).toBe("โรงทดสอบที่สอง");
    expect((card.totals as { grand_total: number }).grand_total).toBe(150);

    await setLast("staff", EA); // ผู้ใช้ "สลับ" ในแอป (ยังเป็น A) — การ์ดต้องไม่ย้ายตาม
    const { client: c2 } = await connect("staff");
    const r = await call(c2, "pos_sell", {
      tenant_slug: card.tenant_slug, previewed_at: card.previewed_at,
      expected_total: (card.totals as { grand_total: number }).grand_total,
      customer_id: (card.customer as { id: string }).id, items: card.items, discount: card.discount,
      method: "เงินสด", entity_id: card.entity_id,
    });
    expect(r.isError, textOf(r)).toBeFalsy();
    const sc = r.structuredContent as { qu_no: string };
    const so = await admin().from("sales_orders").select("entity_id, grand_total").eq("tenant_id", T.tenantId).eq("qu_no", sc.qu_no).single();
    expect(so.data).toMatchObject({ entity_id: EB, grand_total: 150 });
    const tx = await admin().from("transactions").select("entity_id, account_name, net_amount")
      .eq("tenant_id", T.tenantId).eq("type", "รายรับ").eq("account_name", "บัญชีโรงสอง");
    expect(tx.data?.map((x) => [x.entity_id, Number(x.net_amount)])).toEqual([[EB, 150]]);
    expect(await stockOf(EB, P2)).toBe(29);
    expect(await stockOf(EA, T.productId)).toBe(beforeA);
  });

  it("การ์ด A ขาย B ไม่ได้: ส่งเมนูของ B มากับการ์ดกิจการล่าสุด (A) = ไม่มีเมนูนี้ → ไม่ขาย", async () => {
    const { client } = await connect("staff");
    const pv = await call(client, "pos_preview", { items: [{ menu: MENU_B, quantity: 1 }] });
    const card = pv.structuredContent as Record<string, unknown> | undefined;
    expect(card?.entity_id).toBe(EA);
    expect((card?.errors as string[]).length, "positive control: เมนูของ B ไม่อยู่ใน A").toBeGreaterThan(0);
  });
});

describe("connector ⑧ — บิลหมวดรับวัตถุดิบต้องใช้ client ของกิจการบิล", () => {
  const saveCost = (c: SupabaseClient, txDate: string) =>
    c.rpc("fn_save_transaction", {
      p: {
        transaction_date: txDate, type: "รายจ่าย", account_name: "บัญชีทดสอบ", category: "วัตถุดิบผลิตสุรา",
        contact_name: "ร้านทดสอบ", description: "ทดสอบ ซื้อข้าวโรงสอง",
        base_amount: 100, discount: 0, amount_after_discount: 100, vat_amount: 0, wht_rate: 0, wht_amount: 0, net_amount: 100,
        entity_id: EB, forward_material: true, source: "claude",
      },
      p_items: [{ item_name: "ข้าวโรงสอง", quantity: 5, in_vat: 0, ex_vat: 0, total_price: 100 }],
    });

  it("client กิจการล่าสุด (A) บันทึกบิลของ B = สต็อก B ไม่รับ (DB บล็อก) — เหตุที่ save_bill ต้องสลับ", async () => {
    await setLast("staff", EA);
    const { auth } = await connect("staff");
    const r = await saveCost(auth.db, "2026-12-01");
    const msg = r.error?.message ?? String((r.data as { warning?: string } | null)?.warning ?? "");
    expect(msg).toContain("สลับแถบบน");
  });

  it("client ของกิจการบิล (entityDbFor B) = สต็อกวัตถุดิบ B รับ · ไม่มี warning", async () => {
    const { authenticate } = await import("@/lib/connector/session");
    const { entityDbFor } = await import("@/lib/connector/entityDb");
    const auth = await authenticate(token.staff);
    if (!auth.ok) throw new Error(auth.message);
    const ed = await entityDbFor({ db: auth.db, me: auth.me, entityDb: auth.entityDb }, EB);
    if (typeof ed === "string") throw new Error(ed);
    const r = await saveCost(ed.db, "2026-12-02");
    expect(r.error, r.error?.message).toBeNull();
    const res = r.data as { ok: boolean; tx_id: string; warning: string | null };
    expect(res.warning, `ไม่ควรมี warning: ${res.warning}`).toBeNull();
    const lm = await admin().from("log_material").select("entity_id, amount, trans_type").eq("tenant_id", T.tenantId).eq("doc_ref", res.tx_id);
    expect(lm.data?.map((x) => [x.entity_id, x.trans_type, Number(x.amount)])).toEqual([[EB, "รับ", 5]]);
  });
});
