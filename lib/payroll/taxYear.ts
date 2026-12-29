/**
 * lib/payroll/taxYear — ภาษีเงินเดือนตามคำสั่งกรมสรรพากร ที่ ป.96/2543 (D242)
 *
 *   เดือนปกติ (ข้อ 1)      ภาษีของเงินได้ประจำ × จำนวนงวด ÷ จำนวนงวด + ภาษีส่วนที่เพิ่มจากเงินพิเศษของเดือนนี้
 *   งวดสุดท้าย (ข้อ 2, 3)  ภาษีของเงินได้จริงทั้งปี − ที่หักไปแล้วจริง
 *
 * 🚨 ของที่ป้อนเข้าสูตร (ยอดสะสม · จำนวนงวด) ประกอบที่ `periodContext()` ที่เดียว —
 *    พรีวิวบนจอกับตอนบันทึกเรียกตัวเดียวกัน (D75) ไม่งั้นยอดบนจอกับยอดที่บันทึกคนละตัว
 * ★ ปัดลงเป็นบาทต่องวดแล้วเก็บเศษงวดสุดท้าย (กติกาปัดเดิม) — ต่างจากตัวอย่างสรรพากรแค่เศษสตางค์ ยอดทั้งปีเท่ากัน
 * ★ ประโยคบนจอตัดสินที่นี่ (มีเทสคุม · D84)
 */
import { allowanceRows, capsOf, normalizeAllowance, overCapRows } from "./allowance";
import { annualPIT } from "./tax";
import type {
  Employee, PayComponent, PayRates, PeriodContext, TaxDetail, TaxPrior, TaxYearContext,
} from "./types";

/** รายการนี้จ่ายประจำทุกเดือนไหม — ไม่ได้ตั้งเอง = ยอดคงที่ / % ของค่าจ้าง / รวมในค่าจ้างฐาน ถือเป็นประจำ */
export function isRegularPay(c: Pick<PayComponent, "regular" | "prorateBase" | "method">): boolean {
  if (c.prorateBase) return true; // รวมอยู่ในค่าจ้างฐานแล้ว แยกออกไม่ได้
  return c.regular ?? (c.method === "fixed" || c.method === "percent_base");
}

/** บรรทัดของงวดก่อนหน้าในปีเดียวกัน (ค่าที่แช่ไว้) */
export type TaxPriorRow = {
  empId: string;
  month: number;
  status: "draft" | "partial" | "posted";
  baseAmount: number;
  sso: number;
  wht: number;
  computed: Record<string, unknown>;
};

/** แยกเงินได้ที่แช่ไว้เป็น ประจำ/พิเศษ — null = แถวที่ยังไม่เคยกดคำนวณ & บันทึก */
export function priorAmounts(
  r: Pick<TaxPriorRow, "baseAmount" | "computed">,
  components: PayComponent[],
): { regular: number; special: number } | null {
  const c = r.computed ?? {};
  if (typeof c.gross !== "number") return null;
  const tax = c.tax as TaxDetail | undefined;
  if (tax && typeof tax.regular === "number") return { regular: tax.regular, special: n(tax.special) };
  // แถวก่อน D242 ไม่มีรายละเอียดภาษี — แยกจากรายการที่แจกแจงไว้
  const taxable = c.taxableIncome == null ? n(c.gross) : n(c.taxableIncome);
  const byCode = new Map(components.map((x) => [x.code, x]));
  const items = Array.isArray(c.items) ? (c.items as { code: string; kind: string; amount: number }[]) : [];
  const regularItems = items
    .filter((i) => i.kind === "earning")
    .filter((i) => { const d = byCode.get(i.code); return !!d && d.taxable === true && isRegularPay(d); })
    .reduce((s, i) => s + n(i.amount), 0);
  const regular = Math.min(taxable, n(r.baseAmount) + regularItems);
  return { regular, special: taxable - regular };
}

type EmpDates = { startDate?: string | null; endDate?: string | null };

