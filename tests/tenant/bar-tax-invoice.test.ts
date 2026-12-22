import { describe, it, expect, beforeAll, afterAll } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { assertTestEnv, cleanupTestTenants, seedTenant, signIn, seedUser, admin, type Tenant } from "./harness";
import { ENTITY_HEADER } from "../../lib/shared/entityWorkspace";
import { vatFromGross } from "../../lib/bar/vat";
import { buyerError, normalizeTaxId } from "../../lib/bar/taxInvoice";
import { taxReportBundleFor } from "../../lib/accounting/reportLoaders";
import { formatDateBE } from "../../lib/accounting/calc";

/**
 * ใบกำกับภาษีเต็มรูปของบาร์ (D224 · migration 0132) — เทสบน DB จริง (ชั้นเดียวที่เห็น plpgsql · D79)
 *
 * 🚨 จุดที่ห้ามพลาด = VAT นับซ้ำ: บิลที่มีใบเต็มรูปต้องไม่อยู่ในแถวรวมของวัน (I1-I4 · แผน BAR_F2_PLAN ข้อ 5)
 * ★ ทุกข้อที่บล็อกมีคู่ตรงข้าม (ทำได้เมื่อควรได้) + ตรวจด้วย service role ว่าแถวไม่ขยับจริง
 * ★ ยิงด้วยผู้ใช้จริง (anon key + JWT) — service role bypass RLS/trigger ใช้แค่ seed/ตรวจผล
 * ★ ข้อมูลทดสอบทุกชิ้นขึ้นต้น "ทดสอบ D224" (ไม่ชนบิล "ทดสอบ D226-QA" ของเซสชันเทสเบราว์เซอร์)
 * ★ ข้อความลบคู่ค้าบนจอเป็นของ QA (D226) — ที่นี่ล็อกแค่ code 23503 (FK ทำงาน)
 */

const EA = "EID01"; // จด VAT (seedTenant)
const EB = "EID02"; // ไม่จด VAT
const h = (id: string) => ({ [ENTITY_HEADER]: id });
const ACC = "T-บัญชีบาร์ ทดสอบ D224";
const PERIOD = "2026-11";
const D1 = "2026-11-10"; // ออกเต็มรูป 1 ใบ → ลงบัญชี → ถอน → ยกเลิกใบ → ออกใหม่
const D2 = "2026-11-11"; // ทิศกลับ: ไม่มีใบเต็มรูปเลย
const D3 = "2026-11-12"; // ด่านบิล: ยกเลิกบิล/ย้ายวัน/เปลี่ยนวิธีรับเงิน + คู่ค้า
/** วันนี้ตามเวลาไทย — เลขอย่างย่อลงวันที่ "ตอนปิดบิล" (ไม่ใช่วันขาย) ⇒ เทสเลขชนต้องขายวันนี้ */
const D4 = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Bangkok" }).format(new Date());
const D4_KEY = D4.slice(2).replace(/-/g, ""); // YYMMDD (ค.ศ.)
/** วันที่ตามที่ ภพ.30 แสดง (ตัวจริง ไม่พิมพ์รูปแบบเอง) */
const onDay = (d: string) => (s: { date: string }) => s.date === formatDateBE(d, ".");

const BUYER = {
  name: "ทดสอบ D224 บริษัทผู้ซื้อ จำกัด",
  address: "ทดสอบ D224 99 ถนนทดสอบ กรุงเทพฯ 10110",
  tax_id: "0-1055-61234-56-7", // ขีดคั่นได้ (Q4) — RPC ตัดเหลือ 13 หลัก
  branch: "สำนักงานใหญ่",
};
const TAX13 = "0105561234567";

let T: Tenant;
let cMain: SupabaseClient;  // main · กิจการ A (จด VAT)
let cMainB: SupabaseClient; // main · กิจการ B (ไม่จด VAT)
let cStale: SupabaseClient; // main · แถบบนอยู่ B แต่ยิงของ A (แท็บค้าง)
let staff: SupabaseClient;  // พนักงานบาร์ (bar.write)
let mgr: SupabaseClient;    // หัวหน้าบาร์ (bar.config)

type Row = Record<string, unknown>;
const must = <T>(label: string, r: { data: T; error: { message: string } | null }): T => {
  if (r.error) throw new Error(`${label}: ${r.error.message}`);
  return r.data;
};
const n = (v: unknown) => Number(v);

