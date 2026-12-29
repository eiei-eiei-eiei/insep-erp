import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { calcPayrollLine } from "./calc";
import { computePeriodTax, groupTaxWarnings, isRegularPay, monthsText, periodContext, priorAmounts, taxExplain, taxWarnings, taxYearContext, type TaxPriorRow } from "./taxYear";
import type { Employee, PayComponent, PayRates, TaxAllowance, TaxDetail, TaxYearContext } from "./types";

/**
 * D242 — ภาษีเงินเดือนตามคำสั่งกรมสรรพากร ที่ ป.96/2543
 * ★ golden = ตัวอย่างในคำสั่งเอง (อัตราปี 2542) + เคสอัตราปัจจุบันที่คิดมือ
 * 🚨 พนักงานในไฟล์นี้เป็นตัวสมมติทั้งหมด
 */

const RATES_2542: PayRates = {
  effectiveFrom: "1999-01-01", ssoRate: 0, ssoWageMin: 0, ssoWageMax: 0,
  pitBrackets: [
    { upTo: 50000, rate: 0 }, { upTo: 100000, rate: 0.05 }, { upTo: 500000, rate: 0.1 },
    { upTo: 1000000, rate: 0.2 }, { upTo: 1e15, rate: 0.3 },
  ],
  personalAllowance: 113600, // ลดหย่อนรวมในตัวอย่างของคำสั่ง
  expenseRate: 40, expenseCap: 60000,
};
const RATES: PayRates = {
  effectiveFrom: "2026-01-01", ssoRate: 5, ssoWageMin: 1650, ssoWageMax: 17500,
  pitBrackets: [
    { upTo: 150000, rate: 0 }, { upTo: 300000, rate: 0.05 }, { upTo: 500000, rate: 0.1 }, { upTo: 750000, rate: 0.15 },
    { upTo: 1000000, rate: 0.2 }, { upTo: 2000000, rate: 0.25 }, { upTo: 5000000, rate: 0.3 }, { upTo: 1e15, rate: 0.35 },
  ],
  personalAllowance: 60000, expenseRate: 50, expenseCap: 100000,
};

type Pay = { regular: number; special: number; sso: number };
const YEAR = "2569";
/** เดินทั้งปีทีละงวด โดยยอดสะสมมาจากผลของงวดก่อน */
function runYear(pays: Pay[], rates: PayRates, allowance?: TaxAllowance, incomplete = false): TaxDetail[] {
  const prior = { regular: 0, special: 0, sso: 0, wht: 0 };
  return pays.map((p, i) => {
    const ctx: TaxYearContext = {
      periods: pays.length, isFinal: i === pays.length - 1, prior: { ...prior },
      missingMonths: incomplete ? [1] : [], draftMonths: [],
    };
    const t = computePeriodTax(p, { taxAllowances: allowance ? { [YEAR]: allowance } : {} }, rates, YEAR, ctx);
    prior.regular += p.regular; prior.special += p.special; prior.sso += p.sso; prior.wht += t.wht;
    return t;
  });
}
const pays = (n: number, regular: number, sso = 0, special: Record<number, number> = {}): Pay[] =>
  Array.from({ length: n }, (_, i) => ({ regular, sso, special: special[i + 1] ?? 0 }));
const whts = (ts: TaxDetail[]) => ts.map((t) => t.wht);
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