/** เดือนแรก/เดือนสุดท้ายที่จ่ายในปีนี้ */
function monthRange(emp: EmpDates, year: number, month: number): { first: number; last: number } {
  const inYear = (d?: string | null) => (d && Number(d.slice(0, 4)) === year ? Number(d.slice(5, 7)) : null);
  // งวดที่กำลังคิดอยู่ต้องอยู่ในช่วงเสมอ (แถวที่เติมไว้ก่อนแก้วันเริ่ม/วันพ้นสภาพ)
  return { first: Math.min(inYear(emp.startDate) ?? 1, month), last: Math.max(inYear(emp.endDate) ?? 12, month) };
}

export function taxYearContext(
  emp: EmpDates & { empId: string },
  period: { year: number; month: number },
  priorRows: TaxPriorRow[],
  components: PayComponent[],
): TaxYearContext {
  const { first, last } = monthRange(emp, period.year, period.month);
  const prior: TaxPrior = { regular: 0, special: 0, sso: 0, wht: 0 };
  const have = new Set<number>();
  const draftMonths: number[] = [];
  for (const r of priorRows) {
    if (r.empId !== emp.empId || r.month >= period.month) continue;
    const a = priorAmounts(r, components);
    if (!a) continue;
    have.add(r.month);
    prior.regular += a.regular;
    prior.special += a.special;
    prior.sso += n(r.sso);
    prior.wht += n(r.wht);
    if (r.status === "draft") draftMonths.push(r.month);
  }
  const missingMonths: number[] = [];
  for (let m = first; m < period.month; m++) if (!have.has(m)) missingMonths.push(m);
  return {
    periods: last - first + 1,
    isFinal: period.month === last,
    prior,
    missingMonths,
    draftMonths: draftMonths.sort((a, b) => a - b),
  };
}

/** ประกอบ context ของงวดให้ engine — ใช้ทั้งพรีวิวและตอนบันทึก */
export function periodContext(
  period: { year: number; month: number; workDaysStd: number },
  emp: EmpDates & { empId: string },
  priorRows: TaxPriorRow[],
  components: PayComponent[],
): PeriodContext {
  return {
    workDaysStd: period.workDaysStd,
    monthOfYear: period.month,
    yearBE: String(period.year + 543),
    tax: taxYearContext(emp, period, priorRows, components),
  };
}

/** ภาษีทั้งปีของเงินได้ก้อนหนึ่ง */
function taxOn(income: number, sso: number, emp: Pick<Employee, "taxAllowances">, rates: PayRates, yearBE: string) {
  const expense = Math.min((income * n(rates.expenseRate)) / 100, n(rates.expenseCap));
  const allowances = allowanceRows(emp.taxAllowances?.[yearBE], rates, income, expense, sso);
  const allowanceTotal = allowances.reduce((s, r) => s + r.used, 0);
  const netTaxable = Math.max(0, income - expense - allowanceTotal);
  return { expense, allowances, allowanceTotal, netTaxable, annualTax: annualPIT(netTaxable, rates.pitBrackets) };
}

/**
 * ภาษีหัก ณ ที่จ่ายของงวด
 * @param pay เงินได้ที่ต้องเสียภาษีของงวดนี้ แยกประจำ/พิเศษ + ประกันสังคมที่หักพนักงาน
 */