const MENUS: Record<number, string> = { 100: "T-M100", 350: "T-M350", 1070: "T-M1070", 0: "T-M100" };
/** ปิดบิล 1 ใบผ่าน RPC จริง (ยอด = ราคา · 0 = ของแถม) */
async function sell(c: SupabaseClient, e: string, date: string, price: number, method = "โอน/QR") {
  const line = price === 0
    ? { menu_id: MENUS[0], menu_name: "ทดสอบ D224 แถม", qty: 1, price: 100, line_discount: 0, is_comp: true, amount: 0 }
    : { menu_id: MENUS[price], menu_name: `ทดสอบ D224 เมนู ${price}`, qty: 1, price, line_discount: 0, is_comp: false, amount: price };
  const r = must(`ขาย ${e} ${date} ${price}`, await c.rpc("fn_bar_quick_sale", {
    p_entity: e, p_items: [line], p_method: method, p_business_date: date,
  })) as { sale_no: string; rcpt_no: string | null };
  return r;
}
const issue = (c: SupabaseClient, sale: string, buyer: Row = BUYER, save = true, e = EA) =>
  c.rpc("fn_bar_issue_tax_invoice", { p_entity: e, p_sale_no: sale, p_buyer: buyer, p_save_customer: save });
const voidInv = (c: SupabaseClient, taxNo: string, reason: string | null = "ทดสอบ D224 พิมพ์ชื่อผิด") =>
  c.rpc("fn_bar_void_tax_invoice", { p_entity: EA, p_tax_no: taxNo, p_reason: reason });
const post = (c: SupabaseClient, date: string) =>
  c.rpc("fn_bar_post_day", { p_entity: EA, p_date: date, p_account: ACC });
const unpost = (c: SupabaseClient, date: string) =>
  c.rpc("fn_bar_unpost_day", { p_entity: EA, p_date: date });

async function invoices(sale: string) {
  return must("อ่านใบ", await admin().from("bar_tax_invoice").select("*")
    .eq("tenant_id", T.tenantId).eq("entity_id", EA).eq("sale_no", sale).order("id")) as Row[];
}
/** แถวบัญชีของการลงบัญชีปกติวันนั้น (ตาม bar_post.tx_ids) */
async function postedRows(date: string) {
  const p = must("อ่าน bar_post", await admin().from("bar_post").select("tx_ids, totals")
    .eq("tenant_id", T.tenantId).eq("entity_id", EA).eq("post_date", date).eq("status", "ปกติ")
    .maybeSingle()) as { tx_ids: string[]; totals: Row } | null;
  if (!p) return { post: null, rows: [] as Row[] };
  const rows = must("อ่านแถวบัญชี", await admin().from("transactions").select("*")
    .eq("tenant_id", T.tenantId).in("tx_id", p.tx_ids).order("tx_id")) as Row[];
  return { post: p, rows };
}
async function billsOfDay(date: string) {
  return must("อ่านบิลของวัน", await admin().from("bar_sale").select("sale_no, grand_total, status")
    .eq("tenant_id", T.tenantId).eq("entity_id", EA).eq("business_date", date).eq("status", "ปกติ")) as Row[];
}
const sum = (rows: Row[], k: string) => Math.round(rows.reduce((s, r) => s + n(r[k]), 0) * 100) / 100;
const agg = (rows: Row[]) => rows.filter((r) => r.contact_id == null);
const full = (rows: Row[]) => rows.filter((r) => r.contact_id != null);
/** จำนวนบิลในแถวรวม — อ่านจาก totals ตามวิธีรับเงิน (คีย์ full แยกต่างหาก) */
const aggBills = (totals: Row) =>
  Object.entries(totals).filter(([k]) => k !== "full").reduce((s, [, v]) => s + n((v as Row).bills), 0);

// เก็บไว้ใช้ข้ามข้อ
const S: Record<string, string> = {};
let firstTaxNo = "";

