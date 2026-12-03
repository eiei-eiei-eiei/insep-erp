import { describe, it, expect } from "vitest";
import {
  buildCalcReport,
  calcCaptions,
  calcCellText,
  calcLineDiffers,
  calcReportTable,
  deductionLabel,
  storedCalcLine,
  CALC_FORMULA_REMOVED,
  CALC_MARK_OVERRIDE,
  CALC_NOTE_NO_EMP,
  CALC_NOTE_STALE,
  CALC_NOTE_UNSAVED,
  type CalcConfig,
  type CalcEmployee,
  type CalcPeriodMeta,
  type CalcSourceItem,
} from "./calcReport";
import { calcPayrollLine } from "./calc";
import { employeeForCalc } from "./periodView";
import { ssoEmployerContribution } from "./sso";
import type { PayRates } from "./types";

/**
 * D196 — รายงานการคำนวณเงินเดือนรายคน (งวดเดียว · แถว = พนักงาน · คอลัมน์ = ทุกขั้นของการคำนวณ)
 * 🚨 รายงาน "แสดงอย่างเดียว" — ตัวเลขทุกช่องต้องมาจากค่าที่แช่ไว้ ไม่ใช่ค่าที่คิดใหม่
 *    (เทสข้อ "แก้การตั้งค่าหลังบันทึก" คุมเรื่องนี้)
 */

const RATES: PayRates = {
  effectiveFrom: "2026-01-01",
  ssoRate: 5,
  ssoWageMin: 1650,
  ssoWageMax: 17500,
  pitBrackets: [
    { upTo: 150000, rate: 0 },
    { upTo: 300000, rate: 0.05 },
    { upTo: 1e15, rate: 0.1 },
  ],
  personalAllowance: 60000,
  expenseRate: 50,
  expenseCap: 100000,
};

const CONFIG: CalcConfig = {
  inputs: [
    { code: "ot_hr", label: "OT", unit: "ชม.", sort: 1, active: true },
    { code: "late", label: "มาสาย", unit: "ครั้ง", sort: 2, active: true },
    { code: "old", label: "ช่องเก่า", unit: null, sort: 3, active: false },
  ],
  variables: [
    { code: "hr", name: "อัตรา/ชม.", source: "base_wage", steps: [{ op: "div", kind: "work_days_std" }, { op: "div", kind: "hours_per_day" }], sort: 1 },
  ],
  components: [
    { code: "ot", name: "ค่าล่วงเวลา", kind: "earning", method: "variable", variableCode: "hr", multiplier: 1.5, inputKeys: ["ot_hr"], taxable: true, sort: 1 },
    { code: "pos", name: "ค่าตำแหน่ง", kind: "earning", method: "fixed", amount: 1000, prorateBase: true, ssoBase: true, taxable: true, sort: 2 },
    { code: "meal", name: "ค่าอาหาร", kind: "earning", method: "fixed", amount: 0, sort: 3 },
    { code: "late_d", name: "สาย", kind: "deduction", method: "per_unit", amount: 50, inputKeys: ["late"], sort: 4 },
  ],
  settings: { hoursPerDay: 8, rounding: "satang" },
};

const PERIOD: CalcPeriodMeta = { year: 2026, month: 5, workDaysStd: 30, status: "draft" };

const EMPS: CalcEmployee[] = [
  { empId: "T-E1", name: "สมชาย ทดสอบ", groupCode: "A", wageType: "monthly_prorate", baseWage: 15000, whtMode: "none" },
  { empId: "T-E2", name: "สมหญิง ทดสอบ", groupCode: "B", wageType: "monthly", baseWage: 20000, whtMode: "fixed", whtFixed: 300 },
];

/** แถวที่ "กดคำนวณ & บันทึกแล้ว" — ประกอบแบบเดียวกับฝั่งบันทึก (actions.calcLine) */
function savedItem(emp: CalcEmployee, workDays: number, values: Record<string, number>, extra: Partial<CalcSourceItem["inputs"]> = {}, cfg = CONFIG): CalcSourceItem {
  const line = calcPayrollLine(
    employeeForCalc(emp),
    { workDays, values, manual: {}, whtOverride: extra.whtOverride ?? null },
    cfg.components,
    RATES,
    cfg.settings,
    { workDaysStd: PERIOD.workDaysStd, monthOfYear: PERIOD.month, yearBE: String(PERIOD.year + 543) },
    cfg.variables,
  );
  return {
    empId: emp.empId,
    empName: emp.name + " (ชื่อเก่า)",
    groupCode: emp.groupCode ?? null,
    inputs: { workDays, values, manual: {}, whtOverride: null, ...extra },
    computed: line as unknown as Record<string, unknown>,
    ratesSnapshot: RATES as unknown as Record<string, unknown>,
    baseAmount: line.baseAmount,
    gross: line.gross,
    sso: line.sso,
    ssoEmployer: ssoEmployerContribution(line.ssoWageBase, RATES),
    wht: line.wht,
    net: line.net,
  };
}

