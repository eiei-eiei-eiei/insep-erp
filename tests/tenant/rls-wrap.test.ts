import { describe, it, expect, beforeAll, afterAll } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { assertTestEnv, cleanupTestTenants, seedTenant, signIn, admin, anonClient, type Tenant } from "./harness";
import { auditPolicies, type PolicyRow } from "../../lib/shared/rlsWrap";

/**
 * D199 (0126) · RLS ห่อ (select …) — ถาม pg_policies จริงจาก DB
 *
 * 🔴 ทำไมต้องอยู่ชั้นนี้: ไฟล์ SQL บอกได้แค่ว่า "เขียนห่อแล้ว" แต่ policy ที่มีผลจริงอยู่ใน DB
 *    (ใครสร้าง policy ใหม่ใน dashboard / migration ที่ drop+create ทับ = ถอยกลับเงียบ ๆ)
 * ★ วนจาก pg_policies → policy ที่สร้างในอนาคตถูกครอบอัตโนมัติ
 * ★ สิทธิ์จริงไม่เปลี่ยน = ชุดเทส isolation / entity-* / role-caps ทั้งหมดใน test:tenant คือหลักฐาน
 */

let rows: PolicyRow[] = [];
let A: Tenant;
let asA: SupabaseClient;

beforeAll(async () => {
  assertTestEnv();
  await cleanupTestTenants();
  A = await seedTenant("rlsA");
  asA = await signIn(A);
  const { data, error } = await admin().rpc("fn_audit_rls_policies");
  if (error) throw new Error(`fn_audit_rls_policies: ${error.message} (ลง 0126 แล้วหรือยัง?)`);
  rows = (data ?? []) as PolicyRow[];
}, 180_000);

afterAll(async () => {
  await asA?.auth.signOut().catch(() => {});
  await cleanupTestTenants();
});

describe("D199 · RLS ห่อ (select …) (DB จริง)", () => {
  it("ได้ข้อมูลจริง — กันเทสผ่านเพราะลิสต์ว่าง", () => {
    expect(rows.filter((r) => r.schemaname === "public").length).toBeGreaterThanOrEqual(120);
  });

  it("🚨 policy ใน public ไม่เหลือการเรียก my_tenant/my_current_entity/my_entities/has_cap('…')/auth.uid ตรง ๆ", () => {
    expect(auditPolicies(rows)).toEqual([]);
  });

  it("3 จุดที่ขึ้นกับแถวยังเรียกตรงตามเดิม (ห่อไม่ได้ — ห่อ = สิทธิ์ผิด)", () => {
    const q = (t: string, p: string) => {
      const r = rows.find((x) => x.tablename === t && x.policyname === p);
      return `${r?.qual ?? ""} ${r?.with_check ?? ""}`;
    };
    expect(q("app_settings", "app_settings_w")).toContain("has_cap(app_setting_cap(kind))");
    expect(q("integration_log", "integration_log_sel")).toContain("has_cap(integration_log_cap(action))");
  });

  it("🚨 fn_audit_rls_policies เองต้องปิดจาก anon/authenticated", async () => {
    expect((await anonClient().rpc("fn_audit_rls_policies")).error).not.toBeNull();
    expect((await asA.rpc("fn_audit_rls_policies")).error).not.toBeNull();
  });

  it("พิสูจน์อีกทาง: ผู้ใช้ที่ล็อกอินยังเห็นของตัวเอง (policy ที่ห่อแล้วยังให้ผ่าน)", async () => {
    const own = await asA.from("entities").select("entity_id");
    expect(own.error).toBeNull();
    expect((own.data ?? []).length).toBeGreaterThan(0);
    const prof = await asA.from("profiles").select("id");
    expect(prof.error).toBeNull();
    expect((prof.data ?? []).length).toBeGreaterThan(0);
  });
});
