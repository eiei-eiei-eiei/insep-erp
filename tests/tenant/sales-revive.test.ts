import { describe, it, expect, beforeAll, afterAll } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { assertTestEnv, cleanupTestTenants, seedTenant, seedUser, signIn, admin, type Tenant } from "./harness";
import {
  reviveBlock, reviveBlockText, reviveNegativeStock,
  REVIVE_NO_CAP, REVIVE_NOT_CANCELLED, REVIVE_CHANGED, REVIVE_TRAIL, REVIVE_REFUNDED, REVIVE_REASON,
  type ReviveFacts,
} from "../../lib/sales/reviveOrder";

/**
 * D234 · 0139 — ฟื้นออเดอร์ที่ยกเลิกผิด
 *
 * 🔴 ตรรกะอยู่ใน plpgsql — ชั้นนี้ชั้นเดียวที่พิสูจน์ (D79) · ทุกด่านมีคู่ตรงข้าม (2 ทิศ · D85/D93):
 *   · ทาง A (ยกเลิกแบบเดิม): บิลกลับเป็นปกติ · คลังตัดกลับ · แถวคืนสุราถูกลบ · คู่บนฟอร์ม ภส. โผล่กลับ · ออเดอร์กลับสถานะ/ยอดค้างเดิม
 *   · ทาง B (ใบลดหนี้): ใบของการยกเลิก (หรือใบที่ออกใหม่แทน D232) ถูกยกเลิก + ปล่อยคีย์ · บิลเดิมไม่ขยับ
 *   · ยังไม่มีบิล: แค่สถานะ/ยอดค้าง
 *   · ด่าน: สิทธิ์ · กิจการ · แก้หลังยกเลิก · ประวัติถูกแตะ · ใบยื่นแล้ว · คืนเงินแล้ว (Q6) · บิลเดือนยื่นแล้ว (Q7) · ปิดเดือนสรรพสามิต (Q3) · เหตุผล
 *   · คลังติดลบได้ (Q5) และบอกกลับ · ยกเลิก → ฟื้น → ยกเลิก → ฟื้น ได้ครบ · ยอด ภส. (stock_product) กลับเท่าเดิม
 *   · เติมย้อนหลัง (Q2): สร้างแถวได้ตรงกับที่ fn_cancel_order จดเองทุกช่อง · ไม่ผ่าน = ไม่เติม
 * ★ ประโยคเทียบกับฝาแฝด TS ทุกตัวอักษร · ข้อมูลทดสอบ "ทดสอบ D234"
 */

let A: Tenant;
let asA: SupabaseClient;
type Row = Record<string, unknown>;
const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Bangkok" }).format(new Date());
const MONTH = today.slice(0, 7);
const WH = "T-WH-REV";
const ACC = "บัญชีทดสอบ D234";
const REASON = "ทดสอบ D234 กดผิด";
const must = <X>(w: string, r: { data: X; error: { message: string } | null }): X => {
  if (r.error) throw new Error(`${w}: ${r.error.message}`);
  return r.data;
};
const base = () => ({ tenant_id: A.tenantId, entity_id: A.entityId });

/**
 * ออเดอร์ทดสอบ: bill = ปิดการขายพร้อมบิล VAT (เดือนนี้) · ship = ตัดคลัง 2 + ตัดสุรา 1 (สถานะเดียวกับ fn_confirm_fulfillment)
 * ไม่มีบิล = รอคอนเฟิร์ม ยอดค้างเต็ม
 */
