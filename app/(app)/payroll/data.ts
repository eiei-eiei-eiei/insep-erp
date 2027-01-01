import "server-only";
import { createClient } from "@/lib/supabase/server";
import { mustRead } from "@/lib/shared/dbError";
import { fetchAllRows } from "@/lib/shared/paginate";
import { PAYROLL_SETTING_KINDS, readSettings } from "@/lib/shared/entitySettings";
import type { ReportSource } from "@/lib/payroll/report";
import { countsForFiling, keepFiledItems } from "@/lib/payroll/filings";
import type { FilingItem, FilingEmployee, PeriodFilingStatus } from "@/lib/payroll/filings";
import type { FilingEntity } from "@/lib/payroll/filingHtml";
import type { TaxPriorRow } from "@/lib/payroll/taxYear";
import type {
  Employee,
  PayComponent,
  PayPostLeg,
  PayRates,
  PayVariable,
  PayrollSettings,
} from "@/lib/payroll/types";
import { FILED_DOCS, type DocFiling } from "@/lib/payroll/filingTasks";
import { toFilingMethod, type FilingMethod } from "@/lib/shared/filingMethod";

/**
 * ข้อมูลของโมดูลเงินเดือน
 *
 * ★ ทุก query อาศัย RLS กรองให้ (tenant + cap + กิจการที่เลือกอยู่ · 0121)
 *   ไม่ต้องใส่ .eq("tenant_id", …) เอง — และห้ามใส่ เพราะ my_tenant() เป็นแหล่งความจริงเดียว
 * ★ ทาง Y เฟส 5 (D192): ทุกตัวอ่านรับ "กิจการของจอ" (entityId) แล้วกรอง entity_id ซ้ำอีกชั้น
 *   ⇒ แท็บที่ค้างจอกิจการ A หลังอีกแท็บสลับเป็น B จะอ่านได้ "ว่าง" แทนที่จะเอาข้อมูลของ B มาโชว์ใต้ป้าย A
 *   (ข้อสังเกตของเฟส 3 ใน NEXT_STEPS — "ลืมกรอง = มองไม่เห็น" ไม่ใช่ "เห็นของอีกกิจการ")
 */

export type PayInput = { code: string; label: string; unit: string | null; sort: number; active: boolean; carryForward: boolean };

export type EmployeeRow = Employee & {
  entityId: string;
  nationalId: string | null;
  ssoNo: string | null;
  bankName: string | null;
  bankAcct: string | null;
  startDate: string | null;
  endDate: string | null;
  active: boolean;
};

export type PeriodRow = {
  periodId: string;
  entityId: string;
  year: number;
  month: number;
  workDaysStd: number;
  payDate: string | null;
  status: "draft" | "partial" | "posted";
  postState: Record<string, { txIds?: string[]; date?: string }>;
};

export type ItemRow = {
  empId: string;
  empName: string;
  groupCode: string | null;
  inputs: {
    /** ค่าที่ส่งเข้าสูตรตอนบันทึกล่าสุด */
    workDays?: number;
    /** ค่าที่แก้รายคน — null = ใช้สูตร · ไม่มีช่องนี้ = แถวก่อน D152 */
    workDaysOverride?: number | null;
    values?: Record<string, number>;
    manual?: Record<string, number>;
    whtOverride?: number | null;
  };
  computed: Record<string, unknown>;
  baseAmount: number;
  gross: number;
  sso: number;
  ssoEmployer: number;
  wht: number;
  deductions: number;
  net: number;
  txId: string | null;
};

