import { describe, it, expect, beforeAll, afterAll } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  assertTestEnv, cleanupTestTenants, seedTenant, signIn, seedUser, admin, type Tenant,
} from "./harness";
import { ENTITY_HEADER, ENTITY_MISMATCH_HINT } from "../../lib/shared/entityWorkspace";

/**
 * D190 — ทาง Y เฟส 3 (ขาย · migration 0118) · พิสูจน์ 2 ทิศ ต่อทุกตารางขาย (สเปก ENTITY_WORKSPACE_SPEC 9.1)
 *
 *   1. A ไม่เห็นของ B — เลือก A: select ของ B = 0 · update/delete ของ B = 0 แถว (ของ B ยังอยู่) · insert ลง B = ถูกบล็อก
 *   2. A เห็นของตัวเองครบ (กันเทสผ่านเพราะ "ไม่เห็นอะไรเลย") + positive control: insert ลง B จาก "เลือก B" ผ่าน
 *   3. ไม่ส่ง header / header ขยะ / ผู้ใช้ถูกจำกัดส่ง B ⇒ ได้ A
 *   4. RPC ขายทุกตัว: กิจการ B ขณะเลือก A ⇒ บล็อก "รีเฟรช" · รู้เลขออเดอร์ของ B แต่ส่งกิจการ A ⇒ หาไม่เจอ (ไม่แตะของ B)
 *   5. ครบวงในกิจการ B: ใบเสนอราคา → รับเงิน (บิลรายรับลง B) → ส่งของตัดสต็อก → ภส. (log_product) ของ B · ของ A ว่าง
 *   6. เลขขายนับต่อกิจการ + ตัวนำหน้าซ้ำข้ามกิจการถูกบล็อก (บันทึกรูปแบบ + ออกเลข)
 *   7. ค่าตั้งต่อกิจการ (app_settings.entity_id): เห็นเฉพาะของกิจการที่เลือก + ค่ากลาง · CHECK บังคับ
 *
 * 🚨 เทสสิทธิ์ต้องล็อกอินเป็นผู้ใช้จริง (anon key + JWT) — service role bypass RLS (ใช้แค่ seed/ตรวจผล)
 */

const EA = "EID01";
const EB = "EID02";
const MONTH = "2026-05";
const h = (id: string) => ({ [ENTITY_HEADER]: id });

let T: Tenant;
let cA: SupabaseClient;    // main · เลือก A
let cB: SupabaseClient;    // main · เลือก B
let cNone: SupabaseClient; // main · ไม่มี header → กิจการหลัก (A)
let cJunk: SupabaseClient; // main · header กิจการที่ไม่มีใน tenant → ถูกข้าม → A
let cLim: SupabaseClient;  // general_staff จำกัดเห็นแค่ A · ส่ง header B

const QU = (e: string) => `T-QU-${e}`;
const ORD = (e: string) => `T-ORD-${e}`;

