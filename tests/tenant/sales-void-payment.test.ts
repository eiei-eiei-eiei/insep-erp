import { describe, it, expect, beforeAll, afterAll } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { assertTestEnv, cleanupTestTenants, seedTenant, seedUser, signIn, admin, type Tenant } from "./harness";
import { ENTITY_HEADER } from "../../lib/shared/entityWorkspace";
import { VOID_PAY_BLOCK, SNAPSHOT_MATCH_FIELDS, snapshotMatches } from "../../lib/sales/voidPayment";
import { LOCK_FIX } from "../../lib/accounting/txLock";

/**
 * D230 · 0135 — ยกเลิกการรับเงินครั้งล่าสุดของออเดอร์ (fn_sales_void_payment · Q1 = ก)
 *
 * 🔴 ตรรกะอยู่ใน plpgsql — ชั้นนี้ชั้นเดียวที่พิสูจน์ (D79):
 *   · fn_apply_order_action (ยกมาเติม 0135) แช่ order_before/order_after ทุกครั้งที่ลงบิลจริง
 *   · ยกเลิกแล้ว: บิล "ยกเลิก" + ปล่อยคีย์ (รับใหม่คีย์เดิมได้) · RECEIVE_REVENUE → duplicate · ออเดอร์/งวดกลับเท่าก่อนรับ
 *   · ทุกด่าน (ลำดับเดียวกับ voidPaymentBlock) มีคู่ตรงข้าม · ด่านล็อกบิลขาย (trg_system_tx_guard) ปล่อย definer นี้ผ่าน
 *   · ภาพที่จอใช้ตัดสิน (snapshotMatches ของ order_after กับค่าตอนนี้) ตรงกับที่ SQL ตัดสิน
 * ★ ข้อมูลทดสอบขึ้นต้น "ทดสอบ D230"
 */

let A: Tenant;
let asMain: SupabaseClient;
let asSales: SupabaseClient;
type Row = Record<string, unknown>;
const must = <X>(w: string, r: { data: X; error: { message: string } | null }): X => {
  if (r.error) throw new Error(`${w}: ${r.error.message}`);
  return r.data;
};
const TODAY = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Bangkok" }).format(new Date());
const PREV_MONTH = (() => {
  const [y, m] = TODAY.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 2, 15));
  return d.toISOString().slice(0, 10);
})();
const REASON = "ทดสอบ D230 รับผิดยอด";

async function newOrder(qu: string, over: Row = {}) {
  must(`ออเดอร์ ${qu}`, await admin().from("sales_orders").insert({
    tenant_id: A.tenantId, entity_id: A.entityId, qu_no: qu, order_no: `ORD-${qu}`,
    customer_id: A.contactId, customer_name: "ทดสอบ D230 ลูกค้า",
    status: "รอคอนเฟิร์ม", grand_total: 1000, net_payable: 1000, outstanding_balance: 1000, deposit: 0, ...over,
  }));
}
function revenue(qu: string, key: string, net: number, o: { vat?: number; date?: string; inst?: number; label?: string } = {}) {
  return {
    idempotencyKey: key, accountName: "", entityId: A.entityId, category: "รายได้ค่าสินค้า",
    contactName: "ทดสอบ D230 ลูกค้า", contactId: "", taxId: "", branch: "สำนักงานใหญ่", address: "",
    description: `อ้างอิง QU: ${qu} (โอนเงิน)`,
    baseAmount: net - (o.vat ?? 0), discount: 0, amountAfterDiscount: net - (o.vat ?? 0), vatAmount: o.vat ?? 0,
    whtRate: 0, whtAmount: 0, netAmount: net, taxInvoiceNo: `T-D230-${key}`, taxInvoiceDate: o.date ?? TODAY, items: [],
    paymentLabel: o.label ?? "รับชำระ", paymentMethod: "โอนเงิน", chequeDetail: "",
    ...(o.inst ? { installmentSeq: o.inst } : {}),
  };
}
async function pay(qu: string, key: string, net: number, update: Row, o: Parameters<typeof revenue>[3] = {}) {
  const d = must(`รับเงิน ${key}`, await asMain.rpc("fn_apply_order_action", {
    p_entity: A.entityId, p_qu_no: qu, p_update: update, p_revenue: revenue(qu, key, net, o),
  })) as { tx_id: string; duplicate: boolean };
  return d;
}
const voidPay = (c: SupabaseClient, qu: string, seq: number, reason = REASON) =>
  c.rpc("fn_sales_void_payment", { p_entity: A.entityId, p_qu_no: qu, p_seq: seq, p_reason: reason });
