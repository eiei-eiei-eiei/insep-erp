/**
 * lib/payroll/calcReport — รายงานการคำนวณเงินเดือนรายคน ของงวดเดียว (D196)
 *
 * ตารางเดียว: **แถว = พนักงาน · คอลัมน์ = ทุกขั้นของการคำนวณ** ตามการตั้งค่าของกิจการนั้น
 *   คน → วันทำงาน → ช่องกรอก → ตัวแปรกลาง → ค่าจ้างฐาน → รายการเพิ่ม → รวมเงินได้
 *   → ฐาน/เงินสมทบประกันสังคม → เงินได้ที่ต้องเสียภาษี/ภาษี → รายการหัก → สุทธิ → สมทบนายจ้าง
 * ใต้หัวคอลัมน์มีบรรทัด "สูตร" (มาจากการตั้งค่าปัจจุบัน) ให้อ่านว่าช่องนั้นคิดมาจากอะไร
 *
 * 🚨 รายงานนี้ **แสดงอย่างเดียว ไม่คำนวณเงิน** — ทุกตัวเลขในตารางมาจากค่าที่แช่ไว้ใน
 *    `payroll_items` ตอนกด "คำนวณ & บันทึก" (inputs · computed · คอลัมน์ยอด) ไม่ว่างวดจะร่างหรือลงบัญชีแล้ว
 *    (D66/D75 — ตัวเลขที่บันทึก/ลงบัญชีแล้วห้ามขยับตามเกณฑ์ที่แก้ทีหลัง · ตรงกับแท็บรายงานทั้งปี)
 * ★ ที่เรียก `calcPayrollLine` ข้างล่าง **ไม่ได้เอาผลไปแสดง** — ใช้แค่ตรวจว่า "ถ้าคิดใหม่ตอนนี้ได้เท่าเดิมไหม"
 *   (ไม่เท่า = การตั้งค่า/ทะเบียนพนักงานเปลี่ยนหลังบันทึก → บรรทัดสูตรบนหัวคอลัมน์อาจไม่ใช่ที่ใช้คิดแถวนั้น ต้องบอก)
 *   ประกอบ Employee ด้วย `employeeForCalc` ตัวเดียวกับฝั่งบันทึก · อัตราใช้ `rates_snapshot` ที่ฝั่งบันทึกใช้จริง
 * ★ ประโยคบนจอทุกประโยคตัดสินที่นี่ (มีเทสคุม) — คอมโพเนนต์ห้ามแต่งเอง (D84/D91)
 */
import { calcPayrollLine } from "./calc";
import { employeeForCalc } from "./periodView";
import type { PayComponent, PayRates, PayrollLine, PayrollSettings, PayVariable, WageType } from "./types";
import { componentFormulaText, variableFormulaText } from "./varText";
import { WAGE_LABEL, wageBaseText } from "./workDays";

/** ช่องกรอกของการตั้งค่า (pay_inputs) — เท่าที่รายงานใช้ */
export type CalcInputDef = { code: string; label: string; unit?: string | null; sort?: number; active?: boolean };

/** ทะเบียนพนักงาน (ปัจจุบัน) — รูปเดียวกับที่ `employeeForCalc` รับ */
export type CalcEmployee = Parameters<typeof employeeForCalc>[0];

/** 1 แถวของ payroll_items เท่าที่รายงานใช้ */
export type CalcSourceItem = {
  empId: string;
  /** ชื่อที่แช่ไว้ตอนสร้างงวด — ใช้เมื่อไม่พบในทะเบียนแล้วเท่านั้น (ชื่อ = ค่าปัจจุบันเสมอ · D75) */
  empName: string;
  groupCode: string | null;
  inputs: {
    workDays?: number;
    workDaysOverride?: number | null;
    values?: Record<string, number>;
    manual?: Record<string, number>;
    whtOverride?: number | null;
  };
  computed: Record<string, unknown>;
  ratesSnapshot?: Record<string, unknown> | null;
  baseAmount: number;
  gross: number;
  sso: number;
  ssoEmployer: number;
  wht: number;
  net: number;
};