export function computePeriodTax(
  pay: { regular: number; special: number; sso: number },
  emp: Pick<Employee, "taxAllowances">,
  rates: PayRates,
  yearBE: string,
  ctx: TaxYearContext,
): TaxDetail {
  const allow = normalizeAllowance(emp.taxAllowances?.[yearBE], capsOf(rates));
  const expectedBonus = n(allow?.expectedBonus);
  const common = {
    yearBE,
    allowanceEntered: allow != null,
    ctx,
    regular: pay.regular,
    special: pay.special,
    sso: pay.sso,
    expectedBonus,
  };

  // ── งวดสุดท้าย: ปรับให้ยอดหักทั้งปี = ภาษีจริง (ข้อ 2, 3) ───────────────────
  //    ยอดก่อนหน้าไม่ครบ = ปรับไม่ได้ (ภาษีจะต่ำกว่าจริง) เว้นแต่กรอกยอดที่จ่ายนอกระบบไว้
  const outside = allow?.outside;
  if (ctx.isFinal && (ctx.missingMonths.length === 0 || n(outside?.income) > 0)) {
    const annualIncome = ctx.prior.regular + ctx.prior.special + n(outside?.income) + pay.regular + pay.special;
    const annualSso = ctx.prior.sso + n(outside?.sso) + pay.sso;
    const t = taxOn(annualIncome, annualSso, emp, rates, yearBE);
    const due = Math.round(t.annualTax - ctx.prior.wht - n(outside?.wht));
    return {
      ...common, ...t, mode: "final", annualIncome, annualSso,
      regularWht: Math.max(0, due), specialWht: 0,
      wht: Math.max(0, due), overWithheld: Math.max(0, -due),
    };
  }

  // ── งวดปกติ (ข้อ 1) ─────────────────────────────────────────────────────────
  const N = Math.max(1, ctx.periods);
  const regularYear = pay.regular * N;
  const annualSso = pay.sso * N;
  const on = (special: number) => taxOn(regularYear + special, annualSso, emp, rates, yearBE);
  // เงินพิเศษที่คาดไว้ถูกเฉลี่ยในภาษีประจำแล้ว — คิดเพิ่มเฉพาะส่วนที่เกินที่คาด
  const before = Math.max(expectedBonus, ctx.prior.special);
  const after = Math.max(expectedBonus, ctx.prior.special + pay.special);
  const base = on(expectedBonus);
  const perPeriod = Math.floor(base.annualTax / N);
  // งวดสุดท้ายที่ปรับยอดไม่ได้ ยังต้องเก็บเศษของการหาร (ข้อ 1(3))
  const regularWht = ctx.isFinal ? base.annualTax - perPeriod * (N - 1) : perPeriod;
  const specialWht = Math.max(0, on(after).annualTax - on(before).annualTax);
  const shown = on(after);
  return {
    ...common, ...shown,
    mode: ctx.isFinal ? "final_incomplete" : "monthly",
    annualIncome: regularYear + after, annualSso,
    regularWht, specialWht, wht: regularWht + specialWht, overWithheld: 0,
  };
}

// ── ข้อความบนจอ ───────────────────────────────────────────────────────────────

const MONTH_TH = ["ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.", "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."];
export function monthsText(months: number[]): string {
  return months.map((m) => MONTH_TH[m - 1] ?? String(m)).join(" ");
}

/** คำเตือนของภาษีคนนี้ (ว่าง = ไม่มีอะไรต้องระวัง) */
export function taxWarnings(t: TaxDetail): string[] {
  const out: string[] = [];
  if (!t.allowanceEntered) {
    out.push(`ยังไม่ได้กรอกค่าลดหย่อนปี ${t.yearBE} — คิดให้แค่ส่วนตัวกับประกันสังคม`);
  }
  if (t.mode === "final_incomplete") {
    out.push(`ไม่มียอดเดือน ${monthsText(t.ctx.missingMonths)} ในระบบ จึงปรับภาษีให้ตรงทั้งปีไม่ได้ — ตรวจวันเริ่มงาน หรือกรอกยอดที่จ่ายนอกระบบในข้อมูลพนักงาน`);
  }
  if (t.ctx.draftMonths.length > 0) {
    out.push(`งวด ${monthsText(t.ctx.draftMonths)} ยังเป็นร่าง — แก้งวดนั้นแล้วต้องคำนวณงวดนี้ใหม่`);
  }
  if (t.overWithheld > 0) {
    out.push(`ปีนี้หักเกินไปแล้ว ${money(t.overWithheld)} บาท — งวดนี้ไม่หักเพิ่ม พนักงานขอคืนได้ตอนยื่นภาษี`);
  }
  for (const r of overCapRows(t.allowances)) {
    out.push(`${r.label} กรอก ${money(r.entered)} ใช้ได้ ${money(r.used)} (เกินเพดาน)`);
  }
  return out;
}