beforeAll(async () => {
  assertTestEnv();
  await cleanupTestTenants();
  T = await seedTenant("bartax");
  const db = admin();
  const b = { tenant_id: T.tenantId, entity_id: EA };
  const ok = (l: string, r: { error: { message: string } | null }) => {
    if (r.error) throw new Error(`seed ${l}: ${r.error.message}`);
  };
  ok("กิจการ B", await db.from("entities").insert({
    tenant_id: T.tenantId, entity_id: EB, name: "ทดสอบ D224 กิจการไม่จด VAT", is_vat: false,
  }));
  for (const e of [EA, EB]) {
    ok(`หมวด ${e}`, await db.from("bar_category").insert({
      tenant_id: T.tenantId, entity_id: e, category_id: "T-cat", name: "ทดสอบ D224 หมวด", sort: 1, is_system: false,
    }));
    ok(`เมนู ${e}`, await db.from("bar_menu").insert([100, 350, 1070].map((p) => ({
      tenant_id: T.tenantId, entity_id: e, menu_id: MENUS[p], name: `ทดสอบ D224 เมนู ${p}`, price: p, category_id: "T-cat",
    }))));
  }
  ok("บัญชีเงิน", await db.from("bank_accounts").insert({
    tenant_id: T.tenantId, account_id: "T-ACC-D224", account_name: ACC, entity_ids: [EA], opening_balance: 0,
  }));
  // คู่ค้าเดิม: เลขภาษีพิมพ์มีขีด + สาขาว่าง (= สนญ.) — ออกใบด้วย "สำนักงานใหญ่" ต้องใช้ตัวนี้ ไม่สร้างซ้ำ
  ok("คู่ค้าเดิม", await db.from("contacts").insert([
    { ...b, contact_id: "T-C-OLD", name: "ทดสอบ D224 คู่ค้าเดิม", tax_id: "0-1055-59999-99-1", branch: null,
      address: "ทดสอบ D224 ที่อยู่เดิม", contact_type: "ลูกค้า", roles: ["ลูกค้า"] },
    { ...b, contact_id: "T-C-NAME", name: "ทดสอบ D224 ชื่อชน", tax_id: "0105550000001", branch: null,
      address: "ทดสอบ D224", contact_type: "ลูกค้า", roles: ["ลูกค้า"] },
    { ...b, contact_id: "T-C-FREE", name: "ทดสอบ D224 คู่ค้าไม่มีใครอ้าง", tax_id: null, branch: null,
      address: null, contact_type: "ลูกค้า", roles: ["ลูกค้า"] },
  ]));
  // ลูกค้าบาร์ (บิลที่ผูกลูกค้า → ออกใบแล้วอัปเดต 4 ช่องของลูกค้าเดิม)
  ok("ลูกค้าบาร์", await db.from("bar_customer").insert({ ...b, customer_id: "T-BC1", name: "ทดสอบ D224 ลูกค้าประจำ" }));

  cMain = await signIn(T, h(EA));
  cMainB = await signIn(T, h(EB));
  cStale = await signIn(T, h(EB));
  staff = (await seedUser(T, "bar", h(EA))).client;
  mgr = (await seedUser(T, "bar_manager", h(EA))).client;

  // D1: 3 บิล · D2: 3 บิล (ไม่มีใบเต็มรูป)
  S.d1a = (await sell(staff, EA, D1, 100)).sale_no;
  S.d1b = (await sell(staff, EA, D1, 350)).sale_no;
  S.d1c = (await sell(staff, EA, D1, 1070)).sale_no;
  for (const p of [100, 350, 1070]) await sell(staff, EA, D2, p);
}, 240_000);

afterAll(async () => {
  await cleanupTestTenants();
}, 120_000);

