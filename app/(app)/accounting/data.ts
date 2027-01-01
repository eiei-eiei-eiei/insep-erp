import "server-only";
import { forwardCatsOf, FORWARD_CAT_KIND } from "@/lib/accounting/forwardCats";
import { createClient } from "@/lib/supabase/server";
import {
  taxReport,
  whtReport,
  dashboardData,
  dashboardDataRange,
  previousVat,
  type Tx,
  type TaxSummaryRow,
} from "@/lib/accounting/calc";
import {
  accountBalances,
  balancesInRange,
  type LedgerTx,
  type AccountMeta,
  type StatementRange,
} from "@/lib/accounting/ledger";
import { ADVANCE_TYPE, ADVANCE_REFUND_TYPE, type AdvanceRow } from "@/lib/accounting/advance";
import { TX_COLS, txBase, type TxBuilder, fetchAllTransactions, loadContactMap, loadIssuedTxIds, statementFor, taxReportBundleFor, missingInvoicesFor } from "@/lib/accounting/reportLoaders";
import { fetchAllRows, fetchUpTo } from "@/lib/shared/paginate";
import { BILL_LIST_CAP, billTextOrFilter, checkIsoRange } from "@/lib/accounting/billSearch";
import { itemHistoryFor } from "@/lib/accounting/itemHistory";
import { mustRead } from "@/lib/shared/dbError";
import { netLine } from "@/lib/accounting/priceHistory";
import { PRICE_CHECK_TYPE, billTotals, type BillTotalInput } from "@/lib/accounting/billTotals";
import { bangkokDateISO } from "@/lib/shared/datetime";
import { readTodo } from "@/lib/accounting/todo";
import { getTenantPlan } from "@/lib/shared/tenant-plan";
import { hasModule } from "@/lib/shared/workspaces";
import { taxDueBoard } from "@/lib/accounting/taxPay";
import { TAX_KINDS, toFilingMethod, type TaxFilingRow } from "@/lib/accounting/taxFiling";
import { isActiveCert, type FilingRowLite, type TxDateLite } from "@/lib/accounting/whtCancel";

async function db() {
  return createClient();
}

/**
 * ★ D141 รอบ 6 — TX_COLS · fetchAllTransactions · loadContactMap ย้ายไป lib/accounting/reportLoaders.ts
 *   (Claude connector ใช้ตัวโหลดชุดเดียวกัน) · ไฟล์นี้เรียกต่อด้วย client ที่อ่านจากคุกกี้
 */

/** ข้อมูลตั้งต้นหน้าบัญชี (dropdowns + role) */
export async function getBootstrap() {
  const supabase = await db();
  const [{ data: user }, entities, accounts, settings, contacts, materials, plan] = await Promise.all([
    supabase.auth.getUser(),
    supabase
      .from("entities")
      .select("entity_id, name, excise_id, is_vat, name_eng, tax_id, branch, address, phone, bank_line")
      .order("entity_id"),
    supabase.from("bank_accounts").select("account_id, account_name, entity_ids, opening_balance, kind, active").order("account_name"),
    supabase.from("app_settings").select("kind, value, sort").order("sort"),
    supabase.from("contacts").select("contact_id, name, tax_id, branch, address, contact_type, roles").order("name"),
    supabase.from("materials").select("material_id, name, unit").order("material_id"),
    getTenantPlan(),
  ]);

  let role = "viewer";
  if (user.user) {
    const { data: p } = await supabase.from("profiles").select("role").eq("id", user.user.id).single();
    role = p?.role ?? "viewer";
  }

  // 🚨 D245 — อ่านไม่ได้ต้อง throw (หน้า error มีปุ่มลองใหม่): เดิมได้ลิสต์ว่าง = ไม่มีบัญชีเงิน/คู่ค้าให้เลือก
  //    และหมวดที่ส่งของเข้าสต็อกผลิตตกไปใช้ค่าปริยายแทนที่ตั้งไว้
  const s = mustRead(settings, "ค่าตั้งบัญชี") ?? [];
  const byKind = (k: string) => s.filter((x) => x.kind === k).map((x) => x.value as string);
  // 🚨 D124 — ไม่อ่านค่าตั้ง "บัญชีในระบบภาษี" (kind tax_account) แล้ว (ภาษีขึ้นกับกิจการ + เอกสาร ไม่ใช่บัญชี) แถวเก่าใน DB ทิ้งไว้ได้ ไม่มีใครอ่าน
  // D80: หมวดที่จุดชนวนรับวัตถุดิบเข้าสต็อกผลิต — ตั้งเองได้ ไม่ตั้ง = ค่าปริยายในโค้ด
  const forwardCatsSet = byKind(FORWARD_CAT_KIND);          // ที่ลูกค้าตั้งเองจริง ๆ (อาจว่าง)
  const hasProduction = hasModule(plan.modules, "production");
  const forwardCats = forwardCatsOf(forwardCatsSet, hasProduction); // ที่มีผลจริง (ว่าง = ค่าปริยาย · ไม่มีโมดูลผลิต = ไม่มีเลย D133)

  return {
    role,
    entities: mustRead(entities, "รายชื่อกิจการ") ?? [],
    accounts: mustRead(accounts, "บัญชีเงิน") ?? [],
    contacts: mustRead(contacts, "ทะเบียนคู่ค้า") ?? [],
    materials: mustRead(materials, "รายชื่อวัตถุดิบ") ?? [],
    expenseCats: byKind("expense_cat"),
    incomeCats: byKind("income_cat"),
    whtRates: byKind("wht_rate"),
    forwardCats,
    forwardCatsSet,
    // D125 — การ์ดหมวดรับวัตถุดิบเข้าสต็อกผลิต ไม่มีความหมายถ้าไม่ได้ซื้อโมดูลผลิต
    hasProduction,
    // ★ แบรนด์ / กิจการบนเอกสาร / LINE ไม่อยู่ที่นี่แล้ว — ย้ายไป app/(app)/settings/settings-data.ts (D63)
  };
}

/** A11 — Dashboard + WHT pending (issuedTxIds จาก wht_certificates.tx_ids) */
export async function getDashboard(period: string, entityId: string) {
  const supabase = await db();
  const [txAll, issued] = await Promise.all([fetchAllTransactions(supabase), loadIssuedTxIds(supabase)]);
  return dashboardData(period, entityId, txAll as unknown as Tx[], issued);
}

/** D201 — แดชบอร์ดตามช่วงวันที่ (ตัวเลือกช่วงเวลาตัวกลาง) · ตัวเลือกข้อมูลชุดเดียวกับ getDashboard */
export async function getDashboardRange(range: { from: string | null; to: string | null }, entityId: string) {
  checkIsoRange(range.from, range.to);
  const supabase = await db();
  const [txAll, issued] = await Promise.all([fetchAllTransactions(supabase), loadIssuedTxIds(supabase)]);
  return dashboardDataRange(range, entityId, txAll as unknown as Tx[], issued);
}

