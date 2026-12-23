import { describe, it, expect, beforeAll, afterAll } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { assertTestEnv, cleanupTestTenants, seedTenant, signIn, seedUser, admin, type Tenant } from "./harness";
import { ENTITY_HEADER } from "../../lib/shared/entityWorkspace";
import {
  UNPOST_FILED_TAIL, CN_NEEDS_POSTED_TAIL, CN_LIVE_LOCK_TAIL, CN_VOID_FILED_TAIL, CN_UNPOST_LOCK_TAIL,
  barCnCtx, barCnTotals, type BarCnInput, type BarPriorCn,
  BAR_CN_COLS, barCnFromRow, laterLiveCnNos, cnVoidLaterText, FULL_INVOICE_DESC_LABEL,
} from "../../lib/bar/creditNote";
import type { PartialResult } from "../../lib/shared/creditNote";
import { taxReportBundleFor } from "../../lib/accounting/reportLoaders";

/**
 * ใบลดหนี้/เปลี่ยนใบกำกับเต็มรูปบาร์ในเดือนที่ยื่น ภพ.30 แล้ว (D228 · migration 0134) — DB จริง (D79)
 *
 * ส่วน ค  fn_bar_unpost_day: เดือนยื่นแล้วถอนไม่ได้ · reopen แล้วถอนได้ · เดือนยังไม่ยื่นถอนได้ · มีใบลดหนี้ถอนไม่ได้
 * ส่วน ข  fn_bar_credit_note / fn_bar_void_credit_note: ยอดจากสูตรกลาง (barCnTotals) · ด่านทุกทิศ · สต็อกคืน/ถอนคืน
 * ส่วน ก  fn_bar_replace_tax_invoice (Q2): แก้แถวบัญชีที่ล็อกได้เฉพาะคู่ค้า/เลขใบ · ส่งช่องยอด = ปฏิเสธ · edit_log จด
 * D231 (0136): description ชี้เลขใบใหม่ (เลขมี . / · เปลี่ยนซ้ำไม่พอกวงเล็บ) · ยกเลิกใบลดหนี้ได้เฉพาะใบล่าสุด
 * ★ ทุกข้อที่บล็อกมีคู่ตรงข้าม · ยิงด้วยผู้ใช้จริง (JWT) — service role ใช้แค่ seed/ตรวจผล
 * ★ ข้อมูลทดสอบทุกชิ้นขึ้นต้น "ทดสอบ D228"
 */

const EA = "EID01"; // จด VAT
const h = (id: string) => ({ [ENTITY_HEADER]: id });
const ACC = "T-บัญชีบาร์ ทดสอบ D228";
const ACC2 = "T-เงินสด ทดสอบ D228";
const DF = "2026-10-15"; // เดือนที่ยื่น ภพ.30 แล้ว
const DN = "2026-11-16"; // เดือนที่ยังไม่ยื่น
const DU = "2026-11-17"; // วันที่ยังไม่ลงบัญชี
const TODAY = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Bangkok" }).format(new Date());
const BUYER = { name: "ทดสอบ D228 บริษัทผู้ซื้อ จำกัด", address: "ทดสอบ D228 1 ถนนทดสอบ", tax_id: "0105561111117", branch: "สำนักงานใหญ่" };
const BUYER2 = { name: "ทดสอบ D228 บริษัทผู้ซื้อ (ชื่อที่ถูก) จำกัด", address: "ทดสอบ D228 2 ถนนทดสอบ", tax_id: "0105562222225", branch: "" };

let T: Tenant;
let cMain: SupabaseClient;
let staff: SupabaseClient;
let mgr: SupabaseClient;

type Row = Record<string, unknown>;
const must = <X>(label: string, r: { data: X; error: { message: string } | null }): X => {
  if (r.error) throw new Error(`${label}: ${r.error.message}`);
  return r.data;
};
const n = (v: unknown) => Number(v);
const mmYyyy = (d: string) => `${d.slice(5, 7)}/${d.slice(0, 4)}`;
const dmy = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;

/** บิล 1,070: A 2 แก้ว × 300 (สูตรตัด T-I 30 ต่อแก้ว) + B 1 × 470 */
async function sell(date: string) {
  const items = [
    { menu_id: "T-MA", menu_name: "ทดสอบ D228 เมนู A", qty: 2, price: 300, line_discount: 0, is_comp: false, amount: 600 },
    { menu_id: "T-MB", menu_name: "ทดสอบ D228 เมนู B", qty: 1, price: 470, line_discount: 0, is_comp: false, amount: 470 },
  ];
  const r = must(`ขาย ${date}`, await staff.rpc("fn_bar_quick_sale", {
    p_entity: EA, p_items: items, p_method: "โอน/QR", p_business_date: date,
  })) as { sale_no: string };
  return r.sale_no;
}
const issue = async (sale: string) =>
  String((must(`ออกใบ ${sale}`, await staff.rpc("fn_bar_issue_tax_invoice", {
    p_entity: EA, p_sale_no: sale, p_buyer: BUYER, p_save_customer: false,
  })) as Row).tax_no);