describe("ออกใบ + ลงบัญชีแยกแถว (I1-I4)", () => {
  it("พนักงานบาร์ออกใบได้ · ลงวันที่ = วันขาย · ยอด/VAT ตามสูตร B11 · ผู้ซื้อแช่ไว้ · ผูกคู่ค้า+อย่างย่อ", async () => {
    const r = must("ออกใบ", await issue(staff, S.d1c)) as Row;
    firstTaxNo = String(r.tax_no);
    expect(firstTaxNo).toBe("BT261110-001"); // ค่าปริยาย BT + YYMMDD (วันขาย · ค.ศ.) + -NNN
    expect(r.created_contact).toBe(true);
    const [inv] = await invoices(S.d1c);
    const v = vatFromGross(1070);
    expect(inv).toMatchObject({
      status: "ปกติ", issue_date: D1, buyer_name: BUYER.name, buyer_address: BUYER.address,
      buyer_tax_id: TAX13, buyer_branch: "สำนักงานใหญ่", contact_id: r.contact_id, replaces_no: null,
    });
    expect([n(inv.gross), n(inv.base), n(inv.vat)]).toEqual([1070, v.base, v.vat]);
    expect([n(inv.base), n(inv.vat)]).toEqual([1000, 70]);
    const sale = must("บิล", await admin().from("bar_sale").select("rcpt_no").eq("tenant_id", T.tenantId)
      .eq("entity_id", EA).eq("sale_no", S.d1c).single()) as Row;
    expect(inv.abbr_no).toBe(sale.rcpt_no);
    const c = must("คู่ค้าใหม่", await admin().from("contacts").select("*").eq("tenant_id", T.tenantId)
      .eq("contact_id", r.contact_id as string).single()) as Row;
    expect(c).toMatchObject({ name: BUYER.name, tax_id: TAX13, branch: "สำนักงานใหญ่", entity_id: EA });
  });

  it("🚨 บิลเดิมออกซ้ำไม่ได้ (มีใบปกติอยู่แล้ว)", async () => {
    const { error } = await issue(staff, S.d1c);
    expect(error?.message).toMatch(/ออกใบกำกับภาษีเต็มรูปไปแล้ว/);
    expect((await invoices(S.d1c)).length).toBe(1);
  });

  it("ลงบัญชี → แถวรวม 1 (2 บิล) + แถวเต็มรูป 1 · I1 ยอดเท่าเดิม · I2 บิลนับครั้งเดียว · I4 VAT ตรงใบ", async () => {
    must("ลงบัญชี", await post(mgr, D1));
    const { post: p, rows } = await postedRows(D1);
    const bills = await billsOfDay(D1);
    expect(rows.length).toBe(2);
    // I1
    expect(sum(rows, "net_amount")).toBe(sum(bills, "grand_total"));
    expect(sum(rows, "net_amount")).toBe(1520);
    // I2
    const fullRows = full(rows);
    expect(aggBills(p!.totals) + fullRows.length).toBe(bills.length);
    expect(aggBills(p!.totals)).toBe(2);
    // แถวรวม = พฤติกรรมเดิม (ไม่มีคู่ค้า · ช่วงเลขอย่างย่อ)
    const [a] = agg(rows);
    expect(n(a.net_amount)).toBe(450);
    expect(n(a.vat_amount)).toBe(vatFromGross(450).vat);
    expect(a.source).toBe("bar");
    // I4 — แถวเต็มรูป = ค่าบนใบ
    const [f] = fullRows;
    const [inv] = await invoices(S.d1c);
    expect(f).toMatchObject({
      type: "รายรับ", contact_id: inv.contact_id, contact_name: BUYER.name,
      tax_invoice_no: firstTaxNo, tax_invoice_date: D1, transaction_date: D1, source: "bar", status: "ปกติ",
    });
    expect([n(f.net_amount), n(f.amount_after_discount), n(f.vat_amount)]).toEqual([n(inv.gross), n(inv.base), n(inv.vat)]);
    const fullKey = (p!.totals.full as Row[]) ?? [];
    expect(fullKey.map((x) => x.tax_no)).toEqual([firstTaxNo]);
  });

  it("ทิศกลับ: วันที่ไม่มีใบเต็มรูป = แถวรวมแถวเดียวเหมือนเดิม · totals ไม่มีคีย์ full", async () => {
    must("ลงบัญชี D2", await post(mgr, D2));
    const { post: p, rows } = await postedRows(D2);
    expect(rows.length).toBe(1);
    expect(rows[0].contact_id).toBeNull();
    expect(n(rows[0].net_amount)).toBe(1520);
    expect(n(rows[0].vat_amount)).toBe(vatFromGross(1520).vat);
    expect(aggBills(p!.totals)).toBe(3);
    expect("full" in p!.totals).toBe(false);
  });

  it("ภพ.30 (ตัวโหลดจริง): แถวผู้ซื้อมีชื่อ/เลขภาษี/สนญ. · I3 ฐานต่างจากไม่แยกไม่เกิน 0.01 (ไม่ได้นับซ้ำ)", async () => {
    const bundle = await taxReportBundleFor(cMain, PERIOD, EA);
    const sales = bundle.taxReport.sales;
    const buyerRow = sales.find((s) => s.invoiceNo === firstTaxNo);
    expect(buyerRow).toMatchObject({ name: BUYER.name, taxId: TAX13, isHQMark: "/", branchMark: "", amount: 1000, vat: 70 });
    // I3 — D1 กับ D2 ยอดขายเท่ากัน (1520) ต่างกันแค่ D1 แยก 1 กลุ่ม ⇒ ฐานต่างกันได้ไม่เกิน 0.01
    const d1 = sales.filter(onDay(D1)).reduce((t, s) => t + s.amount, 0);
    const d2 = sales.filter(onDay(D2)).reduce((t, s) => t + s.amount, 0);
    expect(sales.filter(onDay(D1)).length).toBe(2); // positive control — แถวรวม + แถวผู้ซื้อ
    expect(d2).toBeCloseTo(1520 - vatFromGross(1520).vat, 2);
    expect(Math.abs(d1 - d2)).toBeLessThanOrEqual(0.01 + 1e-9);
    // นับซ้ำจะโตเท่าฐานของบิล (1,000) — แยกสองกรณีออกจากกันชัด
    expect(Math.abs(d1 - d2)).toBeLessThan(1);
  });
});