describe("golden — ตัวอย่างในคำสั่ง ป.96/2543", () => {
  it("ตัวอย่าง 1: 30,000 ทุกเดือน → ภาษีทั้งปี 11,140", () => {
    const w = whts(runYear(pays(12, 30000), RATES_2542));
    expect(w).toEqual([...Array(11).fill(928), 932]);
    expect(sum(w)).toBe(11140);
  });
  it("ตัวอย่าง 2: ขึ้นเงินเดือนเป็น 60,000 ตั้งแต่ ต.ค. → ธ.ค. ปรับให้ทั้งปี = 20,140", () => {
    const w = whts(runYear([...pays(9, 30000), ...pays(3, 60000)], RATES_2542));
    expect(w).toEqual([...Array(9).fill(928), 4315, 4315, 3158]);
    expect(sum(w)).toBe(20140);
  });
  it("ตัวอย่าง 3: โบนัส 90,000 เดือน มี.ค. → หักส่วนเพิ่มทั้งก้อนเดือนนั้น 9,928", () => {
    const w = whts(runYear(pays(12, 30000, 0, { 3: 90000 }), RATES_2542));
    expect(w[2]).toBe(9928);
    expect(w[3]).toBe(928); // เดือนถัดไปกลับเป็นปกติ ไม่คูณโบนัสซ้ำ
    expect(sum(w)).toBe(20140);
  });
  it("ตัวอย่าง 4: ค่าล่วงเวลา 6,500 + 5,200 → 1,578 / 1,448 · ทั้งปี 12,310", () => {
    const w = whts(runYear(pays(12, 30000, 0, { 1: 6500, 2: 5200 }), RATES_2542));
    expect(w.slice(0, 3)).toEqual([1578, 1448, 928]);
    expect(sum(w)).toBe(12310);
  });
});

describe("อัตราปัจจุบัน — 3 จุดที่สูตรเดิมผิด", () => {
  it("① โบนัสไม่ถูกคูณ 12: 25,000 + โบนัส 25,000 เดือน มิ.ย. (สูตรเดิมคิดว่าได้ 50,000 ทุกเดือน)", () => {
    // ทั้งปี 325,000 − 100,000 − 60,000 − 10,500 = 154,500 → (154,500 − 150,000) × 5% = 225
    const w = whts(runYear(pays(12, 25000, 875, { 6: 25000 }), RATES));
    expect(sum(w)).toBe(225);
    expect(w[5]).toBe(225);
  });
  it("② ประกันสังคมที่หักจริงเป็นลดหย่อน", () => {
    const [t] = runYear(pays(12, 40000, 875), RATES);
    expect(t.allowances.find((a) => a.key === "sso")?.used).toBe(10500);
    // 480,000 − 100,000 − 60,000 − 10,500 = 309,500 → 7,500 + 950 = 8,450
    expect(t.annualTax).toBe(8450);
  });
  it("③ งวดสุดท้ายปรับให้ยอดหักทั้งปี = ภาษีของเงินได้จริง", () => {
    const ts = runYear([...pays(6, 38000, 875), ...pays(6, 42000, 875)], RATES);
    // 480,000 ทั้งปีเท่ากับเคสบน → 8,450 · ธ.ค. เก็บส่วนที่ขาดจากช่วงก่อนขึ้นเงินเดือน
    expect(whts(ts)).toEqual([...Array(6).fill(564), ...Array(5).fill(904), 546]);
    expect(sum(whts(ts))).toBe(8450);
    expect(ts[11].mode).toBe("final");
  });
  it("เข้างานกลางปี: คิดจากจำนวนเดือนที่จ่ายจริง ไม่ใช่ 12", () => {
    expect(whts(runYear(pays(3, 40000, 875), RATES))).toEqual([0, 0, 0]);
  });
  it("มีโบนัสที่คาดไว้: เฉลี่ยภาษีล่วงหน้า · งวดสุดท้ายใช้โบนัสจริง", () => {
    const a: TaxAllowance = { v: 2, personal: 60000, spouseNoIncome: true, parents: 1, expectedBonus: 51980 };
    const p = pays(12, 51980, 875, { 12: 127960 });
    const w = whts(runYear(p, RATES, a));
    expect(w).toEqual([...Array(11).fill(1585), 9187]);
    const noEst = whts(runYear(p, RATES, { ...a, expectedBonus: 0 }));
    expect(noEst.slice(0, 11)).toEqual(Array(11).fill(1152));
    expect(sum(noEst)).toBe(sum(w)); // คาดไว้เท่าไรก็ตาม ทั้งปีต้องเท่ากัน
  });
  it("โบนัสจริงไม่เกินที่คาด = ไม่คิดเพิ่มเดือนนั้น · เกิน = คิดเฉพาะส่วนเกิน", () => {
    const a: TaxAllowance = { v: 2, expectedBonus: 50000 };
    const under = runYear(pays(12, 50000, 875, { 6: 30000 }), RATES, a)[5];
    expect(under.specialWht).toBe(0);
    const over = runYear(pays(12, 50000, 875, { 6: 60000 }), RATES, a)[5];
    expect(over.specialWht).toBe(1000); // ส่วนเกิน 10,000 × ขั้น 10%
  });
  it("หักเกินไปแล้ว: งวดสุดท้าย = 0 ไม่ติดลบ + บอกยอดที่เกิน", () => {
    const ts = runYear([...pays(6, 60000, 875), ...pays(6, 20000, 875)], RATES);
    const last = ts[11];
    expect(last.wht).toBe(0);
    expect(last.overWithheld).toBeGreaterThan(0);
    expect(sum(whts(ts)) - last.annualTax).toBe(last.overWithheld);
    expect(taxWarnings(last).join()).toContain("หักเกินไปแล้ว");
  });
  it("🚨 งวดสุดท้ายแต่ยอดเดือนก่อนไม่ครบ: ไม่ปรับยอด (จะต่ำกว่าจริง) + เตือน + ยังเก็บเศษการหาร", () => {
    const ts = runYear(pays(12, 40000, 875), RATES, undefined, true);
    expect(ts[11].mode).toBe("final_incomplete");
    expect(sum(whts(ts))).toBe(8450);
    expect(taxWarnings(ts[11]).join()).toContain("ปรับภาษีให้ตรงทั้งปีไม่ได้");
  });
  it("ยอดก่อนหน้าไม่ครบ แต่กรอกยอดที่จ่ายนอกระบบไว้: ปรับยอดได้", () => {
    const ctx: TaxYearContext = {
      periods: 12, isFinal: true, prior: { regular: 240000, special: 0, sso: 5250, wht: 4224 },
      missingMonths: [1, 2, 3, 4, 5], draftMonths: [],
    };
    const t = computePeriodTax(
      { regular: 40000, special: 0, sso: 875 },
      { taxAllowances: { [YEAR]: { v: 2, outside: { income: 200000, sso: 4375, wht: 3520 } } } },
      RATES, YEAR, ctx,
    );
    expect(t.mode).toBe("final");
    expect(t.annualIncome).toBe(480000);
    expect(t.annualTax).toBe(8450);
    expect(t.wht).toBe(8450 - 4224 - 3520);
    // 🪤 เปิดช่องแล้วลบเลขออก (เหลือ 0 ทุกช่อง) ≠ กรอกยอดแล้ว
    const zero = computePeriodTax(
      { regular: 40000, special: 0, sso: 875 },
      { taxAllowances: { [YEAR]: { v: 2, outside: { income: 0, sso: 0, wht: 0 } } } }, RATES, YEAR, ctx,
    );
    expect(zero.mode).toBe("final_incomplete");
  });
});