/** ข้อมูลตั้งต้นของทุกตารางขายในกิจการหนึ่ง (service role — เลขเฉพาะกิจการ เพราะ PK ออเดอร์คง (tenant, qu_no) · Q4) */
async function seedEntity(e: string) {
  const db = admin();
  const b = { tenant_id: T.tenantId, entity_id: e };
  const must = (l: string, r: { error: { message: string } | null }) => {
    if (r.error) throw new Error(`seed ${e} ${l}: ${r.error.message}`);
  };
  if (e === EB) {
    // กิจการ A มีสินค้า/เมนูจาก seedTenant แล้ว — B ต้องมีทะเบียนของตัวเอง (Q1)
    must("products", await db.from("products").insert({ ...b, product_id: T.productId, name: "สุรา B", degree: 40, bottle_size_l: 0.7 }));
    must("log_product", await db.from("log_product").insert({ ...b, doc_date: "2026-01-01", trans_type: "รับ", product_id: T.productId, amount: 50 }));
    must("sale_menu", await db.from("sale_menu").insert({ ...b, menu_name: "เมนูทดสอบ", price: 100, category: "สุรา", product_id: T.productId }));
  }
  must("warehouse_stock", await db.from("warehouse_stock").insert({ ...b, item_code: "T-WH-1", item_name: "ของทั่วไป", unit: "ชิ้น", qty: 10 }));
  must("stock_moves", await db.from("stock_moves").insert({ ...b, item_code: "T-WH-1", item_name: "ของทั่วไป", qty_before: 0, action: "IN", qty: 10, qty_after: 10, user_name: "seed" }));
  must("sales_orders", await db.from("sales_orders").insert({
    ...b, qu_no: QU(e), order_no: ORD(e), customer_id: T.contactId, customer_name: "ลูกค้าทดสอบ",
    status: "รอคอนเฟิร์ม", grand_total: 300, outstanding_balance: 300, net_payable: 300,
  }));
  must("sales_order_items", await db.from("sales_order_items").insert({ ...b, qu_no: QU(e), item_name: "เมนูทดสอบ", qty: 3, price: 100 }));
  must("sales_installments", await db.from("sales_installments").insert({ ...b, qu_no: QU(e), seq: 1, label: "งวดทดสอบ", amount: 300 }));
  must("sales_payments", await db.from("sales_payments").insert({ ...b, qu_no: QU(e), seq: 1, label: "มัดจำ", amount: 1 }));
  must("sales_credit_notes", await db.from("sales_credit_notes").insert({
    ...b, cn_no: `T-CN-${e}`, qu_no: QU(e), cn_date: `${MONTH}-01`, reason: "other", reason_text: "ทดสอบ",
    refs: [], original_value: 0, correct_value: 0, diff_value: 0, vat_amount: 0, total_amount: 0, refund_amount: 0, tx_id: `T-TX-CN-${e}`,
  }));
}

/** payload ที่ insert ได้จริง (ตารางที่มี write policy) — ใช้ทั้งทิศ "ห้าม" และ positive control */
const PAYLOAD: Record<string, (e: string, k: string) => Record<string, unknown>> = {
  sales_orders: (e, k) => ({ entity_id: e, qu_no: `T-QX-${k}`, order_no: `T-OX-${k}`, customer_name: "ทดสอบ", status: "รอคอนเฟิร์ม" }),
  sales_order_items: (e) => ({ entity_id: e, qu_no: QU(e), item_name: "เพิ่ม", qty: 1, price: 1 }),
  sale_menu: (e, k) => ({ entity_id: e, menu_name: `เมนู ${k}`, price: 1, category: "ทั่วไป" }),
  warehouse_stock: (e, k) => ({ entity_id: e, item_code: `T-WH-${k}`, item_name: "ของ", qty: 1 }),
  stock_moves: (e) => ({ entity_id: e, item_code: "T-WH-1", action: "IN", qty: 1 }),
};
const WRITABLE = Object.keys(PAYLOAD);
const READ_ONLY = ["sales_payments", "sales_installments", "sales_credit_notes"];
const ALL = [...WRITABLE, ...READ_ONLY];

async function countAdmin(table: string, e: string): Promise<number> {
  const { count, error } = await admin().from(table).select("*", { count: "exact", head: true })
    .eq("tenant_id", T.tenantId).eq("entity_id", e);
  if (error) throw new Error(`${table}: ${error.message}`);
  return count ?? 0;
}
async function countAs(c: SupabaseClient, table: string, e: string): Promise<number> {
  const { count, error } = await c.from(table).select("*", { count: "exact", head: true }).eq("entity_id", e);
  if (error) throw new Error(`${table}: ${error.message}`);
  return count ?? 0;
}