async function makeOrder(n: string, o: { bill?: boolean; ship?: boolean } = {}) {
  const db = admin();
  const qu = `QU-REV-${n}`;
  const ord = `ORD-REV-${n}`;
  must("order", await db.from("sales_orders").insert({
    ...base(), qu_no: qu, order_no: ord, customer_id: A.contactId, customer_name: "ทดสอบ D234 ลูกค้า",
    status: "รอคอนเฟิร์ม", grand_total: 1070, outstanding_balance: 1070,
  }));
  must("item", await db.from("sales_order_items").insert({ ...base(), qu_no: qu, item_name: "T-สินค้า D234", qty: 1, price: 1070 }));
  let tx = "";
  if (o.bill) {
    const r = await asA.rpc("fn_apply_order_action", {
      p_entity: A.entityId, p_qu_no: qu, p_update: { status: "ปิดการขาย", paymentMethod: "โอนเงิน" },
      p_revenue: {
        idempotencyKey: ord, accountName: "", entityId: A.entityId, category: "รายได้ค่าสินค้า",
        contactName: "ทดสอบ D234 ลูกค้า", contactId: "", taxId: "", branch: "สำนักงานใหญ่", address: "",
        description: `อ้างอิง QU: ${qu}`, baseAmount: 1000, discount: 0, amountAfterDiscount: 1000, vatAmount: 70,
        whtRate: 0, whtAmount: 0, netAmount: 1070, taxInvoiceNo: `TAX-${n}`, taxInvoiceDate: today, items: [],
        paymentLabel: "ชำระเต็ม", paymentMethod: "โอนเงิน", chequeDetail: "",
      },
    });
    tx = (must("รับเงิน", r) as { tx_id: string }).tx_id;
  }
  if (o.ship) {
    const w = must("คลัง", await db.from("warehouse_stock").select("qty").eq("tenant_id", A.tenantId).eq("item_code", WH).single()) as Row;
    const before = Number(w.qty);
    must("ตัดคลัง", await db.from("warehouse_stock").update({ qty: before - 2 }).eq("tenant_id", A.tenantId).eq("item_code", WH));
    must("OUT", await db.from("stock_moves").insert({
      ...base(), item_code: WH, item_name: "T-สินค้า D234", qty_before: before, action: "OUT", qty: 2,
      ref_no: ord, qty_after: before - 2, user_name: "ทดสอบ D234", remarks: "ทดสอบ D234 ส่งของ",
    }));
    must("จ่ายสุรา", await db.from("log_product").insert({
      ...base(), doc_date: today, trans_type: "จ่าย", product_id: A.productId, amount: 1,
      note: `ลูกค้า: ทดสอบ D234 (${ord})`, ref_no: ord,
    }));
    must("SELL_PRODUCT", await db.from("integration_log").insert({
      tenant_id: A.tenantId, action: "SELL_PRODUCT", idempotency_key: ord, status: "ok",
      payload: [{ product_id: A.productId, amount: 1 }],
    }));
  }
  return { qu, ord, tx };
}

const cancel = async (qu: string, credit?: Row) => {
  const r = await asA.rpc("fn_cancel_order", { p_entity: A.entityId, p_qu_no: qu, p_credit: credit ?? null });
  return must(`ยกเลิก ${qu}`, r) as { ok: boolean; cn_no: string | null };
};
const CREDIT = (o: Row = {}) => ({ reason: "return", detail: "", date: today, refund_account: "", reason_text: "ทดสอบ D234", ...o });
const plan = async (qu: string, c: SupabaseClient = asA) =>
  must("แผนฟื้น", await c.rpc("fn_sales_revive_plan", { p_entity: A.entityId, p_qu_no: qu })) as ReviveFacts;
const revive = (qu: string, c: SupabaseClient = asA, reason = REASON, entity = A.entityId) =>
  c.rpc("fn_sales_revive_order", { p_entity: entity, p_qu_no: qu, p_reason: reason });
const order = async (qu: string) => must("ออเดอร์", await admin().from("sales_orders").select("*").eq("tenant_id", A.tenantId).eq("qu_no", qu).single()) as Row;
const tx = async (id: string) => must("บิล", await admin().from("transactions").select("*").eq("tenant_id", A.tenantId).eq("tx_id", id).single()) as Row;
const whQty = async () => Number((must("คลัง", await admin().from("warehouse_stock").select("qty").eq("tenant_id", A.tenantId).eq("item_code", WH).single()) as Row).qty);
const lpRows = async (ref: string) => must("log_product", await admin().from("log_product").select("id, trans_type, amount, excise_hidden")
  .eq("tenant_id", A.tenantId).eq("ref_no", ref).order("id")) as Row[];
const sell = async (ref: string) => must("SELL", await admin().from("integration_log").select("status, message")
  .eq("tenant_id", A.tenantId).eq("action", "SELL_PRODUCT").eq("idempotency_key", ref).single()) as Row;