describe("buildCalcReport — คอลัมน์ตามการตั้งค่าของบริษัท", () => {
  const items = [savedItem(EMPS[0], 26, { ot_hr: 10, late: 2 }), savedItem(EMPS[1], 30, {})];
  const r = buildCalcReport(PERIOD, items, EMPS, CONFIG);
  const keys = r.columns.map((c) => c.key);

  it("เรียงขั้นการคำนวณ: คน → วัน → ช่องกรอก → ตัวแปร → ฐาน → เพิ่ม → สรุป/หัก → สุทธิ", () => {
    expect(keys).toEqual([
      "name", "empId", "group", "wage", "days",
      "in:ot_hr", "in:late",
      "var:hr",
      "base",
      "earn:ot", "earn:meal",
      "gross", "ssoBase", "sso", "taxable", "wht",
      "ded:late_d",
      "net", "ssoEmployer",
    ]);
  });

  it("ช่องกรอกที่ปิดใช้และไม่มีค่าในงวด = ไม่มีคอลัมน์ · ค่าตำแหน่ง (รวมในฐาน) ไม่แยกคอลัมน์ แต่บอกในสูตรฐาน", () => {
    expect(keys).not.toContain("in:old");
    expect(keys).not.toContain("earn:pos");
    expect(r.columns.find((c) => c.key === "base")!.formula).toContain("รวม ค่าตำแหน่ง ไว้ในฐาน");
  });

  it("หัวคอลัมน์มีหน่วย + บรรทัดสูตรจากการตั้งค่า", () => {
    expect(r.columns.find((c) => c.key === "in:ot_hr")!.label).toBe("OT (ชม.)");
    expect(r.columns.find((c) => c.key === "var:hr")!.formula).toBe("((ฐานเงินเดือน ÷ วันมาตรฐาน) ÷ ชม./วัน)");
    expect(r.columns.find((c) => c.key === "earn:ot")!.formula).toBe("อัตรา/ชม. × 1.5 × (OT)"); // รูปเดียวกับหน้าตั้งค่า (componentFormulaText)
    expect(r.columns.find((c) => c.key === "ded:late_d")!.label).toBe("หัก สาย");
    expect(r.columns.find((c) => c.key === "sso")!.formula).toBe("5% ของฐานประกันสังคม (ฐานขั้นต่ำ 1,650 · สูงสุด 17,500)");
  });

  it("ตัวเลขในแถว = ค่าที่แช่ไว้ · ชื่อ = ชื่อปัจจุบันในทะเบียน", () => {
    const a = r.rows[0];
    const line = storedCalcLine(items[0])!;
    expect(a.cells.name).toBe("สมชาย ทดสอบ");
    expect(a.cells.wage).toBe("รายเดือน (ลดตามวันมาทำงาน)");
    expect(a.cells.days).toBe(26);
    expect(a.cells["in:ot_hr"]).toBe(10);
    expect(a.cells["var:hr"]).toBeCloseTo(15000 / 30 / 8, 6);
    expect(a.cells.base).toBe(items[0].baseAmount);
    expect(a.cells["earn:ot"]).toBe(line.items.find((i) => i.code === "ot")!.amount);
    expect(a.cells["earn:meal"]).toBeNull();
    expect(a.cells["ded:late_d"]).toBe(100);
    expect(a.cells.net).toBe(items[0].net);
    expect(a.cells.taxable).toBe(line.taxableIncome);
    expect(a.saved).toBe(true);
    expect(a.stale).toBe(false);
    expect(a.notes).toEqual([]);
  });

  it("แถวรวม = ผลรวมคอลัมน์เงิน", () => {
    expect(r.totals.net).toBeCloseTo(items[0].net + items[1].net, 2);
    expect(r.totals.base).toBeCloseTo(items[0].baseAmount + items[1].baseAmount, 2);
    expect(r.totals.days).toBeUndefined();
  });

  it("ไม่มีคำเตือนเมื่อทุกคนบันทึกแล้วและไม่มีอะไรเปลี่ยน", () => {
    expect(r.unsaved).toBe(0);
    expect(r.stale).toBe(0);
    expect(r.captions.every((c) => c.tone === "info")).toBe(true);
  });
});

