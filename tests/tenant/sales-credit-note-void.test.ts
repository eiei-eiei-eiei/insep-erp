import { describe, it, expect, beforeAll, afterAll } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { assertTestEnv, cleanupTestTenants, seedTenant, seedUser, signIn, admin, type Tenant } from "./harness";
import { partialTotals, cnDateFiledText, CANCEL_AFTER_PARTIAL_TEXT, type PartialInput, type PartialCtx, type CnBill } from "../../lib/sales/creditNote";
import {
  cnNotLatestText, cnVoidedText, cnVoidFiledText, latestLiveCn, voidReasonError,
  CN_CANCEL_KIND_TEXT, CN_REPLACE_PARTIAL_TEXT,
} from "../../lib/sales/voidCreditNote";
import { VOID_PAY_BLOCK } from "../../lib/sales/voidPayment";
import { SALES_CN_FIX } from "../../lib/accounting/txLock";

/**
 * D232 · 0137 — ยกเลิกใบลดหนี้ขายที่ออกผิด · ออกใบใหม่แทน · Q4 ห้ามลงวันที่ในเดือนที่ยื่น ภพ.30 แล้ว
 *
 * 🔴 ตรรกะอยู่ใน plpgsql — ชั้นนี้ชั้นเดียวที่พิสูจน์ (D79) · ทุกด่านมีคู่ตรงข้าม (2 ทิศ · D85/D93):
 *   · ยกเลิกได้เฉพาะใบล่าสุด (created_at) · สิทธิ์ sales.config · เหตุผล ≥ 3 · เดือนที่ยื่นแล้ว = ห้าม
 *   · ยกเลิกแล้ว: แถวคงอยู่ (เลขไม่ใช้ซ้ำ) · บิลยกเลิก + ปล่อยคีย์ · ยอดที่ลดได้กลับมา (ผู้อ่านกรอง status)
 *   · ใบคืนเข้าสต็อก: คลังหักกลับ (ติดลบได้ · Q3 บอกกลับ) · ฟอร์ม ภส. หักกลับด้วย 'อื่นๆ' + ซ่อนคู่ (D91)
 *   · ใบยกเลิกทั้งออเดอร์: ยกเลิกเปล่าไม่ได้ · ออกใบใหม่แทน ยอดเท่าเดิม ออเดอร์ยังยกเลิก สต็อกไม่ขยับ
 *   · ด่านเดิมที่นับใบลดหนี้ (ยกเลิกทั้งออเดอร์หลังใบบางส่วน · ยกเลิกการรับเงิน) ข้ามใบที่ยกเลิกแล้ว
 * ★ ประโยคเทียบกับฝาแฝด TS ทุกตัวอักษร · ข้อมูลทดสอบ "ทดสอบ D232"
 */

let A: Tenant;
let asA: SupabaseClient;
type Row = Record<string, unknown>;
const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Bangkok" }).format(new Date());
const MONTH = today.slice(0, 7);
const QU = "CNV-1";
const WH = "T-WH-CNV";
const REASON = "ทดสอบ D232 ออกผิด";
let itemA = 0;
let itemB = 0;
let billTx = "";
const must = <X>(w: string, r: { data: X; error: { message: string } | null }): X => {
  if (r.error) throw new Error(`${w}: ${r.error.message}`);
  return r.data;
};