const cancels = async (qu: string) => must("ประวัติยกเลิก", await admin().from("sales_order_cancels").select("*")
  .eq("tenant_id", A.tenantId).eq("qu_no", qu).order("id")) as Row[];
const prodBalance = async () => Number((must("stock_product", await admin().from("stock_product").select("balance")
  .eq("tenant_id", A.tenantId).eq("product_id", A.productId).maybeSingle()) as Row | null)?.balance ?? 0);
const fileVat = async () => must("ยื่น ภพ.30", await admin().from("tax_filings").insert({ ...base(), kind: "vat", period: MONTH }));
const reopenVat = async () => must("ถอนยื่น", await admin().from("tax_filings").update({ reopened_at: new Date().toISOString() })
  .eq("tenant_id", A.tenantId).eq("kind", "vat").eq("period", MONTH).is("reopened_at", null));
const backfill = async (apply: boolean) =>
  must("เติมย้อนหลัง", await admin().rpc("fn_sales_cancel_backfill", { p_tenant: A.tenantId, p_apply: apply })) as
    { qu_no: string; ok: boolean; reason: string }[];

beforeAll(async () => {
  assertTestEnv();
  await cleanupTestTenants();
  A = await seedTenant("rev");
  asA = await signIn(A);
  const db = admin();
  must("บัญชีคืนเงิน", await db.from("bank_accounts").insert({ tenant_id: A.tenantId, account_id: "T-B-REV", account_name: ACC, entity_ids: [], opening_balance: 0 }));
  must("product", await db.from("products").insert({ ...base(), product_id: WH, name: "T-สินค้า D234" }));
  must("warehouse", await db.from("warehouse_stock").insert({ ...base(), item_code: WH, item_name: "T-สินค้า D234", unit: "ชิ้น", qty: 10 }));
}, 120_000);

afterAll(async () => {
  await asA?.auth.signOut().catch(() => {});
  await cleanupTestTenants();
});