beforeAll(async () => {
  assertTestEnv();
  await cleanupTestTenants();
  T = await seedTenant("salesY");
  const db = admin();
  const r = await db.from("entities").insert({ tenant_id: T.tenantId, entity_id: EB, name: "บริษัทที่สองทดสอบ", is_vat: true });
  if (r.error) throw new Error(`สร้าง ${EB}: ${r.error.message}`);
  await seedEntity(EA);
  await seedEntity(EB);
  cA = await signIn(T, h(EA));
  cB = await signIn(T, h(EB));
  cNone = await signIn(T);
  cJunk = await signIn(T, h("EID98"));
  const lim = await seedUser(T, "general_staff", h(EB));
  const upd = await db.from("profiles").update({ allowed_entity_ids: [EA] }).eq("id", lim.userId);
  if (upd.error) throw new Error(`จำกัดกิจการ: ${upd.error.message}`);
  cLim = lim.client;
}, 240_000);

afterAll(async () => {
  for (const c of [cA, cB, cNone, cJunk, cLim]) await c?.auth.signOut().catch(() => {});
  await cleanupTestTenants();
}, 120_000);

// ─────────────────────────────────────────────────────────────────────────────
describe("① + ② ทุกตารางขาย: A ไม่เห็นของ B · A เห็นของตัวเองครบ", () => {
  it.each(ALL)("%s — select", async (t) => {
    const seededA = await countAdmin(t, EA);
    const seededB = await countAdmin(t, EB);
    expect(seededA, "positive control: ต้องมีข้อมูลของ A").toBeGreaterThan(0);
    expect(seededB, "positive control: ต้องมีข้อมูลของ B").toBeGreaterThan(0);
    expect(await countAs(cA, t, EB), "เลือก A แล้วเห็นของ B").toBe(0);
    expect(await countAs(cA, t, EA), "เลือก A ต้องเห็นของ A ครบ").toBe(seededA);
    expect(await countAs(cB, t, EA), "เลือก B แล้วเห็นของ A").toBe(0);
    expect(await countAs(cB, t, EB), "เลือก B ต้องเห็นของ B ครบ").toBe(seededB);
    // ไม่กรองเองเลย (โค้ดลืมกรอง) ก็ยังเห็นแค่กิจการเดียว = "ลืมกรอง = มองไม่เห็น"
    const { data } = await cA.from(t).select("entity_id");
    expect(new Set((data ?? []).map((x) => x.entity_id))).toEqual(new Set([EA]));
  });

  it.each(WRITABLE)("%s — update/delete ของ B จากฝั่ง A = 0 แถว · ของ B ยังอยู่", async (t) => {
    const before = await countAdmin(t, EB);
    const u = await cA.from(t).update({ entity_id: EB }).eq("entity_id", EB).select();
    expect(u.error, u.error?.message).toBeNull();
    expect(u.data ?? []).toHaveLength(0);
    const d = await cA.from(t).delete().eq("entity_id", EB).select();
    expect(d.data ?? []).toHaveLength(0);
    expect(await countAdmin(t, EB)).toBe(before);
  });

  it.each(WRITABLE)("%s — insert ลง B จากฝั่ง A ถูกบล็อก · จากฝั่ง B ผ่าน (positive control)", async (t) => {
    const bad = await cA.from(t).insert(PAYLOAD[t](EB, "x"));
    expect(bad.error, "เลือก A แต่ยัดของ B ได้").not.toBeNull();
    const ok = await cB.from(t).insert(PAYLOAD[t](EB, "y"));
    expect(ok.error, ok.error?.message).toBeNull();
  });

  it.each(["sales_payments", "sales_installments"])("%s — ไม่มี write policy: แม้เลือก B ก็ insert ตรงไม่ได้ (เขียนผ่าน RPC เท่านั้น)", async (t) => {
    const r = await cB.from(t).insert({ entity_id: EB, qu_no: QU(EB), seq: 9, label: "x", amount: 1 });
    expect(r.error).not.toBeNull();
  });

  it("🚫 ไม่มีค่าปริยายของ entity_id — ลืมส่ง = ล้มดัง (ไม่ตกกิจการหลักเงียบ ๆ)", async () => {
    const r = await cA.from("sale_menu").insert({ menu_name: "ลืมส่งกิจการ", price: 1 });
    expect(r.error).not.toBeNull();
  });

  it("ตารางลูกอยู่กิจการเดียวกับออเดอร์เสมอ (FK 3 คอลัมน์) — service role ยัดลูกของ A ใต้กิจการ B ไม่ได้", async () => {
    const r = await admin().from("sales_order_items").insert({ tenant_id: T.tenantId, entity_id: EB, qu_no: QU(EA), item_name: "ผิดกิจการ", qty: 1, price: 1 });
    expect(r.error?.message ?? "").toMatch(/foreign key|violates/i);
  });
});

