import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * D227 — ด่านที่อ่านจากซอร์ส (ชั้นที่พิสูจน์จริงอยู่ tests/tenant/stock-d227.test.ts)
 * 🪤 ตัดคอมเมนต์ก่อนเทียบ — คำในคอมเมนต์ห้ามทำให้เทสผ่าน (D92/D95)
 */
const root = process.cwd();
const ts = (p: string) =>
  readFileSync(join(root, p), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/[^\n]*/g, "$1");
const sql = (p: string) => readFileSync(join(root, p), "utf8").replace(/--[^\n]*/g, "");
const MIG = "supabase/migrations/20261223000133_stock_delete_quiet_recompute.sql";

describe("D227 ทางลบสินค้า", () => {
  const src = ts("app/(app)/production/master-actions.ts");

  it("สินค้าลบผ่าน fn_delete_product (ไม่ลบตรงที่ติด FK แถวสต็อก 0) · ด่านจอมาก่อน", () => {
    const guard = src.indexOf("guardScreenEntity(");
    const rpc = src.indexOf('rpc("fn_delete_product"');
    expect(guard).toBeGreaterThan(-1);
    expect(rpc, "ต้องเรียก RPC").toBeGreaterThan(guard);
    expect(src).toMatch(/table === "products"/);
    expect(src).toMatch(/p_entity:\s*entityId/);
  });

  it("ข้อความจาก RPC ขึ้นจอตรง ๆ (บอกว่าติดอะไร/ไปแก้ที่ไหน · D83) ไม่ถูกแทนด้วยข้อความ FK รวม", () => {
    const block = src.slice(src.indexOf('rpc("fn_delete_product"'), src.indexOf('rpc("fn_delete_product"') + 300);
    expect(block).toMatch(/error:\s*error\.message/);
  });
});

describe("D227 migration 0133", () => {
  const m = sql(MIG);

  it("recompute: drop ก่อน (เปลี่ยนชนิดค่าที่คืน · D69) แล้ว revoke 3 role ก่อน grant คืน (D99)", () => {
    const drop = m.indexOf("drop function if exists recompute_stock_product(uuid);");
    const create = m.indexOf("create or replace function recompute_stock_product(");
    const revoke = m.indexOf("revoke execute on function recompute_stock_product(uuid) from public, anon, authenticated;");
    const grant = m.indexOf("grant  execute on function recompute_stock_product(uuid) to authenticated, service_role;");
    expect(drop).toBeGreaterThan(-1);
    expect(create).toBeGreaterThan(drop);
    expect(revoke).toBeGreaterThan(create);
    expect(grant).toBeGreaterThan(revoke);
  });

  it("recompute: เขียนเฉพาะแถวที่ยอดไม่ตรง · ไม่รีเซ็ตทุกแถว · ไม่สร้างแถว 0 จากทะเบียนสินค้า", () => {
    const body = m.slice(m.indexOf("create or replace function recompute_stock_product("), m.indexOf("end $$;"));
    expect(body).toMatch(/is distinct from excluded\.balance/);
    expect(body, "ห้ามกลับไปรีเซ็ตทุกแถว").not.toMatch(/do update set balance = 0/);
    expect(body, "ห้ามสร้างแถวจากทะเบียน products").not.toMatch(/from products/);
    expect(body).toMatch(/fn_stock_drift\(v_t\)/);
    expect(body).toMatch(/returns jsonb/);
  });

  it("fn_delete_product: ด่าน entity_guard(prod.write) · ไม่รับ tenant จากพารามิเตอร์ · สิทธิ์ครอบ 3 role", () => {
    const body = m.slice(m.indexOf("create or replace function fn_delete_product("), m.indexOf("end $fn$;"));
    expect(body).toMatch(/entity_guard\(p_entity,\s*'prod\.write'\)/);
    expect(body).not.toMatch(/p_tenant/);
    expect(body).toMatch(/security definer/);
    expect(m).toContain("revoke execute on function fn_delete_product(text, text) from public, anon, authenticated;");
    expect(m).toContain("grant  execute on function fn_delete_product(text, text) to authenticated, service_role;");
  });

  it("fn_delete_product: สต็อกค้าง ≠ 0 = ไม่ลบ (หลักฐานเพี้ยนห้ามหาย) · ลบแถวสต็อกก่อนสินค้า", () => {
    const body = m.slice(m.indexOf("create or replace function fn_delete_product("), m.indexOf("end $fn$;"));
    expect(body).toMatch(/v_bal <> 0/);
    const delStock = body.indexOf("delete from stock_product");
    const delProd = body.indexOf("delete from products");
    expect(delStock).toBeGreaterThan(body.indexOf("v_bal <> 0"));
    expect(delProd).toBeGreaterThan(delStock);
  });
});

describe("D227 ปุ่มคำนวณสต็อกใหม่", () => {
  it("action ส่งผลจาก RPC ต่อ · จอแปลงด้วย recomputeResultMessage (ประโยคอยู่ใน lib)", () => {
    const act = ts("app/(app)/production/actions.ts");
    const fn = act.slice(act.indexOf("export async function recomputeStockAction"), act.indexOf("export async function recomputeStockAction") + 400);
    expect(fn).toMatch(/const \{ data, error \} = await supabase\.rpc\("recompute_stock_product"\)/);
    expect(fn).toMatch(/return \{ ok: true, data \}/);
    const tab = ts("app/(app)/production/_components/StockTab.tsx");
    expect(tab).toMatch(/setMsg\(recomputeResultMessage\(data\)\)/);
  });
});