const post = async (date: string) => must(`ลงบัญชี ${date}`, await cMain.rpc("fn_bar_post_day", { p_entity: EA, p_date: date, p_account: ACC }));
const unpost = (c: SupabaseClient, date: string) => c.rpc("fn_bar_unpost_day", { p_entity: EA, p_date: date });
async function file(period: string) {
  must(`ติ๊กยื่น ${period}`, await admin().from("tax_filings").insert({ tenant_id: T.tenantId, entity_id: EA, kind: "vat", period }));
}
async function reopen(period: string) {
  must(`ถอนยื่น ${period}`, await admin().from("tax_filings").update({ reopened_at: new Date().toISOString() })
    .eq("tenant_id", T.tenantId).eq("entity_id", EA).eq("kind", "vat").eq("period", period).is("reopened_at", null));
}
const postRow = async (date: string) => must("bar_post", await admin().from("bar_post").select("*")
  .eq("tenant_id", T.tenantId).eq("entity_id", EA).eq("post_date", date).eq("status", "ปกติ").maybeSingle()) as Row | null;
const tx = async (id: string) => must(`แถว ${id}`, await admin().from("transactions").select("*")
  .eq("tenant_id", T.tenantId).eq("tx_id", id).single()) as Row;
const inv = async (taxNo: string) => must(`ใบ ${taxNo}`, await admin().from("bar_tax_invoice").select("*")
  .eq("tenant_id", T.tenantId).eq("entity_id", EA).eq("tax_no", taxNo).single()) as Row;
const stock = async () => n((must("สต็อก", await admin().from("bar_item").select("qty")
  .eq("tenant_id", T.tenantId).eq("entity_id", EA).eq("item_id", "T-I").single()) as Row).qty);
/** แถวบัญชีของใบเต็มรูป (ตาม bar_post.totals.full) */
async function fullTxOf(date: string, taxNo: string) {
  const p = await postRow(date);
  const e = ((p?.totals as Row)?.full as Row[] | undefined)?.find((x) => x.tax_no === taxNo);
  return String(e?.tx_id ?? "");
}

/** ยอดใบลดหนี้จากสูตรกลาง — อ่านใบ/บรรทัด/ใบลดหนี้เดิมจาก DB (แบบที่ server action จะทำ) */
async function totalsFor(taxNo: string, input: BarCnInput): Promise<PartialResult> {
  const i = await inv(taxNo);
  const sale = must("บิล", await admin().from("bar_sale").select("grand_total").eq("tenant_id", T.tenantId)
    .eq("entity_id", EA).eq("sale_no", i.sale_no as string).single()) as Row;
  const lines = must("บรรทัด", await admin().from("bar_sale_item").select("line_no, menu_name, qty, amount, voided_at")
    .eq("tenant_id", T.tenantId).eq("entity_id", EA).eq("sale_no", i.sale_no as string).order("line_no")) as Row[];
  const prior = must("ใบลดหนี้เดิม", await admin().from("bar_credit_note").select("diff_value, vat_amount, total_amount, items")
    .eq("tenant_id", T.tenantId).eq("entity_id", EA).eq("tax_no", taxNo).eq("status", "ปกติ")) as Row[];
  const ctx = barCnCtx(
    { taxNo, saleNo: String(i.sale_no), issueDate: String(i.issue_date), base: n(i.base), vat: n(i.vat), gross: n(i.gross) },
    lines.map((l) => ({ lineNo: n(l.line_no), name: String(l.menu_name), qty: n(l.qty), amount: n(l.amount), voided: l.voided_at != null })),
    prior.map((c): BarPriorCn => ({
      diff: n(c.diff_value), vat: n(c.vat_amount), total: n(c.total_amount),
      items: (c.items as Row[]).map((x) => ({ id: n(x.id), qty: n(x.qty) })),
    })),
    n(sale.grand_total),
  );
  const r = barCnTotals(input, ctx);
  if (typeof r === "string") throw new Error(r);
  return r;
}
function cnBody(t: PartialResult, kind: BarCnInput["kind"], extra: Row = {}) {
  return {
    kind, reason: kind === "return" ? "return" : "price_error", detail: "", reason_text: "ทดสอบ D228",
    date: TODAY, refund_account: ACC, restock: false,
    pre: t.diff, vat: t.vat, total: t.total,
    items: t.lines.map((l) => ({ id: l.id, qty: l.qty })),
    ...extra,
  };
}
const credit = (c: SupabaseClient, taxNo: string, body: Row) =>
  c.rpc("fn_bar_credit_note", { p_entity: EA, p_tax_no: taxNo, p_cn: body });
