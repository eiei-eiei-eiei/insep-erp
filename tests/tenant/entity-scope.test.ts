import { describe, it, expect, beforeAll, afterAll } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { assertTestEnv, cleanupTestTenants, seedTenant, signIn, admin, type Tenant } from "./harness";
import { ENTITY_HEADER } from "../../lib/shared/entityWorkspace";

/**
 * เทส "ลูกค้า 1 ราย มีหลายกิจการ" — มุมที่ isolation.test.ts ไม่ได้ครอบ
 *
 * isolation.test.ts พิสูจน์ว่า **ต่างลูกค้า** ใช้คีย์ซ้ำกันได้ (แกน tenant_id)
 * ไฟล์นี้พิสูจน์แกนที่สอง: **ลูกค้าเดียวกัน คนละกิจการ** (แกน entity_id)
 *
 * 🔁 D189 (ทาง Y เฟส 2 · 0116) — ไฟล์นี้เดิมล็อกโมเดล 0027 ("ทะเบียนผลิตใช้ร่วมทั้งลูกค้า")
 *    ซึ่งผู้ใช้ตัดสินกลับแล้ว (Q1: ทะเบียนแยกต่อกิจการ) ⇒ เขียนใหม่ตามโมเดลใหม่:
 *   1. upsert แบบไม่ระบุ onConflict ยังทำงานกับ PK ใหม่ (tenant, entity, รหัส) ← master-actions.ts
 *   2. ของ "โรงนั้น" แยกกันจริง — เขียนกิจการที่ 2 ต้อง **เลือกกิจการที่ 2 อยู่** (header) เท่านั้น
 *   3. ทะเบียนเป็นของกิจการ: รหัสเดียวกันอยู่ได้ทั้ง 2 กิจการ · ลบด้วยรหัส+กิจการ ไม่โดนอีกกิจการ
 *   4. กติกาเหล็ก 1 batch = 1 แถว ยังบังคับอยู่ (ต่อโรง)
 * ชุดพิสูจน์ 2 ทิศเต็มทุกตารางผลิตอยู่ที่ tests/tenant/entity-production.test.ts
 */

let A: Tenant;
let asA: SupabaseClient;   // ไม่มี header → กิจการหลัก (EID01)
let asA2: SupabaseClient;  // เลือก EID02 อยู่
const EID2 = "EID02";

beforeAll(async () => {
  assertTestEnv();
  await cleanupTestTenants();
  A = await seedTenant("ent");
  // กิจการที่ 2 ต้องสร้างด้วย service role — RLS ห้ามลูกค้า insert เข้า entities เอง
  const { error } = await admin().from("entities").insert({
    tenant_id: A.tenantId, entity_id: EID2, name: "กิจการที่สองทดสอบ", is_vat: false,
  });
  if (error) throw new Error(`สร้างกิจการที่ 2: ${error.message}`);
  asA = await signIn(A);
  asA2 = await signIn(A, { [ENTITY_HEADER]: EID2 });
}, 120_000);

afterAll(async () => {
  await asA?.auth.signOut().catch(() => {});
  await asA2?.auth.signOut().catch(() => {});
  await cleanupTestTenants();
});

// ── 1. upsert ไม่ระบุ onConflict บน PK composite ────────────────────────────
// upsertMaster() ใส่ entity_id ของจอเอง แล้วเรียก .upsert(row) โดยไม่ส่ง tenant_id (DEFAULT my_tenant())
// ถ้า PostgREST อนุมาน ON CONFLICT ผิด จะได้ duplicate key ตอนกดแก้ซ้ำ = แท็บจัดการข้อมูลพัง
describe("upsert master แบบไม่ระบุ onConflict (แท็บจัดการข้อมูล · PK พ่วงกิจการ)", () => {
  const pid = "T-UPS-01";

  it("ครั้งแรก = insert ได้ โดยไม่ต้องส่ง tenant_id", async () => {
    const { error } = await asA.from("products").upsert({
      entity_id: A.entityId, product_id: pid, name: "สุราทดสอบ upsert", degree: 40, bottle_size_l: 0.7,
    });
    expect(error, error?.message).toBeNull();
  });

  it("ครั้งที่สองด้วยคีย์เดิม = update ทับ ไม่ใช่ duplicate key", async () => {
    const { error } = await asA.from("products").upsert({
      entity_id: A.entityId, product_id: pid, name: "สุราทดสอบ upsert (แก้แล้ว)", degree: 35, bottle_size_l: 0.7,
    });
    expect(error, error?.message).toBeNull();

    const { data } = await asA.from("products").select("name, degree").eq("product_id", pid);
    expect(data).toHaveLength(1);
    expect(data![0].name).toBe("สุราทดสอบ upsert (แก้แล้ว)");
    expect(Number(data![0].degree)).toBe(35);
  });

  it("🚫 ไม่ส่ง entity_id = ล้มดัง ๆ (ไม่มีค่าปริยายแล้ว · D187/D189)", async () => {
    const { error } = await asA.from("products").insert({
      product_id: "T-NOENT", name: "ลืมส่งกิจการ", degree: 40, bottle_size_l: 0.7,
    });
    expect(error, "ลืมส่งกิจการต้องไม่ตกกิจการหลักเงียบ ๆ").not.toBeNull();
  });
});