describe("③ header ไม่ใช่ด่าน — ไม่มี/ขยะ/นอกสิทธิ์ ⇒ ได้กิจการหลัก/ในสิทธิ์", () => {
  it.each([["ไม่มี header", () => cNone], ["header ขยะ", () => cJunk], ["ผู้ใช้จำกัด A ส่ง header B", () => cLim]] as const)(
    "%s ⇒ เห็นแค่ของ A",
    async (_l, c) => {
      expect(await countAs(c(), "sales_orders", EB)).toBe(0);
      expect(await countAs(c(), "sales_orders", EA)).toBeGreaterThan(0);
    },
  );
  it("ผู้ใช้จำกัดสร้างออเดอร์ลง B ไม่ได้ · ลง A ได้ (positive control — มี sales.write จริง)", async () => {
    const bad = await cLim.from("sales_orders").insert(PAYLOAD.sales_orders(EB, "lim-b"));
    expect(bad.error).not.toBeNull();
    const ok = await cLim.from("sales_orders").insert(PAYLOAD.sales_orders(EA, "lim-a"));
    expect(ok.error, ok.error?.message).toBeNull();
  });
});

describe("④ RPC ขาย: กิจการของ B ขณะเลือก A = บล็อก · เลขออเดอร์ของ B + กิจการ A = หาไม่เจอ", () => {
  // [ชื่อ, args สร้างจาก (entity, qu_no)]
  const CALLS: [string, (e: string, q: string) => Record<string, unknown>][] = [
    ["fn_save_quotation", (e) => ({ p_entity: e, p: { customer_name: "x", grand_total: 1 }, p_items: [] })],
    ["fn_update_quotation", (e, q) => ({ p_entity: e, p_qu_no: q, p: { grand_total: 1 }, p_items: [] })],
    ["fn_quotation_close_revision", (e, q) => ({ p_entity: e, p_qu_no: q, p_fp_before: "x" })],
    ["fn_confirm_fulfillment", (e, q) => ({ p_entity: e, p_qu_no: q, p_user: "t" })],
    ["fn_apply_order_action", (e, q) => ({ p_entity: e, p_qu_no: q, p_update: { remarks: "x" }, p_revenue: null })],
    ["fn_sales_edit_payment", (e, q) => ({ p_entity: e, p_qu_no: q, p_seq: 1, p_method: "โอนเงิน", p_cheque: null, p_account: null })],
    ["fn_sales_set_plan", (e, q) => ({ p_entity: e, p_qu_no: q, p_rows: [] })],
    ["fn_sales_installment_invoice", (e, q) => ({ p_entity: e, p_qu_no: q, p_seq: 1, p_inv_no: "T-INV-X", p_inv_date: null, p_due_date: null })],
    ["fn_sales_void_installment_invoice", (e, q) => ({ p_entity: e, p_qu_no: q, p_seq: 1 })],
    ["fn_void_deposit_invoice", (e, q) => ({ p_entity: e, p_qu_no: q })],
    ["fn_cancel_order", (e, q) => ({ p_entity: e, p_qu_no: q, p_credit: null })],
    ["fn_sales_credit_note", (e, q) => ({ p_entity: e, p_qu_no: q, p_cn: { kind: "discount" } })],
    ["fn_manual_stock_move", (e) => ({ p_entity: e, p: { itemCode: "T-WH-1", actionType: "IN", qty: 1 }, p_user: "t" })],
    ["fn_next_sales_doc", (e) => ({ p_prefix: "QU", p_entity: e })],
    ["fn_doc_manual_check", (e) => ({ p_type: "sales_tax", p_entity: e, p_no: "T-NO-1" })],
  ];

  it.each(CALLS)("%s — ส่งกิจการ B ขณะเลือก A ⇒ บล็อก (ข้อความบอกให้รีเฟรช)", async (fn, args) => {
    const { error } = await cA.rpc(fn, args(EB, QU(EB)));
    expect(error?.message ?? "", fn).toContain(ENTITY_MISMATCH_HINT);
  });

  it("รู้เลขออเดอร์ของ B แต่ส่งกิจการ A (ผ่านด่าน) ⇒ หาออเดอร์ไม่เจอ · ของ B ไม่ขยับ", async () => {
    const before = await admin().from("sales_orders").select("status, remarks, outstanding_balance").eq("tenant_id", T.tenantId).eq("qu_no", QU(EB)).single();
    const cancel = await cA.rpc("fn_cancel_order", { p_entity: EA, p_qu_no: QU(EB), p_credit: null });
    expect(cancel.error?.message ?? JSON.stringify(cancel.data)).toMatch(/ไม่พบ/);
    const act = await cA.rpc("fn_apply_order_action", { p_entity: EA, p_qu_no: QU(EB), p_update: { remarks: "แก้ข้ามกิจการ" }, p_revenue: null });
    expect(act.error?.message ?? "").toMatch(/ไม่พบออเดอร์/);
    const plan = await cA.rpc("fn_sales_set_plan", { p_entity: EA, p_qu_no: QU(EB), p_rows: [] });
    expect(plan.error?.message ?? "").toMatch(/ไม่พบออเดอร์/);
    const after = await admin().from("sales_orders").select("status, remarks, outstanding_balance").eq("tenant_id", T.tenantId).eq("qu_no", QU(EB)).single();
    expect(after.data).toEqual(before.data);
  });

  it("fn_excise_months_open ปิดจาก authenticated แล้ว (ผู้เรียกจริงคือ definer ที่ผ่านด่าน)", async () => {
    const { error } = await cA.rpc("fn_excise_months_open", { p_tenant: T.tenantId, p_entity: EA, p_ref: "x" });
    expect(error?.message ?? "").toMatch(/permission denied/i);
  });
});