/** ค่าตั้งของโมดูล (app_settings) + กลุ่มพนักงาน */
export async function getPayrollConfig(entityId: string): Promise<{
  settings: PayrollSettings;
  groups: string[];
  /** บัญชีเงินหลักที่ใช้จ่ายเงินเดือน (ขาที่ไม่ระบุบัญชีจะใช้ตัวนี้) */
  payAccount: string;
  /** รายชื่อบัญชีเงินที่มีอยู่จริง — ให้หน้าจอทำเป็นดร็อปดาวน์ ไม่ต้องพิมพ์เอง */
  bankAccounts: string[];
  /** หมวดรายจ่ายที่เคยใช้จริง — เป็น **ข้อเสนอแนะ** เท่านั้น ยังพิมพ์หมวดใหม่ได้ */
  expenseCategories: string[];
  /** ชื่อคู่ค้าที่มีอยู่ — ข้อเสนอแนะสำหรับขาที่นำส่งให้หน่วยงาน (สปส./สรรพากร) */
  contactNames: string[];
  inputs: PayInput[];
  components: PayComponent[];
  variables: PayVariable[];
  /** สูตรวันทำงานต่อชนิดค่าจ้าง — แยกจาก variables เพราะรายการไม่ได้เอาไปใช้ */
  workDayRules: PayVariable[];
  legs: PayPostLeg[];
  rates: PayRates[];
}> {
  const supabase = await createClient();
  const [rows, inputs, comps, vars, legs, rates, accts, cats, contacts] = await Promise.all([
    // ★ D192: ค่าตั้งเงินเดือนเป็นของกิจการ — อ่านผ่าน settings_for() ของกิจการของจอ (ตัวอ่านเดียว · D190)
    //   เลิก payroll_entity (Q9 — กิจการของเงินเดือน = กิจการที่เลือกอยู่)
    //   ★ expense_cat = รายการหมวดรายจ่ายชุดเดียวกับที่ฝั่งบัญชีใช้ (ค่ากลาง)
    //     (หมวดที่ตั้งไว้แต่ยังไม่เคยลงบัญชีจริงจะไม่โผล่ถ้าดูแต่ transactions)
    //   🚨 readSettings โยน error เมื่ออ่านไม่ได้ (D89) — ไม่ใช่ "ยังไม่ได้ตั้งบัญชีจ่ายเงินเดือน"
    readSettings(supabase, [...PAYROLL_SETTING_KINDS, "expense_cat"], entityId),
    // ★ กติกาเป็นของกิจการ (Q6) — RLS กรองให้แล้ว · eq ซ้ำกันแท็บค้างจอ
    supabase.from("pay_inputs").select("code, label, unit, sort, active, carry_forward").eq("entity_id", entityId).order("sort"),
    supabase.from("pay_components").select("*").eq("entity_id", entityId).order("sort"),
    supabase.from("pay_variables").select("*").eq("entity_id", entityId).order("sort"),
    supabase.from("pay_post_legs").select("*").eq("entity_id", entityId).order("sort"),
    supabase.from("pay_rates").select("*").order("effective_from", { ascending: false }),
    supabase.from("bank_accounts").select("account_name, active").order("account_name"),
    // ★ ข้อเสนอแนะเท่านั้น — ขาลงบัญชียัง "พิมพ์เองได้" ตามที่ตัดสินไว้ใน D67
    //   (ที่นั่นเข้าใจว่าผู้ใช้ไม่อยากได้ดร็อปดาวน์เลย · จริง ๆ คืออยากได้ทั้งพิมพ์เองและมีตัวช่วย)
    // 🪤 D85: บทบาท payroll/payroll_manager **อ่าน transactions ไม่ได้แล้ว** → RLS คืน []
    //    เงียบ ๆ ไม่ error · ผลคือเขาจะเห็นหมวดจาก app_settings + ขาที่ตั้งไว้เท่านั้น
    //    ซึ่งตั้งใจให้เป็นแบบนั้น (จะเปิดให้เห็น = เปิดบิลทุกใบของกิจการให้ด้วย
    //    เพราะ RLS เป็น row-level คุมเป็นรายคอลัมน์ไม่ได้) · finance_manager ยังเห็นครบ
    supabase.from("transactions").select("category").eq("type", "รายจ่าย").limit(2000),
    supabase.from("contacts").select("name").order("name").limit(500),
  ]);

  // 🚨 D245 — กติกาที่ใช้คิดเงิน อ่านไม่ได้ต้อง throw (D89): เดิมทิ้ง error แล้วได้ลิสต์ว่าง
  //    ⇒ กด "คำนวณ & บันทึก" แล้วเงินเดือนถูกคิดใหม่**โดยไม่มีรายการเพิ่ม/หัก** ทับของเดิม ขึ้น "บันทึกแล้ว" ตามปกติ
  const inputRows = mustRead(inputs, "ช่องที่ต้องกรอก") ?? [];
  const compRows = mustRead(comps, "รายการเพิ่ม/หัก") ?? [];
  const allVars = mustRead(vars, "ตัวแปรและสูตรวันทำงาน") ?? [];
  const legRows = mustRead(legs, "ขาลงบัญชี") ?? [];
  const rateRows = mustRead(rates, "ชุดอัตราตามกฎหมาย") ?? [];
  const acctRows = mustRead(accts, "บัญชีเงิน") ?? [];

  const list = (k: string) => rows.filter((r) => r.kind === k).map((r) => r.value as string);
  const one = (k: string) => list(k)[0] ?? "";
  const varRows = allVars.map(toVariable);

  return {
    settings: {
      // วันละ 8 ชม. เป็นค่าตั้งต้นกลาง ๆ — โรงที่ใช้ 9 ชม. ตั้งเองในหน้าตั้งค่า
      hoursPerDay: Number(one("payroll_hours_per_day")) || 8,
      rounding: one("payroll_rounding") === "satang" ? "satang" : "baht",
    },
    groups: list("pay_group"),
    payAccount: one("payroll_pay_account"),
    // ★ D125: ตัดบัญชีที่ปิดใช้ออก แต่คงบัญชีที่ตั้งไว้แล้ว (บัญชีจ่ายหลัก + ของขาลงบัญชี)
    bankAccounts: acctRows
      .filter((a) => a.active !== false || a.account_name === one("payroll_pay_account")
        || legRows.some((l) => (l as { account_name?: string }).account_name === a.account_name))
      .map((a) => a.account_name as string),
    // ★ หมวด/ชื่อคู่ค้า = คำแนะนำในช่องพิมพ์เท่านั้น (พิมพ์เองได้) — อ่านไม่ได้แค่ไม่มีคำแนะนำ ไม่ควรทำให้เปิดหน้าไม่ได้
    expenseCategories: uniqSorted([
      ...list("expense_cat"),
      ...(cats.data ?? []).map((r) => r.category as string | null),
      // หมวดที่ตั้งไว้ในขาแล้วแต่ยังไม่เคยลงบัญชีจริง ต้องขึ้นเป็นตัวเลือกด้วย
      ...legRows.map((r) => (r as { category?: string }).category ?? null),
    ]),
    contactNames: uniqSorted((contacts.data ?? []).map((c) => c.name as string | null)),
    inputs: inputRows.map(toInput),
    components: compRows.map(toComponent),
    variables: varRows.filter((v) => !v.workDaysFor),
    workDayRules: varRows.filter((v) => v.workDaysFor),
    legs: legRows.map(toLeg),
    rates: rateRows.map(toRates),
  };
}