export type CalcPeriodMeta = {
  year: number;
  month: number;
  workDaysStd: number;
  status: "draft" | "partial" | "posted";
};

export type CalcConfig = {
  inputs: CalcInputDef[];
  components: PayComponent[];
  variables: PayVariable[];
  settings: PayrollSettings;
};

export type CalcColumnGroup =
  | "person"
  | "days"
  | "input"
  | "variable"
  | "base"
  | "earning"
  | "deduction"
  | "summary";

export type CalcColumn = {
  key: string;
  group: CalcColumnGroup;
  label: string;
  /** บรรทัดสูตรใต้หัวคอลัมน์ (จากการตั้งค่าปัจจุบัน) */
  formula?: string;
  /** ตัวเลขเงิน (จัดรูป 2 ตำแหน่ง + มีแถวรวม) · false = ข้อความ/จำนวนหน่วย */
  money: boolean;
  /** ช่องตัวเลขที่ไม่ใช่เงิน (วัน · ชม. · ตัวแปร) */
  numeric: boolean;
};

export type CalcCell = number | string | null;

export type CalcRow = {
  empId: string;
  /** กด "คำนวณ & บันทึก" แล้วหรือยัง — false = ไม่มีตัวเลขให้แสดง */
  saved: boolean;
  /** ถ้าคิดใหม่ตอนนี้ได้ไม่เท่าที่บันทึกไว้ */
  stale: boolean;
  cells: Record<string, CalcCell>;
  /** ป้ายเล็กใต้ค่าในช่อง (เช่น "แก้เอง") — key = column key */
  marks: Record<string, string>;
  /** ป้ายของทั้งแถว (ขึ้นใต้ชื่อ) */
  notes: string[];
};

export type CalcCaption = { tone: "info" | "warn"; text: string };

export type CalcReport = {
  columns: CalcColumn[];
  rows: CalcRow[];
  /** ยอดรวมของคอลัมน์เงิน (เฉพาะแถวที่บันทึกแล้ว) */
  totals: Record<string, number>;
  captions: CalcCaption[];
  unsaved: number;
  stale: number;
};

// ── ข้อความ (ตัดสินที่นี่ที่เดียว) ─────────────────────────────────────────────
export const PERIOD_STATUS_LABEL: Record<CalcPeriodMeta["status"], string> = {
  draft: "ร่าง",
  partial: "ลงบัญชีบางส่วน",
  posted: "ลงบัญชีครบ",
};
export const CALC_NOTE_UNSAVED = "ยังไม่ได้คำนวณ & บันทึก";
export const CALC_NOTE_STALE = "เปลี่ยนหลังบันทึก";
export const CALC_NOTE_NO_EMP = "ไม่พบในทะเบียนพนักงานแล้ว";
export const CALC_MARK_OVERRIDE = "แก้เอง";
export const CALC_FORMULA_FROM_CONFIG = "บรรทัดสูตรใต้หัวคอลัมน์มาจากการตั้งค่าปัจจุบัน";
export const CALC_FORMULA_REMOVED = "ลบจากการตั้งค่าแล้ว";

