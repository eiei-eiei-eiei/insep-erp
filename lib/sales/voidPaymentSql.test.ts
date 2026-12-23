import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import {
  VOID_PAY_BLOCK, SNAPSHOT_MATCH_FIELDS, SNAPSHOT_ORDER_COLS, SNAPSHOT_INSTALLMENT_FIELDS, voidReasonError,
} from "./voidPayment";

/**
 * D230 — ฝาแฝด SQL ของ "ยกเลิกการรับเงินครั้งล่าสุด"
 * ★ ด่านจริงอยู่ `fn_sales_void_payment` (0135) · จออ่านเหตุผลจาก `voidPaymentBlock()`
 *   ทั้งสองต้องตัดสินชุดเดียวกัน ลำดับเดียวกัน ประโยคเดียวกัน — ไม่งั้นปุ่มกดได้แล้วไปชนด่าน DB ด้วยเหตุผลอื่น
 */
const MIG_DIR = "supabase/migrations";
const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8").replace(/\r\n/g, "\n");
const stripSql = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/--[^\n]*/g, " ");
const files = readdirSync(join(process.cwd(), MIG_DIR)).filter((f) => f.endsWith(".sql")).sort();

/** นิยามล่าสุดของฟังก์ชัน (ไฟล์ท้ายสุดที่ create … function ชื่อนี้) */
function latestFn(name: string): string {
  const re = new RegExp(
    `create\\s+(?:or\\s+replace\\s+)?function\\s+(?:public\\.)?${name}\\s*\\([\\s\\S]*?\\$([a-z_]*)\\$[\\s\\S]*?\\$\\1\\$\\s*;`,
    "gi",
  );
  let last = "";
  for (const f of files) for (const m of stripSql(read(`${MIG_DIR}/${f}`)).matchAll(re)) last = m[0];
  return last;
}

const VOID = latestFn("fn_sales_void_payment");
const SNAP = latestFn("fn_sales_order_snapshot");
const APPLY = latestFn("fn_apply_order_action");
const arr = (s: string | undefined) => (s ?? "").split(",").map((x) => x.trim().replace(/'/g, "")).filter(Boolean);

describe("🚨 fn_sales_void_payment ↔ lib/sales/voidPayment", () => {
  it("มีฟังก์ชัน · security definer (ผ่านด่านล็อกบิล trg_system_tx_guard) · ด่านสิทธิ์ sales.config + entity_guard", () => {
    expect(VOID).not.toBe("");
    expect(VOID).toMatch(/security\s+definer/i);
    expect(VOID).toContain("has_cap('sales.config')");
    expect(VOID).toContain("perform entity_guard(p_entity, 'sales.config')");
  });

  it("ทุกประโยคของจอ = ข้อความ raise ใน SQL ทุกตัวอักษร", () => {
    for (const [k, text] of Object.entries(VOID_PAY_BLOCK)) expect(VOID, k).toContain(`'${text}'`);
    expect(VOID).toContain(`'${voidReasonError("")}'`);
  });

  it("ลำดับด่านใน SQL = ลำดับใน voidPaymentBlock()", () => {
    const keys = Object.keys(VOID_PAY_BLOCK) as (keyof typeof VOID_PAY_BLOCK)[];
    const sqlPos = keys.map((k) => VOID.indexOf(`'${VOID_PAY_BLOCK[k]}'`));
    expect([...sqlPos].sort((a, b) => a - b)).toEqual(sqlPos);
    const ts = read("lib/sales/voidPayment.ts");
    const body = ts.slice(ts.indexOf("export function voidPaymentBlock"), ts.indexOf("export function voidPaymentBlockText"));
    const tsOrder = [...body.matchAll(/return "([a-z_]+)"/g)].map((m) => m[1]);
    expect(tsOrder).toEqual(keys);
  });

  it("ช่องที่เทียบ \"เปลี่ยนไปแล้ว\" (v_match) = SNAPSHOT_MATCH_FIELDS ตามลำดับ", () => {
    expect(arr(VOID.match(/v_match\s+text\[\]\s*:=\s*array\[([^\]]*)\]/i)?.[1])).toEqual([...SNAPSHOT_MATCH_FIELDS]);
  });

  it("ช่องงวดใน snapshot = SNAPSHOT_INSTALLMENT_FIELDS (ตัวอ่านของจอ select ชุดเดียวกัน)", () => {
    const obj = SNAP.match(/jsonb_agg\(jsonb_build_object\(([\s\S]*?)\)\s*order by/i)?.[1] ?? "";
    const keys = [...obj.matchAll(/'([a-z_]+)'\s*,/g)].map((m) => m[1]);
    expect(keys).toEqual([...SNAPSHOT_INSTALLMENT_FIELDS]);
    expect(SNAP).not.toMatch(/security\s+definer/i);
  });

  it("คืนค่าออเดอร์ครบทุกช่องที่เทียบ (ไม่งั้นเทียบผ่านแต่คืนไม่ครบ = ออเดอร์ค้างครึ่ง ๆ)", () => {
    const cols = arr(VOID.match(/update sales_orders o set\s*\(([^)]*)\)/i)?.[1]);
    for (const c of SNAPSHOT_ORDER_COLS) expect(cols, c).toContain(c);
    expect(VOID).toMatch(/update sales_installments i set amount/);
  });

  it("ยกเลิกบิล + ปล่อยคีย์ (D195) + RECEIVE_REVENUE → duplicate · แถวรับเงินคงไว้ (ไม่ delete)", () => {
    expect(VOID).toContain("idempotency_key || '#void-' || tx_id");
    expect(VOID).toMatch(/update integration_log set status = 'duplicate'[\s\S]*?action = 'RECEIVE_REVENUE'/);
    expect(VOID).not.toMatch(/delete\s+from\s+sales_payments/i);
    expect(VOID).toMatch(/update sales_payments set void_reason = v_reason, voided_at = now\(\), voided_by = auth\.uid\(\)/);
  });

  it("fn_apply_order_action (นิยามล่าสุด) แช่ order_before/order_after ทุกครั้งที่ลงบิลจริง", () => {
    expect(APPLY).toContain("v_before := fn_sales_order_snapshot(v_tenant, p_qu_no);");
    expect(APPLY).toMatch(/set order_before = v_before, order_after = fn_sales_order_snapshot\(v_tenant, p_qu_no\)/);
    // แช่ก่อนแตะออเดอร์
    expect(APPLY.indexOf("v_before := fn_sales_order_snapshot")).toBeLessThan(APPLY.indexOf("update sales_orders set"));
  });

  it("สิทธิ์: ยกเลิก = authenticated · snapshot ห้ามเรียกตรง (D99 ครอบ 3 role)", () => {
    const all = files.map((f) => read(`${MIG_DIR}/${f}`)).join("\n");
    expect(all).toContain("revoke execute on function fn_sales_void_payment(text, text, integer, text) from public, anon;");
    expect(all).toContain("grant execute on function fn_sales_void_payment(text, text, integer, text) to authenticated, service_role;");
    expect(all).toContain("revoke execute on function fn_sales_order_snapshot(uuid, text) from public, anon, authenticated;");
  });
});