/** 🚨 D245 — อ่านไม่ได้ต้อง throw: ลิสต์ว่างทำให้ตัวบันทึกงวดข้ามพนักงานทุกคนแล้วขึ้น "บันทึกแล้ว" */
export async function getEmployees(entityId: string): Promise<EmployeeRow[]> {
  const supabase = await createClient();
  const data = mustRead(
    await supabase.from("employees").select("*").eq("entity_id", entityId).order("emp_id"),
    "ทะเบียนพนักงาน",
  );
  return (data ?? []).map(toEmployee);
}

export async function getPeriods(entityId: string): Promise<PeriodRow[]> {
  const supabase = await createClient();
  const data = mustRead(await supabase
    .from("payroll_periods")
    .select("period_id, entity_id, year, month, work_days_std, pay_date, status, post_state")
    .eq("entity_id", entityId)
    .order("period_id", { ascending: false })
    .limit(36), "รายชื่องวดเงินเดือน");
  return (data ?? []).map(toPeriod);
}

/** วิธียื่นของกิจการ (ตั้งค่า → กิจการ · D95) — ใช้บอกกำหนดยื่น · null = ยังไม่ได้ตั้ง */
export async function getFilingMethod(entityId: string): Promise<FilingMethod | null> {
  const supabase = await createClient();
  const row = mustRead<{ filing_method: string | null }>(await supabase.from("entities").select("filing_method").eq("entity_id", entityId).maybeSingle(), "วิธียื่นแบบของกิจการ");
  return toFilingMethod(row?.filing_method);
}

/** เอกสารเงินเดือนที่บันทึกว่ายื่นแล้ว (0146) — แถวที่ถอนแล้วไม่นับ · อ่านไม่ได้ต้องฟ้อง ไม่ใช่ "ยังไม่ยื่น" */
export async function getDocFilings(entityId: string): Promise<DocFiling[]> {
  const supabase = await createClient();
  const rows = mustRead(await supabase
    .from("tax_filings")
    .select("kind, period, filed_on")
    .eq("entity_id", entityId)
    .in("kind", [...FILED_DOCS])
    .is("reopened_at", null)
    .order("id", { ascending: false }), "สถานะการยื่นเอกสารเงินเดือน");
  return (rows ?? []).map((r) => ({ kind: r.kind as DocFiling["kind"], period: String(r.period), filedOn: (r.filed_on as string | null) ?? null }));
}

/**
 * งวด + รายการของงวด (หน้างวดจ่าย · ตัวบันทึก/ลงบัญชีฝั่ง server)
 * 🚨 D89/D197: อ่านไม่ได้ต้อง throw — เดิมทิ้ง error (`it.data ?? []`) อ่านพลาดแล้วหน้างวดดูเหมือน
 *    "ยังไม่มีพนักงานในงวด" และฝั่งลงบัญชีจะเห็นงวดที่ไม่มีใคร = ลงยอด 0 · `period` null = ไม่พบงวดจริง ๆ
 * ★ หัวกิจการอ่านไม่ได้ = null (หน้างวดยังเปิดได้ ปุ่มพิมพ์สลิปเป็นคนบอกเหตุผล)
 */