/** คำบรรยายเหนือตาราง — เงื่อนไขทั้งหมดอยู่ที่นี่ */
export function calcCaptions(locked: boolean, unsaved: number, stale: number): CalcCaption[] {
  const out: CalcCaption[] = [
    {
      tone: "info",
      text: locked
        ? "งวดนี้ลงบัญชีแล้ว — ตัวเลขทุกช่องคือค่าที่บันทึกไว้ตอนกดคำนวณ & บันทึก (แก้การตั้งค่าทีหลังไม่ทำให้ขยับ)"
        : "งวดร่าง — ตัวเลขคือค่าที่กดคำนวณ & บันทึกครั้งล่าสุด · แก้ในแท็บงวดจ่ายแล้วยังไม่กดบันทึก จะยังไม่เห็นที่นี่",
    },
    { tone: "info", text: CALC_FORMULA_FROM_CONFIG },
  ];
  if (unsaved > 0) {
    out.push({
      tone: "warn",
      text: `${unsaved} คนยังไม่ได้คำนวณ & บันทึก — แถวนั้นยังไม่มีตัวเลข (กดที่แท็บงวดจ่าย)`,
    });
  }
  if (stale > 0) {
    out.push({
      tone: "warn",
      text: locked
        ? `${stale} คน: การตั้งค่าหรือข้อมูลพนักงานเปลี่ยนหลังบันทึก — ตัวเลขยังเป็นค่าที่บันทึกไว้ (ถูกต้อง) แต่บรรทัดสูตรบนหัวคอลัมน์อาจไม่ใช่สูตรที่ใช้คิดแถวเหล่านั้น`
        : `${stale} คน: การตั้งค่าหรือข้อมูลพนักงานเปลี่ยนหลังบันทึก ยอดที่บันทึกไว้จึงไม่ตรงกับถ้าคิดใหม่ — กด คำนวณ & บันทึก ที่แท็บงวดจ่ายอีกครั้งก่อนใช้รายงานนี้`,
    });
  }
  return out;
}

/**
 * หัวคอลัมน์รายการหัก — เติม "หัก " ข้างหน้า เว้นแต่ชื่อขึ้นต้นด้วย "หัก" อยู่แล้ว
 * (เทสเบราว์เซอร์ D196: รายการชื่อ "หักมาสาย" เคยขึ้นเป็น "หัก หักมาสาย")
 */
export function deductionLabel(name: string): string {
  const t = name.trim();
  return t.startsWith("หัก") ? t : `หัก ${t}`;
}

// ── ตัวช่วย ─────────────────────────────────────────────────────────────────
function n(v: unknown): number {
  const x = Number(v);
  return Number.isFinite(x) ? x : 0;
}
function round2(x: number): number {
  return Math.round(x * 100) / 100;
}
function money(x: number): string {
  return x.toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 2 });
}
function withUnit(label: string, unit?: string | null): string {
  const u = (unit ?? "").trim();
  return u ? `${label} (${u})` : label;
}

/** ค่าที่แช่ไว้ของแถว — null = ยังไม่เคยกดคำนวณ & บันทึก (computed ว่าง) */
export function storedCalcLine(it: Pick<CalcSourceItem, "computed">): PayrollLine | null {
  const c = it.computed as unknown as PayrollLine | undefined;
  if (!c || typeof c.gross !== "number" || typeof c.net !== "number") return null;
  return c;
}

/** อัตราที่แช่ไว้ — ไม่ครบ = null (ข้ามการตรวจ "เปลี่ยนหลังบันทึก" ดีกว่าตรวจด้วยอัตราที่เดาเอง) */
function storedRates(s: CalcSourceItem["ratesSnapshot"]): PayRates | null {
  const r = s as unknown as PayRates | null | undefined;
  if (!r || typeof r.ssoRate !== "number" || !Array.isArray(r.pitBrackets)) return null;
  return r;
}

/**
 * ผลที่คิดใหม่ "ต่าง" จากที่แช่ไว้ไหม — ดูทุกช่องที่รายงานแสดง ไม่ใช่แค่สุทธิ
 * (ตัวแปรเปลี่ยนสูตรแต่ไม่มีใครใช้ ยอดเงินเท่าเดิม แต่ช่องตัวแปรบนรายงานจะไม่ตรงหัวคอลัมน์แล้ว)
 */