/** D251 — จำนวนงานที่รออยู่ตอนนี้ */
export async function getTodo(entityId: string) {
  return readTodo(await db(), entityId, bangkokDateISO());
}

/** A2/A5 — AP/AR ค้าง + (union) ยอดค้างจากออเดอร์ขาย (read-only, แก้ T2) */
export async function getApAr(entityId: string) {
  const supabase = await db();
  const data = await fetchAllTransactions(supabase, (q) => q.eq("status", "ปกติ").not("ap_ar_status", "is", null));

  const inScope = (e: string) => !entityId || entityId === "ALL" || e === entityId;
  const payable: ApArRow[] = [];
  const receivable: ApArRow[] = [];
  let totalAP = 0;
  let totalAR = 0;
  for (const r of data as unknown as Tx[]) {
    if (!inScope(r.entity_id)) continue;
    const amount = Number(r.net_amount) || 0;
    const rec: ApArRow = {
      transactionId: r.tx_id,
      date: r.transaction_date ?? "",
      dueDate: (r as unknown as { due_date?: string }).due_date ?? "",
      contactName: r.contact_name ?? "",
      category: r.category ?? "",
      description: r.description ?? "",
      amount,
      installment: (r as unknown as { installment_no?: number; installment_total?: number }).installment_no
        ? `${(r as unknown as { installment_no?: number }).installment_no}/${(r as unknown as { installment_total?: number }).installment_total ?? ""}`
        : "",
      poGroupId: (r as unknown as { po_group_id?: string }).po_group_id ?? "",
      source: (r as unknown as { source?: string | null }).source ?? "",
      type: r.type ?? "",
    };
    if (r.ap_ar_status === "AP") {
      payable.push(rec);
      totalAP += amount;
    } else {
      receivable.push(rec);
      totalAR += amount;
    }
  }

  // ยอดค้างออเดอร์ขาย — read-only
  // 🔁 D190 (ทาง Y เฟส 3): ออเดอร์ขายเห็นได้เฉพาะ "กิจการที่เลือกบนแถบบน" (RLS 0118) ไม่ใช่ตัวกรองกิจการของหน้าบัญชี
  //    ⇒ บอกบนจอว่าเป็นออเดอร์ของกิจการไหน · กรองบัญชีเป็นกิจการอื่น = ไม่โชว์ (ไม่งั้นเอาออเดอร์ของ X ไปปนหน้าของ Y)
  const cur = await supabase.rpc("my_current_entity");
  const salesEntity = cur.error ? "" : String(cur.data ?? "");
  const salesHidden = !(!entityId || entityId === "ALL" || entityId === salesEntity);
  let salesOutstanding: SalesOutstandingRow[] = [];
  if (!salesHidden) {
    // ★ ทนพังโดยตั้งใจ (readGuard.test) — ลูกค้าที่ไม่ได้ซื้อโมดูลขายอ่านไม่ได้ ห้ามทำให้หน้าลูกหนี้พังทั้งหน้า
    const so = await supabase
      .from("sales_orders")
      .select("qu_no, order_no, customer_name, outstanding_balance, status")
      .gt("outstanding_balance", 0);
    if (!so.error) salesOutstanding = (so.data ?? []).map((r) => ({
      quNo: (r.qu_no as string) ?? "",
      orderNo: (r.order_no as string) ?? "",
      customerName: (r.customer_name as string) ?? "",
      outstanding: Number(r.outstanding_balance) || 0,
      status: (r.status as string) ?? "",
    }));
  }

  const groupBy = (arr: ApArRow[]) => {
    const m: Record<string, number> = {};
    for (const r of arr) m[r.contactName] = (m[r.contactName] || 0) + r.amount;
    return Object.entries(m)
      .map(([contactName, total]) => ({ contactName, total }))
      .sort((a, b) => b.total - a.total);
  };

  return {
    payable,
    receivable,
    totalAP,
    totalAR,
    payableByContact: groupBy(payable),
    receivableByContact: groupBy(receivable),
    salesOutstanding,
    /** D190 — ออเดอร์ขายข้างบนเป็นของกิจการนี้ (กิจการที่เลือกบนแถบบน) */
    salesEntity,
    /** D190 — ตัวกรองกิจการของหน้าบัญชี ≠ แถบบน → ไม่โชว์ออเดอร์ (บอกให้สลับแถบบน) */
    salesHidden,
  };
}

export type ApArRow = {
  transactionId: string;
  date: string;
  dueDate: string;
  contactName: string;
  category: string;
  description: string;
  amount: number;
  installment: string;
  poGroupId: string;
  /** D230 — ระบบที่สร้างบิล: แถวที่ DB ล็อก ปุ่มยกเลิกเทา (ปุ่มชำระยังใช้ได้) */
  source: string;
  type: string;
};
export type SalesOutstandingRow = {
  quNo: string;
  orderNo: string;
  customerName: string;
  outstanding: number;
  status: string;
};

/** การเคลียสำรองจ่าย 1 ครั้ง (บิลสำรองจ่าย + บิลของกิจการปลายทาง + รับคืน) */
export type AdvanceClearBatch = {
  clearId: string;
  date: string;
  payer: string;
  target: string;
  payAccount: string;
  refundAccount: string;
  total: number;
  /** บิลรายจ่ายของกิจการปลายทาง */
  billIds: string[];
  /** บิลสำรองจ่ายต้นทาง */
  advanceIds: string[];
};

/**
 * D119 — สำรองจ่ายรอเบิกคืน + การเคลียที่ยังมีผลอยู่
 * ขอบเขต: กิจการที่เลือกด้านบนเป็น **คนจ่าย หรือ** กิจการที่ซื้อให้ (ALL = ทุกใบ)
 * ★ RLS กรองอีกชั้น — ผู้ใช้ที่เห็นแค่บริษัทจะไม่เห็นบิลสำรองจ่ายเลย (บิลอยู่ในกิจการของคนจ่าย)
 *   ซึ่งตรงกับเจตนา "บริษัทยังไม่รู้จนกว่าจะเคลีย"
 */