describe("taxYearContext — ยอดสะสมของปี", () => {
  const comps: PayComponent[] = [
    { code: "house", name: "ค่าที่พัก", kind: "earning", method: "fixed", amount: 1000, taxable: true },
    { code: "ot", name: "โอที", kind: "earning", method: "variable", taxable: true },
    { code: "fuel", name: "ค่าน้ำมัน", kind: "earning", method: "fixed", taxable: false },
  ];
  const row = (month: number, o: Partial<TaxPriorRow> = {}): TaxPriorRow => ({
    empId: "E1", month, status: "posted", baseAmount: 20000, sso: 875, wht: 100,
    computed: {
      gross: 23500, taxableIncome: 23000,
      items: [
        { code: "house", kind: "earning", amount: 1000 }, { code: "ot", kind: "earning", amount: 2000 },
        { code: "fuel", kind: "earning", amount: 500 },
      ],
    },
    ...o,
  });
  const E = { empId: "E1", startDate: null, endDate: null };

  it("แยกประจำ/พิเศษของงวดเก่าที่ไม่มีรายละเอียดภาษี", () => {
    expect(priorAmounts(row(1), comps)).toEqual({ regular: 21000, special: 2000 });
  });
  it("งวดที่บันทึกด้วยสูตรใหม่ ใช้ค่าที่แช่ไว้ (แก้ธงทีหลังไม่ทำให้ขยับ)", () => {
    const r = row(1, { computed: { gross: 1, tax: { regular: 5, special: 7 } as unknown as TaxDetail } });
    expect(priorAmounts(r, [])).toEqual({ regular: 5, special: 7 });
  });
  it("รวมเฉพาะคนนี้และเดือนก่อนหน้า · บอกเดือนที่ขาดกับเดือนที่ยังเป็นร่าง", () => {
    const c = taxYearContext(E, { year: 2026, month: 5 }, [
      row(1), row(2, { computed: {} }), row(4, { status: "draft" }), row(5), row(6), row(1, { empId: "E2" }),
    ], comps);
    expect(c.prior).toEqual({ regular: 42000, special: 4000, sso: 1750, wht: 200 });
    expect(c.missingMonths).toEqual([2, 3]); // เดือน 2 มีแถวแต่ยังไม่เคยคำนวณ
    expect(c.draftMonths).toEqual([4]);
    expect(c.periods).toBe(12);
    expect(c.isFinal).toBe(false);
  });
  it("เข้า ต.ค. = 3 งวด · ไม่ถือว่า ม.ค.-ก.ย. ขาด", () => {
    const c = taxYearContext({ ...E, startDate: "2026-10-16" }, { year: 2026, month: 12 }, [row(10), row(11)], comps);
    expect(c).toMatchObject({ periods: 3, isFinal: true, missingMonths: [] });
  });
  it("พ้นสภาพ มิ.ย. = งวดสุดท้ายคือ มิ.ย. · วันที่ของปีอื่นไม่เกี่ยว", () => {
    expect(taxYearContext({ ...E, endDate: "2026-06-10" }, { year: 2026, month: 6 }, [], comps)).toMatchObject({ periods: 6, isFinal: true });
    expect(taxYearContext({ ...E, startDate: "2020-05-01", endDate: "2027-02-01" }, { year: 2026, month: 6 }, [], comps)).toMatchObject({ periods: 12, isFinal: false });
  });
  it("isRegularPay — ตั้งเองชนะ · ไม่ตั้งตัดสินจากวิธีคิด · รวมในฐาน = ประจำเสมอ", () => {
    expect(isRegularPay({ method: "fixed" })).toBe(true);
    expect(isRegularPay({ method: "percent_base", regular: null })).toBe(true);
    for (const m of ["manual", "variable", "per_unit", "tier_table"] as const) expect(isRegularPay({ method: m }), m).toBe(false);
    expect(isRegularPay({ method: "fixed", regular: false })).toBe(false);
    expect(isRegularPay({ method: "per_unit", regular: true })).toBe(true);
    expect(isRegularPay({ method: "per_unit", regular: false, prorateBase: true })).toBe(true);
  });
});