export async function getPeriodDetail(entityId: string, periodId: string): Promise<{
  period: PeriodRow | null;
  items: ItemRow[];
  /** กิจการของงวด — หัวสลิปเงินเดือน (ชื่อ/ที่อยู่/เลขผู้เสียภาษี) · null = อ่านไม่สำเร็จ */
  entity: FilingEntity | null;
  /** บรรทัดของงวดก่อนหน้าในปีเดียวกัน — ยอดสะสมที่ใช้คิดภาษี (D242) */
  taxPrior: TaxPriorRow[];
}> {
  const supabase = await createClient();
  const [p, it, taxPrior] = await Promise.all([
    supabase
      .from("payroll_periods")
      .select("period_id, entity_id, year, month, work_days_std, pay_date, status, post_state")
      .eq("entity_id", entityId)
      .eq("period_id", periodId)
      .maybeSingle(),
    supabase.from("payroll_items").select("*").eq("entity_id", entityId).eq("period_id", periodId).order("emp_id"),
    getTaxPrior(supabase, entityId, periodId),
  ]);
  const pr = mustRead(p, "งวดเงินเดือน");
  const period = pr ? toPeriod(pr) : null;
  const items = mustRead(it, "รายการเงินเดือนของงวด") ?? [];
  // 🪤 อ่านกิจการไม่สำเร็จ → คืน null (ไม่ throw) — หน้างวดจ่ายยังต้องเปิดได้
  //    แล้วปุ่มพิมพ์สลิปเป็นคนบอกผู้ใช้เองว่าอ่านหัวสลิปไม่ได้ (ไม่พิมพ์หัวเปล่า/รหัสกิจการแทนชื่อ)
  let entity: FilingEntity | null = null;
  if (period) {
    try {
      entity = await filingEntity(period.entityId);
    } catch {
      entity = null;
    }
  }
  return {
    period,
    items: items.map(toItem),
    entity,
    taxPrior,
  };
}

/**
 * บรรทัดของงวดก่อนหน้าในปีภาษีเดียวกัน (กิจการเดียวกัน) — D242
 * 🚨 อ่านไม่ได้/ไม่ครบต้อง throw — ยอดสะสมขาด = ภาษีเดือน ธ.ค. ผิดโดยไม่มีอะไรฟ้อง
 * ★ รหัสงวดเป็น PR-YYYY-MM เรียงตามตัวอักษรได้
 */
async function getTaxPrior(
  supabase: Awaited<ReturnType<typeof createClient>>,
  entityId: string,
  periodId: string,
): Promise<TaxPriorRow[]> {
  const year = /^PR-(\d{4})-\d{2}$/.exec(periodId)?.[1];
  if (!year) return [];
  const like = `PR-${year}-%`;
  const [per, rows] = await Promise.all([
    supabase.from("payroll_periods").select("period_id, status")
      .eq("entity_id", entityId).like("period_id", like).lt("period_id", periodId),
    fetchAllRows<any>(async (from, to) => // eslint-disable-line @typescript-eslint/no-explicit-any
      supabase.from("payroll_items").select("period_id, emp_id, base_amount, sso, wht, computed", { count: "exact" })
        .eq("entity_id", entityId).like("period_id", like).lt("period_id", periodId)
        .order("period_id").order("emp_id").range(from, to),
      { label: "ยอดเงินเดือนงวดก่อนหน้า" }),
  ]);
  const statusOf = new Map(
    mustRead(per, "สถานะงวดก่อนหน้า").map((r) => [r.period_id as string, r.status as TaxPriorRow["status"]]),
  );
  return rows.map((r) => ({
    empId: r.emp_id,
    month: Number(String(r.period_id).slice(8, 10)),
    status: statusOf.get(r.period_id) ?? "draft",
    baseAmount: Number(r.base_amount),
    sso: Number(r.sso),
    wht: Number(r.wht),
    computed: r.computed ?? {},
  }));
}

/** รวมค่าซ้ำ ตัดค่าว่าง แล้วเรียงแบบไทย */
function uniqSorted(list: (string | null | undefined)[]): string[] {
  const set = new Set<string>();
  for (const v of list) { const t = (v ?? "").trim(); if (t) set.add(t); }
  return [...set].sort((a, b) => a.localeCompare(b, "th"));
}

// ── mappers (snake_case ของ DB → camelCase ของ lib/payroll) ──────────────────
/* eslint-disable @typescript-eslint/no-explicit-any */