const voidCn = (c: SupabaseClient, cnNo: string) =>
  c.rpc("fn_bar_void_credit_note", { p_entity: EA, p_cn_no: cnNo, p_reason: "ทดสอบ D228 ออกผิด" });
const replace = (c: SupabaseClient, taxNo: string, buyer: Row) =>
  c.rpc("fn_bar_replace_tax_invoice", { p_entity: EA, p_tax_no: taxNo, p_buyer: buyer, p_reason: "ทดสอบ D228 ชื่อผิด", p_save_customer: false });

const S: Record<string, string> = {};

beforeAll(async () => {
  assertTestEnv();
  await cleanupTestTenants();
  T = await seedTenant("barcn");
  const db = admin();
  const b = { tenant_id: T.tenantId, entity_id: EA };
  const ok = (l: string, r: { error: { message: string } | null }) => {
    if (r.error) throw new Error(`seed ${l}: ${r.error.message}`);
  };
  ok("หมวด", await db.from("bar_category").insert({ ...b, category_id: "T-cat", name: "ทดสอบ D228 หมวด", sort: 1, is_system: false }));
  ok("เมนู", await db.from("bar_menu").insert([
    { ...b, menu_id: "T-MA", name: "ทดสอบ D228 เมนู A", price: 300, category_id: "T-cat" },
    { ...b, menu_id: "T-MB", name: "ทดสอบ D228 เมนู B", price: 470, category_id: "T-cat" },
  ]));
  ok("วัตถุดิบ", await db.from("bar_item").insert({ ...b, item_id: "T-I", name: "ทดสอบ D228 จิน", unit: "ml", qty: 10000, cost_per_unit: 1 }));
  ok("สูตร", await db.from("bar_recipe").insert({ ...b, menu_id: "T-MA", item_id: "T-I", qty: 30 }));
  ok("บัญชีเงิน", await db.from("bank_accounts").insert([
    { tenant_id: T.tenantId, account_id: "T-ACC-D228", account_name: ACC, entity_ids: [EA], opening_balance: 0 },
    { tenant_id: T.tenantId, account_id: "T-ACC-D228B", account_name: ACC2, entity_ids: [EA], opening_balance: 0 },
  ]));

  cMain = await signIn(T, h(EA));
  staff = (await seedUser(T, "bar", h(EA))).client;
  mgr = (await seedUser(T, "bar_manager", h(EA))).client;

  // DF: 1 บิลมีใบเต็มรูป → ลงบัญชี → ติ๊กยื่นเดือน 10 · DN: 1 บิลมีใบ → ลงบัญชี (ไม่ยื่น) · DU: 1 บิลมีใบ ไม่ลงบัญชี
  S.saleF = await sell(DF); S.taxF = await issue(S.saleF); await post(DF);
  S.saleN = await sell(DN); S.taxN = await issue(S.saleN); await post(DN);
  S.saleU = await sell(DU); S.taxU = await issue(S.saleU);
  await file(DF.slice(0, 7));
}, 240_000);

afterAll(async () => {
  await cleanupTestTenants();
}, 120_000);

describe("ส่วน ค — ถอนการลงบัญชีในเดือนที่ยื่น ภพ.30 แล้ว", () => {
  it("เดือนยื่นแล้ว: ถอนไม่ได้ · ข้อความบอกทางไป (ตรงกับจอ) · bar_post + แถวบัญชีไม่ขยับ", async () => {
    const before = await postRow(DF);
    const { error } = await unpost(cMain, DF);
    expect(error?.message).toBe(`ภพ.30 เดือน ${mmYyyy(DF)} ${UNPOST_FILED_TAIL}`);
    const after = await postRow(DF);
    expect(after?.id).toBe(before?.id);
    for (const id of before!.tx_ids as string[]) expect((await tx(id)).status).toBe("ปกติ");
  });

  it("ทิศกลับ: ถอนการบันทึกยื่น (reopened_at) แล้วถอนได้ → ลงใหม่ → ยื่นใหม่", async () => {
    await reopen(DF.slice(0, 7));
    must("ถอน", await unpost(cMain, DF));
    expect(await postRow(DF)).toBeNull();
    await post(DF);
    await file(DF.slice(0, 7));
    expect((await unpost(cMain, DF)).error?.message).toContain(UNPOST_FILED_TAIL);
  });

  it("ทิศกลับ: เดือนที่ยังไม่ยื่น ถอนได้ (แล้วลงใหม่)", async () => {
    must("ถอน DN", await unpost(cMain, DN));
    expect(await postRow(DN)).toBeNull();
    await post(DN);
  });

  it("ยื่นเดือนอื่น (kind อื่น/งวดอื่น) ไม่กระทบ — ภงด.3 เดือน 11 ยื่นแล้ว ยังถอน DN ได้", async () => {
    must("ภงด.3", await admin().from("tax_filings").insert({ tenant_id: T.tenantId, entity_id: EA, kind: "pnd3", period: DN.slice(0, 7) }));
    must("ถอน DN", await unpost(cMain, DN));
    await post(DN);
  });
});