describe("ต่อเข้า engine (calcPayrollLine)", () => {
  const comps: PayComponent[] = [{ code: "bonus", name: "โบนัส", kind: "earning", method: "manual", taxable: true }];
  const emp: Employee = { empId: "E1", name: "ทดสอบ", wageType: "monthly", baseWage: 25000, whtMode: "auto", taxAllowances: {} };
  const settings = { hoursPerDay: 8, rounding: "baht" as const };
  const inputs = { workDays: 30, values: {}, manual: { bonus: 25000 } };
  const ctx = periodContext({ year: 2026, month: 6, workDaysStd: 30 }, emp, [], comps);

  it("มียอดสะสม = สูตรใหม่ · แช่ที่มาของภาษีไว้ในบรรทัด", () => {
    const l = calcPayrollLine(emp, inputs, comps, RATES, settings, ctx);
    expect(l.wht).toBe(225);
    expect(l.tax).toMatchObject({ regular: 25000, special: 25000, wht: 225 });
    expect(l.net).toBe(50000 - 875 - 225);
  });
  it("พิมพ์ทับ: ใช้ยอดที่พิมพ์ แต่ยังแช่ยอดที่ระบบคิดไว้ให้เทียบ", () => {
    const l = calcPayrollLine(emp, { ...inputs, whtOverride: 500 }, comps, RATES, settings, ctx);
    expect(l.wht).toBe(500);
    expect(l.tax?.wht).toBe(225);
  });
  it("หักยอดคงที่ / ไม่หัก: ไม่มีที่มาภาษี", () => {
    expect(calcPayrollLine({ ...emp, whtMode: "fixed", whtFixed: 100 }, inputs, comps, RATES, settings, ctx)).toMatchObject({ wht: 100 });
    expect(calcPayrollLine({ ...emp, whtMode: "none" }, inputs, comps, RATES, settings, ctx).tax).toBeUndefined();
  });
  it("ไม่มียอดสะสม = สูตรเดิมไม่ขยับ (ใช้ตรวจข้อมูลที่ย้ายจากแอปเก่า)", () => {
    const l = calcPayrollLine(emp, inputs, comps, RATES, settings, { workDaysStd: 30, monthOfYear: 6, yearBE: "2569" });
    expect(l.tax).toBeUndefined();
    // 50,000 × 12 = 600,000 − 100,000 − 60,000 = 440,000 → 7,500 + 14,000 = 21,500 ÷ 12
    expect(l.wht).toBe(1791);
  });
});

