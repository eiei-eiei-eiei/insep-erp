import { describe, it, expect, beforeAll, afterAll } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { admin, anonClient, assertTestEnv, cleanupTestTenants, seedTenant, seedUser, signIn, type Tenant } from "./harness";

/**
 * D225 — ตัวตรวจสต็อก `fn_stock_drift` (0131) + ตัวซ่อมเดิม `recompute_stock_product` · ยิงฐานข้อมูลจริง
 *
 * ★ ต้องลง migration 0131 ก่อน (ไม่งั้นทุกข้อแดงด้วย "function does not exist")
 * ★ ใช้ tenant ชั่วคราว `zz-test-*` ของ harness เท่านั้น — ไม่แตะ tenant จริง (siamdist ฯลฯ)
 *   แถว integration_log อยู่ใต้ tenant ทดสอบ → `cleanupTestTenants()` ลบตามไปด้วย (D195)
 * ★ positive control ทุกข้อ: สภาพตั้งต้นต้อง "ตรง" ก่อน แล้วค่อยทำให้เพี้ยน (ไม่งั้นผ่านเพราะไม่มีข้อมูล · D85)
 */

let A: Tenant;
let B: Tenant;
let asMain: SupabaseClient;
let asViewer: SupabaseClient;
let asSales: SupabaseClient;
const P = "T-SD-P1";
const P2 = "T-SD-P2"; // สต็อกล้วน ไม่มีประวัติ (ข้อ e)

type Drift = { entity_id: string; product_id: string; stored: number; expected: number };

async function drift(t: Tenant): Promise<Drift[]> {
  const { data, error } = await admin().rpc("fn_stock_drift", { p_tenant: t.tenantId });
  expect(error, error?.message).toBeNull();
  return ((data ?? []) as Drift[]).map((r) => ({ ...r, stored: Number(r.stored), expected: Number(r.expected) }));
}
async function balance(t: Tenant, entity: string, product: string): Promise<number | null> {
  const { data, error } = await admin()
    .from("stock_product")
    .select("balance")
    .eq("tenant_id", t.tenantId)
    .eq("entity_id", entity)
    .eq("product_id", product)
    .maybeSingle();
  expect(error, error?.message).toBeNull();
  return data ? Number(data.balance) : null;
}
async function setBalance(t: Tenant, entity: string, product: string, v: number) {
  const { error, count } = await admin()
    .from("stock_product")
    .update({ balance: v }, { count: "exact" })
    .eq("tenant_id", t.tenantId)
    .eq("entity_id", entity)
    .eq("product_id", product);
  expect(error, error?.message).toBeNull();
  expect(count).toBe(1);
}
const must = (label: string, r: { error: { message: string } | null }) => expect(r.error, `${label}: ${r.error?.message}`).toBeNull();

beforeAll(async () => {
  assertTestEnv();
  await cleanupTestTenants();
  A = await seedTenant("sd1");
  B = await seedTenant("sd2");
  const db = admin();
  // กิจการที่ 2 ของ A (ทาง Y) — สินค้ารหัสเดียวกันทั้ง 2 กิจการ
  must("entity EID02", await db.from("entities").insert({ tenant_id: A.tenantId, entity_id: "EID02", name: "กิจการทดสอบ 2", is_vat: true }));
  for (const e of [A.entityId, "EID02"]) {
    must(`product ${e}`, await db.from("products").insert({ tenant_id: A.tenantId, entity_id: e, product_id: P, name: "สุราทดสอบ SD", degree: 40, bottle_size_l: 0.7 }));
  }
  must("product P2", await db.from("products").insert({ tenant_id: A.tenantId, entity_id: A.entityId, product_id: P2, name: "สุราทดสอบ SD2", degree: 40, bottle_size_l: 0.7 }));
  must("product B", await db.from("products").insert({ tenant_id: B.tenantId, entity_id: B.entityId, product_id: P, name: "สุราทดสอบ SD", degree: 40, bottle_size_l: 0.7 }));

  // a. ทุก trans_type ผ่าน trigger: รับ 100 · จ่าย 10 · ต่างประเทศ 5 · แตกหัก 1 · เสียหาย 2 · 'อื่นๆ' 3 · 'อื่น ๆ' 4 ⇒ 75
  const types: [string, number][] = [
    ["รับ", 100], ["จ่าย", 10], ["จำหน่ายต่างประเทศ", 5], ["แตกหักเสียหาย", 1], ["เสียหาย", 2], ["อื่นๆ", 3], ["อื่น ๆ", 4],
  ];
  must("log A EID01", await db.from("log_product").insert(
    types.map(([trans_type, amount]) => ({ tenant_id: A.tenantId, entity_id: A.entityId, doc_date: "2026-01-05", trans_type, product_id: P, amount })),
  ));
  // กิจการที่ 2 รหัสเดียวกัน ยอดต่างกัน: รับ 30 จ่าย 5 ⇒ 25
  must("log A EID02", await db.from("log_product").insert([
    { tenant_id: A.tenantId, entity_id: "EID02", doc_date: "2026-01-05", trans_type: "รับ", product_id: P, amount: 30 },
    { tenant_id: A.tenantId, entity_id: "EID02", doc_date: "2026-01-06", trans_type: "จ่าย", product_id: P, amount: 5 },
  ]));
  must("log B", await db.from("log_product").insert({ tenant_id: B.tenantId, entity_id: B.entityId, doc_date: "2026-01-05", trans_type: "รับ", product_id: P, amount: 7 }));

  asMain = await signIn(A);
  asViewer = (await seedUser(A, "viewer")).client;
  asSales = (await seedUser(A, "sales")).client;
}, 300_000);

