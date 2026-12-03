import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { auditPolicies, bareCalls, unwrapExpr, wrapExpr, type PolicyRow } from "./rlsWrap";

/**
 * D199 · RLS ห่อ (select …) — ชั้นอ่านซอร์ส (จับให้ได้ **ก่อน** ลง DB)
 * ชั้นที่พิสูจน์จริงคือ `fn_audit_rls_policies()` ← test:tenant (`tests/tenant/rls-wrap.test.ts`) + `npm run db:audit-grants`
 *
 * 🔴 ทำไมต้องมี: policy ที่เรียก `my_tenant()` / `has_cap('x')` ตรง ๆ ทำงานถูก **แต่ช้าตามจำนวนแถว**
 *    ไม่มีอะไรแดงเลยจนข้อมูลลูกค้าโต ⇒ ไฟล์ migration ใหม่ (0126 ขึ้นไป) ที่ create/alter policy
 *    ต้องห่อทุกการเรียก ไม่งั้นเทสนี้แดง
 */

const DIR = path.resolve(__dirname, "../../supabase/migrations");
/** ไฟล์ที่ห่อครบแล้ว — ไฟล์เก่ากว่านี้ลง DB แล้ว ห้ามแก้ (0126 alter ทับให้แล้ว) */
const FIRST_WRAPPED = "20261204000126";
const files = readdirSync(DIR)
  .filter((f) => f.endsWith(".sql") && f >= FIRST_WRAPPED)
  .sort();
const stripComments = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/--[^\n]*/g, " ");

/** ทุกคำสั่ง create/alter policy ในไฟล์ (รวมที่อยู่ในสตริงของ format() ใน do-block) */
function policyStatements(f: string): string[] {
  const s = stripComments(readFileSync(path.join(DIR, f), "utf8"));
  return [...s.matchAll(/\b(?:create|alter)\s+policy\b[\s\S]*?;/gi)].map((m) => m[0]);
}