describe("ทาง A — ยกเลิกแบบเดิม (บิล + คลัง + สุรา)", () => {
  let O: Awaited<ReturnType<typeof makeOrder>>;
  let wh0 = 0;
  let bal0 = 0;
  let out0 = 0;
  it("ยกเลิกจดทุกอย่างลง sales_order_cancels", async () => {
    O = await makeOrder("A1", { bill: true, ship: true });
    wh0 = await whQty();
    bal0 = await prodBalance();
    out0 = Number((await order(O.qu)).outstanding_balance);
    await cancel(O.qu);
    const c = await cancels(O.qu);
    expect(c).toHaveLength(1);
    expect(c[0].source).toBe("cancel");
    expect(c[0].cn_no).toBeNull();
    expect(c[0].voided_tx_ids).toEqual([O.tx]);
    expect((c[0].stock_in_move_ids as number[]).length).toBe(1);
    expect((c[0].log_product_ids as number[]).length).toBe(1);
    expect(c[0].excise_hidden).toBe(true);
    expect((c[0].order_before as Row).status).toBe("ปิดการขาย");
    expect(Number((c[0].order_before as Row).outstanding_balance)).toBe(out0);
    expect((c[0].order_after as Row).status).toBe("ยกเลิก");
    expect(await whQty()).toBe(wh0 + 2);
    expect((await tx(O.tx)).status).toBe("ยกเลิก");
  });

  it("แผน = จอกดได้ · ผลที่จะเกิดครบ", async () => {
    const f = await plan(O.qu);
    expect(reviveBlock(true, f)).toBeNull();
    expect(f.before_status).toBe("ปิดการขาย");
    expect(f.bills.map((b) => b.tx_id)).toEqual([O.tx]);
    expect(f.stock).toEqual([{ item_code: WH, item_name: "T-สินค้า D234", qty: 2, qty_now: wh0 + 2 }]);
    expect(f.liquor).toEqual([{ product_id: A.productId, amount: 1 }]);
  });

  it("❌ ฝ่ายขาย · ผิดกิจการ · เหตุผลสั้น — ✅ คู่ตรงข้ามคือหัวหน้า+กิจการถูก+เหตุผลครบ", async () => {
    const sales = (await seedUser(A, "sales")).client;
    expect((await revive(O.qu, sales)).error?.message).toBe(REVIVE_NO_CAP);
    expect((await sales.rpc("fn_sales_revive_plan", { p_entity: A.entityId, p_qu_no: O.qu })).error?.message).toBe(REVIVE_NO_CAP);
    await sales.auth.signOut().catch(() => {});
    expect((await revive(O.qu, asA, REASON, "EID99")).error).not.toBeNull();
    expect((await revive(O.qu, asA, "ab")).error?.message).toBe(REVIVE_REASON);
    // 🚨 ตัวกลาง/เติมย้อนหลังเรียกตรงไม่ได้
    expect((await asA.rpc("fn_sales_revive_facts", { p_tenant: A.tenantId, p_entity: A.entityId, p_qu_no: O.qu })).error).not.toBeNull();
    expect((await asA.rpc("fn_sales_cancel_backfill", { p_tenant: A.tenantId, p_apply: false })).error).not.toBeNull();
    expect((await order(O.qu)).status).toBe("ยกเลิก");
  });

  it("✅ ฟื้น: บิลปกติ · คลังตัดกลับ · แถวคืนสุราหาย · ภส. โผล่ครบ · SELL กลับ ok · ยอด ภส. เท่าก่อนยกเลิก", async () => {
    const r = await revive(O.qu);
    expect(r.error, r.error?.message).toBeNull();
    expect(r.data).toMatchObject({ ok: true, status: "ปิดการขาย", bills: 1, negative_stock: [] });
    const o = await order(O.qu);
    expect(o.status).toBe("ปิดการขาย");
    expect(Number(o.outstanding_balance), "ยอดค้างกลับเท่าก่อนยกเลิก (ยกเลิกตั้งเป็น 0)").toBe(out0);
    expect((await tx(O.tx)).status).toBe("ปกติ");
    expect(await whQty()).toBe(wh0);
    expect((await lpRows(O.ord)).map((x) => [x.trans_type, x.excise_hidden])).toEqual([["จ่าย", false]]);
    expect(await sell(O.ord)).toEqual({ status: "ok", message: "revived (D234)" });
    expect(await prodBalance()).toBe(bal0);
    const c = await cancels(O.qu);
    expect(c[0].revive_reason).toBe(REASON);
    expect((c[0].revive_out_move_ids as number[]).length).toBe(1);
  });

  it("❌ ฟื้นซ้ำ = ไม่ได้อยู่ในสถานะยกเลิก", async () => {
    expect((await revive(O.qu)).error?.message).toBe(REVIVE_NOT_CANCELLED);
  });

  it("✅ ยกเลิกซ้ำ → ฟื้นซ้ำ: คลัง/สุรา/บิลไปกลับครบอีกรอบ", async () => {
    await cancel(O.qu);
    expect(await whQty()).toBe(wh0 + 2);
    expect((await tx(O.tx)).status).toBe("ยกเลิก");
    expect((await lpRows(O.ord)).map((x) => x.trans_type)).toEqual(["จ่าย", "รับ"]);
    expect(await sell(O.ord)).toEqual({ status: "duplicate", message: "reversed by cancel" });
    const c = await cancels(O.qu);
    expect(c).toHaveLength(2);
    expect(reviveBlock(true, await plan(O.qu))).toBeNull();
    const r = await revive(O.qu);
    expect(r.error, r.error?.message).toBeNull();
    expect(await whQty()).toBe(wh0);
    expect((await tx(O.tx)).status).toBe("ปกติ");
    expect((await lpRows(O.ord)).map((x) => x.trans_type)).toEqual(["จ่าย"]);
    expect(await prodBalance()).toBe(bal0);
  });
});