export async function getAdvances(entityId: string) {
  const supabase = await db();
  const [pendingRaw, clearedRaw] = await Promise.all([
    fetchAllTransactions(supabase, (q) =>
      q.eq("type", ADVANCE_TYPE).eq("status", "ปกติ").eq("advance_status", "รอเบิกคืน")),
    fetchAllTransactions(supabase, (q) => q.eq("status", "ปกติ").not("advance_clear_id", "is", null)),
  ]);
  const inScope = (payer: string, target: string) =>
    !entityId || entityId === "ALL" || payer === entityId || target === entityId;

  type Raw = Tx & { advance_for_entity?: string | null; advance_clear_id?: string | null; description?: string | null };
  const pending: AdvanceRow[] = [];
  for (const r of pendingRaw as unknown as Raw[]) {
    const target = r.advance_for_entity ?? "";
    if (!inScope(r.entity_id, target)) continue;
    pending.push({
      txId: r.tx_id,
      date: String(r.transaction_date ?? "").substring(0, 10),
      payer: r.entity_id,
      target,
      accountName: r.account_name ?? "",
      contactName: r.contact_name ?? "",
      description: r.description ?? "",
      category: r.category ?? "",
      netAmount: Number(r.net_amount) || 0,
      vatAmount: Number(r.vat_amount) || 0,
      taxInvoiceNo: r.tax_invoice_no ?? "",
      taxInvoiceDate: String(r.tax_invoice_date ?? "").substring(0, 10),
    });
  }

  const batches = new Map<string, AdvanceClearBatch>();
  for (const r of clearedRaw as unknown as Raw[]) {
    const id = r.advance_clear_id ?? "";
    let b = batches.get(id);
    if (!b) {
      b = { clearId: id, date: "", payer: "", target: "", payAccount: "", refundAccount: "", total: 0, billIds: [], advanceIds: [] };
      batches.set(id, b);
    }
    if (r.type === ADVANCE_REFUND_TYPE) {
      b.date = String(r.transaction_date ?? "").substring(0, 10);
      b.payer = r.entity_id;
      b.refundAccount = r.account_name ?? "";
      b.total = Number(r.net_amount) || 0;
    } else if (r.type === ADVANCE_TYPE) {
      b.advanceIds.push(r.tx_id);
      b.target = r.advance_for_entity ?? b.target;
    } else {
      b.billIds.push(r.tx_id);
      b.target = r.entity_id;
      b.payAccount = r.account_name ?? "";
    }
  }
  // 🪤 เห็นไม่ครบชุด (เช่น ผู้ใช้ที่เห็นแค่บริษัท เห็นบิลของบริษัทแต่ไม่เห็นรายการรับคืน)
  //    = ไม่ใช่ชุดที่ผู้ใช้คนนี้ถอนได้ทั้งชุด → ไม่แสดงในรายการถอน (บิลของบริษัทยังเห็นในค้นบิลตามปกติ)
  const cleared = [...batches.values()]
    .filter((b) => b.date && b.advanceIds.length > 0 && inScope(b.payer, b.target))
    .sort((a, b) => (a.date === b.date ? (a.clearId < b.clearId ? 1 : -1) : a.date < b.date ? 1 : -1));

  return { pending, cleared };
}

/** A8 — ยอดคงเหลือทุกบัญชี ณ สิ้นเดือน */
export async function getBalances(range: StatementRange, entityId: string) {
  checkIsoRange(range.from, range.to);
  const supabase = await db();
  const [txAll, accRes] = await Promise.all([
    fetchAllTransactions(supabase),
    supabase.from("bank_accounts").select("account_name, entity_ids, opening_balance"),
  ]);
  // 🚨 D89 — ว่าง = ยอดยกมาหายทั้งระบบ → ยอดคงเหลือทุกบัญชีผิด
  const accounts: AccountMeta[] = mustRead(accRes, "ทะเบียนบัญชีเงิน").map((a) => ({
    accountName: a.account_name as string,
    openingBalance: Number(a.opening_balance) || 0,
    entityIds: (a.entity_ids as string[]) ?? [],
  }));
  return balancesInRange(range, txAll as unknown as LedgerTx[], accounts, entityId);
}

/** A8 — statement บัญชี · D139 เลือกช่วงเดือน / ทั้งหมด (from/to = null) */
export async function getStatement(accountName: string, range: StatementRange) {
  return statementFor(await db(), accountName, range);
}

/**
 * ค้นบิล (ค้นบิลแท็บ) — filter entity/ช่วงวันที่/type/คู่ค้า/ข้อความ
 * ★ D201 — ทุกตัวกรอง (รวมข้อความ) ทำฝั่ง server ทั้งช่วง · ตารางได้ 500 แถวล่าสุด
 *   แต่ `total` + `totals` (ยอดรวม D139) นับ **ทุกแถว** ที่ตรงเงื่อนไข (เดิมนับแค่ 500 แถวที่โหลด)
 * · from/to = วันที่ ISO (รวมทั้งสองข้าง) · null = ไม่จำกัด · กรองด้วย transaction_date (เหมือนเดิม)
 */
export async function searchBills(params: {
  entityId?: string;
  from?: string | null;
  to?: string | null;
  type?: string;
  contact?: string;
  text?: string;
  includeVoid?: boolean;
  /** D251 — เฉพาะบิลที่ยังค้างรับ/ค้างจ่าย (ชิป "ยังค้าง" บนมือถือ) */
  unpaid?: boolean;
  /** D202 — จำนวนแถวที่ต้องการ (โหลดเพิ่มทีละ BILL_LIST_CAP) */
  limit?: number;
}) {
  checkIsoRange(params.from, params.to);
  const supabase = await db();
  const textOr = billTextOrFilter(params.text);
  // ★ ตัวกรองชุดเดียว ใช้กับทั้งตารางและยอดรวม — สองชุด = วันหนึ่งยอดกับตารางนับคนละอย่าง (บทเรียน D81)
  function where<Q extends TxBuilder>(q: Q): Q {
    if (params.entityId && params.entityId !== "ALL") q = q.eq("entity_id", params.entityId) as Q;
    if (params.type) q = q.eq("type", params.type) as Q;
    if (params.contact) q = q.eq("contact_name", params.contact) as Q;
    if (!params.includeVoid) q = q.neq("status", "ยกเลิก") as Q;
    if (params.unpaid) q = q.not("ap_ar_status", "is", null) as Q;
    if (params.from) q = q.gte("transaction_date", params.from) as Q;
    if (params.to) q = q.lte("transaction_date", params.to) as Q;
    if (textOr) q = q.or(textOr) as Q;
    return q;
  }
  // 🪤 เรียงด้วย transaction_date อย่างเดียวไม่พอ — บิลที่ลงวันเดียวกันจะออกมาแบบสุ่มลำดับ
  //    ทำให้บิลที่เพิ่งบันทึกไปโผล่กลางกองแทนที่จะอยู่บนสุด แล้วผู้ใช้สรุปว่า "ไม่ได้บันทึก"
  //    (เจอจริงตอนเทส POS: บิลขายไปแทรกอยู่แถวที่ 9 กลางบิลเงินเดือน 8 ใบของวันเดียวกัน)
  // ★ D202 — ปุ่ม "โหลดเพิ่ม": limit โตทีละ BILL_LIST_CAP · เกิน 1,000 แถว fetchUpTo วนอ่านเป็นก้อน
  //   tx_id เป็นตัวตัดสินลำดับสุดท้าย ⇒ แบ่งก้อนแล้วไม่ซ้ำ/ไม่หล่น
  const limit = Math.max(BILL_LIST_CAP, Math.floor(params.limit ?? BILL_LIST_CAP));
  const [list, all] = await Promise.all([
    fetchUpTo<Tx>(async (from, to) => {
      // ★ error ส่งต่อให้ fetchUpTo → throw (D89) — ไม่ทิ้ง
      const res = await where(txBase(supabase))
        .order("transaction_date", { ascending: false })
        .order("created_at", { ascending: false })
        .order("tx_id", { ascending: false })
        .range(from, to);
      return { data: (res.data ?? []) as unknown as Tx[], error: res.error };
    }, limit),
    // ยอดรวม: ดึงแค่ 4 คอลัมน์ แบบแบ่งหน้าจนครบ (fetchAllRows ตรวจยอดกับ count · ไม่ครบ = throw)
    fetchAllRows<BillTotalInput>(
      async (from, to) => {
        const q = where(supabase.from("transactions").select("type, net_amount, status, ap_ar_status", from === 0 ? { count: "exact" } : undefined) as unknown as TxBuilder);
        const { data, error, count } = await q.order("tx_id", { ascending: true }).range(from, to);
        return { data: (data ?? []) as unknown as BillTotalInput[], error, count };
      },
      { label: "ยอดรวมบิล" },
    ),
  ]);
  // 🚨 D89 (ต้นเรื่อง) — ของเดิมทิ้ง error → query พังแล้วผู้ใช้เห็น "— ไม่มีรายการ —"
  //    ซึ่งอ่านได้ว่า "ไม่มีบิล" ไม่ใช่ "โหลดไม่สำเร็จ" (ผู้ใช้เคยสรุปว่าบิลที่เพิ่งขายหายจริง)
  return { rows: list.rows, total: all.length, totals: billTotals(all) };
}