async function ctx(): Promise<PartialCtx> {
  const b = must("บิล", await admin().from("transactions").select("tx_id, transaction_date, tax_invoice_no, tax_invoice_date, amount_after_discount, vat_amount, net_amount, wht_amount")
    .eq("tenant_id", A.tenantId).eq("tx_id", billTx).single()) as Row;
  const bills: CnBill[] = [{
    txId: String(b.tx_id), date: String(b.transaction_date), taxInvoiceNo: String(b.tax_invoice_no), taxInvoiceDate: String(b.tax_invoice_date),
    preVat: Number(b.amount_after_discount), vat: Number(b.vat_amount), net: Number(b.net_amount), wht: Number(b.wht_amount),
  }];
  // ★ ฝาแฝด getPartialCreditPlan (D232: ใบที่ยกเลิกไม่นับ)
  const prior = must("ใบก่อน", await admin().from("sales_credit_notes").select("diff_value, vat_amount, total_amount, wht_amount, items")
    .eq("tenant_id", A.tenantId).eq("qu_no", QU).eq("status", "ปกติ")) as Row[];
  return {
    bills,
    prior: prior.map((r) => ({
      pre: Number(r.diff_value), vat: Number(r.vat_amount), total: Number(r.total_amount), wht: Number(r.wht_amount),
      items: ((r.items as { id: number; qty: number }[] | null) ?? []).map((x) => ({ id: Number(x.id), qty: Number(x.qty) })),
    })),
    items: [{ id: itemA, name: "T-สินค้าA", qty: 2, price: 535 }, { id: itemB, name: "T-สุราB", qty: 1, price: 1070 }],
    grandTotal: 2140,
    whtPercent: 0,
  };
}
async function payload(input: PartialInput, restock = false, o: Row = {}) {
  const t = partialTotals(input, await ctx());
  if (typeof t === "string") throw new Error(`partialTotals: ${t}`);
  return {
    kind: input.mode, reason: input.mode === "return" ? "return" : "price_error", detail: "", date: today,
    refund_account: "", reason_text: "ทดสอบ D232", restock,
    items: t.lines.map((l) => ({ id: l.id, qty: l.qty })),
    pre: t.diff, vat: t.vat, total: t.total, wht: t.wht, refund: t.refund, ...o,
  };
}
const issue = async (p: Row) => (must("ออกใบลดหนี้", await asA.rpc("fn_sales_credit_note", { p_entity: A.entityId, p_qu_no: QU, p_cn: p })) as { cn_no: string }).cn_no;
const voidCn = (cnNo: string, c: SupabaseClient = asA, reason = REASON) =>
  c.rpc("fn_sales_void_credit_note", { p_entity: A.entityId, p_cn_no: cnNo, p_reason: reason });
const replaceCn = (cnNo: string, credit: Row = {}, reason = REASON) =>
  asA.rpc("fn_sales_replace_cancel_cn", {
    p_entity: A.entityId, p_cn_no: cnNo, p_reason: reason,
    p_credit: { reason: "return", detail: "", date: today, refund_account: "บัญชีทดสอบ", reason_text: "ทดสอบ D232 ออกใหม่", ...credit },
  });
const cnRow = async (cnNo: string) => must("ใบลดหนี้", await admin().from("sales_credit_notes").select("*").eq("tenant_id", A.tenantId).eq("cn_no", cnNo).single()) as Row;
const txRow = async (id: string) => must("บิล", await admin().from("transactions").select("*").eq("tenant_id", A.tenantId).eq("tx_id", id).single()) as Row;
const whQty = async () => Number((must("คลัง", await admin().from("warehouse_stock").select("qty").eq("tenant_id", A.tenantId).eq("item_code", WH).single()) as Row).qty);
const lpRows = async (ref: string) => must("log_product", await admin().from("log_product").select("trans_type, amount, excise_hidden, doc_date")
  .eq("tenant_id", A.tenantId).eq("ref_no", ref).order("id")) as Row[];
async function file(period = MONTH) {
  must("ติ๊กยื่น ภพ.30", await admin().from("tax_filings").insert({ tenant_id: A.tenantId, entity_id: A.entityId, kind: "vat", period }));
}
async function reopen(period = MONTH) {
  must("ถอนยื่น", await admin().from("tax_filings").update({ reopened_at: new Date().toISOString() })
    .eq("tenant_id", A.tenantId).eq("entity_id", A.entityId).eq("kind", "vat").eq("period", period).is("reopened_at", null));
}
/** วันที่ 15 ของเดือนก่อน (เวลาไทย) */
const PREV_DAY = (() => {
  const [y, m] = MONTH.split("-").map(Number);
  return new Date(Date.UTC(y, m - 2, 15)).toISOString().slice(0, 10);
})();
/** ใบล่าสุดตามที่จอตัดสิน (latestLiveCn) — ต้องตรงกับ SQL */
async function screenLatest() {
  const r = must("ใบทั้งหมด", await admin().from("sales_credit_notes").select("cn_no, kind, cn_date, created_at, status")
    .eq("tenant_id", A.tenantId).eq("qu_no", QU)) as Row[];
  return latestLiveCn(r.map((x) => ({ cnNo: String(x.cn_no), kind: x.kind as "return", cnDate: String(x.cn_date), createdAt: String(x.created_at), voided: x.status === "ยกเลิก" })));
}