// ── 2. ของ "โรงนั้น" แยกกันจริงต่อกิจการ ─────────────────────────────────
describe("ทะเบียน / stock / เมนู / batch แยกต่อกิจการ (เขียนได้เฉพาะกิจการที่เลือกอยู่)", () => {
  it("ทะเบียน: รหัสสินค้าเดียวกันอยู่ได้ทั้ง 2 กิจการ (Q1) — สร้างโดยเลือก EID02 อยู่", async () => {
    const { error } = await asA2.from("products").insert({
      entity_id: EID2, product_id: A.productId, name: "สุราของโรง 2", degree: 35, bottle_size_l: 0.7,
    });
    expect(error, error?.message).toBeNull();
  });

  it("🚫 เลือก EID01 อยู่ แล้วเขียนลง EID02 ตรง ๆ = RLS ปฏิเสธ (แท็บค้างจอ / ยิงข้ามกิจการ)", async () => {
    const { error } = await asA.from("log_product").insert({
      tenant_id: A.tenantId, entity_id: EID2,
      doc_date: "2026-02-01", trans_type: "รับ", product_id: A.productId, amount: 7,
    });
    expect(error, "เขียนกิจการที่ไม่ได้เลือกอยู่ต้องไม่ผ่าน").not.toBeNull();
  });

  // stock_product เขียนตรงไม่ได้ (ไม่มี write policy) — ผ่าน trigger บน log_product เท่านั้น
  it("stock_product: trigger แยกยอดตามกิจการ · แต่ละกิจการเห็นแค่ยอดของตัวเอง", async () => {
    const { error } = await asA2.from("log_product").insert({
      entity_id: EID2, doc_date: "2026-02-01", trans_type: "รับ", product_id: A.productId, amount: 7,
    });
    expect(error, error?.message).toBeNull();

    const { data: all } = await admin().from("stock_product")
      .select("entity_id, balance").eq("tenant_id", A.tenantId).eq("product_id", A.productId);
    const byEntity = Object.fromEntries((all ?? []).map((r) => [r.entity_id, Number(r.balance)]));
    expect(byEntity[A.entityId]).toBe(50);   // มาจาก log_product 'รับ' 50 ที่ seed ไว้
    expect(byEntity[EID2]).toBe(7);          // ★ ไม่ไปบวกรวมกับยอดของ EID01

    const seenA = await asA.from("stock_product").select("entity_id, balance").eq("product_id", A.productId);
    expect(seenA.data?.map((r) => r.entity_id)).toEqual([A.entityId]);
    const seen2 = await asA2.from("stock_product").select("entity_id, balance").eq("product_id", A.productId);
    expect(seen2.data?.map((r) => r.entity_id)).toEqual([EID2]);
  });

  it("warehouse_stock: item_code เดียวกันอยู่ได้ทั้งสองกิจการ · 🚫 เขียนของอีกกิจการไม่ได้ (D190 เฟส 3)", async () => {
    const row = (e: string) => ({
      tenant_id: A.tenantId, entity_id: e, item_code: "T-WH-01",
      item_name: "ลังทดสอบ", unit: "ใบ", qty: e === EID2 ? 3 : 9,
    });
    // ★ D190 — ขายทำตามกิจการที่เลือกอยู่: แต่ละกิจการเขียนของตัวเองผ่านผู้ใช้ที่เลือกกิจการนั้น
    const a = await asA.from("warehouse_stock").insert(row(A.entityId));
    expect(a.error, a.error?.message).toBeNull();
    const b = await asA2.from("warehouse_stock").insert(row(EID2));
    expect(b.error, b.error?.message).toBeNull();
    const cross = await asA.from("warehouse_stock").insert({ ...row(EID2), item_code: "T-WH-02" });
    expect(cross.error, "เลือก EID01 อยู่ แต่เขียนคลังของ EID02 ได้ = RLS รั่ว").not.toBeNull();
  });

  it("sale_menu: เมนูของ EID02 ชี้สินค้าของ EID02 ได้ · 🚫 ชี้สินค้าที่ไม่มีในกิจการนั้นไม่ได้ (FK 3 คอลัมน์)", async () => {
    // ★ D190 — เมนูของ EID02 ต้องเขียนโดยผู้ใช้ที่เลือก EID02 อยู่
    const ok = await asA2.from("sale_menu").insert({
      tenant_id: A.tenantId, entity_id: EID2,
      menu_name: "เมนูทดสอบ", price: 250, category: "สุรา", product_id: A.productId,
    });
    expect(ok.error, ok.error?.message).toBeNull();
    const bad = await asA2.from("sale_menu").insert({
      tenant_id: A.tenantId, entity_id: EID2,
      menu_name: "เมนูชี้สินค้าโรง 1", price: 250, category: "สุรา", product_id: "T-UPS-01",
    });
    expect(bad.error, "เมนูของกิจการ 2 ห้ามชี้สินค้าที่มีแต่ในกิจการ 1").not.toBeNull();
  });
});