/** C2-5 — บิลล่าสุดของคู่ค้า (เติม description/หมวดหมู่/รายการอัตโนมัติ) เทียบ legacy getRecentTransactionsByContact */
export async function getRecentBillsByContact(contactName: string, limit = 5, entityId?: string, contactId?: string) {
  const supabase = await db();
  if (!contactName?.trim() && !contactId) return [] as RecentBill[];
  let q = supabase
    .from("transactions")
    .select("tx_id, transaction_date, type, category, description, net_amount, entity_id, account_name, vat_amount, wht_rate")
    .eq("status", "ปกติ")
    // ระบุสาขาที่แน่นอนก่อน (multi-branch D30) — ไม่มี contact_id ค่อย fallback ชื่อ
    .eq(contactId ? "contact_id" : "contact_name", contactId || contactName)
    .order("transaction_date", { ascending: false })
    .order("tx_id", { ascending: false })
    .limit(limit);
  if (entityId && entityId !== "ALL") q = q.eq("entity_id", entityId);
  const rows = mustRead(await q, "บิลล่าสุดของคู่ค้า") as unknown as {
    tx_id: string; transaction_date: string | null; type: string; category: string | null; description: string | null; net_amount: number | string | null;
    account_name: string | null; vat_amount: number | string | null; wht_rate: number | string | null;
  }[];
  if (rows.length === 0) return [] as RecentBill[];
  // ดึง items ของบิลเหล่านี้มาพร้อมกัน (เติมรายการทั้งใบได้)
  const ids = rows.map((r) => r.tx_id);
  const itemsData = mustRead(
    await supabase
      .from("transaction_items")
      .select("tx_id, item_name, quantity, in_vat, ex_vat, total_price, discount_pct, discount_baht, item_category, item_job")
      .in("tx_id", ids)
      .order("item_id"),
    "รายการในบิล",
  );
  const itemsByTx: Record<string, RecentBillItem[]> = {};
  for (const it of (itemsData ?? []) as Record<string, unknown>[]) {
    const tid = it.tx_id as string;
    (itemsByTx[tid] ??= []).push({
      itemName: (it.item_name as string) ?? "",
      quantity: Number(it.quantity) || 0,
      inVat: Number(it.in_vat) || 0,
      exVat: Number(it.ex_vat) || 0,
      discountPct: Number(it.discount_pct) || 0,
      discountBaht: Number(it.discount_baht) || 0,
      itemCategory: (it.item_category as string) ?? "",
      itemJob: (it.item_job as string) ?? "",
    });
  }
  return rows.map((r) => ({
    txId: r.tx_id,
    date: r.transaction_date ?? "",
    type: r.type,
    category: r.category ?? "",
    description: r.description ?? "",
    netAmount: Number(r.net_amount) || 0,
    accountName: r.account_name ?? "",
    vatAmount: Number(r.vat_amount) || 0,
    whtRate: Number(r.wht_rate) || 0,
    items: itemsByTx[r.tx_id] ?? [],
  })) as RecentBill[];
}

export type RecentBillItem = {
  itemName: string; quantity: number; inVat: number; exVat: number;
  discountPct: number; discountBaht: number; itemCategory: string; itemJob: string;
};
export type RecentBill = {
  txId: string; date: string; type: string; category: string; description: string; netAmount: number; items: RecentBillItem[];
  /** D251 — มือถือเติมจากบิลล่าสุด (`fillFromLastBill`) */
  accountName: string; vatAmount: number; whtRate: number;
};

/** รายการค่าไม่ซ้ำจากประวัติ (ชื่อสินค้า/หมวดหมู่/งาน) → เติมดรอปดาวน์หน้าบันทึก — ตัวจริงอยู่ lib/accounting/itemHistory (D174) */
export async function getItemHistory(entityId?: string) {
  return itemHistoryFor(await db(), entityId);
}

/** รายละเอียดบิล + items */
export async function getBillDetail(txId: string) {
  const supabase = await db();
  const [tx, items, wht] = await Promise.all([
    supabase.from("transactions").select(TX_COLS).eq("tx_id", txId).maybeSingle(),
    supabase.from("transaction_items").select("*").eq("tx_id", txId).order("item_id"),
    // D132 — ใบ 50ทวิ ที่อ้างบิลนี้ (ออกแล้ว = ย้ายกิจการไม่ได้) · อ่านไม่ได้ต้องฟ้อง ไม่ใช่ถือว่าไม่มี (D89)
    // D180 — นับเฉพาะใบที่ยังไม่ยกเลิก (ตรงกับด่านใน fn_edit_transaction 0113)
    supabase.from("wht_certificates").select("doc_no").contains("tx_ids", [txId]).eq("status", "ปกติ").order("doc_no"),
  ]);
  const whtDocNos = (mustRead(wht, "ใบ 50ทวิ ของบิล") ?? []).map((r) => r.doc_no as string);
  // D243 — บิล/รายการอ่านไม่ได้ต้องฟ้องด้วย (เดิมทิ้ง error → จอขึ้น "ไม่พบบิล" / บิลไม่มีรายการ ซึ่งไม่จริง)
  return { tx: mustRead(tx, "บิล") as unknown as Tx | null, items: mustRead(items, "รายการในบิล") ?? [], whtDocNos };
}