describe("วันที่ลงบัญชีแล้ว — ออก/ยกเลิกไม่ได้ · ถอนก่อนแล้วทำได้", () => {
  it("🚨 ออกใบให้บิลของวันที่ลงบัญชีแล้ว = บล็อก (ไม่งั้นบิลอยู่ทั้งแถวรวมและใบเต็มรูป)", async () => {
    const { error } = await issue(staff, S.d1b);
    expect(error?.message).toMatch(/ลงบัญชีไปแล้ว — ถอนการลงบัญชีวันนั้นก่อน/);
    expect(await invoices(S.d1b)).toEqual([]);
  });

  it("🚨 ยกเลิกใบของวันที่ลงบัญชีแล้ว = บล็อก (หัวหน้าบาร์ก็ไม่ได้)", async () => {
    const { error } = await voidInv(mgr, firstTaxNo);
    expect(error?.message).toMatch(/ลงบัญชีไปแล้ว/);
    expect((await invoices(S.d1c))[0].status).toBe("ปกติ");
  });

  it("ถอนบัญชี → ทั้งแถวรวมและแถวเต็มรูปหายจาก ภพ.30", async () => {
    const before = (await postedRows(D1)).rows.map((r) => r.tx_id as string);
    must("ถอน", await unpost(mgr, D1));
    const st = must("สถานะแถว", await admin().from("transactions").select("status")
      .eq("tenant_id", T.tenantId).in("tx_id", before)) as Row[];
    expect(st.map((r) => r.status)).toEqual(["ยกเลิก", "ยกเลิก"]);
    const sales = (await taxReportBundleFor(cMain, PERIOD, EA)).taxReport.sales;
    expect(sales.filter(onDay(D1))).toEqual([]);
    expect(sales.filter(onDay(D2)).length).toBe(1); // positive control — วันอื่นยังอยู่ (ตัวกรองวันที่ใช้ได้จริง)
  });

  it("สิทธิ์ยกเลิกใบ: พนักงานบาร์ไม่ได้ · เหตุผลว่างไม่ได้ · หัวหน้าบาร์ได้ (แถวไม่ถูกลบ)", async () => {
    expect((await voidInv(staff, firstTaxNo)).error?.message).toMatch(/ไม่มีสิทธิ์/);
    expect((await voidInv(mgr, firstTaxNo, "  ")).error?.message).toMatch(/ต้องระบุเหตุผล/);
    expect((await invoices(S.d1c))[0].status).toBe("ปกติ");
    must("ยกเลิกใบ", await voidInv(mgr, firstTaxNo));
    const [inv] = await invoices(S.d1c);
    expect(inv).toMatchObject({ status: "ยกเลิก", void_reason: "ทดสอบ D224 พิมพ์ชื่อผิด" });
    expect(inv.voided_at).toBeTruthy();
    expect((await voidInv(mgr, firstTaxNo)).error?.message).toMatch(/ถูกยกเลิกไปแล้ว/);
  });

  it("ใบยกเลิกแล้ว → ลงบัญชี → บิลกลับเข้าแถวรวม (3 บิล) · ยอดเท่าเดิม", async () => {
    must("ลงใหม่", await post(mgr, D1));
    const { post: p, rows } = await postedRows(D1);
    expect(rows.length).toBe(1);
    expect(n(rows[0].net_amount)).toBe(1520);
    expect(aggBills(p!.totals)).toBe(3);
  });

  it("ถอน → ออกใหม่ได้เลขใหม่ (เลขเก่าไม่ใช้ซ้ำ) · อ้าง 'ออกแทน' ใบเดิม · ลงใหม่ แถวเต็มรูปกลับมา", async () => {
    must("ถอน", await unpost(mgr, D1));
    const r = must("ออกใหม่", await issue(staff, S.d1c)) as Row;
    expect(r.tax_no).not.toBe(firstTaxNo);
    expect(r.created_contact).toBe(false); // คู่ค้าเดิม (เลขภาษี+สาขาตรง)
    const invs = await invoices(S.d1c);
    expect(invs.map((i) => i.status)).toEqual(["ยกเลิก", "ปกติ"]);
    expect(invs[1].replaces_no).toBe(firstTaxNo);
    must("ลงใหม่", await post(mgr, D1));
    const { rows } = await postedRows(D1);
    expect(full(rows).map((x) => x.tax_invoice_no)).toEqual([r.tax_no]);
    expect(sum(rows, "net_amount")).toBe(1520);
  });
});

describe("ด่านออกใบ", () => {
  it("🚨 กิจการไม่จด VAT ออกไม่ได้", async () => {
    const s = await sell(cMainB, EB, D3, 350);
    const { error } = await issue(cMainB, s.sale_no, BUYER, true, EB);
    expect(error?.message).toMatch(/ไม่ได้จด VAT/);
    const { count } = await admin().from("bar_tax_invoice").select("*", { count: "exact", head: true })
      .eq("tenant_id", T.tenantId).eq("entity_id", EB);
    expect(count).toBe(0);
  });

  it("แท็บค้างกิจการเก่า (แถบบนอยู่ B ยิงของ A) = บล็อก", async () => {
    const s = await sell(staff, EA, D3, 100);
    const { error } = await issue(cStale, s.sale_no);
    expect(error).not.toBeNull();
    expect(await invoices(s.sale_no)).toEqual([]);
  });

  it.each([
    ["ชื่อ", { ...BUYER, name: "  " }],
    ["ที่อยู่", { ...BUYER, address: "" }],
    ["เลขภาษีไม่ครบ 13", { ...BUYER, tax_id: "010556123456" }],
    ["เลขภาษีมีตัวอักษร", { ...BUYER, tax_id: "01055612345AB" }],
    ["สาขา 4 หลัก", { ...BUYER, branch: "0001" }],
  ])("ข้อมูลผู้ซื้อขาด/ผิด: %s → ข้อความเดียวกับฝั่งจอ (buyerError)", async (_l, buyer) => {
    const msg = buyerError({ name: buyer.name, address: buyer.address, taxId: normalizeTaxId(buyer.tax_id), branch: buyer.branch });
    expect(msg).not.toBeNull();
    const s = await sell(staff, EA, D3, 100);
    const { error } = await issue(staff, s.sale_no, buyer);
    expect(error?.message).toBe(msg);
    expect(await invoices(s.sale_no)).toEqual([]);
  });

  it("บิลยอด 0 (ของแถมทั้งบิล) ออกไม่ได้", async () => {
    const s = await sell(staff, EA, D3, 0);
    expect((await issue(staff, s.sale_no)).error?.message).toMatch(/ยอด 0 บาท/);
  });

  it("บิลที่ยังเปิด / ไม่มีบิลนี้ = บล็อก", async () => {
    const o = must("เปิดบิล", await staff.rpc("fn_bar_open_sale", { p_entity: EA, p_tab_name: "ทดสอบ D224 โต๊ะ" })) as Row;
    expect((await issue(staff, String(o.sale_no))).error?.message).toMatch(/ปิดบิลก่อน/);
    expect((await issue(staff, "ไม่มีบิลนี้")).error?.message).toMatch(/ไม่พบบิล/);
  });
});