function toInput(r: any): PayInput {
  return {
    code: r.code,
    label: r.label,
    unit: r.unit,
    sort: r.sort,
    active: r.active,
    carryForward: r.carry_forward === true,
  };
}

function toComponent(r: any): PayComponent {
  return {
    code: r.code,
    name: r.name,
    kind: r.kind,
    method: r.method,
    amount: Number(r.amount),
    rate: Number(r.rate),
    multiplier: Number(r.multiplier),
    tiers: r.tiers ?? [],
    inputKeys: r.input_keys ?? [],
    inputAgg: r.input_agg,
    groupCodes: r.group_codes ?? [],
    wageTypes: r.wage_types ?? [],
    taxable: r.taxable,
    ssoBase: r.sso_base,
    otBase: r.ot_base,
    prorateBase: r.prorate_base,
    regular: r.regular ?? null,
    variableCode: r.variable_code ?? undefined,
    sort: r.sort,
    active: r.active,
  };
}

function toVariable(r: any): PayVariable {
  return {
    code: r.code,
    name: r.name,
    source: r.source,
    constValue: Number(r.const_value),
    inputKey: r.input_key ?? undefined,
    // ★ คอลัมน์ถูกเปลี่ยนชื่อเป็น steps ใน 0044 — อ่าน divisors ต่อไว้กันกรณี DB ยังไม่ได้ลง migration
    steps: r.steps ?? r.divisors ?? [],
    rounding: r.rounding ?? "none",
    workDaysFor: r.work_days_for ?? undefined,
    sort: r.sort,
    active: r.active,
  };
}

function toLeg(r: any): PayPostLeg {
  return {
    code: r.code,
    name: r.name,
    amountSource: r.amount_source,
    componentCode: r.component_code ?? undefined,
    splitByEmployee: r.split_by_employee,
    category: r.category,
    accountName: r.account_name ?? undefined,
    contactName: r.contact_name ?? undefined,
    suggestDay: r.suggest_day,
    sort: r.sort,
    active: r.active,
  };
}

function toRates(r: any): PayRates {
  return {
    effectiveFrom: r.effective_from,
    ssoRate: Number(r.sso_rate),
    ssoWageMin: Number(r.sso_wage_min),
    ssoWageMax: Number(r.sso_wage_max),
    pitBrackets: r.pit_brackets ?? [],
    personalAllowance: Number(r.personal_allowance),
    expenseRate: Number(r.expense_rate),
    expenseCap: Number(r.expense_cap),
    allowanceCaps: r.allowance_caps ?? undefined,
  };
}

function toEmployee(r: any): EmployeeRow {
  return {
    empId: r.emp_id,
    entityId: r.entity_id,
    name: r.name,
    nationalId: r.national_id,
    ssoNo: r.sso_no,
    bankName: r.bank_name,
    bankAcct: r.bank_acct,
    startDate: r.start_date,
    endDate: r.end_date,
    groupCode: r.group_code,
    wageType: r.wage_type,
    baseWage: Number(r.base_wage),
    ssoExempt: r.sso_exempt,
    whtMode: r.wht_mode,
    whtFixed: Number(r.wht_fixed),
    taxAllowances: r.tax_allowances ?? {},
    active: r.active,
  };
}

function toPeriod(r: any): PeriodRow {
  return {
    periodId: r.period_id,
    entityId: r.entity_id,
    year: r.year,
    month: r.month,
    workDaysStd: Number(r.work_days_std),
    payDate: r.pay_date,
    status: r.status,
    postState: r.post_state ?? {},
  };
}

function toItem(r: any): ItemRow {
  return {
    empId: r.emp_id,
    empName: r.emp_name,
    groupCode: r.group_code,
    inputs: r.inputs ?? {},
    computed: r.computed ?? {},
    baseAmount: Number(r.base_amount),
    gross: Number(r.gross),
    sso: Number(r.sso),
    ssoEmployer: Number(r.sso_employer),
    wht: Number(r.wht),
    deductions: Number(r.deductions),
    net: Number(r.net),
    txId: r.tx_id,
  };
}

/**
 * รายงานการคำนวณรายงวด (D196) — ค่าที่แช่ไว้ของทุกคนในงวด + อัตราที่ใช้ตอนบันทึก + หัวกิจการ
 * 🚨 D89: อ่านไม่ได้ต้อง throw (ไม่ใช่คืนงวดว่าง) — ตารางที่ว่างเพราะอ่านพลาดจะดูเหมือน "ยังไม่มีใครในงวด"
 * ★ หัวกิจการอ่านไม่ได้ = null (รายงานบนจอยังเปิดได้ ปุ่มพิมพ์เป็นคนบอกเหตุผล — แบบเดียวกับสลิป)
 */
