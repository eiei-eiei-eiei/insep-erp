import { describe, it, expect, beforeAll, afterAll } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { admin, anonClient, assertTestEnv, cleanupTestTenants, seedTenant, seedUser, signIn, type Tenant } from "./harness";
import { ENTITY_HEADER } from "../../lib/shared/entityWorkspace";

/**
 * D227 (0133) — ลบสินค้าที่ติดแถวสต็อก 0 · recompute แตะเฉพาะแถวที่ยอดเปลี่ยน · ค่าที่ปุ่มได้กลับไป
 *
 * ★ ต้องลง migration 0133 ก่อน (ไม่งั้นแดงด้วย "function does not exist" / ค่าที่คืนเป็น null)
 * ★ tenant ชั่วคราว `zz-test-*` เท่านั้น · positive control ทุกข้อ (D85)
 */

const E2 = "EID02";
const P_FREE = "T-D227-FREE"; // ไม่มีประวัติเหลือ (รับแล้วลบ log → แถวสต็อก 0 ค้างจาก trigger)
const P_LOG = "T-D227-LOG";   // มีประวัติ
const P_MENU = "T-D227-MENU"; // ผูกเมนูขาย
const P_STUCK = "T-D227-STUCK"; // แถวสต็อก ≠ 0 ทั้งที่ไม่มีประวัติ
const P_OK = "T-D227-OK";     // ยอดตรงอยู่แล้ว (recompute ต้องไม่แตะ)
const P_BAD = "T-D227-BAD";   // ยอดเพี้ยน
const P_NEW = "T-D227-NEW";   // สินค้าใหม่ ไม่เคยมีประวัติ ไม่มีแถว

let A: Tenant;
let B: Tenant;
let asMain: SupabaseClient;
let asMainE2: SupabaseClient;
let asViewer: SupabaseClient;

const must = (label: string, r: { error: { message: string } | null }) => expect(r.error, `${label}: ${r.error?.message}`).toBeNull();