describe("ด่านบิลที่มีใบเต็มรูป (fn_bar_void_sale · fn_bar_edit_sale)", () => {
  let sale = "";
  let taxNo = "";
  beforeAll(async () => {
    sale = (await sell(staff, EA, D3, 350)).sale_no;
    taxNo = String((must("ออกใบ", await issue(staff, sale)) as Row).tax_no);
  });

  it("🚨 ยกเลิกบิลที่มีใบปกติ = บล็อก · บอกเลขใบ", async () => {
    const { error } = await mgr.rpc("fn_bar_void_sale", { p_entity: EA, p_sale_no: sale, p_reason: "ทดสอบ D224" });
    expect(error?.message).toMatch(new RegExp(`ใบกำกับภาษีเต็มรูปเลขที่ ${taxNo}`));
    const s = must("บิล", await admin().from("bar_sale").select("status").eq("tenant_id", T.tenantId)
      .eq("entity_id", EA).eq("sale_no", sale).single()) as Row;
    expect(s.status).toBe("ปกติ");
  });

  it("🚨 ย้ายวันขาย = บล็อก · เปลี่ยนวิธีรับเงิน (วันเดิม) = ได้", async () => {
    const mv = await mgr.rpc("fn_bar_edit_sale", { p_entity: EA, p_sale_no: sale, p_business_date: "2026-11-09", p_method: "โอน/QR" });
    expect(mv.error?.message).toMatch(/ใบกำกับภาษีเต็มรูป/);
    const ok = await mgr.rpc("fn_bar_edit_sale", { p_entity: EA, p_sale_no: sale, p_business_date: D3, p_method: "เงินสด" });
    expect(ok.error).toBeNull();
    const s = must("บิล", await admin().from("bar_sale").select("business_date, method").eq("tenant_id", T.tenantId)
      .eq("entity_id", EA).eq("sale_no", sale).single()) as Row;
    expect(s).toEqual({ business_date: D3, method: "เงินสด" });
  });

  it("ยกเลิกใบก่อน → ยกเลิกบิลได้ (ทิศกลับ)", async () => {
    must("ยกเลิกใบ", await voidInv(mgr, taxNo));
    must("ยกเลิกบิล", await mgr.rpc("fn_bar_void_sale", { p_entity: EA, p_sale_no: sale, p_reason: "ทดสอบ D224" }));
  });
});