beforeAll(async () => {
  assertTestEnv();
  await cleanupTestTenants();
  A = await seedTenant("cnv");
  asA = await signIn(A);
  const db = admin();
  const base = { tenant_id: A.tenantId, entity_id: A.entityId };
  const ok = (what: string, e: { message: string } | null) => { if (e) throw new Error(`${what}: ${e.message}`); };
  // บัญชีที่ใช้คืนเงินในเคส "ออกใบใหม่แทน" (RPC ตรวจว่ามีบัญชีชื่อนี้ใน tenant)
  ok("บัญชีคืนเงิน", (await db.from("bank_accounts").insert({ tenant_id: A.tenantId, account_id: "T-B-CNV", account_name: "บัญชีทดสอบ", entity_ids: [], opening_balance: 0 })).error);
  ok("product A", (await db.from("products").insert({ ...base, product_id: WH, name: "T-สินค้าA" })).error);
  ok("warehouse", (await db.from("warehouse_stock").insert({ ...base, item_code: WH, item_name: "T-สินค้าA", unit: "ชิ้น", qty: 5 })).error);
  ok("menu A", (await db.from("sale_menu").insert({ ...base, menu_name: "T-สินค้าA", price: 535, category: "อื่นๆ", product_id: WH })).error);
  ok("menu B", (await db.from("sale_menu").insert({ ...base, menu_name: "T-สุราB", price: 1070, category: "สุรา", product_id: A.productId })).error);
  ok("order", (await db.from("sales_orders").insert({
    ...base, qu_no: QU, order_no: `ORD-${QU}`, customer_id: A.contactId, customer_name: "ทดสอบ D232 ลูกค้า",
    status: "รอคอนเฟิร์ม", grand_total: 2140, outstanding_balance: 2140,
  })).error);
  const its = await db.from("sales_order_items").insert([
    { ...base, qu_no: QU, item_name: "T-สินค้าA", qty: 2, price: 535 },
    { ...base, qu_no: QU, item_name: "T-สุราB", qty: 1, price: 1070 },
  ]).select("id, item_name");
  ok("items", its.error);
  itemA = Number(its.data!.find((r) => r.item_name === "T-สินค้าA")!.id);
  itemB = Number(its.data!.find((r) => r.item_name === "T-สุราB")!.id);
  const { data, error } = await asA.rpc("fn_apply_order_action", {
    p_entity: A.entityId, p_qu_no: QU, p_update: { status: "ปิดการขาย", paymentMethod: "โอนเงิน" },
    p_revenue: {
      idempotencyKey: `ORD-${QU}`, accountName: "", entityId: A.entityId, category: "รายได้ค่าสินค้า",
      contactName: "ทดสอบ D232 ลูกค้า", contactId: "", taxId: "", branch: "สำนักงานใหญ่", address: "",
      description: `อ้างอิง QU: ${QU}`, baseAmount: 2000, discount: 0, amountAfterDiscount: 2000, vatAmount: 140,
      whtRate: 0, whtAmount: 0, netAmount: 2140, taxInvoiceNo: `TAX-${QU}`, taxInvoiceDate: today, items: [],
      paymentLabel: "ชำระเต็ม", paymentMethod: "โอนเงิน", chequeDetail: "",
    },
  });
  if (error) throw new Error(`รับเงิน: ${error.message}`);
  billTx = (data as { tx_id: string }).tx_id;
}, 120_000);

afterAll(async () => {
  await asA?.auth.signOut().catch(() => {});
  await cleanupTestTenants();
});