export async function getPeriodCalcSource(entityId: string, periodId: string): Promise<{
  period: PeriodRow | null;
  items: (ItemRow & { ratesSnapshot: Record<string, unknown> | null })[];
  entity: FilingEntity | null;
}> {
  const supabase = await createClient();
  const [p, it] = await Promise.all([
    supabase
      .from("payroll_periods")
      .select("period_id, entity_id, year, month, work_days_std, pay_date, status, post_state")
      .eq("entity_id", entityId)
      .eq("period_id", periodId)
      .maybeSingle(),
    supabase.from("payroll_items").select("*").eq("entity_id", entityId).eq("period_id", periodId).order("emp_id"),
  ]);
  const pr = mustRead<any>(p, "งวดเงินเดือน");
  const period = pr ? toPeriod(pr) : null;
  const items = mustRead<any[]>(it, "รายการเงินเดือนของงวด").map((r: any) => ({
    ...toItem(r),
    ratesSnapshot: (r.rates_snapshot ?? null) as Record<string, unknown> | null,
  }));
  let entity: FilingEntity | null = null;
  if (period) {
    try {
      entity = await filingEntity(period.entityId);
    } catch {
      entity = null;
    }
  }
  return { period, items, entity };
}

/**
 * ข้อมูลรายงานของปีหนึ่ง — อ่านจาก `computed` ที่แช่ไว้ตอนกดบันทึกเท่านั้น
 * 🪤 ห้ามคำนวณสดจาก config ไม่งั้นรายงานของงวดเก่าจะขยับตามเกณฑ์ที่แก้ทีหลัง
 */
export async function getPayrollReportSource(entityId: string, year: number): Promise<ReportSource[]> {
  const supabase = await createClient();
  // ★ ต้องดึง employees มาด้วย — **ชื่อ = ค่าปัจจุบันเสมอ · ตัวเงิน = ค่าที่แช่ไว้เสมอ** (D75/D80)
  //   ของเดิม query แต่ payroll_items → รายงานทั้งปีติดชื่อ snapshot ค้างไปด้วย
  const [rows, emps] = await Promise.all([
    supabase
      .from("payroll_items")
      .select("period_id, emp_id, emp_name, group_code, computed, base_amount, gross, sso, sso_employer, wht, net")
      .eq("entity_id", entityId)
      .like("period_id", `PR-${year}-%`)
      .order("period_id"),
    supabase.from("employees").select("emp_id, name").eq("entity_id", entityId),
  ]);
  // 🚨 D89 — ยอดทั้งปีหายเงียบ ๆ = รายงานเงินเดือนผิดโดยไม่มีอะไรฟ้อง
  const nameNow = new Map(
    mustRead<any[]>(emps, "ทะเบียนพนักงาน").map((e: any) => [e.emp_id as string, e.name as string]),
  );

  return mustRead<any[]>(rows, "รายการงวดเงินเดือน").map((r: any) => ({
    periodId: r.period_id,
    empId: r.emp_id,
    empName: nameNow.get(r.emp_id) || r.emp_name || "",
    groupCode: r.group_code,
    baseAmount: Number(r.base_amount),
    gross: Number(r.gross),
    sso: Number(r.sso),
    ssoEmployer: Number(r.sso_employer),
    wht: Number(r.wht),
    net: Number(r.net),
    items: Array.isArray(r.computed?.items) ? r.computed.items : [],
  }));
}

// ── เอกสารยื่นราชการ (D69) ───────────────────────────────────────────────────
/**
 * 🚨 ดึงเฉพาะค่าที่ **แช่ไว้แล้ว** — ห้ามดึง pay_components/pay_rates มาคำนวณสด
 *    (ดูเหตุผลในหัว `lib/payroll/filings.ts`) · สังเกตว่าไม่มี query ไปตาราง config เลย
 */
export type FilingData = {
  entity: FilingEntity;
  items: FilingItem[];
  emps: FilingEmployee[];
};

/**
 * ข้อมูลกิจการที่ออกเอกสาร — **กิจการของงวด = กิจการของจอ** (D192 · Q7)
 * ★ เลิกตกไปใช้กิจการหลัก (is_default) เมื่อไม่รู้กิจการ — ภงด.1/50ทวิ ออกในนามบริษัทผิด = เอกสารราชการผิด
 */
async function filingEntity(entityId: string): Promise<FilingEntity> {
  const supabase = await createClient();
  const q = supabase.from("entities").select("entity_id, name, tax_id, branch, address, sso_employer_no").eq("entity_id", entityId);
  // 🚨 D89 — อ่านไม่ได้ = ชื่อ/เลขผู้เสียภาษี/เลขนายจ้าง สปส. ว่างบนแบบที่ยื่นราชการ
  const data = mustRead<any>(await q.maybeSingle(), "ข้อมูลกิจการสำหรับเอกสารยื่น");
  return {
    entityId: data?.entity_id ?? "",
    name: data?.name ?? "",
    taxId: data?.tax_id ?? null,
    branch: data?.branch ?? null,
    address: data?.address ?? null,
    ssoEmployerNo: data?.sso_employer_no ?? null,
  };
}