const order = async (qu: string) =>
  must("ออเดอร์", await admin().from("sales_orders").select("*").eq("tenant_id", A.tenantId).eq("qu_no", qu).single()) as Row;
const payRow = async (qu: string, seq: number) =>
  must("แถวรับเงิน", await admin().from("sales_payments").select("*").eq("tenant_id", A.tenantId).eq("qu_no", qu).eq("seq", seq).single()) as Row;
const tx = async (id: string) =>
  must("บิล", await admin().from("transactions").select("*").eq("tenant_id", A.tenantId).eq("tx_id", id).single()) as Row;
const inst = async (qu: string) =>
  (must("งวด", await admin().from("sales_installments").select("seq, amount").eq("tenant_id", A.tenantId).eq("qu_no", qu).order("seq")) as Row[])
    .map((r) => [Number(r.seq), Number(r.amount)]);
/** ภาพตอนนี้แบบที่จออ่าน (getVoidPaymentPlan) */
async function screenNow(qu: string) {
  const o = await order(qu);
  const i = must("งวด", await admin().from("sales_installments").select("seq, label, percent, amount, due_date, inv_no, inv_date, ship_point")
    .eq("tenant_id", A.tenantId).eq("qu_no", qu).order("seq")) as Row[];
  return { ...o, installments: i };
}

beforeAll(async () => {
  assertTestEnv();
  await cleanupTestTenants();
  A = await seedTenant("d230void");
  asMain = await signIn(A, { [ENTITY_HEADER]: A.entityId });
  asSales = (await seedUser(A, "sales", { [ENTITY_HEADER]: A.entityId })).client;
}, 120_000);

afterAll(async () => {
  await asMain?.auth.signOut().catch(() => {});
  await asSales?.auth.signOut().catch(() => {});
  await cleanupTestTenants();
});

describe("แช่ภาพตอนรับเงิน (fn_apply_order_action ★ 0135)", () => {
  const QU = "QU-D230-SNAP";
  it("รับมัดจำ → แถวรับเงินมี order_before (ก่อน) / order_after (หลัง) · จอเทียบแล้วตรง", async () => {
    await newOrder(QU);
    await pay(QU, `ORD-${QU}`, 400, { status: "รอคลังจัดส่ง", deposit: 400, outstandingBalance: 600 });
    const p = await payRow(QU, 1);
    expect((p.order_before as Row).status).toBe("รอคอนเฟิร์ม");
    expect(Number((p.order_before as Row).outstanding_balance)).toBe(1000);
    expect((p.order_after as Row).status).toBe("รอคลังจัดส่ง");
    expect(Number((p.order_after as Row).outstanding_balance)).toBe(600);
    for (const f of SNAPSHOT_MATCH_FIELDS) expect(Object.keys(p.order_after as Row), f).toContain(f);
    expect(snapshotMatches(p.order_after as Row, await screenNow(QU))).toBe(true);
  });
  it("กดซ้ำคีย์เดิม (duplicate) → ไม่แตะภาพเดิม", async () => {
    const before = await payRow(QU, 1);
    const d = await pay(QU, `ORD-${QU}`, 400, {});
    expect(d.duplicate).toBe(true);
    expect((await payRow(QU, 1)).order_after).toEqual(before.order_after);
  });
});