describe("buildCalcReport — แถวที่ยังไม่บันทึก / ป้าย", () => {
  it("computed ว่าง = ไม่มีตัวเลข + ป้ายยังไม่ได้คำนวณ · ไม่นับในยอดรวม", () => {
    const blank: CalcSourceItem = {
      empId: "T-E2", empName: "x", groupCode: null, inputs: {}, computed: {}, ratesSnapshot: {},
      baseAmount: 0, gross: 0, sso: 0, ssoEmployer: 0, wht: 0, net: 0,
    };
    const ok = savedItem(EMPS[0], 30, {});
    const r = buildCalcReport(PERIOD, [ok, blank], EMPS, CONFIG);
    expect(r.rows[1].saved).toBe(false);
    expect(r.rows[1].notes).toContain(CALC_NOTE_UNSAVED);
    expect(r.rows[1].cells.net).toBeNull();
    expect(r.totals.net).toBe(ok.net);
    expect(r.unsaved).toBe(1);
    expect(r.captions.some((c) => c.tone === "warn" && c.text.includes("1 คนยังไม่ได้คำนวณ"))).toBe(true);
  });

  it("วันทำงานแก้เอง / ภาษีกรอกเอง = ป้าย \"แก้เอง\"", () => {
    const it1 = savedItem(EMPS[0], 20, {}, { workDaysOverride: 20, whtOverride: 500 });
    const r = buildCalcReport(PERIOD, [it1], EMPS, CONFIG);
    expect(r.rows[0].marks.days).toBe(CALC_MARK_OVERRIDE);
    expect(r.rows[0].marks.wht).toBe(CALC_MARK_OVERRIDE);
    expect(r.rows[0].cells.wht).toBe(500);
  });

  it("ไม่พบในทะเบียนแล้ว = ใช้ชื่อที่แช่ไว้ + ป้าย (และไม่ตรวจเปลี่ยนหลังบันทึก)", () => {
    const it1 = savedItem(EMPS[0], 30, {});
    const r = buildCalcReport(PERIOD, [it1], [], CONFIG);
    expect(r.rows[0].cells.name).toBe("สมชาย ทดสอบ (ชื่อเก่า)");
    expect(r.rows[0].notes).toEqual([CALC_NOTE_NO_EMP]);
    expect(r.rows[0].stale).toBe(false);
  });
});

describe("buildCalcReport — แก้การตั้งค่า/ทะเบียนหลังบันทึก", () => {
  const items = [savedItem(EMPS[0], 26, { ot_hr: 10 })];

  it("🚨 ตัวเลขยังเป็นค่าที่แช่ไว้ แม้คิดใหม่จะได้ไม่เท่า · ป้ายเปลี่ยนหลังบันทึก", () => {
    const cfg2: CalcConfig = {
      ...CONFIG,
      components: CONFIG.components.map((c) => (c.code === "ot" ? { ...c, multiplier: 2 } : c)),
    };
    const r = buildCalcReport({ ...PERIOD, status: "posted" }, items, EMPS, cfg2);
    expect(r.rows[0].cells["earn:ot"]).toBe(storedCalcLine(items[0])!.items.find((i) => i.code === "ot")!.amount);
    expect(r.rows[0].cells.net).toBe(items[0].net);
    expect(r.rows[0].stale).toBe(true);
    expect(r.rows[0].notes).toContain(CALC_NOTE_STALE);
    expect(r.captions.some((c) => c.tone === "warn" && c.text.includes("ตัวเลขยังเป็นค่าที่บันทึกไว้"))).toBe(true);
  });

  it("ขึ้นเงินเดือนในทะเบียนหลังบันทึก (งวดร่าง) = เตือนให้กดบันทึกใหม่", () => {
    const emps = [{ ...EMPS[0], baseWage: 16000 }, EMPS[1]];
    const r = buildCalcReport(PERIOD, items, emps, CONFIG);
    expect(r.stale).toBe(1);
    expect(r.captions.some((c) => c.text.includes("กด คำนวณ & บันทึก ที่แท็บงวดจ่ายอีกครั้ง"))).toBe(true);
  });

  it("รายการที่ลบจากการตั้งค่าแล้วแต่งวดนี้มียอด = ยังมีคอลัมน์ + บอกว่าลบแล้ว", () => {
    const cfg2: CalcConfig = { ...CONFIG, components: CONFIG.components.filter((c) => c.code !== "ot") };
    const r = buildCalcReport(PERIOD, items, EMPS, cfg2);
    const col = r.columns.find((c) => c.key === "earn:ot")!;
    expect(col.label).toBe("ค่าล่วงเวลา");
    expect(col.formula).toBe(CALC_FORMULA_REMOVED);
    expect(r.rows[0].cells["earn:ot"]).toBeGreaterThan(0);
  });

  it("ช่องกรอกที่ปิดใช้แล้วแต่งวดนี้มีค่า = ยังมีคอลัมน์", () => {
    const it1 = savedItem(EMPS[0], 30, { old: 3 });
    const r = buildCalcReport(PERIOD, [it1], EMPS, CONFIG);
    const col = r.columns.find((c) => c.key === "in:old")!;
    expect(col.formula).toBe("ช่องนี้ปิดใช้แล้ว");
    expect(r.rows[0].cells["in:old"]).toBe(3);
  });

  it("ตัวแปรเปลี่ยนสูตรแต่ยอดเงินเท่าเดิม (ไม่มีใครทำ OT) ก็ยังนับว่าเปลี่ยน", () => {
    const it1 = savedItem(EMPS[0], 30, {});
    const cfg2: CalcConfig = {
      ...CONFIG,
      variables: [{ ...CONFIG.variables[0], steps: [{ op: "div", kind: "constant", value: 26 }, { op: "div", kind: "hours_per_day" }] }],
    };
    expect(buildCalcReport(PERIOD, [it1], EMPS, cfg2).rows[0].stale).toBe(true);
  });
});