/** แท็บประวัติราคา: เพดานแถวที่โหลด (ล่าสุดก่อน) — เกินแล้วบอกบนจอ ไม่ตัดเงียบ */
export const PRICE_HISTORY_MAX = 10000;

/**
 * ประวัติราคาสินค้า/วัตถุดิบ (searchItemHistory) — join items↔tx
 * D140: กรองทุกอย่างที่ฝั่ง server (เดิม limit 300 แถวล่าสุดแล้วกรองทีหลัง = ของเก่าหายเงียบ ๆ
 * และยอดรวมของงานจะขาดแถวเก่า) · แบ่งหน้าทีละ 1,000 (PostgREST max_rows) จนถึงเพดาน
 * · ชื่อสินค้ากรองต่อที่หน้าจอ (พิมพ์แล้วกรองทันที) — ได้ครบเพราะโหลดมาทั้งชุดแล้ว
 */
export async function searchPriceHistory(params: {
  contact?: string;
  entityId?: string;
  includePriceCheck?: boolean;
  job?: string;
  category?: string;
  /** D201 — วันที่ ISO yyyy-MM-dd รวมทั้งสองข้าง (เดิม yyyy-MM) · null/ไม่ส่ง = ไม่จำกัด */
  from?: string | null;
  to?: string | null;
  /** D202 — จำนวนแถวสูงสุดที่โหลด (โหลดเพิ่มทีละ PRICE_HISTORY_MAX) */
  max?: number;
}) {
  checkIsoRange(params.from, params.to);
  const supabase = await db();
  const page = (from: number, to: number) => {
    let q = supabase
      .from("transaction_items")
      .select(
        "item_id, tx_id, item_name, quantity, in_vat, ex_vat, total_price, item_category, item_job, transactions!inner(transaction_date, contact_name, type, status, entity_id, advance_status, base_amount, amount_after_discount)",
        from === 0 ? { count: "exact" } : undefined,
      )
      .eq("transactions.status", "ปกติ");
    if (params.entityId && params.entityId !== "ALL") q = q.eq("transactions.entity_id", params.entityId);
    if (params.contact) q = q.eq("transactions.contact_name", params.contact);
    if (!params.includePriceCheck) q = q.neq("transactions.type", "เช็คราคา");
    if (params.job) q = q.eq("item_job", params.job);
    if (params.category) q = q.eq("item_category", params.category);
    if (params.from) q = q.gte("transactions.transaction_date", params.from);
    if (params.to) q = q.lte("transactions.transaction_date", params.to);
    return q.order("item_id", { ascending: false }).range(from, to);
  };

  const CHUNK = 1000;
  const raw: Record<string, unknown>[] = [];
  let total: number | null = null;
  // D202 — ปุ่ม "โหลดเพิ่ม" ทีละ PRICE_HISTORY_MAX (ยอดรวม/ราคาเฉลี่ยคิดจากที่โหลด ⇒ จอบอกเมื่อยังไม่ครบ)
  const max = Math.max(PRICE_HISTORY_MAX, Math.floor(params.max ?? PRICE_HISTORY_MAX));
  while (raw.length < max) {
    const res = await page(raw.length, Math.min(raw.length + CHUNK, max) - 1);
    // 🚨 D89 — อ่านไม่ได้ต้องฟ้อง ไม่ใช่ถือว่าไม่มีประวัติ
    const rows = mustRead(res, "ประวัติราคา") as Record<string, unknown>[];
    if (total == null && res.count != null) total = res.count;
    raw.push(...rows);
    if (rows.length < CHUNK) break;
  }

  type Row = {
    item_id: number | string;
    item_name: string;
    quantity: number;
    ex_vat: number;
    in_vat: number;
    total_price: number;
    tx_id: string;
    item_category: string | null;
    item_job: string | null;
    transactions: { transaction_date: string; contact_name: string | null; type: string; status: string; advance_status: string | null; base_amount: number | null; amount_after_discount: number | null } | null;
  };
  const rows = (raw as unknown as Row[])
    .filter((r) => r.transactions && r.transactions.status === "ปกติ")
    // D119 — สำรองจ่ายที่เคลียแล้ว: รายการเดียวกันถูกคัดลอกไปเป็นบิลของกิจการปลายทาง → ไม่นับซ้ำ
    .filter((r) => !(r.transactions!.type === ADVANCE_TYPE && r.transactions!.advance_status === "เคลียแล้ว"))
    .map((r) => ({
      itemId: String(r.item_id),
      itemName: r.item_name,
      quantity: Number(r.quantity) || 0,
      exVat: Number(r.ex_vat) || 0,
      inVat: Number(r.in_vat) || 0,
      totalPrice: Number(r.total_price) || 0,
      date: r.transactions!.transaction_date,
      contactName: r.transactions!.contact_name ?? "",
      type: r.transactions!.type,
      txId: r.tx_id,
      category: r.item_category ?? "",
      job: r.item_job ?? "",
      // D181 — ราคาต่อหน่วยสุทธิ: เกลี่ยส่วนลดท้ายบิลลงบรรทัด (total_price หักแค่ส่วนลดรายบรรทัด)
      ...netLine({
        type: r.transactions!.type,
        quantity: Number(r.quantity) || 0,
        exVat: Number(r.ex_vat) || 0,
        totalPrice: Number(r.total_price) || 0,
        baseAmount: Number(r.transactions!.base_amount) || 0,
        amountAfterDiscount: Number(r.transactions!.amount_after_discount) || 0,
      }, PRICE_CHECK_TYPE),
    }))
    // ใหม่สุดก่อนตามวันที่บิล (item_id เรียงตามลำดับที่คีย์ ซึ่งไม่ใช่วันที่บิลเสมอ) · sort เสถียร = คงลำดับเดิมเมื่อวันเท่ากัน
    .sort((a, b) => (a.date === b.date ? 0 : a.date < b.date ? 1 : -1));
  return { rows, loaded: raw.length, total };
}

