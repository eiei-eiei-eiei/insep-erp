import { describe, it, expect, beforeAll, afterAll } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { assertTestEnv, cleanupTestTenants, seedTenant, signIn, admin, type Tenant } from "./harness";
import { ENTITY_HEADER } from "../../lib/shared/entityWorkspace";
import { LOCK_FIX, SALES_CN_FIX, BAR_CN_FIX } from "../../lib/accounting/txLock";

/**
 * D230 · 0135 — ล็อกบิลที่ระบบขาย/เงินเดือน/ภาษีสร้าง (trg_system_tx_guard) + รายการสินค้าของบิลที่ล็อก (Q4 รวมบาร์)
 *
 * 🔴 ด่านอยู่ใน trigger — build/lint/test มองไม่เห็น (D79) ชั้นนี้ชั้นเดียวที่พิสูจน์ 2 ทิศ:
 *   · ผู้ใช้ล็อกอิน (main = สิทธิ์สูงสุด · ไม่มีทางลัด — ผู้คุมตัดสิน) แก้ยอด/ยกเลิก/ลบ/แตะรายการ ไม่ได้
 *   · ช่องที่ปล่อย (หมวด/รายละเอียด/บัญชี/วันจ่าย) + เคลียค้าง แก้ได้ · บิลคีย์เอง (ui) ไม่โดนล็อก
 * ★ definer ของต้นทางผ่านด่าน: พิสูจน์ใน sales-void-payment.test.ts (ขาย) · bar-credit-note.test.ts (D228 ใบลดหนี้/เปลี่ยนใบบาร์
 *   แตะรายการของแถว source bar) · entity-payroll / tax-filings (ถอนลงบัญชีเงินเดือน/ภาษี) — ทั้งชุด test:tenant ต้องเขียว
 * ★ service role (admin) ใช้แค่ seed/ตรวจผล — admin เองก็ผ่านด่าน (ไม่ใช่ authenticated) ตามแบบ 0132
 * ★ ข้อมูลทดสอบขึ้นต้น "ทดสอบ D230"
 */

let A: Tenant;
let asMain: SupabaseClient;
const ACC = "T-บัญชี ทดสอบ D230";
const ACC2 = "T-บัญชีสอง ทดสอบ D230";
const TX = {
  sales: "TR-D230-SALES",
  cn: "TR-D230-CN",
  payroll: "TR-D230-PAY",
  tax: "TR-D230-TAX",
  bar: "TR-D230-BAR",
  barCn: "TR-D230-BARCN",
  ui: "TR-D230-UI",
} as const;
type Row = Record<string, unknown>;
const must = (w: string, e: { message: string } | null) => { if (e) throw new Error(`${w}: ${e.message}`); };

const row = async (id: string) => {
  const { data, error } = await admin().from("transactions").select("*").eq("tenant_id", A.tenantId).eq("tx_id", id).maybeSingle();
  must(`อ่าน ${id}`, error);
  return data as Row | null;
};
const items = async (id: string) => {
  const { data, error } = await admin().from("transaction_items").select("item_id, item_name, total_price")
    .eq("tenant_id", A.tenantId).eq("tx_id", id).order("item_id");
  must(`รายการ ${id}`, error);
  return data ?? [];
};

beforeAll(async () => {
  assertTestEnv();
  await cleanupTestTenants();
  A = await seedTenant("d230lock");
  asMain = await signIn(A, { [ENTITY_HEADER]: A.entityId });
  const db = admin();
  const T = A.tenantId;
  must("บัญชี", (await db.from("bank_accounts").insert([
    { tenant_id: T, account_id: "T-D230-1", account_name: ACC, entity_ids: [], opening_balance: 0 },
    { tenant_id: T, account_id: "T-D230-2", account_name: ACC2, entity_ids: [], opening_balance: 0 },
  ])).error);
  const tx = (id: string, source: string, over: Row = {}) => ({
    tenant_id: T, entity_id: A.entityId, tx_id: id, transaction_date: "2026-12-10", type: "รายรับ",
    account_name: ACC, category: "ทดสอบ D230 หมวด", description: "ทดสอบ D230", contact_name: "ทดสอบ D230 คู่ค้า",
    base_amount: 1000, discount: 0, amount_after_discount: 1000, vat_amount: 70, wht_rate: 0, wht_amount: 0, net_amount: 1070,
    status: "ปกติ", source, ...over,
  });
  must("บิล", (await db.from("transactions").insert([
    tx(TX.sales, "sales", { idempotency_key: "T-D230-ORD", tax_invoice_no: "T-D230-TAX-1" }),
    tx(TX.cn, "sales", { type: "ลดหนี้ขาย", ap_ar_status: "AP", tax_invoice_no: "T-D230-CN-1", account_name: null }),
    tx(TX.payroll, "payroll", { type: "รายจ่าย", vat_amount: 0, base_amount: 1070, amount_after_discount: 1070 }),
    tx(TX.tax, "tax", { type: "รายจ่าย", vat_amount: 0, base_amount: 1070, amount_after_discount: 1070 }),
    tx(TX.bar, "bar"),
    tx(TX.barCn, "bar", { type: "ลดหนี้ขาย" }),
    tx(TX.ui, "ui", { type: "รายจ่าย" }),
  ])).error);
  must("รายการ", (await db.from("transaction_items").insert(
    Object.values(TX).map((id) => ({
      tenant_id: T, item_id: `${id}-01`, tx_id: id, item_name: "ทดสอบ D230 ของ", quantity: 1, ex_vat: 1000, in_vat: 1070, total_price: 1000,
    })),
  )).error);
}, 120_000);