describe("⑤ ครบวงในกิจการ B: ใบเสนอราคา → รับเงิน → ส่งของ → ภส. ของ B · ของ A ว่าง", () => {
  let quNo = "";
  let orderNo = "";
  const stockOf = async (e: string) =>
    Number((await admin().from("stock_product").select("balance").eq("tenant_id", T.tenantId).eq("entity_id", e).eq("product_id", T.productId).single()).data?.balance ?? 0);

  it("ใบเสนอราคาของ B ได้เลขชุดของ B (ปริยายมีรหัสกิจการ — ไม่ชนเลขของ A)", async () => {
    const { data, error } = await cB.rpc("fn_save_quotation", {
      p_entity: EB,
      p: { customer_id: T.contactId, customer_name: "ลูกค้าทดสอบ", sub_total: 186.92, sub_discount: 186.92, vat_amount: 13.08, grand_total: 200, net_payable: 200 },
      p_items: [{ name: "เมนูทดสอบ", qty: 2, price: 100 }],
    });
    expect(error, error?.message).toBeNull();
    const r = data as { qu_no: string; order_no: string };
    quNo = r.qu_no;
    orderNo = r.order_no;
    expect(quNo).toMatch(/^QU-EID02-\d{6}-\d{3}$/);
    expect(orderNo).toMatch(/^ORD-EID02-\d{6}-\d{3}$/);
    const so = await admin().from("sales_orders").select("entity_id").eq("tenant_id", T.tenantId).eq("qu_no", quNo).single();
    expect(so.data?.entity_id).toBe(EB);
    const items = await admin().from("sales_order_items").select("entity_id").eq("tenant_id", T.tenantId).eq("qu_no", quNo);
    expect((items.data ?? []).map((i) => i.entity_id)).toEqual([EB]);
    // A ยังได้เลขชุดเดิม (ไม่มีรหัสกิจการ)
    const a = await cA.rpc("fn_next_sales_doc", { p_prefix: "QU", p_entity: EA });
    expect(a.error, a.error?.message).toBeNull();
    expect(String(a.data)).toMatch(/^QU\d{6}-\d{3}$/);
  });

  it("รับเงินเต็ม → บิลรายรับ + แถวรับเงิน ลงกิจการ B (ไม่ใช่ตาม payload)", async () => {
    const { data, error } = await cB.rpc("fn_apply_order_action", {
      p_entity: EB, p_qu_no: quNo,
      p_update: { status: "รอคลังจัดส่ง", nextStatus: "ปิดการขาย", taxNo1: "T-TAX-B1", paymentMethod: "โอนเงิน" },
      p_revenue: {
        idempotencyKey: orderNo, accountName: "", entityId: EA /* ★ ส่งกิจการผิดมาใน payload — DB ต้องใช้ของออเดอร์ */,
        category: "รายได้ค่าสินค้า", contactName: "ลูกค้าทดสอบ", contactId: T.contactId, description: `อ้างอิง QU: ${quNo} (โอนเงิน)`,
        baseAmount: 186.92, discount: 0, amountAfterDiscount: 186.92, vatAmount: 13.08, whtRate: 0, whtAmount: 0,
        netAmount: 200, taxInvoiceNo: "T-TAX-B1", taxInvoiceDate: `${MONTH}-10`, items: [],
        paymentLabel: "ชำระเต็ม", paymentMethod: "โอนเงิน",
      },
    });
    expect(error, error?.message).toBeNull();
    const txId = (data as { tx_id: string }).tx_id;
    const tx = await admin().from("transactions").select("entity_id").eq("tenant_id", T.tenantId).eq("tx_id", txId).single();
    expect(tx.data?.entity_id).toBe(EB);
    const pay = await admin().from("sales_payments").select("entity_id").eq("tenant_id", T.tenantId).eq("qu_no", quNo);
    expect((pay.data ?? []).map((p) => p.entity_id)).toEqual([EB]);
  });

  it("ส่งของ → ตัดสต็อกสุราของ B + แถวฟอร์ม ภส. ของ B · สต็อก/ภส. ของ A ไม่ขยับ", async () => {
    const aBefore = await stockOf(EA);
    const bBefore = await stockOf(EB);
    const { data, error } = await cB.rpc("fn_confirm_fulfillment", { p_entity: EB, p_qu_no: quNo, p_user: "tester", p_date: `${MONTH}-11` });
    expect(error, error?.message).toBeNull();
    expect((data as { ok: boolean; error?: string }).ok, (data as { error?: string }).error).toBe(true);
    expect(await stockOf(EB)).toBe(bBefore - 2);
    expect(await stockOf(EA)).toBe(aBefore);
    const lpB = await admin().from("log_product").select("trans_type, amount").eq("tenant_id", T.tenantId).eq("entity_id", EB).eq("ref_no", orderNo);
    expect(lpB.data).toEqual([{ trans_type: "จ่าย", amount: 2 }]);
    const lpA = await admin().from("log_product").select("id").eq("tenant_id", T.tenantId).eq("entity_id", EA).eq("ref_no", orderNo);
    expect(lpA.data).toEqual([]);
    // หน้าผลิตของ A มองไม่เห็นการขายของ B (ฟอร์ม ภส. ของ A ว่าง)
    expect(await countAs(cA, "log_product", EB)).toBe(0);
  });

  it("ยกเลิกออเดอร์ของ B (เลือก B) → คืนสต็อก/ภส. ใน B · ไม่แตะ A", async () => {
    const aBefore = await stockOf(EA);
    const { data, error } = await cB.rpc("fn_cancel_order", { p_entity: EB, p_qu_no: quNo, p_credit: null });
    // เดือน พ.ค. ≠ เดือนนี้ + มี VAT ⇒ ต้องออกใบลดหนี้ (D159) — ยืนยันว่าด่านเดิมยังทำงานในกิจการ B
    if (error) {
      expect(error.message).toMatch(/ใบลดหนี้/);
      const cn = await cB.rpc("fn_cancel_order", {
        p_entity: EB, p_qu_no: quNo,
        p_credit: { reason: "other", detail: "ทดสอบ", date: new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10), refund_account: "", reason_text: "ทดสอบ" },
      });
      expect(cn.error, cn.error?.message).toBeNull();
      const cnNo = String((cn.data as { cn_no: string }).cn_no);
      expect(cnNo).toMatch(/^CN-EID02-/); // ★ เลขใบลดหนี้ชุดของ B
      const row = await admin().from("sales_credit_notes").select("entity_id").eq("tenant_id", T.tenantId).eq("cn_no", cnNo).single();
      expect(row.data?.entity_id).toBe(EB);
    } else {
      expect((data as { ok: boolean }).ok).toBe(true);
    }
    expect(await stockOf(EA)).toBe(aBefore);
  });
});