async function stockRow(t: Tenant, product: string, entity = t.entityId) {
  const { data, error } = await admin()
    .from("stock_product")
    .select("balance, last_updated")
    .eq("tenant_id", t.tenantId).eq("entity_id", entity).eq("product_id", product)
    .maybeSingle();
  expect(error, error?.message).toBeNull();
  return data ? { balance: Number(data.balance), last_updated: data.last_updated as string } : null;
}
async function productExists(t: Tenant, product: string, entity = t.entityId) {
  const { data, error } = await admin().from("products").select("product_id")
    .eq("tenant_id", t.tenantId).eq("entity_id", entity).eq("product_id", product).maybeSingle();
  expect(error, error?.message).toBeNull();
  return !!data;
}
async function addProduct(t: Tenant, product: string, entity = t.entityId) {
  must(`product ${product}`, await admin().from("products").insert({
    tenant_id: t.tenantId, entity_id: entity, product_id: product, name: `สุราทดสอบ ${product}`, degree: 40, bottle_size_l: 0.7,
  }));
}
async function addLog(t: Tenant, product: string, trans_type: string, amount: number) {
  const r = await admin().from("log_product")
    .insert({ tenant_id: t.tenantId, entity_id: t.entityId, doc_date: "2026-01-05", trans_type, product_id: product, amount })
    .select("id").single();
  must(`log ${product}`, r);
  return r.data!.id as number;
}
async function forceBalance(t: Tenant, product: string, v: number) {
  const { error, count } = await admin().from("stock_product").update({ balance: v }, { count: "exact" })
    .eq("tenant_id", t.tenantId).eq("entity_id", t.entityId).eq("product_id", product);
  expect(error, error?.message).toBeNull();
  expect(count).toBe(1);
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

beforeAll(async () => {
  assertTestEnv();
  await cleanupTestTenants();
  A = await seedTenant("d227a");
  B = await seedTenant("d227b");
  const db = admin();
  must("entity EID02", await db.from("entities").insert({ tenant_id: A.tenantId, entity_id: E2, name: "กิจการทดสอบ 2", is_vat: true }));

  for (const p of [P_FREE, P_LOG, P_MENU, P_STUCK, P_OK, P_BAD, P_NEW]) await addProduct(A, p);
  // รหัสเดียวกันใน tenant B — ลบของ A ต้องไม่ลาม
  await addProduct(B, P_FREE);

  // P_FREE: รับ 10 แล้วลบ log → trigger ทิ้งแถวสต็อกยอด 0 ไว้ (สภาพที่ลบสินค้าไม่ได้มาตลอด)
  const id = await addLog(A, P_FREE, "รับ", 10);
  must("ลบ log P_FREE", await db.from("log_product").delete().eq("id", id));
  await addLog(A, P_LOG, "รับ", 5);
  must("เมนู P_MENU", await db.from("sale_menu").insert({
    tenant_id: A.tenantId, entity_id: A.entityId, menu_name: "เมนูทดสอบ D227", price: 100, category: "สุรา", product_id: P_MENU,
  }));
  // P_STUCK: แถวสต็อก 4 ทั้งที่ไม่มีประวัติ (จำลองข้อมูลเพี้ยน)
  must("สต็อก P_STUCK", await db.from("stock_product").insert({ tenant_id: A.tenantId, entity_id: A.entityId, product_id: P_STUCK, balance: 4 }));
  await addLog(A, P_OK, "รับ", 20);
  await addLog(A, P_OK, "อื่น ๆ", 2);
  await addLog(A, P_BAD, "รับ", 30);
  await addLog(A, P_BAD, "จ่าย", 5);

  asMain = await signIn(A);
  asMainE2 = await signIn(A, { [ENTITY_HEADER]: E2 });
  asViewer = (await seedUser(A, "viewer")).client;
}, 300_000);

afterAll(async () => {
  for (const c of [asMain, asMainE2, asViewer]) await c?.auth.signOut().catch(() => {});
  await cleanupTestTenants();
});

describe("D227 fn_delete_product", () => {
  it("1. สินค้าที่ไม่มีประวัติ + แถวสต็อก 0 → ลบได้ · แถวสต็อกและสินค้าหายทั้งคู่ · edit_log จด", async () => {
    expect(await stockRow(A, P_FREE), "positive control: แถว 0 ค้างจาก trigger").toEqual(expect.objectContaining({ balance: 0 }));
    const direct = await asMain.from("products").delete().eq("product_id", P_FREE).eq("entity_id", A.entityId);
    expect(direct.error?.code, "ลบตรงยังติด FK (เหตุผลที่ต้องมี RPC)").toBe("23503");

    const r = await asMain.rpc("fn_delete_product", { p_entity: A.entityId, p_product_id: P_FREE });
    expect(r.error, r.error?.message).toBeNull();
    expect(await stockRow(A, P_FREE)).toBeNull();
    expect(await productExists(A, P_FREE)).toBe(false);
    expect(await productExists(B, P_FREE), "รหัสเดียวกันของ tenant B ต้องไม่ถูกแตะ").toBe(true);

    const { data } = await admin().from("edit_log").select("before")
      .eq("tenant_id", A.tenantId).eq("table_name", "products");
    expect((data ?? []).some((l) => (l.before as { product_id?: string } | null)?.product_id === P_FREE), "audit_products จดการลบ").toBe(true);
  });

  it("2. มีประวัติ → ปฏิเสธ บอกจำนวน + ที่แก้ · ไม่มีอะไรถูกลบ", async () => {
    const r = await asMain.rpc("fn_delete_product", { p_entity: A.entityId, p_product_id: P_LOG });
    expect(r.error?.message ?? "").toContain("ประวัติบรรจุ/จ่ายขวด 1 รายการ");
    expect(r.error?.message ?? "").toContain("บรรจุ/จ่าย");
    expect(await productExists(A, P_LOG)).toBe(true);
    expect(await stockRow(A, P_LOG)).toEqual(expect.objectContaining({ balance: 5 }));
  });

  it("3. ผูกเมนูขาย → ปฏิเสธ บอกที่แก้", async () => {
    const r = await asMain.rpc("fn_delete_product", { p_entity: A.entityId, p_product_id: P_MENU });
    expect(r.error?.message ?? "").toContain("เมนูขาย 1 รายการ");
    expect(await productExists(A, P_MENU)).toBe(true);
  });

  it("4. แถวสต็อก ≠ 0 ทั้งที่ไม่มีประวัติ → ปฏิเสธ (หลักฐานเพี้ยนห้ามหาย) · แถวยังอยู่", async () => {
    const r = await asMain.rpc("fn_delete_product", { p_entity: A.entityId, p_product_id: P_STUCK });
    expect(r.error?.message ?? "").toContain("สต็อกค้าง 4 ขวด");
    expect(await stockRow(A, P_STUCK)).toEqual(expect.objectContaining({ balance: 4 }));
    expect(await productExists(A, P_STUCK)).toBe(true);
  });

  it("5. สิทธิ์: viewer / กิจการที่ไม่ได้เลือกอยู่ / anon → ไม่ได้ · สินค้ายังอยู่", async () => {
    const v = await asViewer.rpc("fn_delete_product", { p_entity: A.entityId, p_product_id: P_NEW });
    expect(v.error?.message ?? "").toContain("ไม่มีสิทธิ์");
    const e = await asMainE2.rpc("fn_delete_product", { p_entity: A.entityId, p_product_id: P_NEW });
    expect(e.error?.message ?? "", "แท็บค้างกิจการเก่า").toContain("รีเฟรช");
    const a = await anonClient().rpc("fn_delete_product", { p_entity: A.entityId, p_product_id: P_NEW });
    expect(a.error).not.toBeNull();
    expect(await productExists(A, P_NEW)).toBe(true);
  });

  it("6. สินค้าไม่มีแถวสต็อกเลย → ลบได้ (positive control ของข้อ 5)", async () => {
    expect(await stockRow(A, P_NEW)).toBeNull();
    const r = await asMain.rpc("fn_delete_product", { p_entity: A.entityId, p_product_id: P_NEW });
    expect(r.error, r.error?.message).toBeNull();
    expect(await productExists(A, P_NEW)).toBe(false);
    await addProduct(A, P_NEW); // คืนไว้ให้ข้อ 8
  });
});

describe("D227 recompute แตะเฉพาะแถวที่ยอดเปลี่ยน", () => {
  it("7. เพี้ยน 2 (P_BAD · P_STUCK) + ตรง 1 → แตะเฉพาะ 2 แถวนั้น · ค่าที่คืนนับด้วย fn_stock_drift", async () => {
    await forceBalance(A, P_BAD, 99);
    const okBefore = await stockRow(A, P_OK);
    const logBefore = await stockRow(A, P_LOG);
    expect(okBefore?.balance, "positive control: 20 - 2 ('อื่น ๆ' ลบ)").toBe(18);
    const { data: drift } = await admin().rpc("fn_stock_drift", { p_tenant: A.tenantId });
    expect(((drift ?? []) as { product_id: string }[]).map((d) => d.product_id).sort()).toEqual([P_BAD, P_STUCK]);

    await sleep(1100); // last_updated = now() — ต้องต่างเวลาพอให้เห็นว่าแถวไหนถูกแตะ
    const r = await asMain.rpc("recompute_stock_product");
    expect(r.error, r.error?.message).toBeNull();
    expect(r.data).toEqual({ before: 2, fixed: 2, after: 0, by_entity: { [A.entityId]: 2 } });

    expect(await stockRow(A, P_BAD)).toEqual(expect.objectContaining({ balance: 25 }));
    expect(await stockRow(A, P_STUCK)).toEqual(expect.objectContaining({ balance: 0 }));
    expect(await stockRow(A, P_OK), "ยอดตรงอยู่แล้ว = last_updated ไม่ขยับ").toEqual(okBefore);
    expect(await stockRow(A, P_LOG)).toEqual(logBefore);
  });

  it("8. เรียกซ้ำ → before 0 / fixed 0 · ไม่มีแถวไหนถูกแตะ · ไม่สร้างแถว 0 ให้สินค้าที่ไม่มีประวัติ", async () => {
    const before = await admin().from("stock_product").select("product_id, balance, last_updated").eq("tenant_id", A.tenantId).order("product_id");
    await sleep(1100);
    const r = await asMain.rpc("recompute_stock_product");
    expect(r.error, r.error?.message).toBeNull();
    expect(r.data).toEqual({ before: 0, fixed: 0, after: 0, by_entity: {} });
    const after = await admin().from("stock_product").select("product_id, balance, last_updated").eq("tenant_id", A.tenantId).order("product_id");
    expect(after.data).toEqual(before.data);
    expect(await stockRow(A, P_NEW), "สินค้าไม่มีประวัติ → ไม่มีแถว (เดิมได้แถว 0 ติด FK)").toBeNull();
  });

  it("9. มี log แต่ไม่มีแถวสต็อก → สร้างให้ · เป็นแถวเดียวที่ fn_stock_drift รายงาน", async () => {
    must("ลบแถว P_LOG", await admin().from("stock_product").delete()
      .eq("tenant_id", A.tenantId).eq("entity_id", A.entityId).eq("product_id", P_LOG));
    const r = await admin().rpc("recompute_stock_product", { p_tenant: A.tenantId });
    expect(r.error, r.error?.message).toBeNull();
    expect(r.data).toEqual({ before: 1, fixed: 1, after: 0, by_entity: { [A.entityId]: 1 } });
    expect(await stockRow(A, P_LOG)).toEqual(expect.objectContaining({ balance: 5 }));
  });

  it("10. ด่าน D99 เดิมยังอยู่: viewer สั่งไม่ได้ · p_tenant ของ B ไม่ได้", async () => {
    const v = await asViewer.rpc("recompute_stock_product");
    expect(v.error?.message ?? "").toContain("ไม่มีสิทธิ์");
    const x = await asMain.rpc("recompute_stock_product", { p_tenant: B.tenantId });
    expect(x.error?.message ?? "").toContain("กิจการอื่น");
  });
});