describe("ยกเลิกการรับเงินครั้งล่าสุด — ทางปกติ", () => {
  const QU = "QU-D230-MAIN";
  let tx1 = "";
  let tx2 = "";
  beforeAll(async () => {
    await newOrder(QU);
    tx1 = (await pay(QU, `ORD-${QU}`, 400, { status: "รอคลังจัดส่ง", deposit: 400, outstandingBalance: 600 }, { label: "มัดจำ" })).tx_id;
    tx2 = (await pay(QU, `ORD-${QU}-balance`, 600, { status: "ปิดการขาย", outstandingBalance: 0 }, { label: "ชำระยอดค้าง" })).tx_id;
  });

  it("🚨 ไม่ใช่ครั้งล่าสุด → not_latest · ไม่มีอะไรขยับ", async () => {
    const r = await voidPay(asMain, QU, 1);
    expect(r.error?.message ?? "").toContain(VOID_PAY_BLOCK.not_latest);
    expect((await tx(tx1)).status).toBe("ปกติ");
  });
  it("🚨 พนักงานขาย (ไม่มี sales.config) ยกเลิกไม่ได้", async () => {
    const r = await voidPay(asSales, QU, 2);
    expect(r.error).not.toBeNull();
    expect((await tx(tx2)).status).toBe("ปกติ");
  });
  it("🚨 เหตุผลสั้นเกิน → ปฏิเสธ", async () => {
    const r = await voidPay(asMain, QU, 2, " ab ");
    expect(r.error?.message ?? "").toContain("อย่างน้อย 3 ตัวอักษร");
  });
  it("🚨 ค้นบิลยกเลิกบิลรายรับนี้เองไม่ได้ (D230 ล็อก) — ทางเดียวคือหน้านี้", async () => {
    const r = await asMain.rpc("fn_void_transaction", { p_tx_id: tx2 });
    expect(r.error?.message ?? JSON.stringify(r.data)).toContain(LOCK_FIX.sales);
    expect((await tx(tx2)).status).toBe("ปกติ");
  });

  it("✅ ยกเลิกครั้งที่ 2 → บิลยกเลิก + ปล่อยคีย์ · log → duplicate · ออเดอร์กลับเท่าหลังครั้งที่ 1 · แถวรับเงินคงไว้", async () => {
    const r = await voidPay(asMain, QU, 2);
    expect(r.error).toBeNull();
    const t = await tx(tx2);
    expect(t.status).toBe("ยกเลิก");
    expect(t.idempotency_key).toBe(`ORD-${QU}-balance#void-${tx2}`);
    const log = must("log", await admin().from("integration_log").select("status")
      .eq("tenant_id", A.tenantId).eq("action", "RECEIVE_REVENUE").eq("idempotency_key", `ORD-${QU}-balance`)) as Row[];
    expect(log.map((l) => l.status)).toEqual(["duplicate"]);
    const o = await order(QU);
    expect(o.status).toBe("รอคลังจัดส่ง");
    expect(Number(o.outstanding_balance)).toBe(600);
    expect(Number(o.deposit)).toBe(400);
    const p = await payRow(QU, 2);
    expect(p.void_reason).toBe(REASON);
    expect(p.voided_at).not.toBeNull();
    expect(p.voided_by).not.toBeNull();
    expect((await tx(tx1)).status).toBe("ปกติ");
  });
  it("🚨 ยกเลิกซ้ำ → voided", async () => {
    const r = await voidPay(asMain, QU, 2);
    expect(r.error?.message ?? "").toContain(VOID_PAY_BLOCK.voided);
  });
  it("✅ รับใหม่ด้วยคีย์เดิมได้ (ไม่ใช่ duplicate) → ครั้งที่ 3 · เลขครั้งไม่ใช้ซ้ำ", async () => {
    const d = await pay(QU, `ORD-${QU}-balance`, 600, { status: "ปิดการขาย", outstandingBalance: 0 }, { label: "ชำระยอดค้าง" });
    expect(d.duplicate).toBe(false);
    expect((await payRow(QU, 3)).tx_id).toBe(d.tx_id);
    expect(Number((await order(QU)).outstanding_balance)).toBe(0);
  });
  it("✅ ยกเลิกต่อกันจนหมด (3 แล้ว 1) → ออเดอร์กลับเป็นก่อนรับเงินครั้งแรก", async () => {
    expect((await voidPay(asMain, QU, 3)).error).toBeNull();
    expect((await voidPay(asMain, QU, 1)).error).toBeNull();
    const o = await order(QU);
    expect(o.status).toBe("รอคอนเฟิร์ม");
    expect(Number(o.outstanding_balance)).toBe(1000);
    expect(Number(o.deposit)).toBe(0);
  });
});