export function calcLineDiffers(stored: PayrollLine, live: PayrollLine): boolean {
  const r = (x: unknown) => round2(n(x));
  const r4 = (x: unknown) => Math.round(n(x) * 10000) / 10000;
  if (
    r(stored.baseAmount) !== r(live.baseAmount) ||
    r(stored.gross) !== r(live.gross) ||
    r(stored.sso) !== r(live.sso) ||
    r(stored.wht) !== r(live.wht) ||
    r(stored.net) !== r(live.net)
  ) {
    return true;
  }
  const amounts = (l: PayrollLine) => new Map((l.items ?? []).map((i) => [i.code, r(i.amount)]));
  const a = amounts(stored);
  const b = amounts(live);
  for (const k of new Set([...a.keys(), ...b.keys()])) if ((a.get(k) ?? 0) !== (b.get(k) ?? 0)) return true;
  const va = stored.variables ?? {};
  const vb = live.variables ?? {};
  for (const k of new Set([...Object.keys(va), ...Object.keys(vb)])) if (r4(va[k]) !== r4(vb[k])) return true;
  return false;
}

// ── ตัวประกอบรายงาน ──────────────────────────────────────────────────────────
export function buildCalcReport(
  period: CalcPeriodMeta,
  items: CalcSourceItem[],
  employees: CalcEmployee[],
  config: CalcConfig,
): CalcReport {
  const locked = period.status !== "draft";
  const empById = new Map(employees.map((e) => [e.empId, e]));
  const stored = new Map(items.map((it) => [it.empId, storedCalcLine(it)]));
  const savedItems = items.filter((it) => stored.get(it.empId));

  // ★ ชื่อเปล่าในบรรทัดสูตร (ตัวเขียนสูตรครอบวงเล็บเอง) · หน่วยอยู่บนหัวคอลัมน์ของช่องกรอกแล้ว
  const inputLabels = Object.fromEntries(config.inputs.map((i) => [i.code, i.label]));
  const variableNames = Object.fromEntries(config.variables.map((v) => [v.code, v.name]));
  const bySort = <T extends { sort?: number }>(list: T[]) =>
    list.map((x, i) => ({ x, i })).sort((a, b) => n(a.x.sort) - n(b.x.sort) || a.i - b.i).map((p) => p.x);

  const columns: CalcColumn[] = [
    { key: "name", group: "person", label: "ชื่อ", money: false, numeric: false },
    { key: "empId", group: "person", label: "รหัส", money: false, numeric: false },
    { key: "group", group: "person", label: "กลุ่ม", money: false, numeric: false },
    { key: "wage", group: "person", label: "ชนิดค่าจ้าง", money: false, numeric: false },
    {
      key: "days",
      group: "days",
      label: "วันทำงาน",
      formula: `วันมาตรฐานของงวด ${n(period.workDaysStd)} วัน`,
      money: false,
      numeric: true,
    },
  ];

  // ช่องกรอก: ที่เปิดอยู่ทุกช่อง (หน้าตาตามการตั้งค่าของบริษัท) + ช่องที่ปิด/ลบไปแล้วแต่งวดนี้ยังมีค่า
  const valueOf = (it: CalcSourceItem, code: string) => n(it.inputs.values?.[code]);
  const activeInputs = bySort(config.inputs.filter((i) => i.active !== false));
  const inputCodes = activeInputs.map((i) => i.code);
  const extraInputCodes = [
    ...new Set(savedItems.flatMap((it) => Object.keys(it.inputs.values ?? {}))),
  ].filter((c) => !inputCodes.includes(c) && savedItems.some((it) => valueOf(it, c) !== 0));
  for (const i of activeInputs) {
    columns.push({ key: `in:${i.code}`, group: "input", label: withUnit(i.label, i.unit), money: false, numeric: true });
  }
  for (const code of extraInputCodes) {
    const def = config.inputs.find((i) => i.code === code);
    columns.push({
      key: `in:${code}`,
      group: "input",
      label: def ? withUnit(def.label, def.unit) : code,
      formula: def ? "ช่องนี้ปิดใช้แล้ว" : CALC_FORMULA_REMOVED,
      money: false,
      numeric: true,
    });
  }

  // ตัวแปรกลาง: ที่แช่ไว้จริงในงวดนี้ เรียงตามการตั้งค่า
  const varCodes = [...new Set(savedItems.flatMap((it) => Object.keys(stored.get(it.empId)?.variables ?? {})))];
  const varOrder = (code: string) => {
    const i = config.variables.findIndex((v) => v.code === code);
    return i < 0 ? Number.MAX_SAFE_INTEGER : n(config.variables[i].sort) * 1000 + i;
  };
  varCodes.sort((a, b) => varOrder(a) - varOrder(b));
  for (const code of varCodes) {
    const v = config.variables.find((x) => x.code === code);
    columns.push({
      key: `var:${code}`,
      group: "variable",
      label: v?.name ?? code,
      formula: v ? variableFormulaText(v, inputLabels) : CALC_FORMULA_REMOVED,
      money: false,
      numeric: true,
    });
  }

  // ค่าจ้างฐาน — สูตรขึ้นกับชนิดค่าจ้าง (ทุกคนชนิดเดียวกัน = บอกสูตรเลย)
  const wageOf = (empId: string): WageType | null => empById.get(empId)?.wageType ?? null;
  const wages = new Set(items.map((it) => wageOf(it.empId)).filter(Boolean) as WageType[]);
  const prorateNames = bySort(config.components.filter((c) => c.active !== false && c.kind === "earning" && c.prorateBase)).map((c) => c.name);
  const baseFormula =
    (wages.size === 1 ? wageBaseText([...wages][0]) : "ตามชนิดค่าจ้างของแต่ละคน") +
    (prorateNames.length ? ` · รวม ${prorateNames.join(", ")} ไว้ในฐาน` : "");
  columns.push({ key: "base", group: "base", label: "ค่าจ้างฐาน", formula: baseFormula, money: true, numeric: true });

  // รายการเพิ่ม/หัก: ที่เปิดอยู่ทุกตัว (ยกเว้นตัวที่รวมอยู่ในฐานแล้ว) + ตัวที่ลบไปแล้วแต่งวดนี้ยังมียอด
  const storedComps = new Map<string, { name: string; kind: "earning" | "deduction" }>();
  for (const it of savedItems) {
    for (const i of stored.get(it.empId)?.items ?? []) if (!storedComps.has(i.code)) storedComps.set(i.code, { name: i.name, kind: i.kind });
  }
  const compCols = (kind: "earning" | "deduction") => {
    const cfg = bySort(config.components.filter((c) => c.kind === kind && !(kind === "earning" && c.prorateBase)));
    const out: CalcColumn[] = [];
    const seen = new Set<string>();
    for (const c of cfg) {
      if (c.active === false && !storedComps.has(c.code)) continue;
      seen.add(c.code);
      out.push({
        key: `${kind === "earning" ? "earn" : "ded"}:${c.code}`,
        group: kind,
        label: kind === "deduction" ? deductionLabel(c.name) : c.name,
        formula: componentFormulaText(c, { inputLabels, variableNames }),
        money: true,
        numeric: true,
      });
    }
    for (const [code, m] of storedComps) {
      if (m.kind !== kind || seen.has(code)) continue;
      out.push({
        key: `${kind === "earning" ? "earn" : "ded"}:${code}`,
        group: kind,
        label: kind === "deduction" ? deductionLabel(m.name) : m.name,
        formula: CALC_FORMULA_REMOVED,
        money: true,
        numeric: true,
      });
    }
    return out;
  };
  columns.push(...compCols("earning"));

  // อัตราประกันสังคม — บอกได้เมื่อทุกแถวใช้ชุดเดียวกัน
  const rateSet = new Set(
    savedItems
      .map((it) => storedRates(it.ratesSnapshot))
      .filter(Boolean)
      .map((r) => `${r!.ssoRate}|${r!.ssoWageMin}|${r!.ssoWageMax}`),
  );
  const ssoFormula =
    rateSet.size === 1
      ? (() => {
          const [rate, min, max] = [...rateSet][0].split("|").map(Number);
          return `${rate}% ของฐานประกันสังคม (ฐานขั้นต่ำ ${money(min)} · สูงสุด ${money(max)})`;
        })()
      : "อัตราเงินสมทบ × ฐานประกันสังคม (ตามชุดอัตราของงวด)";

  columns.push(
    { key: "gross", group: "summary", label: "รวมเงินได้", formula: "ค่าจ้างฐาน + รายการเพิ่ม", money: true, numeric: true },
    { key: "ssoBase", group: "summary", label: "ฐานประกันสังคม", formula: "ค่าจ้างฐาน + รายการที่เข้าฐาน ปกส. (บีบตามขั้นต่ำ–สูงสุด)", money: true, numeric: true },
    { key: "sso", group: "summary", label: "หัก ประกันสังคม", formula: ssoFormula, money: true, numeric: true },
    { key: "taxable", group: "summary", label: "เงินได้ที่ต้องเสียภาษี", formula: "ค่าจ้างฐาน + รายการที่เข้าฐานภาษี", money: true, numeric: true },
    { key: "wht", group: "summary", label: "หัก ภาษี ณ ที่จ่าย", formula: "ตามทะเบียนพนักงาน (อัตโนมัติ / คงที่ / ไม่หัก)", money: true, numeric: true },
  );
  columns.push(...compCols("deduction"));
  columns.push(
    { key: "net", group: "summary", label: "สุทธิ", formula: "รวมเงินได้ − ประกันสังคม − ภาษี − รายการหัก", money: true, numeric: true },
    { key: "ssoEmployer", group: "summary", label: "ประกันสังคม ส่วนนายจ้าง", formula: "รายจ่ายของบริษัท ไม่หักพนักงาน", money: true, numeric: true },
  );

  // ── แถว ────────────────────────────────────────────────────────────────────
  let unsaved = 0;
  let stale = 0;
  const rows: CalcRow[] = items.map((it) => {
    const emp = empById.get(it.empId);
    const line = stored.get(it.empId) ?? null;
    const cells: Record<string, CalcCell> = {
      name: emp?.name || it.empName,
      empId: it.empId,
      group: it.groupCode ?? emp?.groupCode ?? null,
      wage: emp ? WAGE_LABEL[emp.wageType] : null,
    };
    const marks: Record<string, string> = {};
    const notes: string[] = [];
    if (!emp) notes.push(CALC_NOTE_NO_EMP);

    if (!line) {
      unsaved += 1;
      notes.push(CALC_NOTE_UNSAVED);
      for (const c of columns) if (!(c.key in cells)) cells[c.key] = null;
      return { empId: it.empId, saved: false, stale: false, cells, marks, notes };
    }

    cells.days = it.inputs.workDays ?? null;
    if (it.inputs.workDaysOverride != null) marks.days = CALC_MARK_OVERRIDE;
    for (const c of columns) {
      if (c.key.startsWith("in:")) {
        const code = c.key.slice(3);
        const v = it.inputs.values?.[code];
        cells[c.key] = v == null || v === ("" as unknown) ? null : n(v);
      } else if (c.key.startsWith("var:")) {
        const v = line.variables?.[c.key.slice(4)];
        cells[c.key] = v == null ? null : n(v);
      }
    }
    const amountOf = (code: string) => (line.items ?? []).filter((i) => i.code === code).reduce((s, i) => s + n(i.amount), 0);
    for (const c of columns) {
      if (c.key.startsWith("earn:")) cells[c.key] = amountOf(c.key.slice(5)) || null;
      else if (c.key.startsWith("ded:")) cells[c.key] = amountOf(c.key.slice(4)) || null;
    }
    // คอลัมน์ยอด = คอลัมน์ของตาราง (ตัวเดียวกับที่บัญชี/เอกสารยื่นใช้) · ฐาน = ที่แช่ใน computed
    cells.base = n(it.baseAmount);
    cells.gross = n(it.gross);
    cells.ssoBase = n(line.ssoWageBase);
    cells.sso = n(it.sso);
    cells.taxable = n(line.taxableIncome);
    cells.wht = n(it.wht);
    if (it.inputs.whtOverride != null) marks.wht = CALC_MARK_OVERRIDE;
    cells.net = n(it.net);
    cells.ssoEmployer = n(it.ssoEmployer);

    // ตรวจ "ถ้าคิดใหม่ตอนนี้ได้เท่าเดิมไหม" — ไม่ได้เอาผลไปแสดง
    let isStale = false;
    const rates = storedRates(it.ratesSnapshot);
    if (emp && rates) {
      const live = calcPayrollLine(
        employeeForCalc(emp),
        {
          workDays: n(it.inputs.workDays),
          values: it.inputs.values ?? {},
          manual: it.inputs.manual ?? {},
          whtOverride: it.inputs.whtOverride ?? null,
        },
        config.components,
        rates,
        config.settings,
        // ★ D242: ใช้ยอดสะสมที่แช่ไว้ — งวดที่บันทึกก่อน D242 ไม่มี = เทียบด้วยสูตรเดิมของตอนนั้น
        { workDaysStd: n(period.workDaysStd), monthOfYear: period.month, yearBE: String(period.year + 543), tax: line.tax?.ctx },
        config.variables,
      );
      isStale = calcLineDiffers(line, live);
    }
    if (isStale) {
      stale += 1;
      notes.push(CALC_NOTE_STALE);
    }
    return { empId: it.empId, saved: true, stale: isStale, cells, marks, notes };
  });

  const totals: Record<string, number> = {};
  for (const c of columns) {
    if (!c.money) continue;
    totals[c.key] = round2(rows.filter((r) => r.saved).reduce((s, r) => s + n(r.cells[c.key]), 0));
  }

  return { columns, rows, totals, captions: calcCaptions(locked, unsaved, stale), unsaved, stale };
}