describe("ส่วน ข — ใบลดหนี้", () => {
  it("วันขายยังไม่ลงบัญชี = ออกไม่ได้ (ให้ยกเลิกใบแบบเดิม) · ข้อความตรงกับจอ", async () => {
    const t = await totalsFor(S.taxU, { kind: "full" });
    const { error } = await credit(mgr, S.taxU, cnBody(t, "full"));
    expect(error?.message).toBe(`ยอดวันที่ ${dmy(DU)} ${CN_NEEDS_POSTED_TAIL}`);
  });

  it("พนักงานบาร์ (bar.write) ออกไม่ได้ — หัวหน้าบาร์/เจ้าของเท่านั้น (Q8)", async () => {
    const t = await totalsFor(S.taxF, { kind: "return", qtys: { 1: 1 } });
    const { error } = await credit(staff, S.taxF, cnBody(t, "return"));
    expect(error).not.toBeNull();
    expect(n((await admin().from("bar_credit_note").select("id", { count: "exact", head: true }).eq("tenant_id", T.tenantId)).count)).toBe(0);
  });

  it("ช่องผิดทุกแบบ = ปฏิเสธ (บัญชีคืนเงิน · วันที่ · ยอดไม่สอดคล้อง · เกินยอดเหลือ · คืนเกินจำนวน)", async () => {
    const t = await totalsFor(S.taxF, { kind: "return", qtys: { 1: 1 } });
    const bad: [Row, RegExp][] = [
      [{ refund_account: "" }, /เลือกบัญชีที่คืนเงินให้ลูกค้า/],
      [{ refund_account: "ไม่มีบัญชีนี้" }, /ไม่พบบัญชี/],
      [{ date: "2026-10-01" }, /ต้องไม่ก่อนวันที่ใบกำกับเดิม/],
      [{ date: "2099-01-01" }, /ต้องไม่เป็นวันในอนาคต/],
      [{ total: t.total + 1 }, /ไม่สอดคล้องกัน/],
      [{ pre: 5000, vat: 350, total: 5350 }, /ลดได้ไม่เกินยอดที่เหลือ/],
      [{ items: [{ id: 1, qty: 3 }] }, /คืนได้ไม่เกิน 2/],
      [{ items: [{ id: 1, qty: 1 }, { id: 1, qty: 1 }] }, /ซ้ำกัน/],
      [{ reason: "other", detail: "" }, /เหตุอื่น/],
    ];
    for (const [patch, re] of bad) {
      const { error } = await credit(mgr, S.taxF, cnBody(t, "return", patch));
      expect(error?.message, JSON.stringify(patch)).toMatch(re);
    }
  });

  it("คืน A 1 แก้ว + รับคืนสต็อก: แถว 'ลดหนี้ขาย' ลงวันออกใบ · ยอดตามสูตรกลาง · ไม่ค้างจ่าย · ใบเดิม/เดือนที่ยื่นไม่ขยับ", async () => {
    const fullTx = await fullTxOf(DF, S.taxF);
    const origBefore = await tx(fullTx);
    const stockBefore = await stock();
    const t = await totalsFor(S.taxF, { kind: "return", qtys: { 1: 1 } });
    expect([t.diff, t.vat, t.total]).toEqual([280.37, 19.63, 300]); // golden B32
    const r = must("ออกใบลดหนี้", await credit(mgr, S.taxF, cnBody(t, "return", { restock: true }))) as Row;
    S.cn1 = String(r.cn_no);
    expect(S.cn1).toMatch(/^BCN\d{6}-\d{3}$/);
    const row = await tx(String(r.tx_id));
    expect(row).toMatchObject({
      type: "ลดหนี้ขาย", source: "bar", status: "ปกติ", transaction_date: TODAY, tax_invoice_date: TODAY,
      tax_invoice_no: S.cn1, account_name: ACC, contact_id: origBefore.contact_id, ap_ar_status: null,
      idempotency_key: `BCN:${S.cn1}`, entity_id: EA,
    });
    expect([n(row.amount_after_discount), n(row.vat_amount), n(row.net_amount)]).toEqual([280.37, 19.63, 300]);
    // แถวใบเดิมในเดือนที่ยื่นแล้วไม่ขยับ
    expect(await tx(fullTx)).toEqual(origBefore);
    // สต็อก: คืน 30 ml (สูตร A 30 ต่อแก้ว)
    expect(await stock()).toBeCloseTo(stockBefore + 30, 4);
    const cn = must("ใบลดหนี้", await admin().from("bar_credit_note").select("*").eq("tenant_id", T.tenantId)
      .eq("cn_no", S.cn1).single()) as Row;
    expect(cn).toMatchObject({ status: "ปกติ", kind: "return", tax_no: S.taxF, cn_date: TODAY, restocked: true, buyer_name: BUYER.name });
    expect([n(cn.ref_base), n(cn.ref_vat), n(cn.original_value), n(cn.correct_value)]).toEqual([1000, 70, 1000, 719.63]);
  });

  it("ใบลดหนี้ปกติล็อกบิล: ยกเลิกบิล · ย้ายวันขาย · ยกเลิกใบกำกับ · เปลี่ยนใบ · ถอนการลงบัญชี (เดือนที่ยังไม่ยื่น)", async () => {
    // ทำบน DN (ไม่ยื่น) ให้ด่านยื่นแล้วไม่บังด่านใบลดหนี้
    const t = await totalsFor(S.taxN, { kind: "discount", gross: 107 });
    S.cnN = String((must("ใบลดหนี้ DN", await credit(mgr, S.taxN, cnBody(t, "discount"))) as Row).cn_no);
    const up = await unpost(cMain, DN);
    expect(up.error?.message).toBe(`ยอดวันที่ ${dmy(DN)} มีใบลดหนี้เลขที่ ${S.cnN} ${CN_UNPOST_LOCK_TAIL}`);
    expect(await postRow(DN)).not.toBeNull();
    const ed = await mgr.rpc("fn_bar_edit_sale", { p_entity: EA, p_sale_no: S.saleN, p_business_date: "2026-11-01", p_method: "โอน/QR" });
    expect(ed.error?.message).toBe(`บิลนี้มีใบลดหนี้เลขที่ ${S.cnN} ${CN_LIVE_LOCK_TAIL}`);
    const vi = await cMain.rpc("fn_bar_void_tax_invoice", { p_entity: EA, p_tax_no: S.taxN, p_reason: "ทดสอบ D228" });
    expect(vi.error?.message).toBe(`บิลนี้มีใบลดหนี้เลขที่ ${S.cnN} ${CN_LIVE_LOCK_TAIL}`);
    const rp = await replace(mgr, S.taxN, BUYER2);
    expect(rp.error?.message).toBe(`บิลนี้มีใบลดหนี้เลขที่ ${S.cnN} ${CN_LIVE_LOCK_TAIL}`);
    expect((await inv(S.taxN)).status).toBe("ปกติ");
  });

  it("ยกเลิกใบลดหนี้ (เดือนที่ยังไม่ยื่น) ได้ → แถวบัญชียกเลิก · ล็อกบิลปลด (ถอนวันได้)", async () => {
    const cn = must("cn", await admin().from("bar_credit_note").select("tx_id").eq("tenant_id", T.tenantId).eq("cn_no", S.cnN).single()) as Row;
    must("ยกเลิกใบลดหนี้", await voidCn(mgr, S.cnN));
    expect((await tx(String(cn.tx_id))).status).toBe("ยกเลิก");
    must("ถอน DN", await unpost(cMain, DN));
    await post(DN);
  });

  it("ยกเลิกใบลดหนี้ในเดือนที่ยื่นแล้ว = ไม่ได้ · reopen แล้วได้ (สต็อกที่รับคืนถูกตัดกลับ)", async () => {
    const period = TODAY.slice(0, 7);
    await file(period);
    const { error } = await voidCn(mgr, S.cn1);
    expect(error?.message).toBe(`ภพ.30 เดือน ${mmYyyy(TODAY)} ${CN_VOID_FILED_TAIL}`);
    expect((must("cn", await admin().from("bar_credit_note").select("status").eq("tenant_id", T.tenantId).eq("cn_no", S.cn1).single()) as Row).status).toBe("ปกติ");
    await reopen(period);
    const s0 = await stock();
    must("ยกเลิก cn1", await voidCn(mgr, S.cn1));
    expect(await stock()).toBeCloseTo(s0 - 30, 4);
    expect((await voidCn(mgr, S.cn1)).error?.message).toMatch(/ถูกยกเลิกไปแล้ว/);
  });

  it("คืนบางส่วน 2 ใบ + ลดทั้งใบปิดยอด = Σ ใบลดหนี้เท่าใบเดิมทุกสตางค์ · ใบที่ 4 เกินยอด", async () => {
    const steps: BarCnInput[] = [{ kind: "return", qtys: { 1: 1 } }, { kind: "discount", gross: 100 }, { kind: "full" }];
    let pre = 0; let vat = 0;
    for (const s of steps) {
      const t = await totalsFor(S.taxF, s);
      must(`ใบลดหนี้ ${s.kind}`, await credit(mgr, S.taxF, cnBody(t, s.kind)));
      pre += t.diff; vat += t.vat;
    }
    expect([Math.round(pre * 100) / 100, Math.round(vat * 100) / 100]).toEqual([1000, 70]);
    const { error } = await credit(mgr, S.taxF, {
      kind: "discount", reason: "price_error", detail: "", reason_text: "ทดสอบ D228", date: TODAY,
      refund_account: ACC, restock: false, pre: 10, vat: 0.7, total: 10.7, items: [],
    });
    expect(error?.message).toMatch(/ลดได้ไม่เกินยอดที่เหลือ/);
  });

  it("ภพ.30 (ตัวโหลดจริง): ใบลดหนี้ปกติ = แถวติดลบเดือนที่ออก · ใบที่ยกเลิกไม่โผล่ · เดือนของใบเดิมไม่ขยับ", async () => {
    const cns = must("ใบลดหนี้ทั้งหมด", await admin().from("bar_credit_note").select("cn_no, status, diff_value, vat_amount")
      .eq("tenant_id", T.tenantId).eq("entity_id", EA)) as Row[];
    const live = cns.filter((c) => c.status === "ปกติ").map((c) => String(c.cn_no)).sort();
    const dead = cns.filter((c) => c.status === "ยกเลิก").map((c) => String(c.cn_no));
    expect(live.length).toBe(3); // positive control — 3 ใบปิดยอดของข้อก่อน
    expect(dead.length).toBe(2); // cn1 + cnN ถูกยกเลิกแล้ว
    const cur = (await taxReportBundleFor(cMain, TODAY.slice(0, 7), EA)).taxReport;
    const cnRows = cur.sales.filter((s) => s.invoiceNo.startsWith("BCN"));
    expect(cnRows.map((s) => s.invoiceNo).sort()).toEqual(live);
    expect(cnRows.every((s) => s.amount < 0 && s.vat < 0 && s.name === BUYER.name)).toBe(true);
    const sum = (k: "amount" | "vat") => Math.round(cnRows.reduce((t, s) => t + s[k], 0) * 100) / 100;
    expect([sum("amount"), sum("vat")]).toEqual([-1000, -70]);
    // ยอดรวม VAT คิดรอบเดียวจากยอดรวม (กติกาเหล็ก) — เดือนนี้ไม่มีขายอื่น ⇒ −1000 × 7% = −70
    expect([cur.totalSalesAmount, cur.totalSalesVat]).toEqual([-1000, -70]);
    // เดือนของใบเดิม (ยื่นแล้ว) ยังมีแถวผู้ซื้อ 1000/70 เต็ม ไม่ถูกหักย้อนหลัง
    const old = (await taxReportBundleFor(cMain, DF.slice(0, 7), EA)).taxReport.sales;
    expect(old.find((s) => s.invoiceNo === S.taxF)).toMatchObject({ amount: 1000, vat: 70, name: BUYER.name });
    expect(old.some((s) => s.amount < 0)).toBe(false);
  });
});