describe("ด่าน changed / no_snapshot / cancelled / credit_note — คู่ตรงข้าม", () => {
  const QU = "QU-D230-GATE";
  beforeAll(async () => {
    await newOrder(QU);
    await pay(QU, `ORD-${QU}`, 1000, { status: "รอคลังจัดส่ง", outstandingBalance: 0 }, { label: "ชำระเต็ม" });
  });

  it("🚨 ออเดอร์เปลี่ยนหลังรับเงิน (เช่น คลังจัดส่ง) → changed · จอก็เห็นว่าไม่ตรง", async () => {
    must("จำลองคลังจัดส่ง", await admin().from("sales_orders").update({ status: "ปิดการขาย" }).eq("tenant_id", A.tenantId).eq("qu_no", QU));
    expect(snapshotMatches((await payRow(QU, 1)).order_after as Row, await screenNow(QU))).toBe(false);
    const r = await voidPay(asMain, QU, 1);
    expect(r.error?.message ?? "").toContain(VOID_PAY_BLOCK.changed);
    must("คืน", await admin().from("sales_orders").update({ status: "รอคลังจัดส่ง" }).eq("tenant_id", A.tenantId).eq("qu_no", QU));
    expect(snapshotMatches((await payRow(QU, 1)).order_after as Row, await screenNow(QU))).toBe(true);
  });
  it("🚨 รับก่อน 0135 (ไม่มีภาพ) → no_snapshot", async () => {
    const p = await payRow(QU, 1);
    must("ลบภาพ", await admin().from("sales_payments").update({ order_before: null }).eq("tenant_id", A.tenantId).eq("qu_no", QU).eq("seq", 1));
    const r = await voidPay(asMain, QU, 1);
    expect(r.error?.message ?? "").toContain(VOID_PAY_BLOCK.no_snapshot);
    must("คืนภาพ", await admin().from("sales_payments").update({ order_before: p.order_before }).eq("tenant_id", A.tenantId).eq("qu_no", QU).eq("seq", 1));
  });
  it("🚨 มีใบลดหนี้แล้ว → credit_note", async () => {
    const p = await payRow(QU, 1);
    must("ใบลดหนี้", await admin().from("sales_credit_notes").insert({
      tenant_id: A.tenantId, cn_no: "T-D230-CN", qu_no: QU, entity_id: A.entityId, cn_date: TODAY, reason: "other",
      reason_text: "ทดสอบ D230", refs: [], original_value: 0, correct_value: 0, diff_value: 0, vat_amount: 0,
      total_amount: 0, refund_amount: 0, tx_id: p.tx_id,
    }));
    const r = await voidPay(asMain, QU, 1);
    expect(r.error?.message ?? "").toContain(VOID_PAY_BLOCK.credit_note);
    must("ลบใบลดหนี้", await admin().from("sales_credit_notes").delete().eq("tenant_id", A.tenantId).eq("cn_no", "T-D230-CN"));
  });
  it("🚨 ออเดอร์ยกเลิกแล้ว → cancelled", async () => {
    must("ยกเลิก", await admin().from("sales_orders").update({ status: "ยกเลิก" }).eq("tenant_id", A.tenantId).eq("qu_no", QU));
    const r = await voidPay(asMain, QU, 1);
    expect(r.error?.message ?? "").toContain(VOID_PAY_BLOCK.cancelled);
    must("คืน", await admin().from("sales_orders").update({ status: "รอคลังจัดส่ง" }).eq("tenant_id", A.tenantId).eq("qu_no", QU));
  });
  it("✅ คืนทุกอย่างแล้ว ยกเลิกได้ (positive control ของทุกด่านข้างบน)", async () => {
    expect((await voidPay(asMain, QU, 1)).error).toBeNull();
  });
});