// ── ส่งออก ──────────────────────────────────────────────────────────────────
/** ค่าในช่องเป็นข้อความบนจอ/กระดาษ — ว่าง = "—" */
export function calcCellText(c: CalcColumn, v: CalcCell): string {
  if (v == null || v === "") return "—";
  if (typeof v === "string") return v;
  if (c.money) return v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return v.toLocaleString("en-US", { maximumFractionDigits: 4 });
}

/**
 * ตารางสำหรับ Excel — แถว 1 หัวคอลัมน์ · แถว 2 สูตร · ต่อด้วยพนักงาน · แถวสุดท้ายรวม
 * ★ ตัวเลขเป็น number จริง (คิดต่อใน Excel ได้) · ช่องว่าง = "" · ป้าย/หมายเหตุแยกไว้คอลัมน์ท้าย
 */
export function calcReportTable(report: CalcReport): (string | number)[][] {
  const head = [...report.columns.map((c) => c.label), "หมายเหตุ"];
  const formula = [...report.columns.map((c) => c.formula ?? ""), ""];
  const body = report.rows.map((r) => [
    ...report.columns.map((c) => {
      const v = r.cells[c.key];
      return v == null ? "" : v;
    }),
    [...r.notes, ...Object.entries(r.marks).map(([k, m]) => `${report.columns.find((c) => c.key === k)?.label ?? k}: ${m}`)].join(" · "),
  ]);
  const total = report.columns.map((c, i) => (i === 0 ? "รวม" : c.money ? report.totals[c.key] ?? 0 : ""));
  return [head, formula, ...body, [...total, ""]];
}

/** ชื่อไฟล์ Excel / หัวเอกสาร */
export function calcReportTitle(periodLabel: string): string {
  return `รายงานการคำนวณเงินเดือน งวด ${periodLabel}`;
}
