import { describe, it, expect, beforeAll, afterAll } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { assertTestEnv, cleanupTestTenants, seedTenant, signIn, seedUser, admin, type Tenant } from "./harness";
import { ENTITY_HEADER } from "../../lib/shared/entityWorkspace";
import { ENTITY_MODULE_HEADER, ENTITY_SHARED_HEADER, MODULE_ENTITY_KIND } from "../../lib/shared/moduleEntity";

/**
 * D240 — กิจการเริ่มต้นของแต่ละแอป ใน DB จริง (migration 0142)
 *   ✔ แอปที่ตั้งไว้ได้กิจการที่ตั้ง · เลือกเองชนะ · แอปที่ไม่ได้ตั้งเหมือนเดิม
 *   ✘ กิจการนอกสิทธิ์/ไม่มีจริง/ของ tenant อื่น ถูกข้าม · คนที่ไม่ใช่เจ้าของตั้งไม่ได้
 */
const EID2 = "EID02";
let A: Tenant;
let B: Tenant;

const inApp = (module: string, o: { own?: string; shared?: string } = {}) => ({
  [ENTITY_MODULE_HEADER]: module,
  ...(o.own ? { [ENTITY_HEADER]: o.own } : {}),
  ...(o.shared ? { [ENTITY_SHARED_HEADER]: o.shared } : {}),
});
async function current(c: SupabaseClient): Promise<string | null> {
  const { data, error } = await c.rpc("my_current_entity");
  if (error) throw new Error(`my_current_entity: ${error.message}`);
  return (data as string | null) ?? null;
}
const setDefault = async (t: Tenant, value: string) => {
  const { error } = await admin().from("app_settings").insert({ tenant_id: t.tenantId, kind: MODULE_ENTITY_KIND, value });
  if (error) throw new Error(`ตั้ง ${value}: ${error.message}`);
};

beforeAll(async () => {
  assertTestEnv();
  await cleanupTestTenants();
  A = await seedTenant("meA");
  B = await seedTenant("meB");
  const e = await admin().from("entities").insert({ tenant_id: A.tenantId, entity_id: EID2, name: "กิจการที่สองทดสอบ", is_vat: false });
  if (e.error) throw new Error(e.error.message);
  await setDefault(A, `bar:${EID2}`);
  await setDefault(A, "payroll:EID77"); // กิจการที่ไม่มีจริง (ถูกลบไปแล้ว)
}, 180_000);
afterAll(async () => {
  await cleanupTestTenants();
});

describe("my_current_entity() — กิจการเริ่มต้นของแอป", () => {
  it("✔ บาร์ = EID02 แม้กิจการกลางเป็น EID01 · บัญชีในเวลาเดียวกัน = EID01", async () => {
    expect(await current(await signIn(A, inApp("bar", { shared: A.entityId })))).toBe(EID2);
    expect(await current(await signIn(A, inApp("accounting", { shared: A.entityId })))).toBe(A.entityId);
  });
  it("✔ เลือกเองในบาร์ชนะค่าเริ่มต้น", async () => {
    expect(await current(await signIn(A, inApp("bar", { own: A.entityId, shared: EID2 })))).toBe(A.entityId);
  });
  it("✔ แอปที่ไม่ได้ตั้ง = กิจการกลาง · ไม่ส่งชื่อแอป (หน้าแรก/Claude) = เหมือนเดิม", async () => {
    expect(await current(await signIn(A, inApp("sales", { shared: EID2 })))).toBe(EID2);
    expect(await current(await signIn(A, { [ENTITY_HEADER]: EID2 }))).toBe(EID2);
    expect(await current(await signIn(A))).toBe(A.entityId);
  });
  it("✘ ตั้งไว้เป็นกิจการที่ไม่มีแล้ว = ข้ามไปกิจการกลาง", async () => {
    expect(await current(await signIn(A, inApp("payroll", { shared: EID2 })))).toBe(EID2);
  });
  it("✘ ค่าของ tenant A ไม่มีผลกับ B", async () => {
    expect(await current(await signIn(B, inApp("bar")))).toBe(B.entityId);
  });
  it("✘ ผู้ใช้ที่เห็นแค่ EID01 เข้าบาร์ = ได้ EID01 ของตัวเอง ไม่ใช่ EID02", async () => {
    const r = await seedUser(A, "bar_manager", inApp("bar", { shared: EID2 }));
    const up = await admin().from("profiles").update({ allowed_entity_ids: [A.entityId] }).eq("id", r.userId);
    if (up.error) throw new Error(up.error.message);
    expect(await current(r.client)).toBe(A.entityId);
  });
  it("entity_guard ใช้ค่าเดียวกัน: จอบาร์ EID02 ผ่าน · จอค้าง EID01 ถูกบล็อก", async () => {
    const c = await signIn(A, inApp("bar", { shared: A.entityId }));
    const ok = await c.rpc("entity_guard", { p_entity: EID2, p_cap: "bar.read" });
    expect(ok.error, ok.error?.message).toBeNull();
    expect((await c.rpc("entity_guard", { p_entity: A.entityId, p_cap: "bar.read" })).error).not.toBeNull();
  });
});

describe("ค่าตั้ง module_entity", () => {
  it("✔ เจ้าของตั้ง/ลบเองได้ · ✘ viewer ตั้งไม่ได้ แต่อ่านได้ (แถบบนต้องใช้)", async () => {
    const main = await signIn(A);
    const add = await main.from("app_settings").insert({ kind: MODULE_ENTITY_KIND, value: "sales:EID01" });
    expect(add.error, add.error?.message).toBeNull();
    const v = (await seedUser(A, "viewer")).client;
    expect((await v.from("app_settings").insert({ kind: MODULE_ENTITY_KIND, value: "accounting:EID01" })).error).not.toBeNull();
    const seen = await v.from("app_settings").select("value").eq("kind", MODULE_ENTITY_KIND);
    expect((seen.data ?? []).map((r) => r.value)).toContain(`bar:${EID2}`);
    await main.from("app_settings").delete().eq("kind", MODULE_ENTITY_KIND).eq("value", "sales:EID01");
    const left = await main.from("app_settings").select("value").eq("kind", MODULE_ENTITY_KIND).eq("value", "sales:EID01");
    expect(left.data).toEqual([]);
  });
  it.each(["bar:EID01", "hack:EID01", "bar", "bar:EID 01", '{"bar":"EID01"}'])("✘ DB ไม่รับ %s (แอปซ้ำ/รูปแบบผิด)", async (value) => {
    const { error } = await admin().from("app_settings").insert({ tenant_id: A.tenantId, kind: MODULE_ENTITY_KIND, value });
    expect(error).not.toBeNull();
  });
});