// ── 3. ★ กติกาเหล็ก: 1 batch = 1 แถว — ขยายขอบเขตเป็น "ต่อโรง" ไม่ใช่ยกเลิก ──
describe("กติกาเหล็ก 1 batch = 1 แถว (ฟอร์ม ภส.๐๗-๐๒/๑(๑) หักส่าต่อแถว)", () => {
  it("batch เดียวกันอยู่คนละกิจการได้", async () => {
    const { error } = await asA2.from("log_distill").insert({
      entity_id: EID2, distill_date: "2026-02-01", product_name: "สุราทดสอบ", batch: A.batch, vol: 80, abv: 38,
    });
    expect(error, error?.message).toBeNull();
  });

  it("★ batch ซ้ำ 'ในกิจการเดียวกัน' ยังต้องถูกปฏิเสธ — ซ้ำ = หักส่าซ้ำ = เลขยื่นราชการผิด", async () => {
    const { error } = await asA2.from("log_distill").insert({
      entity_id: EID2, distill_date: "2026-03-01", product_name: "สุราทดสอบ", batch: A.batch, vol: 10, abv: 40,
    });
    expect(error, "batch ซ้ำในกิจการเดียวกันต้อง insert ไม่ผ่าน").not.toBeNull();
  });
});

// ── 4. ทะเบียนเป็นของ "กิจการ" (Q1 · 0116) ──────────────────────────────
describe("ทะเบียนแยกต่อกิจการ — ลบในกิจการหนึ่งไม่โดนอีกกิจการ", () => {
  it("ลบด้วย (รหัส + กิจการ) แบบที่ master-actions ทำ → โดนแถวเดียว · ของอีกกิจการยังอยู่ครบ", async () => {
    const pid = "T-DEL-01";
    for (const [c, e] of [[asA, A.entityId], [asA2, EID2]] as const) {
      const { error } = await c.from("products").insert({
        entity_id: e, product_id: pid, name: "สินค้าลบทิ้ง", degree: 40, bottle_size_l: 0.7,
      });
      expect(error, error?.message).toBeNull();
    }
    const { error } = await asA2.from("products").delete().eq("product_id", pid).eq("entity_id", EID2);
    expect(error, error?.message).toBeNull();

    const { data } = await admin().from("products").select("entity_id")
      .eq("tenant_id", A.tenantId).eq("product_id", pid);
    expect(data?.map((r) => r.entity_id)).toEqual([A.entityId]);
  });

  it("🚫 เลือก EID02 อยู่ ลบด้วยรหัสอย่างเดียว ก็ไม่โดนแถวของ EID01 (RLS)", async () => {
    await asA2.from("products").delete().eq("product_id", "T-DEL-01");
    const { data } = await admin().from("products").select("entity_id")
      .eq("tenant_id", A.tenantId).eq("product_id", "T-DEL-01");
    expect(data).toHaveLength(1);
  });
});