/** รวมคำเตือนเรื่องเดียวกันของหลายคนเป็นบรรทัดเดียว (งวดที่มีหลายสิบคนต้องอ่านไหว) */
export function groupTaxWarnings(list: { name: string; tax?: TaxDetail }[]): { text: string; names: string[] }[] {
  const by = new Map<string, string[]>();
  for (const e of list) {
    for (const w of e.tax ? taxWarnings(e.tax) : []) by.set(w, [...(by.get(w) ?? []), e.name]);
  }
  return [...by].map(([text, names]) => ({ text, names }));
}

export type TaxExplainRow = { label: string; amount: number; strong?: boolean };

/** ที่มาของยอดภาษีทีละบรรทัด */
export function taxExplain(t: TaxDetail): { title: string; rows: TaxExplainRow[] } {
  const rows: TaxExplainRow[] = [];
  const out = t.mode === "final" ? t.annualIncome - t.ctx.prior.regular - t.ctx.prior.special - t.regular - t.special : 0;
  if (t.mode === "final") {
    rows.push({ label: "เงินได้งวดก่อนหน้าของปีนี้", amount: t.ctx.prior.regular + t.ctx.prior.special });
    if (Math.abs(out) > 0.005) rows.push({ label: "เงินได้ที่จ่ายนอกระบบ", amount: out });
    rows.push({ label: "เงินได้งวดนี้", amount: t.regular + t.special });
  } else {
    rows.push({ label: `เงินได้ประจำ ${money(t.regular)} × ${t.ctx.periods} งวด`, amount: t.regular * t.ctx.periods });
    const special = t.annualIncome - t.regular * t.ctx.periods;
    if (special > 0.005) {
      rows.push({
        label: t.ctx.prior.special + t.special >= t.expectedBonus ? "เงินพิเศษที่จ่ายแล้วในปีนี้ (รวมงวดนี้)" : "เงินพิเศษที่คาดว่าจะได้ทั้งปี",
        amount: special,
      });
    }
  }
  rows.push({ label: "เงินได้ทั้งปี", amount: t.annualIncome, strong: true });
  rows.push({ label: "หัก ค่าใช้จ่าย", amount: -t.expense });
  for (const a of t.allowances) rows.push({ label: `หัก ${a.label}`, amount: -a.used });
  rows.push({ label: "เงินได้สุทธิ", amount: t.netTaxable, strong: true });
  rows.push({ label: "ภาษีทั้งปี", amount: t.annualTax, strong: true });
  if (t.mode === "final") {
    rows.push({ label: "หัก ภาษีที่หักไปแล้วในปีนี้", amount: -(t.annualTax - t.wht + t.overWithheld) });
  } else {
    if (t.specialWht > 0) {
      rows.push({ label: "ภาษีของเงินประจำงวดนี้", amount: t.regularWht });
      rows.push({ label: "ภาษีของเงินพิเศษงวดนี้", amount: t.specialWht });
    }
  }
  rows.push({ label: "ภาษีที่ระบบคิดให้งวดนี้", amount: t.wht, strong: true });
  return {
    title: t.mode === "final" ? "งวดสุดท้ายของปี — ปรับให้เท่าภาษีจริงทั้งปี" : `ประมาณการทั้งปี แล้วเฉลี่ย ${t.ctx.periods} งวด`,
    rows,
  };
}

function money(x: number): string {
  return n(x).toLocaleString("en-US", { maximumFractionDigits: 2 });
}
function n(v: unknown): number {
  const x = Number(v);
  return Number.isFinite(x) ? x : 0;
}