afterAll(async () => {
  await asMain?.auth.signOut().catch(() => {});
  await cleanupTestTenants();
});

const SYSTEM = [
  ["sales", TX.sales, LOCK_FIX.sales],
  ["payroll", TX.payroll, LOCK_FIX.payroll],
  ["tax", TX.tax, LOCK_FIX.tax],
] as const;

describe("แก้ยอด/ยกเลิก/ลบ จากฝั่งบัญชีไม่ได้ (ผู้ใช้ main)", () => {
  it.each(SYSTEM)("%s: แก้ยอดตรง → ปฏิเสธพร้อมบอกที่แก้ · แถวไม่ขยับ", async (_s, id, fix) => {
    const r = await asMain.from("transactions").update({ net_amount: 1 }).eq("tx_id", id).select("tx_id");
    expect(r.error?.message ?? "").toContain(fix);
    expect(Number((await row(id))!.net_amount)).toBe(1070);
  });

  it.each(SYSTEM)("%s: เปลี่ยนวันที่/สถานะ/กิจการ/ตั้งค้าง → ปฏิเสธ", async (_s, id) => {
    for (const patch of [
      { transaction_date: "2026-11-01" }, { status: "ยกเลิก" }, { tax_invoice_no: "X" }, { ap_ar_status: "AR" },
    ]) {
      const r = await asMain.from("transactions").update(patch).eq("tx_id", id).select("tx_id");
      expect(r.error, JSON.stringify(patch)).not.toBeNull();
    }
    const now = (await row(id))!;
    expect(now.status).toBe("ปกติ");
    expect(now.transaction_date).toBe("2026-12-10");
    expect(now.ap_ar_status).toBeNull();
  });

  it.each(SYSTEM)("%s: fn_void_transaction (ปุ่มยกเลิกของค้นบิล) → ปฏิเสธ", async (_s, id, fix) => {
    const r = await asMain.rpc("fn_void_transaction", { p_tx_id: id });
    expect(r.error?.message ?? JSON.stringify(r.data)).toContain(fix);
    expect((await row(id))!.status).toBe("ปกติ");
  });

  it.each(SYSTEM)("%s: fn_edit_transaction (หน้าแก้บิล) → ปฏิเสธ · รายการเดิมอยู่ครบ", async (_s, id) => {
    const before = (await row(id))!;
    const r = await asMain.rpc("fn_edit_transaction", {
      p_tx_id: id,
      p: { ...before, description: "ทดสอบ D230 แก้ผ่านหน้าแก้บิล", entity_id: "" },
      p_items: [{ item_name: "ทดสอบ D230 ของใหม่", quantity: 1, ex_vat: 1, in_vat: 1.07, total_price: 1 }],
    });
    // ด่านใน fn_edit_transaction เองอาจตอบ ok:false ก่อนถึง trigger ก็ได้ — สิ่งที่ต้องจริงคือ "ไม่มีอะไรขยับ"
    expect(r.error !== null || (r.data as { ok?: boolean } | null)?.ok === false).toBe(true);
    expect((await items(id)).map((x) => x.item_name)).toEqual(["ทดสอบ D230 ของ"]);
    expect((await row(id))!.description).toBe("ทดสอบ D230");
  });

  it.each(SYSTEM)("%s: ลบตรง → แถวยังอยู่", async (_s, id) => {
    await asMain.from("transactions").delete().eq("tx_id", id);
    expect(await row(id)).not.toBeNull();
  });
});

describe("ช่องที่ปล่อย (ปุ่ม แก้หมวด/บัญชี) แก้ได้ — positive control", () => {
  it.each(SYSTEM)("%s: หมวด/รายละเอียด/บัญชี/วันจ่าย แก้ได้", async (_s, id) => {
    const r = await asMain.from("transactions").update({
      category: "ทดสอบ D230 หมวดใหม่", description: "ทดสอบ D230 รายละเอียดใหม่", account_name: ACC2, payment_date: "2026-12-11",
    }).eq("tx_id", id).select("category, description, account_name, payment_date");
    expect(r.error).toBeNull();
    expect(r.data?.[0]).toMatchObject({
      category: "ทดสอบ D230 หมวดใหม่", description: "ทดสอบ D230 รายละเอียดใหม่", account_name: ACC2, payment_date: "2026-12-11",
    });
  });

  it("บิลคีย์เอง (ui) ไม่โดนล็อก — แก้ยอดได้เหมือนเดิม", async () => {
    const r = await asMain.from("transactions").update({ net_amount: 999 }).eq("tx_id", TX.ui).select("net_amount");
    expect(r.error).toBeNull();
    expect(Number(r.data?.[0]?.net_amount)).toBe(999);
  });
});