describe("D232 ใบบางส่วน — ยกเลิกใบล่าสุด", () => {
  let cn1 = ""; // คืน A 1 + B 1 เข้าสต็อก
  let cn2 = ""; // ลดราคา 107
  it("ตั้งต้น: ใบ 1 คืนสินค้าเข้าสต็อก (คลัง 5 → 6 · ภส. รับคืน B) · ใบ 2 ลดราคา", async () => {
    cn1 = await issue(await payload({ mode: "return", qtys: { [itemA]: 1, [itemB]: 1 } }, true));
    expect(await whQty()).toBe(6);
    expect((await lpRows(cn1)).map((r) => r.trans_type)).toEqual(["รับ"]);
    cn2 = await issue(await payload({ mode: "discount", gross: 107 }));
    expect(await screenLatest()).toBe(cn2);
  });

  it("positive control ด่านเดิม: มีใบปกติ = ยกเลิกการรับเงินไม่ได้ · ยกเลิกทั้งออเดอร์ไม่ได้", async () => {
    const vp = await asA.rpc("fn_sales_void_payment", { p_entity: A.entityId, p_qu_no: QU, p_seq: 1, p_reason: REASON });
    expect(vp.error?.message).toBe(VOID_PAY_BLOCK.credit_note);
    const co = await asA.rpc("fn_cancel_order", { p_entity: A.entityId, p_qu_no: QU, p_credit: { reason: "x" } });
    expect(co.error?.message).toBe(CANCEL_AFTER_PARTIAL_TEXT);
  });

  it("❌ ไม่ใช่ใบล่าสุด · ฝ่ายขาย · เหตุผลสั้น — ประโยคตรงกับจอ · ✅ คู่ตรงข้ามคือใบล่าสุด+หัวหน้า", async () => {
    expect((await voidCn(cn1)).error?.message).toBe(cnNotLatestText(cn2));
    const sales = (await seedUser(A, "sales")).client;
    expect((await voidCn(cn2, sales)).error?.message).toContain("ไม่มีสิทธิ์");
    await sales.auth.signOut().catch(() => {});
    expect((await voidCn(cn2, asA, "ab")).error?.message).toBe(voidReasonError("ab"));
    expect((await cnRow(cn2)).status).toBe("ปกติ");
  });

  it("❌ ออกใบใหม่แทนใบบางส่วน (ต้องยกเลิกแล้วออกใหม่ด้วยปุ่มเดิม)", async () => {
    expect((await replaceCn(cn2)).error?.message).toBe(CN_REPLACE_PARTIAL_TEXT);
  });

  it("❌ Q4/ยื่นแล้ว: ยกเลิกใบในเดือนที่ยื่น ภพ.30 · ออกใบใหม่ลงวันที่เดือนนั้น — ✅ ถอนยื่นแล้วผ่าน", async () => {
    await file();
    expect((await voidCn(cn2)).error?.message).toBe(cnVoidFiledText(today));
    const { error } = await asA.rpc("fn_sales_credit_note", { p_entity: A.entityId, p_qu_no: QU, p_cn: await payload({ mode: "discount", gross: 107 }) });
    expect(error?.message).toBe(cnDateFiledText(today));
    await reopen();
    expect((await cnRow(cn2)).status).toBe("ปกติ");
  });

  it("✅ ยกเลิกใบ 2: แถวคงอยู่ · บิลยกเลิก + ปล่อยคีย์ · ใบ 1 กลายเป็นใบล่าสุด", async () => {
    const before = await cnRow(cn2);
    const { data, error } = await voidCn(cn2);
    expect(error, error?.message).toBeNull();
    expect(data).toMatchObject({ ok: true, cn_no: cn2, negative_stock: [] });
    const r = await cnRow(cn2);
    expect(r).toMatchObject({ status: "ยกเลิก", void_reason: REASON });
    expect(r.voided_at).toBeTruthy();
    const t = await txRow(String(before.tx_id));
    expect(t.status).toBe("ยกเลิก");
    expect(String(t.idempotency_key)).toBe(`CN:${cn2}#void-${before.tx_id}`);
    expect((await voidCn(cn2)).error?.message).toBe(cnVoidedText(cn2));
    expect(await screenLatest()).toBe(cn1);
  });

  it("✅ ยอดที่ลดได้กลับมา: ลดราคา 107 ซ้ำได้ (ใบที่ยกเลิกไม่นับ) แล้วยกเลิกทิ้ง", async () => {
    const cn2b = await issue(await payload({ mode: "discount", gross: 107 }));
    expect(cn2b).not.toBe(cn2); // เลขไม่ใช้ซ้ำ
    expect((await voidCn(cn2b)).error, "ยกเลิกใบที่ออกซ้ำ").toBeNull();
  });

  it("✅ ยกเลิกใบคืนสินค้า: คลังหักกลับจนติดลบได้ (Q3 บอกกลับ) · ภส. หักกลับด้วย 'อื่นๆ' + ซ่อนคู่ (เดือนยังไม่ปิด)", async () => {
    must("คลังขายออกไปแล้ว", await admin().from("warehouse_stock").update({ qty: 0 }).eq("tenant_id", A.tenantId).eq("item_code", WH));
    const { data, error } = await voidCn(cn1);
    expect(error, error?.message).toBeNull();
    expect((data as { negative_stock: { qty_after: number }[] }).negative_stock).toEqual([{ item: "T-สินค้าA", qty_after: -1 }]);
    expect(await whQty()).toBe(-1);
    const out = must("move", await admin().from("stock_moves").select("action, qty").eq("tenant_id", A.tenantId).eq("ref_no", cn1).order("id")) as Row[];
    expect(out.map((m) => [m.action, Number(m.qty)])).toEqual([["IN", 1], ["OUT", 1]]);
    const lp = await lpRows(cn1);
    expect(lp.map((r) => [r.trans_type, Number(r.amount)])).toEqual([["รับ", 1], ["อื่นๆ", 1]]);
    expect(lp.every((r) => r.excise_hidden === true)).toBe(true);
    expect((data as { excise_hidden: boolean }).excise_hidden).toBe(true);
  });

  it("✅ ด่านเดิมข้ามใบที่ยกเลิก: ยกเลิกการรับเงินไม่ติด 'มีใบลดหนี้' · ยกเลิกทั้งออเดอร์ไม่ติด 'มีใบบางส่วน'", async () => {
    // ติ๊กยื่นเดือนนี้ไว้ = ด่านหลัง (filed) ของ fn_sales_void_payment บล็อกแทน → ไม่ยกเลิกการรับเงินจริง แต่พิสูจน์ว่าผ่านด่าน 3 แล้ว
    await file();
    const vp = await asA.rpc("fn_sales_void_payment", { p_entity: A.entityId, p_qu_no: QU, p_seq: 1, p_reason: REASON });
    await reopen();
    expect(vp.error?.message).toBeTruthy();
    expect(vp.error?.message).not.toBe(VOID_PAY_BLOCK.credit_note);
    expect(vp.error?.message).toContain("ยื่น ภพ.30 แล้ว");
    const co = await asA.rpc("fn_cancel_order", { p_entity: A.entityId, p_qu_no: QU, p_credit: { reason: "x" } });
    expect(co.error?.message ?? "").not.toBe(CANCEL_AFTER_PARTIAL_TEXT);
    expect(co.error?.message).toContain("เหตุ"); // ผ่านด่านใบบางส่วนแล้วไปชนด่านถัดไป (positive control)
  });
});