describe("คู่ค้า (contacts) + ลูกค้าบาร์", () => {
  it("เลขภาษี+สาขาตรงคู่ค้าเดิม (เลขมีขีด · สาขาว่าง = สนญ.) → ใช้ตัวเดิม ไม่สร้างใหม่", async () => {
    const s = await sell(staff, EA, D3, 100);
    const r = must("ออก", await issue(staff, s.sale_no, {
      name: "ทดสอบ D224 คู่ค้าเดิม", address: "ทดสอบ D224 ที่อยู่ใหม่", tax_id: "0105559999991", branch: "สำนักงานใหญ่",
    })) as Row;
    expect(r).toMatchObject({ contact_id: "T-C-OLD", created_contact: false });
  });

  it("สาขาต่างกัน = คู่ค้าคนละตัว (สร้างใหม่)", async () => {
    const s = await sell(staff, EA, D3, 100);
    const r = must("ออก", await issue(staff, s.sale_no, {
      name: "ทดสอบ D224 คู่ค้าเดิม สาขา 2", address: "ทดสอบ D224", tax_id: "0105559999991", branch: "00002",
    })) as Row;
    expect(r.created_contact).toBe(true);
    expect(r.contact_id).not.toBe("T-C-OLD");
  });

  it("🚨 ชื่อชนคู่ค้าเดิมแต่เลขภาษีต่าง → error ไทย · ไม่มีใบ", async () => {
    const s = await sell(staff, EA, D3, 100);
    const { error } = await issue(staff, s.sale_no, {
      name: "ทดสอบ D224 ชื่อชน", address: "ทดสอบ D224", tax_id: "0105550000002", branch: "",
    });
    expect(error?.message).toMatch(/มีในทะเบียนคู่ค้าแล้วแต่เลขภาษีไม่ตรง/);
    expect(await invoices(s.sale_no)).toEqual([]);
  });

  it("บิลผูกลูกค้าบาร์ + ติ๊กบันทึก → อัปเดต 4 ช่องของลูกค้าเดิม · ขาจร → สร้างลูกค้าใหม่ผูกบิล · ไม่ติ๊ก = ไม่แตะ", async () => {
    const withCust = must("ขาย", await staff.rpc("fn_bar_quick_sale", {
      p_entity: EA, p_method: "โอน/QR", p_business_date: D3, p_customer: "T-BC1",
      p_items: [{ menu_id: "T-M100", menu_name: "ทดสอบ D224 เมนู 100", qty: 1, price: 100, line_discount: 0, is_comp: false, amount: 100 }],
    })) as Row;
    const r1 = must("ออก", await issue(staff, String(withCust.sale_no))) as Row;
    expect(r1.customer_id).toBe("T-BC1");
    const c1 = must("ลูกค้า", await admin().from("bar_customer").select("name, address, tax_id, branch")
      .eq("tenant_id", T.tenantId).eq("entity_id", EA).eq("customer_id", "T-BC1").single()) as Row;
    expect(c1).toEqual({ name: BUYER.name, address: BUYER.address, tax_id: TAX13, branch: "สำนักงานใหญ่" });

    const walk = await sell(staff, EA, D3, 100);
    const r2 = must("ออกขาจร", await issue(staff, walk.sale_no)) as Row;
    expect(String(r2.customer_id)).toMatch(/^BC-S\d{5}$/);
    const s2 = must("บิล", await admin().from("bar_sale").select("customer_id").eq("tenant_id", T.tenantId)
      .eq("entity_id", EA).eq("sale_no", walk.sale_no).single()) as Row;
    expect(s2.customer_id).toBe(r2.customer_id);

    const nosave = await sell(staff, EA, D3, 100);
    const r3 = must("ไม่บันทึก", await issue(staff, nosave.sale_no, BUYER, false)) as Row;
    expect(r3.customer_id).toBeNull();
  });

  it("ลบคู่ค้าที่ใบอ้างอยู่ → 23503 (FK ทำงาน) · คู่ค้าที่ไม่มีใครอ้าง → ลบได้", async () => {
    const used = (await invoices(S.d1c))[1].contact_id as string;
    const del = await cMain.from("contacts").delete().eq("contact_id", used).select("contact_id");
    expect(del.error?.code).toBe("23503");
    const still = must("ยังอยู่", await admin().from("contacts").select("contact_id").eq("tenant_id", T.tenantId)
      .eq("contact_id", used)) as Row[];
    expect(still.length).toBe(1);
    const free = await cMain.from("contacts").delete().eq("contact_id", "T-C-FREE").select("contact_id");
    expect(free.error).toBeNull();
    expect(free.data?.length).toBe(1);
  });
});

describe("เลขชุด bar_tax ใช้ทะเบียนร่วมกับอย่างย่อ (D100)", () => {
  it("ตั้งรูปแบบ bar_tax ให้เหมือนอย่างย่อเป๊ะ (BRYYMMDD-NNN) → เลขใบไม่ชนเลขอย่างย่อของวันนั้น", async () => {
    must("ตั้งเลข", await cMain.rpc("fn_doc_numbering_save", {
      p_type: "bar_tax", p_entity: EA, p_next: null,
      p_cfg: { prefix: "BR", date_fmt: "YYMMDD", era: "ce", reset: "day", digits: 3, sep: "-", num_first: false },
    }));
    const a = await sell(staff, EA, D4, 100);
    const b = await sell(staff, EA, D4, 350);
    expect(a.rcpt_no).toMatch(new RegExp(`^BR${D4_KEY}-\\d{3}$`));
    const r = must("ออก", await issue(staff, b.sale_no)) as Row;
    expect(String(r.tax_no)).toMatch(new RegExp(`^BR${D4_KEY}-\\d{3}$`));
    expect([a.rcpt_no, b.rcpt_no]).not.toContain(r.tax_no);
    // บิลถัดไปก็ต้องข้ามเลขที่ใบเต็มรูปใช้ไปแล้ว
    const c = await sell(staff, EA, D4, 100);
    expect([a.rcpt_no, b.rcpt_no, r.tax_no]).not.toContain(c.rcpt_no);
  });
});