describe("ด่าน — 2 ทิศ", () => {
  it("Q5 คลังติดลบ: เตือนก่อน (แผน) + บอกกลับหลังฟื้น", async () => {
    const O = await makeOrder("NEG", { bill: true, ship: true });
    await cancel(O.qu);
    must("ขายของไปแล้ว", await admin().from("warehouse_stock").update({ qty: 1 }).eq("tenant_id", A.tenantId).eq("item_code", WH));
    const f = await plan(O.qu);
    expect(reviveBlock(true, f)).toBeNull();
    expect(reviveNegativeStock(f)).toEqual([{ item: "T-สินค้า D234", after: -1 }]);
    const r = await revive(O.qu);
    expect(r.error, r.error?.message).toBeNull();
    expect((r.data as { negative_stock: unknown[] }).negative_stock).toEqual([{ item: "T-สินค้า D234", qty_after: -1 }]);
    expect(await whQty()).toBe(-1);
    must("คืนคลัง", await admin().from("warehouse_stock").update({ qty: 10 }).eq("tenant_id", A.tenantId).eq("item_code", WH));
  });

  it("แก้หลังยกเลิก ❌ → แก้กลับ ✅", async () => {
    const O = await makeOrder("CHG", { bill: true });
    await cancel(O.qu);
    must("แก้", await admin().from("sales_orders").update({ due_date: today }).eq("tenant_id", A.tenantId).eq("qu_no", O.qu));
    expect(reviveBlock(true, await plan(O.qu))).toBe("changed");
    expect((await revive(O.qu)).error?.message).toBe(REVIVE_CHANGED);
    must("แก้กลับ", await admin().from("sales_orders").update({ due_date: null }).eq("tenant_id", A.tenantId).eq("qu_no", O.qu));
    expect(reviveBlock(true, await plan(O.qu))).toBeNull();
  });

  it("ประวัติคืนสต็อกถูกแตะ ❌ → คืนสภาพ ✅", async () => {
    const O = await makeOrder("TRL", { ship: true });
    await cancel(O.qu);
    const inId = ((await cancels(O.qu))[0].stock_in_move_ids as number[])[0];
    must("แตะ", await admin().from("stock_moves").update({ remarks: "แก้มือ" }).eq("tenant_id", A.tenantId).eq("id", inId));
    expect(reviveBlock(true, await plan(O.qu))).toBe("trail");
    expect((await revive(O.qu)).error?.message).toBe(REVIVE_TRAIL);
    must("คืน", await admin().from("stock_moves").update({ remarks: "คืนสต็อก: ยกเลิกออเดอร์" }).eq("tenant_id", A.tenantId).eq("id", inId));
    const r = await revive(O.qu);
    expect(r.error, r.error?.message).toBeNull();
  });

  it("Q7 บิลอยู่เดือนที่ยื่น ภพ.30 แล้ว ❌ → ถอนยื่น ✅", async () => {
    const O = await makeOrder("Q7", { bill: true });
    await cancel(O.qu);
    await fileVat();
    const f = await plan(O.qu);
    expect(f.tx_filed_months).toEqual([MONTH]);
    expect((await revive(O.qu)).error?.message).toBe(reviveBlockText(true, f));
    await reopenVat();
    const r = await revive(O.qu);
    expect(r.error, r.error?.message).toBeNull();
  });

  it("Q3 ปิดเดือนสรรพสามิต ❌ → ถอนการปิด ✅", async () => {
    const O = await makeOrder("Q3", { ship: true });
    await cancel(O.qu);
    must("ปิดเดือน", await asA.rpc("fn_excise_close_month", { p_entity: A.entityId, p_month: MONTH, p_note: "ทดสอบ D234" }));
    const f = await plan(O.qu);
    expect(f.excise_locked_months).toEqual([MONTH]);
    expect((await revive(O.qu)).error?.message).toBe(reviveBlockText(true, f));
    must("ถอนปิด", await asA.rpc("fn_excise_reopen_month", { p_entity: A.entityId, p_month: MONTH, p_note: "ทดสอบ D234" }));
    const r = await revive(O.qu);
    expect(r.error, r.error?.message).toBeNull();
    expect((await lpRows(O.ord)).every((x) => x.excise_hidden === false)).toBe(true);
  });

  it("ยังไม่มีบิล: ฟื้นสถานะ + ยอดค้างเดิม", async () => {
    const O = await makeOrder("NB");
    await cancel(O.qu);
    expect(Number((await order(O.qu)).outstanding_balance)).toBe(0);
    const r = await revive(O.qu);
    expect(r.error, r.error?.message).toBeNull();
    const o = await order(O.qu);
    expect(o.status).toBe("รอคอนเฟิร์ม");
    expect(Number(o.outstanding_balance)).toBe(1070);
  });
});