describe("D232 ใบยกเลิกทั้งออเดอร์ — ออกใบใหม่แทน", () => {
  let cn3 = "";
  it("❌ Q4: ยกเลิกออเดอร์ + ใบลดหนี้ลงวันที่ในเดือนที่ยื่นแล้ว · ✅ ถอนยื่นแล้วออกได้", async () => {
    const credit = { reason: "return", detail: "", date: today, refund_account: "", reason_text: "ทดสอบ D232 ยกเลิก" };
    await file();
    expect((await asA.rpc("fn_cancel_order", { p_entity: A.entityId, p_qu_no: QU, p_credit: credit })).error?.message).toBe(cnDateFiledText(today));
    await reopen();
    const { data, error } = await asA.rpc("fn_cancel_order", { p_entity: A.entityId, p_qu_no: QU, p_credit: credit });
    expect(error, error?.message).toBeNull();
    cn3 = (data as { cn_no: string }).cn_no;
  });

  it("❌ ยกเลิกเปล่า ๆ ไม่ได้ (ออเดอร์ยกเลิกแล้ว)", async () => {
    expect((await voidCn(cn3)).error?.message).toBe(CN_CANCEL_KIND_TEXT);
  });

  it("❌ ใบเดิมอยู่เดือนที่ยื่นแล้ว → ด่านใบเดิมก่อน (0138) · ❌ ใบใหม่ลงวันที่เดือนที่ยื่นแล้ว (Q4) · เหตุผลสั้น — ใบเดิมไม่ถูกแตะ", async () => {
    // ① ใบเดิม (ลงวันนี้) อยู่เดือนที่ยื่นแล้ว: ตัวกลางปฏิเสธก่อนด่านใบใหม่ (ลำดับตามแผน D232 · 0138)
    await file();
    try {
      expect((await replaceCn(cn3)).error?.message).toBe(cnVoidFiledText(today));
    } finally {
      await reopen();
    }
    // ② ใบเดิมอยู่เดือนที่ยังไม่ยื่น แต่ใบใหม่ลงวันที่เดือนก่อนที่ยื่นแล้ว → Q4 ของใบใหม่
    //    (ใบกำกับอ้างอิงลงวันที่เดือนนี้ → เลื่อนวันที่ใน refs ของใบเดิมไปเดือนก่อนชั่วคราว ให้ใบใหม่ลงเดือนก่อนได้ · คืนค่าใน finally)
    const refs = (await cnRow(cn3)).refs as { date: string }[];
    must("เลื่อน refs", await admin().from("sales_credit_notes").update({ refs: refs.map((r) => ({ ...r, date: PREV_DAY })) })
      .eq("tenant_id", A.tenantId).eq("cn_no", cn3));
    await file(PREV_DAY.slice(0, 7));
    try {
      expect((await replaceCn(cn3, { date: PREV_DAY })).error?.message).toBe(cnDateFiledText(PREV_DAY));
    } finally {
      await reopen(PREV_DAY.slice(0, 7));
      must("คืน refs", await admin().from("sales_credit_notes").update({ refs }).eq("tenant_id", A.tenantId).eq("cn_no", cn3));
    }
    expect((await replaceCn(cn3, {}, "ab")).error?.message).toBe(voidReasonError("ab"));
    expect((await cnRow(cn3)).status).toBe("ปกติ");
  });

  it("✅ ออกใบใหม่แทน: ยอด/ใบอ้างอิงเท่าเดิม · บิลใหม่ลงเงินคืน · ใบเดิมยกเลิก · ออเดอร์ยังยกเลิก · สต็อกไม่ขยับ", async () => {
    const old = await cnRow(cn3);
    const wh = await whQty();
    const { data, error } = await replaceCn(cn3);
    expect(error, error?.message).toBeNull();
    const cn4 = (data as { cn_no: string }).cn_no;
    const neu = await cnRow(cn4);
    for (const k of ["refs", "original_value", "correct_value", "diff_value", "vat_amount", "total_amount", "refund_amount", "wht_amount", "kind", "items", "restocked"]) {
      expect(neu[k], k).toEqual(old[k]);
    }
    expect(neu).toMatchObject({ status: "ปกติ", replaces_cn_no: cn3, refund_account: "บัญชีทดสอบ", reason_text: "ทดสอบ D232 ออกใหม่" });
    expect((await cnRow(cn3)).status).toBe("ยกเลิก");
    const oldTx = await txRow(String(old.tx_id));
    const newTx = await txRow(String(neu.tx_id));
    expect(oldTx.status).toBe("ยกเลิก");
    expect(newTx).toMatchObject({ status: "ปกติ", type: "ลดหนี้ขาย", source: "sales", account_name: "บัญชีทดสอบ", ap_ar_status: null, tax_invoice_no: cn4 });
    for (const k of ["amount_after_discount", "vat_amount", "net_amount", "wht_amount"]) expect(Number(newTx[k]), k).toBe(Number(oldTx[k]));
    expect(newTx.idempotency_key).toBe(`CN:ORD-${QU}`); // คีย์เดิมถูกปล่อยแล้ว (D195)
    const o = must("ออเดอร์", await admin().from("sales_orders").select("status").eq("tenant_id", A.tenantId).eq("qu_no", QU).single()) as Row;
    expect(o.status).toBe("ยกเลิก");
    expect(await whQty()).toBe(wh);
  });

  it("แถวบิลใบลดหนี้ขายยังล็อกจากฝั่งบัญชี · ประโยคล็อกชี้ปุ่มใหม่ (ฝาแฝด SALES_CN_FIX)", async () => {
    const { data, error } = await admin().rpc("fn_system_tx_lock_text", { p_source: "sales", p_type: "ลดหนี้ขาย" });
    expect(error, error?.message).toBeNull();
    expect(String(data)).toContain(SALES_CN_FIX);
  });
});