describe("ด่าน VAT (ฝาแฝด cancelMode / D159)", () => {
  it("🚨 ใบกำกับมี VAT เดือนก่อน → vat_locked", async () => {
    const QU = "QU-D230-VATP";
    await newOrder(QU, { grand_total: 1070, net_payable: 1070, outstanding_balance: 1070 });
    await pay(QU, `ORD-${QU}`, 1070, { status: "รอคลังจัดส่ง", outstandingBalance: 0 }, { vat: 70, date: PREV_MONTH });
    const r = await voidPay(asMain, QU, 1);
    expect(r.error?.message ?? "").toContain(VOID_PAY_BLOCK.vat_locked);
  });
  it("🚨 มี VAT เดือนนี้แต่ยื่น ภพ.30 แล้ว → vat_locked · ถอนการยื่นแล้วยกเลิกได้", async () => {
    const QU = "QU-D230-VATF";
    await newOrder(QU, { grand_total: 1070, net_payable: 1070, outstanding_balance: 1070 });
    const d = await pay(QU, `ORD-${QU}`, 1070, { status: "รอคลังจัดส่ง", outstandingBalance: 0 }, { vat: 70 });
    must("ยื่น", await admin().from("tax_filings").insert({ tenant_id: A.tenantId, entity_id: A.entityId, kind: "vat", period: TODAY.slice(0, 7) }));
    const r = await voidPay(asMain, QU, 1);
    expect(r.error?.message ?? "").toContain(VOID_PAY_BLOCK.vat_locked);
    must("ถอนยื่น", await admin().from("tax_filings").update({ reopened_at: new Date().toISOString() })
      .eq("tenant_id", A.tenantId).eq("entity_id", A.entityId).eq("kind", "vat").eq("period", TODAY.slice(0, 7)).is("reopened_at", null));
    expect((await voidPay(asMain, QU, 1)).error).toBeNull();
    expect((await tx(d.tx_id)).status).toBe("ยกเลิก");
  });
});

describe("งวด (D145) — ยอดงวดกลับเท่าก่อนรับ · งวดกลับเป็นยังไม่รับ", () => {
  const QU = "QU-D230-INST";
  it("รับงวด 1 ไม่เต็ม (ส่วนต่างไปงวดสุดท้าย) แล้วยกเลิก → ยอดงวดคืน · รับงวด 1 ใหม่ได้", async () => {
    await newOrder(QU);
    must("แผนงวด", await admin().from("sales_installments").insert([
      { tenant_id: A.tenantId, entity_id: A.entityId, qu_no: QU, seq: 1, label: "ทดสอบ D230 งวด 1", percent: 50, amount: 500 },
      { tenant_id: A.tenantId, entity_id: A.entityId, qu_no: QU, seq: 2, label: "ทดสอบ D230 งวด 2", percent: 50, amount: 500 },
    ]));
    await pay(QU, `ORD-${QU}-i1`, 400, { status: "กำลังผ่อนชำระ", deposit: 400, outstandingBalance: 600 }, { inst: 1, label: "งวดที่ 1" });
    expect(await inst(QU)).toEqual([[1, 400], [2, 600]]);
    expect((await voidPay(asMain, QU, 1)).error).toBeNull();
    expect(await inst(QU)).toEqual([[1, 500], [2, 500]]);
    // งวด 1 กลับเป็น "ยังไม่รับ" (sales_installment_paid ดูสถานะบิล) — พิสูจน์ด้วยการรับงวด 1 ใหม่ได้
    //   (ถ้ายังนับว่ารับแล้ว fn_apply_order_action จะบังคับให้รับงวด 2 ก่อน) · คีย์เดิมถูกปล่อย
    const d = await pay(QU, `ORD-${QU}-i1`, 500, { status: "กำลังผ่อนชำระ", deposit: 500, outstandingBalance: 500 }, { inst: 1, label: "งวดที่ 1" });
    expect(d.duplicate).toBe(false);
    expect(await inst(QU)).toEqual([[1, 500], [2, 500]]);
  });
});