describe("🚨 ล็อกแถวบัญชีของบาร์ (trigger trg_bar_tx_guard · source='bar' เท่านั้น)", () => {
  let aggTx = "";
  let fullTx = "";
  let uiTx = "";
  beforeAll(async () => {
    const { rows } = await postedRows(D1);
    aggTx = agg(rows)[0].tx_id as string;
    fullTx = full(rows)[0].tx_id as string;
    uiTx = "T-TX-D224-UI";
    const r = await admin().from("transactions").insert({
      tenant_id: T.tenantId, entity_id: EA, tx_id: uiTx, transaction_date: D1, type: "รายจ่าย",
      account_name: ACC, category: "ทดสอบ D224", description: "ทดสอบ D224 บิลปกติ",
      base_amount: 50, amount_after_discount: 50, net_amount: 50, status: "ปกติ", source: "ui",
    });
    if (r.error) throw new Error(`บิล ui: ${r.error.message}`);
  });
  const row = async (id: string) => must("แถว", await admin().from("transactions").select("*")
    .eq("tenant_id", T.tenantId).eq("tx_id", id).single()) as Row;

  it("ยกเลิกจากค้นบิล (fn_void_transaction) = error ไทย · แถวรวมและแถวเต็มรูปไม่ขยับ", async () => {
    for (const id of [aggTx, fullTx]) {
      const { error } = await cMain.rpc("fn_void_transaction", { p_tx_id: id });
      expect(error?.message).toMatch(/บิลสรุปยอดขายบาร์ แก้ยอด\/วันที่\/สถานะ\/ภาษีจากฝั่งบัญชีไม่ได้/);
      expect((await row(id)).status).toBe("ปกติ");
    }
  });

  it("แก้ยอด/วันที่/เลขใบกำกับ ตรง = error · ลบตรง = error", async () => {
    for (const patch of [{ net_amount: 1 }, { transaction_date: "2026-11-01" }, { tax_invoice_no: "X" }, { vat_amount: 0 }]) {
      const { error } = await cMain.from("transactions").update(patch).eq("tx_id", fullTx);
      expect(error?.message, JSON.stringify(patch)).toMatch(/บิลสรุปยอดขายบาร์/);
    }
    const del = await cMain.from("transactions").delete().eq("tx_id", aggTx);
    expect(del.error?.message).toMatch(/บิลสรุปยอดขายบาร์ลบจากฝั่งบัญชีไม่ได้/);
    const f = await row(fullTx);
    expect([n(f.net_amount), f.transaction_date, f.tax_invoice_no]).toEqual([1070, D1, f.tax_invoice_no]);
    expect((await row(aggTx)).status).toBe("ปกติ");
  });

  it("แก้หมวด/รายละเอียด ได้ (ทิศกลับ)", async () => {
    const { error } = await cMain.from("transactions")
      .update({ category: "ทดสอบ D224 หมวดใหม่", description: "ทดสอบ D224 แก้คำอธิบาย" }).eq("tx_id", aggTx);
    expect(error).toBeNull();
    expect((await row(aggTx)).category).toBe("ทดสอบ D224 หมวดใหม่");
  });

  it("เปลี่ยนชื่อบัญชีเงิน (fn_rename_bank_account) ได้ — แถวบาร์ตามไปด้วย", async () => {
    const NEW = `${ACC} ใหม่`;
    must("เปลี่ยนชื่อ", await cMain.rpc("fn_rename_bank_account", { p_old: ACC, p_new: NEW }));
    expect((await row(fullTx)).account_name).toBe(NEW);
    must("เปลี่ยนกลับ", await cMain.rpc("fn_rename_bank_account", { p_old: NEW, p_new: ACC }));
    expect((await row(fullTx)).account_name).toBe(ACC);
  });

  it("แถว source='ui' แก้ยอด/ยกเลิกได้เหมือนเดิม (ล็อกแค่แถวบาร์)", async () => {
    expect((await cMain.from("transactions").update({ net_amount: 60 }).eq("tx_id", uiTx)).error).toBeNull();
    expect(n((await row(uiTx)).net_amount)).toBe(60);
    must("ยกเลิก", await cMain.rpc("fn_void_transaction", { p_tx_id: uiTx }));
    expect((await row(uiTx)).status).toBe("ยกเลิก");
  });

  it("ถอน/ลงใหม่จากบาร์ยังทำได้ (RPC definer ไม่โดนล็อก)", async () => {
    must("ถอน", await unpost(mgr, D1));
    expect((await row(fullTx)).status).toBe("ยกเลิก");
    must("ลงใหม่", await post(mgr, D1));
    expect(sum((await postedRows(D1)).rows, "net_amount")).toBe(1520);
  });
});

describe("🚨 ทางลบที่ถูกต้องต้องไม่พัง (เงื่อนไขผู้คุมข้อ 1)", () => {
  it("fn_mig_truncate (restore:tenant · เก็บกวาด test:tenant) ลบ tenant ที่มีแถวบาร์ลงบัญชีแล้ว + ใบเต็มรูปได้ครบ", async () => {
    const db = admin();
    const before = await db.from("transactions").select("*", { count: "exact", head: true })
      .eq("tenant_id", T.tenantId).eq("source", "bar");
    expect(before.count).toBeGreaterThan(0); // positive control — มีแถวบาร์อยู่จริง
    const { error } = await db.rpc("fn_mig_truncate", { p_tenant: T.tenantId });
    expect(error).toBeNull();
    for (const t of ["transactions", "bar_tax_invoice", "bar_post", "bar_sale", "contacts"]) {
      const { count } = await db.from(t).select("*", { count: "exact", head: true }).eq("tenant_id", T.tenantId);
      expect(count, t).toBe(0);
    }
  });
});
