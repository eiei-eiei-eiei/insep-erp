import { describe, it, expect, beforeAll, afterAll } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { assertTestEnv, cleanupTestTenants, seedTenant, seedUser, signIn, admin, anonClient, type Tenant } from "./harness";
import { NAV_KEYS } from "../../lib/shared/navBar";

/**
 * D246 — ค่าหน้าจอของแต่ละคน (migration 0144 · `profiles.ui_prefs` + `fn_set_ui_pref`)
 *   ✔ ทุกบทบาทจัดแถบของตัวเองได้ (policy เขียน profiles เปิดเฉพาะ main ⇒ ต้องผ่าน RPC)
 *   ✘ แตะของคนอื่นไม่ได้ · key แปลก/ค่ายาวเกิน/ไม่ล็อกอิน ถูกปฏิเสธ · เปลี่ยนได้คอลัมน์เดียว
 */
let A: Tenant;
let B: Tenant;

async function prefsOf(id: string) {
  const { data, error } = await admin().from("profiles").select("ui_prefs, role").eq("id", id).single();
  if (error) throw new Error(error.message);
  return data as { ui_prefs: Record<string, unknown>; role: string };
}
const idOf = async (c: SupabaseClient) => (await c.auth.getUser()).data.user!.id;
const set = (c: SupabaseClient, key: string, value: unknown) => c.rpc("fn_set_ui_pref", { p_key: key, p_value: value });

beforeAll(async () => {
  assertTestEnv();
  await cleanupTestTenants();
  A = await seedTenant("uiA");
  B = await seedTenant("uiB");
}, 180_000);

afterAll(async () => { await cleanupTestTenants(); });

describe("fn_set_ui_pref", () => {
  it("คนใหม่เริ่มที่ค่าว่าง · บันทึกแล้วอ่านกลับด้วยสิทธิ์ตัวเองได้ · แก้ทีละ key ของแอปอื่นไม่หาย", async () => {
    const c = await signIn(A);
    const id = await idOf(c);
    expect((await prefsOf(id)).ui_prefs).toEqual({});

    const bar = { size: "2x4", order: ["pos", "stock-count"] };
    for (const [k, v] of [["nav.bar", bar], ["home", ["bar", "sales"]]] as const) {
      const { error } = await set(c, k, v);
      expect(error, error?.message).toBeNull();
    }
    const mine = await c.from("profiles").select("ui_prefs").eq("id", id).single();
    expect(mine.error, mine.error?.message).toBeNull();
    expect(mine.data!.ui_prefs).toEqual({ "nav.bar": bar, home: ["bar", "sales"] });

    // null = คืนค่าเริ่มต้นของ key นั้น key เดียว
    const { error } = await set(c, "nav.bar", null);
    expect(error, error?.message).toBeNull();
    expect((await prefsOf(id)).ui_prefs).toEqual({ home: ["bar", "sales"] });
  });

  it("✔ บทบาทที่แก้ profiles ตรง ๆ ไม่ได้ ก็จัดแถบของตัวเองได้ · ✘ และยังแก้ profiles ตรง ๆ ไม่ได้เหมือนเดิม", async () => {
    const { client: c } = await seedUser(A, "viewer");
    const id = await idOf(c);
    const { error } = await set(c, "nav.accounting", { size: "1x5", order: ["bills"] });
    expect(error, error?.message).toBeNull();
    const after = await prefsOf(id);
    expect(after.ui_prefs).toEqual({ "nav.accounting": { size: "1x5", order: ["bills"] } });
    expect(after.role).toBe("viewer");

    await c.from("profiles").update({ role: "main", ui_prefs: {} }).eq("id", id);
    expect(await prefsOf(id)).toEqual(after);
  });

  it("✘ ของคนอื่นไม่ขยับ (คนละคนใน tenant เดียวกัน และคนละ tenant)", async () => {
    const cb = await signIn(B);
    const idB = await idOf(cb);
    const c = await signIn(A);
    const { error } = await set(c, "nav.sales", { size: "1x4", order: [] });
    expect(error, error?.message).toBeNull();
    expect((await prefsOf(idB)).ui_prefs).toEqual({});
  });

  it("รับทุกแอปที่โค้ดรู้จัก · ✘ key แปลก / ว่าง / ยาวเกิน", async () => {
    const c = await signIn(B);
    for (const k of NAV_KEYS) {
      const { error } = await set(c, `nav.${k}`, { size: "1x4", order: [] });
      expect(error, `${k}: ${error?.message}`).toBeNull();
    }
    const before = (await prefsOf(await idOf(c))).ui_prefs;
    for (const k of ["role", "nav.platform", "", "nav.bar.x"]) expect((await set(c, k, [])).error, k).not.toBeNull();
    expect((await set(c, "home", ["x".repeat(2100)])).error).not.toBeNull();
    expect((await prefsOf(await idOf(c))).ui_prefs).toEqual(before);
  });

  it("✘ ไม่ล็อกอิน ⇒ เรียกไม่ได้ (revoke anon · D99)", async () => {
    expect((await set(anonClient(), "home", [])).error).not.toBeNull();
  });
});