/** A6 — รายการกลุ่มงวดทั้งหมด (ให้เลือกจากลิสต์ ไม่ต้องจำรหัส TR-) */
export async function listInstallmentGroups() {
  const supabase = await db();
  const rows = await fetchAllTransactions(supabase, (q) => q.not("po_group_id", "is", null).eq("status", "ปกติ"));
  type R = Tx & { po_group_id?: string; installment_total?: number };
  const byGroup: Record<string, { poGroupId: string; contactName: string; type: string; category: string; description: string; total: number; count: number; date: string }> = {};
  for (const r of rows as unknown as R[]) {
    const g = r.po_group_id;
    if (!g) continue;
    const e = (byGroup[g] ??= {
      poGroupId: g, contactName: r.contact_name ?? "", type: r.type, category: r.category ?? "",
      description: (r.description ?? "").replace(/\s*\(งวด \d+\/\d+\)\s*$/, ""), total: 0, count: 0, date: r.transaction_date ?? "",
    });
    e.total += Number(r.amount_after_discount) || 0;
    e.count += 1;
  }
  return Object.values(byGroup).sort((a, b) => b.date.localeCompare(a.date));
}

/** A6 — รายละเอียดกลุ่มงวด */
export async function getInstallmentGroup(poGroupId: string) {
  const supabase = await db();
  const [grp, items] = await Promise.all([
    supabase.from("transactions").select(TX_COLS).eq("po_group_id", poGroupId).eq("status", "ปกติ"),
    supabase.from("transaction_items").select("*").eq("tx_id", poGroupId).order("item_id"),
  ]);
  // 🚨 D245 — อ่านไม่ได้ ≠ "ไม่พบกลุ่มงวด" / กลุ่มที่ไม่มีรายการสินค้า
  const itemRows = mustRead(items, "รายการในกลุ่มงวด");
  const rows = (mustRead(grp, "กลุ่มงวด") as unknown as (Tx & { installment_no: number; due_date: string; po_group_id: string })[]).sort(
    (a, b) => (Number(a.installment_no) || 0) - (Number(b.installment_no) || 0),
  );
  if (rows.length === 0) return null;
  const first = rows[0];
  const stripDesc = (first.description ?? "").replace(/\s*\(งวด \d+\/\d+\)\s*$/, "");
  let totalBase = 0;
  const installments = rows.map((r) => {
    const base = Number(r.amount_after_discount) || 0;
    totalBase += base;
    return {
      txId: r.tx_id,
      installmentNo: r.installment_no,
      base,
      net: Number(r.net_amount) || 0,
      paid: !r.ap_ar_status,
      dueDate: r.due_date ?? "",
      paymentDate: (r as unknown as { payment_date?: string }).payment_date ?? "",
      accountType: r.account_name ?? "",
    };
  });
  return {
    poGroupId,
    header: {
      entityId: first.entity_id,
      type: first.type,
      category: first.category ?? "",
      contactName: first.contact_name ?? "",
      description: stripDesc,
      hasVat: rows.some((r) => (Number(r.vat_amount) || 0) > 0),
      whtRate: Number(first.wht_rate) || 0,
      transactionDate: first.transaction_date ?? "",
    },
    items: itemRows,
    installments,
    totalBase: Math.round(totalBase * 100) / 100,
    anyPaid: installments.some((x) => x.paid),
    allPaid: installments.every((x) => x.paid),
  };
}

/** ข้อมูล 50ทวิ: pending (จาก dashboard) + history + doc_no ที่มีแล้ว (สำหรับออกเลขถัดไป) */
export async function getWhtBundle(period: string, entityId: string) {
  const supabase = await db();
  const dash = await getDashboard(period, entityId);
  // 🚨 D89 — certs ว่างเพราะอ่านไม่ได้ = ออกเลข 50ทวิ ซ้ำเลขที่เคยออกไปแล้ว
  const certs = mustRead(
    await supabase
    .from("wht_certificates")
    .select("doc_no, issue_date, contact_name, contact_id, address, wht_amount, pnd_type, income_type, income_seq, base_amount, tx_ids, entity_id, status, cancelled_at, cancel_reason")
    .order("doc_no"),
    "ประวัติใบ 50 ทวิ",
  );
  const inScope = (e: string) => !entityId || entityId === "ALL" || (e || "EID01") === entityId;
  const scoped = (certs ?? []).filter((c) => inScope((c.entity_id as string) ?? ""));
  const history = scoped
    .filter((c) => {
      const m = String(c.issue_date ?? "").substring(0, 7);
      return !period || m === period;
    })
    .map((c) => ({
      docNo: c.doc_no as string,
      issueDate: (c.issue_date as string) ?? "",
      contactName: (c.contact_name as string) ?? "",
      contactId: (c.contact_id as string) ?? "", // multi-branch: พิมพ์ซ้ำได้สาขาถูก (ใบเก่า = "" → fallback ชื่อ)
      address: (c.address as string) ?? "",
      whtAmount: Number(c.wht_amount) || 0,
      pndType: (c.pnd_type as string) ?? "",
      incomeType: (c.income_type as string) ?? "",
      incomeSeq: Number(c.income_seq) || 6,
      baseAmount: Number(c.base_amount) || 0,
      txIds: (c.tx_ids as string[]) ?? [],
      entityId: (c.entity_id as string) ?? "",
      // D180 — ใบที่ยกเลิกยังโชว์ในประวัติ (พร้อมเหตุผล) แต่ไม่นับว่าออกแล้ว
      cancelled: !isActiveCert(c as { status?: string | null }),
      cancelledAt: (c.cancelled_at as string) ?? "",
      cancelReason: (c.cancel_reason as string) ?? "",
    }));
  // เลขเอกสารที่มีแล้วของกิจการนี้ (รันเลขแยกต่อกิจการ)
  // ★ D180 — รวมใบที่ยกเลิกด้วย: เลขที่ยกเลิกแล้วห้ามนำกลับมาใช้
  const existingDocNos = scoped.map((c) => c.doc_no as string);

  // D180 — ข้อมูลสำหรับเตือนตอนยกเลิก: ภงด. ของเดือนที่จ่ายบิลในใบนี้ "ยื่นแล้ว" หรือยัง
  //   (ด่านตัวจริงอยู่ใน fn_cancel_wht — ที่นี่แค่ให้หน้าจอบอกก่อนกด) · อ่านไม่ได้ต้องฟ้อง (D89)
  const billIds = [...new Set(history.filter((h) => !h.cancelled).flatMap((h) => h.txIds))];
  const [txq, fq] = await Promise.all([
    billIds.length
      ? supabase.from("transactions").select("tx_id, transaction_date, settled_on").in("tx_id", billIds)
      : Promise.resolve({ data: [], error: null }),
    supabase.from("tax_filings").select("entity_id, kind, period, reopened_at").in("kind", ["pnd3", "pnd53"]).is("reopened_at", null),
  ]);
  const txDates = mustRead(txq, "วันที่จ่ายของบิลในใบ 50 ทวิ") as TxDateLite[];
  const pndFilings = mustRead(fq, "ประวัติการยื่น ภงด.") as (FilingRowLite & { entity_id: string })[];
  return { pending: dash.whtPending, history, existingDocNos, txDates, pndFilings };
}