/* eslint-disable @typescript-eslint/no-explicit-any */
function toFilingItem(r: any): FilingItem {
  const c = (r.computed ?? {}) as Record<string, unknown>;
  return {
    periodId: r.period_id,
    empId: r.emp_id,
    empName: r.emp_name,
    gross: Number(r.gross),
    // ★ อ่านจาก computed ที่แช่ไว้ · งวดเก่าไม่มี → undefined แล้วให้ taxBaseOf fallback
    taxableIncome: c.taxableIncome == null ? null : Number(c.taxableIncome),
    ssoWageBase: c.ssoWageBase == null ? null : Number(c.ssoWageBase),
    ssoWage: c.ssoWage == null ? null : Number(c.ssoWage),
    baseAmount: r.base_amount == null ? null : Number(r.base_amount),
    ssoWageMax: r.rates_snapshot?.ssoWageMax == null ? null : Number(r.rates_snapshot.ssoWageMax),
    sso: Number(r.sso),
    ssoEmployer: Number(r.sso_employer),
    wht: Number(r.wht),
  };
}

function toFilingEmployee(r: any): FilingEmployee {
  return {
    empId: r.emp_id,
    name: r.name,
    nationalId: r.national_id,
    ssoNo: r.sso_no,
    address: r.address,
    ssoExempt: r.sso_exempt,
  };
}

/** เอกสารรายเดือน (ภงด.1 · สปส.1-10) */
export async function getFilingPeriod(
  entityId: string,
  periodId: string,
): Promise<FilingData & { period: PeriodRow | null }> {
  const supabase = await createClient();
  const [p, it, em] = await Promise.all([
    supabase
      .from("payroll_periods")
      .select("period_id, entity_id, year, month, work_days_std, pay_date, status, post_state")
      .eq("entity_id", entityId)
      .eq("period_id", periodId)
      .maybeSingle(),
    supabase
      .from("payroll_items")
      .select("period_id, emp_id, emp_name, computed, gross, sso, sso_employer, wht, base_amount, rates_snapshot")
      .eq("entity_id", entityId)
      .eq("period_id", periodId)
      .order("emp_id"),
    supabase.from("employees").select("emp_id, name, national_id, sso_no, address, sso_exempt").eq("entity_id", entityId),
  ]);

  // D245 — อ่านงวดไม่ได้ ≠ "ไม่มีงวดนี้"
  const pRow = mustRead<any>(p, "งวดเงินเดือน");
  const period = pRow ? toPeriod(pRow) : null;

  // 🚨 งวดร่าง (ยังไม่ลงบัญชีสักขา) ห้ามออกเอกสารยื่น — D81
  //    คืน `period` ไว้ด้วยเสมอ เพื่อให้หน้าจอบอก**เหตุผล**ได้ ไม่ใช่ขึ้น "ไม่มีข้อมูล" ลอย ๆ
  //    (ปกติดร็อปดาวน์กรองให้แล้ว — ด่านนี้ไว้กันลิงก์ตรง/งวดที่ถูกถอน post ทีหลัง)
  const filed = countsForFiling(period?.status);

  return {
    period,
    // ★ D192: ออกในนามกิจการของงวด = กิจการของจอ (งวดอ่านด้วย eq entity_id แล้ว)
    entity: await filingEntity(entityId),
    // 🚨 D89 — อ่านไม่ได้แล้วปล่อยผ่าน = ยื่น ภงด.1/สปส.1-10 ขาดพนักงาน
    items: filed ? mustRead<any[]>(it, "รายการเงินเดือนของงวด").map(toFilingItem) : [],
    emps: mustRead<any[]>(em, "ทะเบียนพนักงาน").map(toFilingEmployee),
  };
}