describe("deductionLabel", () => {
  it("เติม \"หัก\" เฉพาะชื่อที่ยังไม่ขึ้นต้นด้วยหัก (เทสเบราว์เซอร์ D196)", () => {
    expect(deductionLabel("สาย")).toBe("หัก สาย");
    expect(deductionLabel("หักมาสาย")).toBe("หักมาสาย");
    expect(deductionLabel("หัก เงินกู้")).toBe("หัก เงินกู้");
  });
});

describe("calcCaptions", () => {
  it("ร่าง vs ลงบัญชีแล้ว พูดคนละเรื่อง", () => {
    expect(calcCaptions(false, 0, 0)[0].text).toMatch(/^งวดร่าง/);
    expect(calcCaptions(true, 0, 0)[0].text).toMatch(/^งวดนี้ลงบัญชีแล้ว/);
    expect(calcCaptions(true, 0, 0)).toHaveLength(2);
  });
});

describe("calcLineDiffers", () => {
  const base = storedCalcLine(savedItem(EMPS[0], 30, { ot_hr: 2 }))!;
  it("เท่ากันทุกช่อง = ไม่ต่าง · เศษทศนิยมเกิน 2 ตำแหน่งไม่นับ", () => {
    expect(calcLineDiffers(base, { ...base, net: base.net + 0.001 })).toBe(false);
  });
  it("รายการย้ายยอดกันเองแต่สุทธิเท่าเดิม = ต่าง", () => {
    const moved = { ...base, items: base.items.map((i) => ({ ...i, code: i.code === "ot" ? "ot2" : i.code })) };
    expect(calcLineDiffers(base, moved)).toBe(true);
  });
});

describe("ส่งออก", () => {
  const items = [savedItem(EMPS[0], 26, { ot_hr: 10 }, { whtOverride: 200 })];
  const r = buildCalcReport(PERIOD, items, EMPS, CONFIG);

  it("Excel: หัว · สูตร · คน · รวม — ตัวเลขเป็น number · ป้ายอยู่คอลัมน์หมายเหตุ", () => {
    const t = calcReportTable(r);
    expect(t[0][0]).toBe("ชื่อ");
    expect(t[0].at(-1)).toBe("หมายเหตุ");
    expect(t[1][r.columns.findIndex((c) => c.key === "var:hr")]).toContain("÷");
    const row = t[2];
    expect(typeof row[r.columns.findIndex((c) => c.key === "net")]).toBe("number");
    expect(row.at(-1)).toBe("หัก ภาษี ณ ที่จ่าย: แก้เอง");
    expect(t.at(-1)![0]).toBe("รวม");
    expect(t).toHaveLength(4);
  });

  it("ข้อความในช่อง: เงิน 2 ตำแหน่ง · ว่าง = —", () => {
    const net = r.columns.find((c) => c.key === "net")!;
    const hr = r.columns.find((c) => c.key === "var:hr")!;
    expect(calcCellText(net, 1234.5)).toBe("1,234.50");
    expect(calcCellText(net, null)).toBe("—");
    expect(calcCellText(hr, 62.5)).toBe("62.5");
  });
});