/**
 * FLOW sec 6/8 — "เดือนนี้สร้างรายงานครบยัง" อ่านจาก report_runs ที่เขียนอยู่แล้วตอนกดสร้าง
 * คืน { report_key: วันที่สร้างล่าสุด } ของเดือน/กิจการนั้น (ไม่มี = ยังไม่ได้สร้าง)
 */
export async function getReportRuns(month: string, entityId: string): Promise<Record<string, string>> {
  const supabase = await db();
  let q = supabase
    .from("report_runs")
    .select("report_key, entity_id, created_at")
    .eq("month", month)
    .order("created_at", { ascending: false });
  if (entityId && entityId !== "ALL") q = q.eq("entity_id", entityId);
  // 🚨 D89 — ว่าง = บอก "ยังไม่ได้สร้างแบบ" ทั้งที่สร้างแล้ว → ปุ่มจ่ายภาษีล็อกโดยไม่มีเหตุผล
  const data = mustRead(await q, "ประวัติการสร้างแบบยื่น");
  const out: Record<string, string> = {};
  for (const r of data ?? []) {
    const k = r.report_key as string;
    // แถวแรก = ล่าสุด (order desc)
    // 🪤 D161: ส่ง timestamp เต็ม — เดิมตัด 10 ตัวแรกบน server (UTC) ⇒ สร้างแบบตอนตี 1 ขึ้นเป็นเมื่อวาน
    //    หน้าจอแปลงเป็นวันที่ไทยเองด้วย useDateFmt().date (ผู้ใช้อื่นของค่านี้ดูแค่ว่ามี/ไม่มี)
    if (!out[k]) out[k] = String(r.created_at);
  }
  return out;
}

/** ชุดข้อมูล ภพ.30 / ภงด. สำหรับ PDF (เรียกจาก /reports) */
export async function getTaxReportBundle(period: string, entityId: string) {
  return taxReportBundleFor(await db(), period, entityId);
}

/**
 * D88 — กระดาน "ชำระภาษี" ของงวดที่เลือก (ภพ.30 · ภงด.3 · ภงด.53)
 *
 * ดึงทุกอย่างรอบเดียวแล้วส่งให้ `taxDueBoard()` ตัดสิน — **ตรรกะการตัดสินอยู่ใน lib
 * ที่มี golden test คุม ไม่ใช่ในไฟล์นี้** (บทเรียน D81: สูตรถูกหมดแต่ `data.ts` เลือก
 * ชุดข้อมูลผิด แล้วไม่มีเทสไหนมองเห็น)
 *
 * ★ `tx_status` = สถานะจริงของบิลใน `transactions` — ผู้ใช้ยกเลิกบิลจากหน้าค้นบิลได้
 *   ตรง ๆ ถ้าไม่อ่านมาด้วย หน้าจอจะยืนยันว่า "จ่ายแล้ว" ทั้งที่เงินไม่เคยออก
 */