describe("⑥ เลขขายต่อกิจการ: ตัวนำหน้าห้ามซ้ำข้ามกิจการ (Q4)", () => {
  const cfg = (prefix: string) => ({ prefix, date_fmt: "YYMM", era: "ce", reset: "month", digits: 4, sep: "-", num_first: false });

  it("บันทึกรูปแบบของ B ด้วยตัวนำหน้าเดียวกับ A (QU) ⇒ บล็อก · ตัวนำหน้าต่างกัน ⇒ ผ่าน", async () => {
    const bad = await cB.rpc("fn_doc_numbering_save", { p_type: "sales_qu", p_entity: EB, p_cfg: cfg("QU"), p_next: null });
    expect(bad.error?.message ?? "").toMatch(/ซ้ำกับเลขขายของกิจการ EID01/);
    const pv = await cB.rpc("fn_doc_numbering_preview", { p_type: "sales_inv", p_entity: EB, p_cfg: cfg("qu"), p_next: null });
    expect((pv.data as { ok: boolean; error?: string }).ok, "ไม่สนตัวพิมพ์เล็ก/ใหญ่").toBe(false);
    const ok = await cB.rpc("fn_doc_numbering_save", { p_type: "sales_qu", p_entity: EB, p_cfg: cfg("QB"), p_next: null });
    expect(ok.error, ok.error?.message).toBeNull();
    const n = await cB.rpc("fn_next_sales_doc", { p_prefix: "QU", p_entity: EB });
    expect(String(n.data)).toMatch(/^QB\d{4}-\d{4}$/);
  });

  it("ตอนออกเลข: ถ้ารูปแบบชนกันโดยทางอื่น (เขียนตรงลง DB) ⇒ ออกเลขไม่ได้ ไม่แจกเลขชน", async () => {
    // จำลองรีเซ็ต/ตั้งทางอื่นจนชน: A ใช้ QB ซ้ำกับ B
    const ins = await admin().from("doc_numbering").insert({
      tenant_id: T.tenantId, entity_id: EA, doc_type: "sales_ord", prefix: "QB", date_fmt: "YYMM", era: "ce", reset: "month", digits: 4, sep: "-", num_first: false,
    });
    expect(ins.error, ins.error?.message).toBeNull();
    const r = await cA.rpc("fn_next_sales_doc", { p_prefix: "ORD", p_entity: EA });
    expect(r.error?.message ?? "").toMatch(/ซ้ำกับเลขขายของกิจการ EID02/);
    await admin().from("doc_numbering").delete().eq("tenant_id", T.tenantId).eq("entity_id", EA).eq("doc_type", "sales_ord");
  });

  it("ค่าตั้งกิจการของขายเก่า (sales_doc_entity) ไม่มีผลแล้ว — เลขของ A ยังอยู่ใต้ A", async () => {
    await admin().from("app_settings").insert({ tenant_id: T.tenantId, kind: "sales_doc_entity", value: EB });
    const r = await cA.rpc("fn_next_sales_doc", { p_prefix: "INV", p_entity: EA });
    expect(r.error, r.error?.message).toBeNull();
    expect(String(r.data)).toMatch(/^INV\d{6}-\d{3}$/);
  });
});