describe("ส่วน ก — เปลี่ยนใบกำกับภาษีบนวันที่ลงบัญชีแล้ว (Q2)", () => {
  it("ส่งช่องอื่นนอกจากผู้ซื้อ (ยอด/วันที่) = ปฏิเสธ · ใบเดิมและแถวบัญชีไม่ขยับ", async () => {
    const fullTx = await fullTxOf(DN, S.taxN);
    const before = await tx(fullTx);
    for (const extra of [{ gross: 1 }, { issue_date: "2026-11-01" }, { vat: 0 }]) {
      const { error } = await replace(mgr, S.taxN, { ...BUYER2, ...extra });
      expect(error?.message, JSON.stringify(extra)).toMatch(/แก้ทางนี้ไม่ได้ \(ยอด\/วันที่ห้ามขยับ\)/);
    }
    expect((await inv(S.taxN)).status).toBe("ปกติ");
    expect(await tx(fullTx)).toEqual(before);
  });

  it("พนักงานบาร์เปลี่ยนไม่ได้ · วันที่ยังไม่ลงบัญชี = ให้ยกเลิกใบตามเดิม", async () => {
    expect((await replace(staff, S.taxN, BUYER2)).error).not.toBeNull();
    expect((await replace(mgr, S.taxU, BUYER2)).error?.message).toMatch(/ยังไม่ลงบัญชี — ใช้ปุ่ม ยกเลิกใบกำกับภาษี/);
  });

  it("ผู้ใช้ฝั่งบัญชีแก้คู่ค้าบนแถวบาร์ตรง ๆ ไม่ได้ (trg_bar_tx_guard เดิม)", async () => {
    const fullTx = await fullTxOf(DN, S.taxN);
    const { error } = await cMain.from("transactions").update({ contact_id: null, contact_name: "แก้มือ" }).eq("tx_id", fullTx);
    expect(error?.message).toMatch(/บิลสรุปยอดขายบาร์/);
  });

  it("เปลี่ยนใบในเดือนที่ยื่นแล้ว: ใบใหม่ลงวันเดิม ยอดเท่าเดิม · แถวบัญชีเปลี่ยนแค่คู่ค้า/เลขใบ · edit_log จด · bar_post ชี้เลขใหม่", async () => {
    await file(DN.slice(0, 7)); // เดือน 11 ยื่นแล้ว — ทางนี้ต้องยังใช้ได้ (ไม่ถอนบัญชี)
    const fullTx = await fullTxOf(DN, S.taxN);
    const before = await tx(fullTx);
    const postBefore = await postRow(DN);
    const t0 = new Date(Date.now() - 5_000).toISOString();
    const r = must("เปลี่ยนใบ", await replace(mgr, S.taxN, BUYER2)) as Row;
    const newNo = String(r.tax_no);
    expect(newNo).not.toBe(S.taxN);
    const [o, nw] = [await inv(S.taxN), await inv(newNo)];
    expect(o.status).toBe("ยกเลิก");
    expect(nw).toMatchObject({ status: "ปกติ", issue_date: DN, replaces_no: S.taxN, buyer_name: BUYER2.name, buyer_tax_id: BUYER2.tax_id, sale_no: S.saleN });
    expect([n(nw.gross), n(nw.base), n(nw.vat)]).toEqual([n(o.gross), n(o.base), n(o.vat)]);
    // แถวบัญชี: เปลี่ยนเฉพาะคู่ค้า/เลขใบ + รายละเอียดชี้เลขใหม่ (D231 · 0136)
    const after = await tx(fullTx);
    const desc = `ยอดขายบาร์ ${dmy(DN)} · โอน/QR · ${FULL_INVOICE_DESC_LABEL}${newNo} (ออกแทน ${S.taxN}) (บิล ${S.saleN})`;
    expect(before.description).toBe(`ยอดขายบาร์ ${dmy(DN)} · โอน/QR · ${FULL_INVOICE_DESC_LABEL}${S.taxN} (บิล ${S.saleN})`);
    expect(after).toEqual({ ...before, contact_id: nw.contact_id, contact_name: BUYER2.name, tax_invoice_no: newNo, description: desc });
    S.taxN2 = newNo;
    // bar_post: แถวเดิม (ไม่ได้ถอน) ยังปกติ · totals.full ชี้เลขใหม่
    const p = await postRow(DN);
    expect(p?.id).toBe(postBefore?.id);
    const e = ((p!.totals as Row).full as Row[]).find((x) => x.tx_id === fullTx);
    expect(e).toMatchObject({ tax_no: newNo, replaced: S.taxN });
    // edit_log: update ของแถวนี้ ต่างแค่ 3 ช่อง
    const logs = must("edit_log", await admin().from("edit_log").select("before, after, action")
      .eq("table_name", "transactions").eq("row_pk", fullTx).eq("action", "update").gte("created_at", t0)) as Row[];
    const mine = logs.filter((l) => (l.after as Row).tenant_id === T.tenantId);
    expect(mine.length).toBe(1);
    const b = mine[0].before as Row; const a = mine[0].after as Row;
    const changed = Object.keys(a).filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k])).sort();
    expect(changed.filter((k) => k !== "updated_at")).toEqual(["contact_id", "contact_name", "description", "tax_invoice_no"]);
    // ยังถอนวันนั้นไม่ได้ (เดือนยื่นแล้ว) — ทางเปลี่ยนใบไม่ได้เปิดช่องถอน
    expect((await unpost(cMain, DN)).error?.message).toContain(UNPOST_FILED_TAIL);
  });
});