export async function getTaxPayBoard(period: string, entityId: string) {
  const supabase = await db();
  const [txAll, contactMap, summariesRes, entityRes, runs, paysRes, filesRes] = await Promise.all([
    fetchAllTransactions(supabase),
    loadContactMap(supabase),
    supabase.from("tax_summaries").select("report_month, net_payable, forwarded_vat_out, entity_id, created_at"),
    supabase.from("entities").select("is_vat, filing_method").eq("entity_id", entityId).maybeSingle(),
    getReportRuns(period, entityId),
    supabase
      .from("tax_payments")
      .select(
        "id, kind, period, amount, surcharge, computed_amount, pay_date, tx_id, surcharge_tx_id, account_name, category, surcharge_category, contact_name, contact_id, note, status, created_at",
      )
      .eq("entity_id", entityId)
      .order("created_at", { ascending: false }),
    // D95 — ประกาศ "ยื่นแล้ว" ต่อแบบต่องวด (คนละเรื่องกับ report_runs ที่แปลว่ากดพิมพ์แล้ว)
    supabase
      .from("tax_filings")
      .select("id, kind, period, filed_at, filed_on, source, note, reopened_at")
      .eq("entity_id", entityId)
      .in("kind", [...TAX_KINDS]) // ตารางเดียวกันมีเอกสารเงินเดือนด้วย (0146)
      .order("filed_at", { ascending: false }),
  ]);

  const txs = txAll as unknown as Tx[];
  // 🚨 D89 — ว่าง = ป้าย "ยังไม่ได้สร้างแบบ" ทั้งที่สร้างแล้ว และยอดยกไปเพี้ยน
  const summaryRows = mustRead(summariesRes, "ยอดภาษีที่ยื่นไว้");
  // D245 — อ่านกิจการไม่ได้เดิมถือว่า "จด VAT" เสมอ (กำหนดยื่น ภพ.30 โผล่กับกิจการที่ไม่จด)
  const entityRow = mustRead(entityRes, "ข้อมูลกิจการ");
  const summaries = summaryRows as unknown as TaxSummaryRow[];
  const fwdIn = previousVat(period, entityId, summaries);
  const tr = taxReport(period, entityId, fwdIn, txs, contactMap);
  const wr = whtReport(period, entityId, txs, contactMap);

  // ยอดที่ "แช่ไว้" ตอนกดสร้าง ภพ.30 ของงวดนี้ (แถวล่าสุด) — null = ยังไม่เคยสร้าง
  const summaryOfPeriod = summaryRows
    .filter((s) => String(s.report_month).replace(/^'/, "").trim() === period && (s.entity_id ?? "") === entityId)
    .sort((a, b) => (String(a.created_at) < String(b.created_at) ? -1 : 1))
    .pop();

  const statusOf = new Map<string, string>();
  for (const t of txs) statusOf.set(String(t.tx_id), String(t.status ?? ""));

  // 🚨🚨 D89 — ว่างเพราะอ่านไม่ได้ = canPay กลับเป็น true → **จ่ายภาษีซ้ำรอบสอง**
  //    (DB ยังกันด้วย partial unique index อยู่ แต่หน้าจอจะโกหกว่า "ยังไม่เคยจ่าย")
  const payments = mustRead(paysRes, "ประวัติการชำระภาษี").map((p) => ({
    kind: p.kind as string,
    period: p.period as string,
    amount: Number(p.amount) || 0,
    surcharge: Number(p.surcharge) || 0,
    computed_amount: p.computed_amount === null ? null : Number(p.computed_amount),
    pay_date: (p.pay_date as string) ?? "",
    tx_id: (p.tx_id as string) ?? null,
    surcharge_tx_id: (p.surcharge_tx_id as string) ?? null,
    account_name: (p.account_name as string) ?? null,
    category: (p.category as string) ?? null,
    surcharge_category: (p.surcharge_category as string) ?? null,
    contact_name: (p.contact_name as string) ?? null,
    contact_id: (p.contact_id as string) ?? null,
    note: (p.note as string) ?? null,
    status: (p.status as string) ?? "ปกติ",
    tx_status: p.tx_id ? (statusOf.get(String(p.tx_id)) ?? null) : null,
  }));

  /**
   * 🚨🚨 D89/D95 — อ่าน `tax_filings` ไม่ได้แล้วปล่อยผ่าน = กระดานบอกว่า "ยังไม่ได้ยื่น"
   *    ทั้งที่ยื่นแล้ว → ผู้ใช้กดยื่นซ้ำ (DB กันด้วย unique index อยู่ แต่หน้าจอโกหก)
   */
  const filings: TaxFilingRow[] = mustRead(filesRes, "สถานะการยื่นแบบ").map((f) => ({
    id: Number(f.id),
    kind: String(f.kind),
    period: String(f.period),
    filedAt: String(f.filed_at ?? ""),
    filedOn: (f.filed_on as string) ?? null,
    source: String(f.source ?? "manual"),
    note: (f.note as string) ?? null,
    reopenedAt: (f.reopened_at as string) ?? null,
  }));

  const rows = taxDueBoard({
    period,
    isVat: (entityRow?.is_vat ?? true) !== false,
    filings,
    summaryNetPayable: summaryOfPeriod ? Number(summaryOfPeriod.net_payable) || 0 : null,
    summaryCarry: summaryOfPeriod ? Number(summaryOfPeriod.forwarded_vat_out) || 0 : null,
    liveVatPayable: tr.netPayable,
    liveVatCarry: tr.forwardedVatOut,
    livePnd3: wr.pnd3TotalWht,
    livePnd53: wr.pnd53TotalWht,
    runs,
    payments,
  });

  /**
   * ค่าที่ใช้ครั้งก่อนของแต่ละแบบ = **ตัวแทนหน้าตั้งค่า** (D88 ข้อ 6.3)
   * ครั้งแรกไม่มีอะไรให้จำ → ป๊อปอัพเติมค่าปริยายจาก `lib/accounting/taxPay`
   * 🪤 เอาจากแถวล่าสุด **รวมแถวที่ถอนแล้ว** — ถอนเพราะกรอกยอดผิด ไม่ได้แปลว่า
   *    บัญชี/หมวดที่เลือกไว้ผิดไปด้วย
   */
  const prefs: Record<string, Record<string, string>> = {};
  for (const p of payments) {
    if (prefs[p.kind]) continue;
    prefs[p.kind] = {
      accountName: p.account_name ?? "",
      category: p.category ?? "",
      surchargeCategory: p.surcharge_category ?? "",
      contactName: p.contact_name ?? "",
      contactId: p.contact_id ?? "",
    };
  }

  return {
    rows,
    prefs,
    history: payments.slice(0, 24),
    /**
     * วิธียื่นของกิจการ — null = ยังไม่ได้ตั้ง
     * 🚨 ส่ง null ตามจริง **ห้ามเติมค่าปริยายที่นี่** หน้าจอต้องรู้ว่ายังไม่ตั้งเพื่อบอกผู้ใช้
     *    (ค่าปริยายที่มองไม่เห็น = กับดัก D80)
     */
    filingMethod: toFilingMethod(entityRow?.filing_method),
    filings,
  };
}

/**
 * D124 — บิลซื้อเดือนนี้ที่มี VAT แต่ยังไม่กรอกเลขใบกำกับ (นับอยู่ใน ภพ.30 — ทาง ก)
 * ★ ตัดสินด้วย `missingInvoicePurchases()` ซึ่งใช้ด่านเดียวกับ ภพ.30 ⇒ ลิสต์ = บิลที่อยู่ในตัวเลขจริงพอดี
 */
export async function getMissingInvoices(period: string, entityId: string) {
  return missingInvoicesFor(await db(), period, entityId);
}

/**
 * D125 — การ์ดบัญชีเงินในหน้าตั้งค่า: ทะเบียนบัญชี + การใช้งาน (ลบได้ไหม) + ยอดคงเหลือปัจจุบัน
 * ★ การใช้งานมาจาก `fn_bank_account_usage()` (definer — นับบิลของทุกกิจการ ไม่ใช่แค่ที่ผู้ใช้เห็น)
 * ★ ยอดคงเหลือใช้ `accountBalances` ตัวเดียวกับแท็บ บัญชี & เงินสด (ไม่มีสูตรชุดที่สอง)
 */
export async function getBankAccountAdmin() {
  const supabase = await db();
  const [accRes, usageRes, txAll] = await Promise.all([
    supabase
      .from("bank_accounts")
      .select("account_id, account_name, entity_ids, kind, opening_balance, opening_date, active")
      .order("account_name"),
    supabase.rpc("fn_bank_account_usage"),
    fetchAllTransactions(supabase),
  ]);
  const rows = mustRead(accRes, "ทะเบียนบัญชีเงิน");
  const usage = mustRead(usageRes, "การใช้งานบัญชีเงิน") as {
    account_name: string; tx_count: number; pay_count: number; leg_count: number; setting_kinds: string[] | null;
  }[];
  const bal = accountBalances(
    "9999-12",
    txAll as unknown as LedgerTx[],
    rows.map((a) => ({ accountName: a.account_name as string, openingBalance: Number(a.opening_balance) || 0, entityIds: [] })),
    "ALL",
  );
  const balOf = new Map(bal.balances.map((b) => [b.accountType, b.balance]));
  const useOf = new Map(usage.map((u) => [u.account_name, u]));
  return rows.map((a) => {
    const u = useOf.get(a.account_name as string);
    return {
      accountId: a.account_id as string,
      accountName: a.account_name as string,
      entityIds: ((a.entity_ids as string[] | null) ?? []),
      kind: (a.kind as string | null) ?? "",
      openingBalance: Number(a.opening_balance) || 0,
      openingDate: (a.opening_date as string | null) ?? "",
      active: a.active !== false,
      balance: balOf.get(a.account_name as string) ?? null,
      usage: u
        ? { txCount: u.tx_count, payCount: u.pay_count, legCount: u.leg_count, settingKinds: u.setting_kinds ?? [] }
        : undefined,
    };
  });
}
export type BankAccountAdminRow = Awaited<ReturnType<typeof getBankAccountAdmin>>[number];