describe("⑦ ค่าตั้งต่อกิจการ (app_settings.entity_id)", () => {
  beforeAll(async () => {
    const r = await admin().from("app_settings").insert([
      { tenant_id: T.tenantId, entity_id: EA, kind: "sales_revenue_account", value: "บัญชีของ A" },
      { tenant_id: T.tenantId, entity_id: EB, kind: "sales_revenue_account", value: "บัญชีของ B" },
    ]);
    if (r.error) throw new Error(r.error.message);
  });

  it("settings_for: ได้ค่าของกิจการที่เลือก (ไม่ปนกัน)", async () => {
    const a = await cA.rpc("setting_for", { p_kind: "sales_revenue_account" });
    const b = await cB.rpc("setting_for", { p_kind: "sales_revenue_account" });
    expect(a.data).toBe("บัญชีของ A");
    expect(b.data).toBe("บัญชีของ B");
    // ค่ากลาง (ไม่มีแถวของกิจการ) ยังอ่านได้
    const brand = await cB.rpc("setting_for", { p_kind: "brand_name" });
    expect(brand.data).toBeTruthy();
  });

  it("select ตรงเห็นแค่ค่ากลาง + ของกิจการที่เลือก (ลืมกรอง = มองไม่เห็น)", async () => {
    const { data } = await cA.from("app_settings").select("entity_id").eq("kind", "sales_revenue_account");
    expect((data ?? []).map((r) => r.entity_id)).toEqual([EA]);
  });

  it("CHECK: kind ต่อกิจการไม่มี entity_id = ล้ม · kind กลางมี entity_id = ล้ม", async () => {
    const a = await admin().from("app_settings").insert({ tenant_id: T.tenantId, kind: "sales_cash_account", value: "x" });
    expect(a.error?.message ?? "").toMatch(/app_settings_entity_scope_check/);
    const b = await admin().from("app_settings").insert({ tenant_id: T.tenantId, entity_id: EA, kind: "brand_color", value: "wine" });
    expect(b.error?.message ?? "").toMatch(/app_settings_entity_scope_check/);
  });

  it("เลือก A แล้วตั้งค่าของ B ไม่ได้ · ลบของ B ได้ 0 แถว", async () => {
    const ins = await cA.from("app_settings").insert({ entity_id: EB, kind: "sales_cash_account", value: "แอบตั้ง" });
    expect(ins.error).not.toBeNull();
    const del = await cA.from("app_settings").delete().eq("kind", "sales_revenue_account").eq("entity_id", EB).select();
    expect(del.data ?? []).toHaveLength(0);
    const left = await admin().from("app_settings").select("value").eq("tenant_id", T.tenantId).eq("entity_id", EB).eq("kind", "sales_revenue_account");
    expect(left.data).toEqual([{ value: "บัญชีของ B" }]);
  });
});