describe("ทาง B — ใบลดหนี้", () => {
  it("✅ ฟื้น: ใบลดหนี้ยกเลิก + ปล่อยคีย์ · บิลเดิมไม่ขยับ · ยกเลิกซ้ำออกใบใหม่ได้ · ฟื้นซ้ำได้", async () => {
    const O = await makeOrder("B1", { bill: true, ship: true });
    const wh0 = await whQty();
    const cn1 = (await cancel(O.qu, CREDIT())).cn_no!;
    expect((await cancels(O.qu))[0].cn_no).toBe(cn1);
    const f = await plan(O.qu);
    expect(reviveBlock(true, f)).toBeNull();
    expect(f.cn?.cn_no).toBe(cn1);
    const r = await revive(O.qu);
    expect(r.error, r.error?.message).toBeNull();
    expect((r.data as Row).cn_no).toBe(cn1);
    const cnRow = must("ใบ", await admin().from("sales_credit_notes").select("status, tx_id").eq("tenant_id", A.tenantId).eq("cn_no", cn1).single()) as Row;
    expect(cnRow.status).toBe("ยกเลิก");
    const cnTx = await tx(String(cnRow.tx_id));
    expect(cnTx.status).toBe("ยกเลิก");
    expect(String(cnTx.idempotency_key)).toContain("#void-");
    expect((await tx(O.tx)).status).toBe("ปกติ");
    expect(await whQty()).toBe(wh0);
    expect((await order(O.qu)).status).toBe("ปิดการขาย");
    // ยกเลิกซ้ำ (คีย์ CN: ถูกปล่อยแล้ว) → ฟื้นซ้ำ
    const cn2 = (await cancel(O.qu, CREDIT())).cn_no!;
    expect(cn2).not.toBe(cn1);
    const r2 = await revive(O.qu);
    expect(r2.error, r2.error?.message).toBeNull();
    expect((r2.data as Row).cn_no).toBe(cn2);
  });

  it("✅ หลัง D232 ออกใบใหม่แทน: ฟื้นยกเลิกใบใหม่ (ใบล่าสุดที่ยังใช้)", async () => {
    const O = await makeOrder("B2", { bill: true });
    const cn1 = (await cancel(O.qu, CREDIT())).cn_no!;
    const rep = await asA.rpc("fn_sales_replace_cancel_cn", {
      p_entity: A.entityId, p_cn_no: cn1, p_reason: REASON,
      p_credit: { reason: "return", detail: "", date: today, refund_account: "", reason_text: "ทดสอบ D234 ออกใหม่" },
    });
    const cn2 = (must("ออกใหม่แทน", rep) as { cn_no: string }).cn_no;
    const f = await plan(O.qu);
    expect(f.cancel_cn_no).toBe(cn1);
    expect(f.cn?.cn_no).toBe(cn2);
    const r = await revive(O.qu);
    expect(r.error, r.error?.message).toBeNull();
    expect((r.data as Row).cn_no).toBe(cn2);
    const st = must("ใบ", await admin().from("sales_credit_notes").select("cn_no, status").eq("tenant_id", A.tenantId).eq("qu_no", O.qu).order("cn_no")) as Row[];
    expect(st.every((x) => x.status === "ยกเลิก")).toBe(true);
  });

  it("Q6 คืนเงินแล้ว ❌ (คู่ตรงข้าม = ตั้งค้างจ่าย ✅ ข้างบน)", async () => {
    const O = await makeOrder("B3", { bill: true });
    await cancel(O.qu, CREDIT({ refund_account: ACC }));
    const f = await plan(O.qu);
    expect(f.cn?.refunded).toBe(true);
    expect(reviveBlock(true, f)).toBe("refunded");
    expect((await revive(O.qu)).error?.message).toBe(REVIVE_REFUNDED);
    expect((await order(O.qu)).status).toBe("ยกเลิก");
  });

  it("ใบลดหนี้อยู่เดือนที่ยื่น ภพ.30 แล้ว ❌ → ถอนยื่น ✅", async () => {
    const O = await makeOrder("B4", { bill: true });
    await cancel(O.qu, CREDIT());
    await fileVat();
    const f = await plan(O.qu);
    expect(reviveBlock(true, f)).toBe("cn_filed");
    expect((await revive(O.qu)).error?.message).toBe(reviveBlockText(true, f));
    await reopenVat();
    const r = await revive(O.qu);
    expect(r.error, r.error?.message).toBeNull();
  });
});