describe("ข้อความบนจอ", () => {
  it("ยังไม่กรอกลดหย่อน / งวดก่อนเป็นร่าง / เกินเพดาน", () => {
    const base = runYear(pays(12, 40000, 875), RATES)[0];
    expect(taxWarnings(base)).toEqual([expect.stringContaining("ยังไม่ได้กรอกค่าลดหย่อนปี 2569")]);
    const ok = runYear(pays(12, 40000, 875), RATES, { v: 2 })[0];
    expect(taxWarnings(ok)).toEqual([]);
    expect(taxWarnings({ ...ok, ctx: { ...ok.ctx, draftMonths: [1, 2] } })[0]).toContain("ม.ค. ก.พ.");
    const cap = runYear(pays(12, 40000, 875), RATES, { v: 2, homeLoan: 150000 })[0];
    expect(taxWarnings(cap)[0]).toContain("ดอกเบี้ยบ้าน กรอก 150,000 ใช้ได้ 100,000");
  });
  it("ที่มาของภาษี: บวกลบแล้วได้ยอดที่หักจริง ทั้งงวดปกติและงวดสุดท้าย", () => {
    for (const t of runYear(pays(12, 60000, 875, { 3: 40000 }), RATES, { v: 2, children: 1 })) {
      const { rows } = taxExplain(t);
      const amt = (s: string) => rows.find((r) => r.label === s)!.amount;
      const ded = sum(rows.filter((r) => r.label.startsWith("หัก ") && !r.label.includes("ภาษี")).map((r) => r.amount));
      expect(amt("เงินได้ทั้งปี") + ded).toBeCloseTo(amt("เงินได้สุทธิ"), 2);
      if (t.mode === "final") expect(amt("ภาษีทั้งปี") + amt("หัก ภาษีที่หักไปแล้วในปีนี้")).toBe(t.wht);
      expect(rows[rows.length - 1]).toMatchObject({ amount: t.wht });
    }
  });
  it("groupTaxWarnings — เรื่องเดียวกันรวมชื่อ · คนที่ไม่มีที่มาภาษีไม่โผล่", () => {
    const t = runYear(pays(12, 40000, 875), RATES)[0];
    const g = groupTaxWarnings([{ name: "ก", tax: t }, { name: "ข" }, { name: "ค", tax: t }]);
    expect(g).toEqual([{ text: expect.stringContaining("ยังไม่ได้กรอก"), names: ["ก", "ค"] }]);
  });
  it("monthsText", () => expect(monthsText([1, 12])).toBe("ม.ค. ธ.ค."));
});

describe("พรีวิวกับตอนบันทึกประกอบยอดสะสมที่เดียวกัน (D75/D242)", () => {
  const strip = (f: string) => readFileSync(f, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
  it.each(["app/(app)/payroll/_components/PeriodTab.tsx", "app/(app)/payroll/actions.ts"])("%s", (f) => {
    const src = strip(f);
    expect(src).toMatch(/periodContext\(\s*period,/);
    // ประกอบเองข้าง ๆ = ยอดบนจอไม่ตรงกับที่บันทึก
    expect(src).not.toMatch(/monthOfYear\s*:/);
  });
});