describe("ใบลดหนี้ขายที่ยังไม่คืนเงิน (AP) — ชำระได้ · ตั้งค้างกลับไม่ได้", () => {
  it("ยกเลิกใบลดหนี้ขายจากค้นบิลไม่ได้ — ข้อความชี้ทางชำระ (Q2)", async () => {
    const r = await asMain.rpc("fn_void_transaction", { p_tx_id: TX.cn });
    expect(r.error?.message ?? JSON.stringify(r.data)).toContain(SALES_CN_FIX);
  });

  it("fn_settle_apar (ปุ่มชำระ ลูกหนี้-เจ้าหนี้) ผ่าน · ค้าง → เคลียแล้ว", async () => {
    const r = await asMain.rpc("fn_settle_apar", { p_tx_id: TX.cn, p_account_name: ACC, p_payment_date: "2026-12-12" });
    expect(r.error).toBeNull();
    const now = (await row(TX.cn))!;
    expect(now.ap_ar_status).toBeNull();
    expect(now.settled_on).toBe("2026-12-12");
    expect(now.account_name).toBe(ACC);
  });

  it("🚨 เคลียแล้ว → ตั้งค้างกลับ / ย้ายวันเคลีย ไม่ได้", async () => {
    const back = await asMain.from("transactions").update({ ap_ar_status: "AP" }).eq("tx_id", TX.cn).select("tx_id");
    expect(back.error?.message ?? "").toContain(SALES_CN_FIX);
    const move = await asMain.from("transactions").update({ settled_on: "2026-12-20" }).eq("tx_id", TX.cn).select("tx_id");
    expect(move.error).not.toBeNull();
    const now = (await row(TX.cn))!;
    expect(now.ap_ar_status).toBeNull();
    expect(now.settled_on).toBe("2026-12-12");
  });
});

describe("Q4 — รายการสินค้าของบิลที่ล็อก (รวมบาร์) แตะไม่ได้", () => {
  const LOCKED = [
    ["sales", TX.sales, LOCK_FIX.sales],
    ["payroll", TX.payroll, LOCK_FIX.payroll],
    ["tax", TX.tax, LOCK_FIX.tax],
    ["bar", TX.bar, LOCK_FIX.bar],
    ["bar ใบลดหนี้", TX.barCn, BAR_CN_FIX],
  ] as const;

  it.each(LOCKED)("%s: แก้/เพิ่ม/ลบรายการ → ปฏิเสธ · รายการเดิมอยู่ครบ", async (_s, id, fix) => {
    const upd = await asMain.from("transaction_items").update({ total_price: 1 }).eq("tx_id", id).select("item_id");
    expect(upd.error?.message ?? "").toContain(fix);
    const ins = await asMain.from("transaction_items").insert({
      tenant_id: A.tenantId, item_id: `${id}-99`, tx_id: id, item_name: "ทดสอบ D230 แทรก", quantity: 1, ex_vat: 1, total_price: 1,
    });
    expect(ins.error?.message ?? "").toContain(fix);
    const del = await asMain.from("transaction_items").delete().eq("tx_id", id).select("item_id");
    expect(del.error?.message ?? "").toContain(fix);
    const now = await items(id);
    expect(now.map((x) => [x.item_id, Number(x.total_price)])).toEqual([[`${id}-01`, 1000]]);
  });

  it("บิลคีย์เอง (ui) แก้/เพิ่ม/ลบรายการได้ (positive control)", async () => {
    const upd = await asMain.from("transaction_items").update({ total_price: 5 }).eq("tx_id", TX.ui).select("item_id");
    expect(upd.error).toBeNull();
    expect(upd.data).toHaveLength(1);
    const ins = await asMain.from("transaction_items").insert({
      tenant_id: A.tenantId, item_id: `${TX.ui}-02`, tx_id: TX.ui, item_name: "ทดสอบ D230 เพิ่ม", quantity: 1, ex_vat: 1, total_price: 1,
    });
    expect(ins.error).toBeNull();
    const del = await asMain.from("transaction_items").delete().eq("item_id", `${TX.ui}-02`).select("item_id");
    expect(del.error).toBeNull();
    expect(del.data).toHaveLength(1);
  });

  it("service role (สคริปต์ย้ายข้อมูล/ซ่อม) ผ่านด่าน — แบบเดียวกับ 0132", async () => {
    const r = await admin().from("transaction_items").update({ item_name: "ทดสอบ D230 ของ (ซ่อม)" })
      .eq("tenant_id", A.tenantId).eq("tx_id", TX.sales).select("item_id");
    expect(r.error).toBeNull();
    expect(r.data).toHaveLength(1);
  });
});