describe("D231 (0136) — description หลังเปลี่ยนใบ · ยกเลิกใบลดหนี้จากใบล่าสุด", () => {
  it("เปลี่ยนซ้ำ 2 รอบ เลขรูปแบบตั้งเองมี . และ / — จับแบบตัวอักษรตรง · ไม่พอกวงเล็บ · ยอด/VAT/วันที่ไม่ขยับ", async () => {
    // รูปแบบเลขตั้งเอง (D100) — "." ใน regex = อักขระใดก็ได้ · "(" "+" ตั้งไม่ได้ (PREFIX_RE / ด่าน SQL 0076) — unit test คุม
    must("ตั้งเลข", await cMain.rpc("fn_doc_numbering_save", {
      p_type: "bar_tax", p_entity: EA, p_next: null,
      p_cfg: { prefix: "B.T/", date_fmt: "YYMMDD", era: "ce", reset: "day", digits: 3, sep: ".", num_first: false },
    }));
    const fullTx = await fullTxOf(DN, S.taxN2);
    const before = await tx(fullTx);
    const r2 = String((must("เปลี่ยนรอบ 2", await replace(mgr, S.taxN2, BUYER)) as Row).tax_no);
    expect(r2).toMatch(/^B\.T\/\d{6}\.\d{3}$/);
    const r3 = String((must("เปลี่ยนรอบ 3", await replace(mgr, r2, BUYER2)) as Row).tax_no);
    expect(r3).toMatch(/^B\.T\/\d{6}\.\d{3}$/);
    const after = await tx(fullTx);
    // รอบ 3: เลขเดิม (r2) มี . / — ต้องเจอและแทนได้ · ท่อน "(ออกแทน r2)" ของรอบก่อน (replaces_no) ไม่ซ้อน
    expect(after.description).toBe(`ยอดขายบาร์ ${dmy(DN)} · โอน/QR · ${FULL_INVOICE_DESC_LABEL}${r3} (ออกแทน ${r2}) (บิล ${S.saleN})`);
    expect(after).toEqual({ ...before, contact_id: after.contact_id, contact_name: BUYER2.name, tax_invoice_no: r3, description: after.description });
    expect([n(after.base_amount), n(after.vat_amount), n(after.net_amount)]).toEqual([1000, 70, 1070]);
    S.taxN3 = r3;
  });

  it("คนแก้รายละเอียดเองแล้ว (ไม่มีเลขเดิม) — เปลี่ยนใบอีกรอบ = คงข้อความที่คนเขียน (ผู้คุม Q-a)", async () => {
    const fullTx = await fullTxOf(DN, S.taxN3);
    // ปุ่ม "แก้หมวด" ฝั่งบัญชีแก้ description ได้ (LOCKED_META_FIELDS) — ที่นี่จำลองด้วย admin
    must("แก้มือ", await admin().from("transactions").update({ description: "ทดสอบ D231 งานเลี้ยงบริษัท" })
      .eq("tenant_id", T.tenantId).eq("tx_id", fullTx));
    const r4 = String((must("เปลี่ยนรอบ 4", await replace(mgr, S.taxN3, BUYER)) as Row).tax_no);
    const after = await tx(fullTx);
    expect(after.tax_invoice_no).toBe(r4);
    expect(after.description).toBe("ทดสอบ D231 งานเลี้ยงบริษัท");
  });

  it("ยกเลิกใบลดหนี้: ใบเก่ากว่าไม่ได้ (บอกเลขใบที่ต้องยกเลิกก่อน · ตรงกับจอ) → ย้อนจากใบล่าสุดได้ทีละใบ", async () => {
    const rows = must("ใบลดหนี้", await admin().from("bar_credit_note").select(BAR_CN_COLS)
      .eq("tenant_id", T.tenantId).eq("entity_id", EA).eq("tax_no", S.taxF).eq("status", "ปกติ").order("id")) as unknown as Row[];
    const cns = rows.map(barCnFromRow);
    expect(cns.length).toBe(3); // positive control — 3 ใบปิดยอดของส่วน ข
    const [c1, c2, c3] = cns;
    // ใบแรก: ใบหลัง 2 ใบยังปกติ — ข้อความ SQL = ประโยคบนจอ (laterLiveCnNos เรียงล่าสุดก่อน)
    expect(laterLiveCnNos(cns, c1)).toEqual([c3.cnNo, c2.cnNo]);
    expect((await voidCn(mgr, c1.cnNo)).error?.message).toBe(cnVoidLaterText(laterLiveCnNos(cns, c1)));
    expect((await voidCn(mgr, c2.cnNo)).error?.message).toBe(cnVoidLaterText([c3.cnNo]));
    const st = async (no: string) =>
      (must("cn", await admin().from("bar_credit_note").select("status").eq("tenant_id", T.tenantId).eq("cn_no", no).single()) as Row).status;
    expect([await st(c1.cnNo), await st(c2.cnNo)]).toEqual(["ปกติ", "ปกติ"]);
    // ทิศกลับ: จากใบล่าสุดย้อนลงมา
    must("ยกเลิก c3", await voidCn(mgr, c3.cnNo));
    must("ยกเลิก c2", await voidCn(mgr, c2.cnNo));
    must("ยกเลิก c1", await voidCn(mgr, c1.cnNo));
    expect([await st(c1.cnNo), await st(c2.cnNo), await st(c3.cnNo)]).toEqual(["ยกเลิก", "ยกเลิก", "ยกเลิก"]);
  });
});