describe("bareCalls / wrapExpr / unwrapExpr", () => {
  it("เจอการเรียกที่ไม่ห่อ ทั้งรูปที่ DB deparse และรูปในไฟล์ SQL", () => {
    expect(bareCalls("((tenant_id = my_tenant()) AND has_cap('acct.read'::text))")).toEqual([
      "my_tenant()",
      "has_cap('acct.read'::text)",
    ]);
    expect(bareCalls("tenant_id = my_tenant() and has_cap('x') and id = auth.uid()")).toEqual([
      "my_tenant()",
      "has_cap('x')",
      "auth.uid()",
    ]);
    expect(bareCalls("entity_ids && my_entities() and e = public.my_current_entity()")).toEqual([
      "my_entities()",
      "public.my_current_entity()",
    ]);
    // สตริงใน format()
    expect(bareCalls("using (has_cap(''bar.read'') and has_cap(%L))")).toEqual(["has_cap(''bar.read'')", "has_cap(%L)"]);
  });

  it("ที่ห่อแล้ว (ทั้ง `(select …)` และ `( SELECT … AS …)`) ไม่นับ", () => {
    expect(bareCalls("(tenant_id = ( SELECT my_tenant() AS my_tenant)) AND ( SELECT has_cap('a'::text) AS has_cap)")).toEqual([]);
    expect(bareCalls("tenant_id = (select my_tenant()) and (select has_cap('a'))")).toEqual([]);
    expect(bareCalls(null)).toEqual([]);
  });

  it("🚨 has_cap ที่อาร์กิวเมนต์ขึ้นกับแถว ห้ามนับว่าต้องห่อ (ห่อ = คิดค่าแถวแรกใช้กับทุกแถว = สิทธิ์ผิด)", () => {
    expect(bareCalls("has_cap(app_setting_cap(kind))")).toEqual([]);
    expect(bareCalls("has_cap(integration_log_cap(action))")).toEqual([]);
    expect(wrapExpr("has_cap(app_setting_cap(kind))")).toBe("has_cap(app_setting_cap(kind))");
  });

  it("ฟังก์ชันชื่อคล้ายไม่นับ (fn_my_tenant · x.has_cap)", () => {
    expect(bareCalls("fn_my_tenant() and foo.has_cap('a') and my_tenant_x()")).toEqual([]);
  });

  it("wrapExpr ห่อเฉพาะที่ยังไม่ห่อ · ถอดการห่อแล้วเท่าของเดิม · ห่อซ้ำไม่เปลี่ยน", () => {
    const orig =
      "((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND ((my_entities() IS NULL) OR (entity_ids && my_entities())) AND has_cap('acct.read'::text))";
    const w = wrapExpr(orig);
    expect(w).toBe(
      "((tenant_id = ( SELECT my_tenant() AS my_tenant)) AND (((select my_entities()) IS NULL) OR (entity_ids && (select my_entities()))) AND (select has_cap('acct.read'::text)))",
    );
    expect(bareCalls(w)).toEqual([]);
    expect(unwrapExpr(w)).toBe(unwrapExpr(orig));
    expect(wrapExpr(w)).toBe(w);
  });

  it("🪤 ใน ANY (…) ต้องเป็น `(select my_entities())::text[]` — ไม่งั้น Postgres อ่านเป็น ANY (subquery) (ล้มตอน --apply ครั้งแรก)", () => {
    const orig = "((my_entities() IS NULL) OR (entity_id = ANY (my_entities())))";
    const w = wrapExpr(orig);
    expect(w).toBe("(((select my_entities()) IS NULL) OR (entity_id = ANY ((select my_entities())::text[])))");
    expect(bareCalls(w)).toEqual([]);
    expect(unwrapExpr(w)).toBe(orig);
    // รูปที่ DB deparse กลับมา (cast ถูกตัดทิ้ง) ก็ถอดได้เท่าเดิม
    expect(unwrapExpr("(entity_id = ANY (( SELECT my_entities() AS my_entities)))")).toBe("(entity_id = ANY (my_entities()))");
    // ไม่รู้ชนิด array = หยุด ไม่เดา
    expect(() => wrapExpr("x = ANY (my_tenant())")).toThrow(/ARRAY_RESULT/);
    // cast อื่นไม่ถอด (= ต่างเกินการห่อ)
    expect(unwrapExpr("(select my_entities())::int[]")).toBe("(select my_entities())::int[]");
  });

  it("unwrapExpr ถอดได้ทั้งรูปเราเขียนและรูปที่ DB deparse กลับมา — ผลเท่ากัน", () => {
    expect(unwrapExpr("(tenant_id = (select my_tenant()))")).toBe("(tenant_id = my_tenant())");
    expect(unwrapExpr("(tenant_id = ( SELECT my_tenant() AS my_tenant))")).toBe("(tenant_id = my_tenant())");
    expect(unwrapExpr("( SELECT has_cap('a'::text) AS has_cap)")).toBe("has_cap('a'::text)");
    // subquery อื่นไม่แตะ
    expect(unwrapExpr("exists (select 1 from x)")).toBe("exists (select 1 from x)");
  });

  it("unwrapExpr จับได้ถ้ามีอะไรเปลี่ยนนอกจากการห่อ (ด่านที่ gen-0126 ใช้)", () => {
    const orig = "((tenant_id = my_tenant()) AND has_cap('acct.read'::text))";
    const evil = "((tenant_id = (select my_tenant())) OR (select has_cap('acct.read'::text)))";
    expect(unwrapExpr(evil)).not.toBe(unwrapExpr(orig));
    const capSwap = "((tenant_id = (select my_tenant())) AND (select has_cap('acct.write'::text)))";
    expect(unwrapExpr(capSwap)).not.toBe(unwrapExpr(orig));
  });

  it("auditPolicies ฟ้องเฉพาะ public · storage ข้าม (migration แก้ไม่ได้)", () => {
    const row = (schemaname: string, qual: string): PolicyRow => ({
      schemaname, tablename: "t", policyname: "p", permissive: "PERMISSIVE", roles: ["public"], cmd: "SELECT", qual, with_check: null,
    });
    expect(auditPolicies([row("public", "tenant_id = my_tenant()")])).toHaveLength(1);
    expect(auditPolicies([row("storage", "auth.uid() is not null")])).toEqual([]);
    expect(auditPolicies([row("public", "tenant_id = ( SELECT my_tenant() AS my_tenant)")])).toEqual([]);
  });
});

describe("ไฟล์ migration ตั้งแต่ 0126: create/alter policy ต้องห่อทุกการเรียก", () => {
  it("เจอไฟล์ 0126 และคำสั่ง policy ครบ — กันเทสผ่านเพราะลิสต์ว่าง", () => {
    expect(files[0]).toMatch(/^20261204000126_/);
    expect(policyStatements(files[0]).length).toBeGreaterThanOrEqual(121);
  });

  it("🚨 ไม่มี policy ไหนในไฟล์ใหม่เรียกฟังก์ชันตรงไม่ห่อ (select …)", () => {
    const bad: string[] = [];
    for (const f of files) {
      for (const st of policyStatements(f)) {
        const b = bareCalls(st);
        if (b.length) bad.push(`${f}: ${st.slice(0, 80).replace(/\s+/g, " ")}… → ${b.join(", ")}`);
      }
    }
    expect(bad).toEqual([]);
  });

  it("0126 แก้แค่ using/with check (alter policy) ไม่ drop/create — for/to คงเดิมโดยโครงสร้าง", () => {
    const s = stripComments(readFileSync(path.join(DIR, files[0]), "utf8"));
    expect(s).not.toMatch(/\b(drop|create)\s+policy\b/i);
    expect(s).not.toMatch(/alter\s+policy[^;]*\b(rename|to\s+(public|anon|authenticated))\b/i);
  });

  it("fn_audit_rls_policies ถูก revoke จาก public, anon, authenticated ในไฟล์เดียวกับที่สร้าง (D99)", () => {
    const s = readFileSync(path.join(DIR, files[0]), "utf8");
    expect(s).toMatch(/create or replace function fn_audit_rls_policies\(\)/);
    expect(s).toMatch(/revoke execute on function fn_audit_rls_policies\(\) from public, anon, authenticated;/);
  });
});