describe("Q2 เติมย้อนหลังจาก edit_log — ห้ามเดา", () => {
  const COLS = ["entity_id", "qu_no", "order_before", "order_after", "cn_no", "voided_tx_ids", "stock_in_move_ids", "log_product_ids", "excise_hidden"];
  const pick = (r: Row) => Object.fromEntries(COLS.map((k) => [k, r[k]]));

  for (const [name, credit] of [["A", false], ["B", true]] as const) {
    it(`positive control ทาง ${name}: ลบแถวที่จดเอง → เติมกลับได้ตรงทุกช่อง (cancelled_at = เวลาเดียวกัน) → ฟื้นได้`, async () => {
      const O = await makeOrder(`BF${name}`, { bill: true, ship: true });
      await cancel(O.qu, credit ? CREDIT() : undefined);
      const orig = (await cancels(O.qu))[0];
      must("ลบแถว", await admin().from("sales_order_cancels").delete().eq("tenant_id", A.tenantId).eq("id", Number(orig.id)));
      const dry = (await backfill(false)).find((x) => x.qu_no === O.qu);
      expect(dry).toMatchObject({ ok: true, reason: "ok" });
      expect(await cancels(O.qu), "ดูอย่างเดียว = ไม่เขียน").toHaveLength(0);
      await backfill(true);
      const got = (await cancels(O.qu))[0];
      expect(got.source).toBe("edit_log");
      expect(pick(got)).toEqual(pick(orig));
      expect(new Date(String(got.cancelled_at)).getTime()).toBe(new Date(String(orig.cancelled_at)).getTime());
      const r = await revive(O.qu);
      expect(r.error, r.error?.message).toBeNull();
    });
  }

  it("❌ แก้หลังยกเลิก (แม้แก้กลับแล้ว) = ไม่เติม · ❌ ไม่มีประวัติการยกเลิก = ไม่เติม · รันซ้ำไม่เติมซ้ำ", async () => {
    const O = await makeOrder("BFX", { bill: true });
    await cancel(O.qu);
    must("ลบแถว", await admin().from("sales_order_cancels").delete().eq("tenant_id", A.tenantId).eq("qu_no", O.qu));
    must("แก้", await admin().from("sales_orders").update({ due_date: today }).eq("tenant_id", A.tenantId).eq("qu_no", O.qu));
    must("แก้กลับ", await admin().from("sales_orders").update({ due_date: null }).eq("tenant_id", A.tenantId).eq("qu_no", O.qu));
    must("ยกเลิกไม่ผ่านฟังก์ชัน", await admin().from("sales_orders").insert({
      ...base(), qu_no: "QU-REV-RAW", order_no: "ORD-REV-RAW", customer_id: A.contactId, customer_name: "ทดสอบ D234 ลูกค้า",
      status: "ยกเลิก", grand_total: 0, outstanding_balance: 0,
    }));
    const res = await backfill(true);
    expect(res.find((x) => x.qu_no === O.qu)).toMatchObject({ ok: false, reason: "edited_after" });
    expect(res.find((x) => x.qu_no === "QU-REV-RAW")).toMatchObject({ ok: false, reason: "no_edit_log" });
    expect(await cancels(O.qu)).toHaveLength(0);
    expect(reviveBlock(true, await plan(O.qu))).toBe("no_snapshot");
    // ออเดอร์ที่มีแถวแล้วไม่ถูกไล่ซ้ำ
    expect(res.some((x) => x.qu_no === "QU-REV-B3"), "B3 ยกเลิกอยู่แต่มีแถวแล้ว").toBe(false);
  });
});