/** เอกสารรายปี (ภงด.1ก · 50ทวิ) — `year` เป็น ค.ศ. ตาม period_id */
export async function getFilingYear(
  entityId: string,
  year: number,
): Promise<FilingData & { certs: EmpCertRow[]; draftPeriodIds: string[] }> {
  const supabase = await createClient();
  const [it, em, ct, per] = await Promise.all([
    supabase
      .from("payroll_items")
      .select("period_id, emp_id, emp_name, computed, gross, sso, sso_employer, wht, base_amount, rates_snapshot")
      .eq("entity_id", entityId)
      .like("period_id", `PR-${year}-%`)
      .order("emp_id"),
    supabase.from("employees").select("emp_id, name, national_id, sso_no, address, sso_exempt").eq("entity_id", entityId),
    supabase
      .from("wht_certificates")
      // contact_name = ชื่อที่พิมพ์ลงใบ ณ วันออก — ใบที่ออกแล้วต้องพิมพ์ซ้ำได้เหมือนเดิมเป๊ะ (D80)
      .select("doc_no, issue_date, emp_id, tax_year, base_amount, wht_amount, contact_name")
      .eq("entity_id", entityId)
      .eq("tax_year", year + 543)
      .not("emp_id", "is", null),
    // 🪤 กิจการต้องเป็น **กิจการของงวดของปีนั้น** ไม่ใช่กิจการปริยายของ tenant —
    //    ★ D192: งวดเป็นของกิจการ (PK พ่วงกิจการ · Q7) ⇒ อ่านงวดของกิจการของจอเท่านั้น = หัวเอกสารเป็นกิจการนี้เสมอ
    //    ★ D81: ดึง status มาด้วย เพราะต้องคัดงวดร่างออกจากยอดทั้งปี
    supabase
      .from("payroll_periods")
      .select("period_id, entity_id, status")
      .eq("entity_id", entityId)
      .like("period_id", `PR-${year}-%`)
      .order("period_id"),
  ]);

  type PeriodStatusRow = { period_id: string; entity_id: string; status: PeriodFilingStatus };
  const periods = mustRead<PeriodStatusRow[]>(per, "รายชื่องวดของปีนี้");
  const filed = periods.filter((p) => countsForFiling(p.status));
  const draftPeriodIds = periods.filter((p) => !countsForFiling(p.status)).map((p) => p.period_id);

  return {
    entity: await filingEntity(entityId),
    items: keepFiledItems(mustRead<any[]>(it, "รายการเงินเดือนทั้งปี").map(toFilingItem), filed.map((p) => p.period_id)),
    emps: mustRead<any[]>(em, "ทะเบียนพนักงาน").map(toFilingEmployee),
    draftPeriodIds,
    // 🚨 D89 — certs ว่างเพราะอ่านไม่ได้ = ออกเลข 50ทวิ ซ้ำเลขเดิมที่เคยออกไปแล้ว
    certs: mustRead<any[]>(ct, "ประวัติใบ 50 ทวิ").map((r: any) => ({
      docNo: r.doc_no,
      issueDate: r.issue_date,
      empId: r.emp_id,
      taxYear: r.tax_year,
      baseAmount: Number(r.base_amount),
      whtAmount: Number(r.wht_amount),
      empName: r.contact_name ?? "",
    })),
  };
}

/** ใบ 50ทวิ ของพนักงานที่ออกไปแล้ว */
export type EmpCertRow = {
  docNo: string;
  issueDate: string;
  empId: string;
  taxYear: number;
  baseAmount: number;
  whtAmount: number;
  /** ชื่อที่พิมพ์ลงใบตอนออก — ใช้ตอนแสดง/พิมพ์ซ้ำใบที่ออกแล้ว ห้ามแทนด้วยชื่อปัจจุบัน */
  empName: string;
};

/**
 * รหัส+ชื่อกิจการอื่น (ในสิทธิ์ผู้ใช้) ที่มีงวด/พนักงาน — ป้าย "งวดเดิมอยู่กิจการอื่น — สลับไป?" (D192 · สเปกส่วนที่ 11)
 * ★ คืนว่างเมื่อกิจการของจอมีข้อมูลเงินเดือนอยู่แล้ว (มีหลายกิจการเป็นเรื่องปกติ ไม่ต้องบอก)
 * 🚨 D89: อ่านไม่ได้ ≠ ไม่มีงวดที่อื่น — แต่ป้ายนี้เป็นตัวช่วย ไม่ใช่ข้อมูลเงิน ⇒ อ่านไม่ได้ = ไม่โชว์ป้าย (ไม่ล้มทั้งหน้า)
 */
export async function getPayrollElsewhere(entityId: string): Promise<{ id: string; name: string }[]> {
  const supabase = await createClient();
  const [withPay, ents] = await Promise.all([
    supabase.rpc("fn_payroll_data_entities"),
    supabase.from("entities").select("entity_id, name").order("entity_id"),
  ]);
  if (withPay.error || ents.error) return [];
  const has = new Set((withPay.data ?? []) as string[]);
  if (has.has(entityId)) return [];
  return (ents.data ?? [])
    .filter((e) => has.has(e.entity_id as string) && e.entity_id !== entityId)
    .map((e) => ({ id: e.entity_id as string, name: e.name as string }));
}