afterAll(async () => {
  for (const c of [asMain, asViewer, asSales]) await c?.auth.signOut().catch(() => {});
  await cleanupTestTenants();
});

describe("D225 fn_stock_drift + recompute", () => {
  it("a. log ครบทุก trans_type (รวม 'อื่นๆ' / 'อื่น ๆ') ผ่าน trigger → ตรง · ยอด = 75 (P2)", async () => {
    expect(await balance(A, A.entityId, P)).toBe(75);
    expect(await balance(A, "EID02", P)).toBe(25);
    expect(await drift(A)).toEqual([]);
    expect(await drift(B)).toEqual([]);
  });

  it("b. ทำสต็อกเพี้ยนตรง ๆ → ตัวตรวจคืนแถวนั้น ค่าเดิม/ค่าที่ถูกตรง", async () => {
    await setBalance(A, A.entityId, P, 80);
    expect(await drift(A)).toEqual([{ entity_id: A.entityId, product_id: P, stored: 80, expected: 75 }]);
  });

  it("d. รหัสสินค้าเดียวกัน 2 กิจการ แยกกันถูก (ไม่รวมยอด)", async () => {
    await setBalance(A, "EID02", P, 0);
    const d = await drift(A);
    expect(d).toEqual([
      { entity_id: A.entityId, product_id: P, stored: 80, expected: 75 },
      { entity_id: "EID02", product_id: P, stored: 0, expected: 25 },
    ]);
  });

  it("c. recompute(p_tenant) ซ่อมเฉพาะ tenant นั้น — tenant อื่นที่เพี้ยนอยู่ ยังเพี้ยนต่อ", async () => {
    await setBalance(B, B.entityId, P, 99);
    expect(await drift(B)).toHaveLength(1);
    const fix = await admin().rpc("recompute_stock_product", { p_tenant: A.tenantId });
    expect(fix.error, fix.error?.message).toBeNull();
    expect(await drift(A)).toEqual([]);
    expect(await balance(A, A.entityId, P)).toBe(75);
    expect(await balance(A, "EID02", P)).toBe(25);
    expect(await drift(B), "ซ่อม A ต้องไม่ลาม B").toEqual([{ entity_id: B.entityId, product_id: P, stored: 99, expected: 7 }]);
    const fixB = await admin().rpc("recompute_stock_product", { p_tenant: B.tenantId });
    expect(fixB.error, fixB.error?.message).toBeNull();
    expect(await drift(B)).toEqual([]);
  });

  it("e. แถวสต็อกที่ไม่มีประวัติเลย: ยอด ≠ 0 = เพี้ยน · ยอด 0 = ไม่เพี้ยน", async () => {
    // D227 (0133): recompute ข้อ c ไม่สร้างแถว 0 ให้สินค้าที่ไม่มีประวัติแล้ว (เดิมสร้าง = ที่มาของ "ลบสินค้าไม่ได้")
    expect(await balance(A, A.entityId, P2), "D227: ไม่มีแถวให้ P2").toBeNull();
    // จำลองแถว 0 เก่าที่ recompute ก่อน 0133 สร้างไว้ (ข้อมูลจริงยังมีแบบนี้อยู่)
    must("แถว 0 เก่าของ P2", await admin().from("stock_product").insert({ tenant_id: A.tenantId, entity_id: A.entityId, product_id: P2, balance: 0 }));
    expect(await drift(A)).toEqual([]);
    await setBalance(A, A.entityId, P2, 3);
    expect(await drift(A)).toEqual([{ entity_id: A.entityId, product_id: P2, stored: 3, expected: 0 }]);
    await setBalance(A, A.entityId, P2, 0);
    expect(await drift(A)).toEqual([]);
  });

  it("f. สิทธิ์ 2 ทิศ: main / anon เรียก fn_stock_drift ไม่ได้ · service role ได้ · p_tenant null = raise", async () => {
    const m = await asMain.rpc("fn_stock_drift", { p_tenant: A.tenantId });
    expect(m.error?.message ?? "", "main ต้องเรียกไม่ได้").toMatch(/permission denied/i);
    const a = await anonClient().rpc("fn_stock_drift", { p_tenant: A.tenantId });
    expect(a.error?.message ?? "", "anon ต้องเรียกไม่ได้").toMatch(/permission denied/i);
    const ok = await admin().rpc("fn_stock_drift", { p_tenant: A.tenantId });
    expect(ok.error, "service role ต้องเรียกได้ (positive control)").toBeNull();
    const all = await admin().rpc("fn_stock_drift", { p_tenant: null });
    expect(all.error?.message ?? "").toContain("ต้องระบุ tenant");
  });

  it("g. STOCK_CHECK อ่านได้ทุกคนที่มี prod.read · STOCK_DRIFT (รายสินค้า) main คนเดียว (D158/D120)", async () => {
    must("seed log", await admin().from("integration_log").insert([
      { tenant_id: A.tenantId, action: "STOCK_CHECK", idempotency_key: "STOCK_CHECK:2026-01-04", status: "ok", message: "ทดสอบ", payload: { state: "done" } },
      { tenant_id: A.tenantId, action: "STOCK_DRIFT", idempotency_key: "STOCK_DRIFT:zz-1", status: "ok", message: "ทดสอบ", payload: { before: [] } },
    ]));
    const seen = async (c: SupabaseClient) => {
      const { data, error } = await c.from("integration_log").select("action").in("action", ["STOCK_CHECK", "STOCK_DRIFT"]);
      expect(error, error?.message).toBeNull();
      return (data ?? []).map((r) => r.action as string).sort();
    };
    expect(await seen(asMain), "main เห็นครบ (positive control)").toEqual(["STOCK_CHECK", "STOCK_DRIFT"]);
    expect(await seen(asViewer), "viewer มี prod.read").toEqual(["STOCK_CHECK"]);
    expect(await seen(asSales), "ฝ่ายขายไม่มี prod.read").toEqual([]);
  });

  it("h. จองรอบซ้ำคีย์เดียวกัน tenant เดียวกัน → ชน unique · คนละ tenant → ไม่ชน · แถว failed ไม่กันคีย์", async () => {
    const row = (t: Tenant, status = "ok") => ({ tenant_id: t.tenantId, action: "STOCK_CHECK", idempotency_key: "STOCK_CHECK:2026-01-11", status, message: "ทดสอบ", payload: { state: "checking" } });
    must("จองแรก", await admin().from("integration_log").insert(row(A)));
    const dup = await admin().from("integration_log").insert(row(A));
    expect(dup.error?.code).toBe("23505");
    must("tenant อื่นคีย์เดียวกัน", await admin().from("integration_log").insert(row(B)));
    // รอบที่ล้ม → route เปลี่ยนเป็น failed = ปล่อยคีย์ ให้เรียกซ้ำวันเดียวกันได้
    must("mark failed", await admin().from("integration_log").update({ status: "failed" })
      .eq("tenant_id", A.tenantId).eq("idempotency_key", "STOCK_CHECK:2026-01-11"));
    must("จองใหม่หลัง failed", await admin().from("integration_log").insert(row(A)));
  });

  it("h. ลบสินค้าที่มีแถวสต็อกไม่ได้ (FK) — ตัวตรวจจึงไม่ต้องกรองสินค้าที่ลบ (แผนข้อ 3.5)", async () => {
    const del = await admin().from("products").delete().eq("tenant_id", A.tenantId).eq("entity_id", A.entityId).eq("product_id", P2);
    expect(del.error?.code).toBe("23503");
  });
});
