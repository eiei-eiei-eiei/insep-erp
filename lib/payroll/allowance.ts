/**
 * lib/payroll/allowance — ค่าลดหย่อนรายคน (จากแบบ ล.ย.01) · แปลงข้อมูลเดิม · ตัดตามเพดาน (D242)
 *
 * ★ เพดานเป็น **ค่าตั้งในชุดอัตราตามกฎหมาย** (`pay_rates.allowance_caps`) แก้ได้ต่อช่วงเวลา
 *   ชุดที่ยังไม่ตั้ง = ใช้ `DEFAULT_ALLOWANCE_CAPS` และจอต้องบอกว่าเป็นค่ามาตรฐานที่ยังไม่ได้ยืนยัน (D80)
 * ★ กรอกเกินเพดาน = บันทึกได้ตามที่กรอก แต่คิดแค่เพดาน แล้วบอกบนจอ (เจ้าของตัดสิน Q3)
 * 🚨 ประกันสังคมไม่มีช่องกรอก — ระบบเติมให้จากยอดที่หักพนักงานจริง (กรอกเองด้วย = นับซ้ำ)
 */
import type { AllowanceCaps, PayRates, TaxAllowance } from "./types";

/**
 * ค่ามาตรฐาน (ปีภาษี 2568-2569) — ⚠️ ต้องให้ผู้ทำบัญชียืนยันกับประกาศจริงก่อนใช้ยื่น
 * กองทุน/บำนาญ/ดอกเบี้ยบ้าน มาจากแหล่งข่าว ยังไม่ได้เทียบต้นฉบับสรรพากร (docs/DECISIONS.md D242)
 */
export const DEFAULT_ALLOWANCE_CAPS: AllowanceCaps = {
  spouse: 60000,
  child: 30000,
  childPlus: 60000,
  parent: 30000,
  parentMax: 4,
  disabled: 60000,
  insHealth: 25000,
  insLifeHealth: 100000,
  insHealthParent: 15000,
  pensionPct: 15,
  pension: 200000,
  pvdPct: 15,
  pvd: 500000,
  rmfPct: 30,
  rmf: 500000,
  retireGroup: 500000,
  esgPct: 30,
  esg: 300000,
  homeLoan: 100000,
  donationPct: 10,
};

/** ป้ายของช่องเพดานในหน้าตั้งค่า — Record บังคับให้ครบทุกช่อง (D84) */
export const CAP_LABEL: Record<keyof AllowanceCaps, string> = {
  spouse: "คู่สมรสไม่มีเงินได้ (บาท)",
  child: "บุตร (บาทต่อคน)",
  childPlus: "บุตรคนที่ 2 ขึ้นไป เกิดตั้งแต่ปี 2561 (บาทต่อคน)",
  parent: "พ่อแม่ (บาทต่อคน)",
  parentMax: "พ่อแม่ ไม่เกิน (คน)",
  disabled: "อุปการะผู้พิการ (บาทต่อคน)",
  insHealth: "ประกันสุขภาพตนเอง (บาท)",
  insLifeHealth: "ประกันชีวิต + สุขภาพตนเอง รวม (บาท)",
  insHealthParent: "ประกันสุขภาพพ่อแม่ (บาท)",
  pensionPct: "ประกันบำนาญ (% ของเงินได้)",
  pension: "ประกันบำนาญ (บาท)",
  pvdPct: "กองทุนสำรองเลี้ยงชีพ (% ของเงินได้)",
  pvd: "กองทุนสำรองเลี้ยงชีพ (บาท)",
  rmfPct: "RMF (% ของเงินได้)",
  rmf: "RMF (บาท)",
  retireGroup: "บำนาญ + กองทุนสำรองฯ + RMF รวม (บาท)",
  esgPct: "Thai ESG (% ของเงินได้)",
  esg: "Thai ESG (บาท)",
  homeLoan: "ดอกเบี้ยบ้าน (บาท)",
  donationPct: "บริจาค (% ของเงินได้หลังหักลดหย่อน)",
};
export const CAP_KEYS = Object.keys(CAP_LABEL) as (keyof AllowanceCaps)[];

/** ชุดอัตรานี้ตั้งเพดานไว้เองหรือยัง — false = กำลังใช้ค่ามาตรฐานของระบบ (จอต้องบอก) */
export function hasOwnCaps(rates: Pick<PayRates, "allowanceCaps"> | null | undefined): boolean {
  return Object.keys(rates?.allowanceCaps ?? {}).length > 0;
}

/** เพดานที่ใช้จริง = ที่ตั้งไว้ ทับค่ามาตรฐานทีละช่อง */
export function capsOf(rates: Pick<PayRates, "allowanceCaps">): AllowanceCaps {
  const out = { ...DEFAULT_ALLOWANCE_CAPS };
  for (const k of CAP_KEYS) {
    const v = rates.allowanceCaps?.[k];
    if (v != null && Number.isFinite(Number(v))) out[k] = Number(v);
  }
  return out;
}

/** ช่องที่กรอกเป็นตัวเลข (คน/บาท) ในรูปแบบใหม่ */
export const ALLOWANCE_NUM_KEYS = [
  "personal", "children", "childrenPlus", "parents", "disabled",
  "insLife", "insHealth", "insHealthParent", "pension", "pvd", "rmf", "esg",
  "homeLoan", "donation", "donation2x", "other", "expectedBonus",
] as const satisfies readonly (keyof TaxAllowance)[];

/**
 * แปลงข้อมูลเดิม (เก็บเป็นยอดเงิน · ก่อน D242) เป็นรูปแบบใหม่ (จำนวนคน) — ยอดลดหย่อนรวมต้องเท่าเดิม
 * ★ ยอดที่หารเป็นจำนวนคนไม่ลงตัว เศษไปอยู่ "อื่น ๆ" ไม่ทิ้งเงียบ ๆ
 * ★ `otherIncome` เดิม = เงินก้อนที่คาดว่าจะได้ทั้งปี → `expectedBonus`
 */
export function normalizeAllowance(raw: TaxAllowance | undefined, caps: AllowanceCaps): TaxAllowance | undefined {
  if (!raw) return undefined;
  if (raw.v === 2) return raw;
  let other = n(raw.other);
  const split = (amount: number, per: number, max = Infinity) => {
    const count = per > 0 ? Math.min(Math.floor(amount / per), max) : 0;
    other += amount - count * per;
    return count;
  };
  const spouse = split(n(raw.spouse), caps.spouse, 1);
  const children = split(n(raw.child), caps.child);
  const parents = split(n(raw.parent), caps.parent, caps.parentMax);
  return {
    v: 2,
    ...(raw.personal != null ? { personal: n(raw.personal) } : {}),
    spouseNoIncome: spouse === 1,
    children,
    parents,
    insLife: n(raw.insLife),
    insHealth: n(raw.insHealth),
    other,
    expectedBonus: n(raw.otherIncome),
  };
}

export type AllowanceRow = {
  key: string;
  label: string;
  /** ยอดตามที่กรอก (จำนวนคนคูณเป็นบาทแล้ว) */
  entered: number;
  /** ยอดที่ใช้ลดหย่อนได้จริงหลังตัดเพดาน */
  used: number;
};

/**
 * ค่าลดหย่อนที่ใช้ได้จริง ทีละรายการ
 * @param income เงินได้ทั้งปีก่อนหักค่าใช้จ่าย (ฐานของเพดานที่เป็น %) · Infinity = ไม่รู้เงินได้ ใช้แต่เพดานที่เป็นบาท
 * @param expense ค่าใช้จ่ายที่หักแล้ว (ใช้หาฐานเงินบริจาค)
 * @param sso ประกันสังคมที่หักพนักงานทั้งปี
 */
export function allowanceRows(
  raw: TaxAllowance | undefined,
  rates: PayRates,
  income: number,
  expense: number,
  sso: number,
): AllowanceRow[] {
  const caps = capsOf(rates);
  const a = normalizeAllowance(raw, caps);
  const rows: AllowanceRow[] = [];
  const add = (key: string, label: string, entered: number, used: number) => {
    if (entered > 0) rows.push({ key, label, entered: round2(entered), used: round2(Math.max(0, Math.min(entered, used))) });
  };
  const pct = (p: number, cap: number) => Math.min(Number.isFinite(income) ? (income * p) / 100 : cap, cap);

  const personal = a?.personal ?? n(rates.personalAllowance);
  add("personal", "ส่วนตัว", personal, personal);
  add("sso", "ประกันสังคมที่หักพนักงาน", n(sso), n(sso));
  if (a) {
    if (a.spouseNoIncome) add("spouse", "คู่สมรสไม่มีเงินได้", caps.spouse, caps.spouse);
    add("children", "บุตร", n(a.children) * caps.child, Infinity);
    add("childrenPlus", "บุตรคนที่ 2 ขึ้นไป (เกิดตั้งแต่ 2561)", n(a.childrenPlus) * caps.childPlus, Infinity);
    add("parents", "พ่อแม่", n(a.parents) * caps.parent, caps.parentMax * caps.parent);
    add("disabled", "อุปการะผู้พิการ", n(a.disabled) * caps.disabled, Infinity);

    // ประกันสุขภาพตนเองมีเพดานของตัวเอง แล้วรวมกับประกันชีวิตอีกชั้น
    const health = Math.min(n(a.insHealth), caps.insHealth);
    const life = Math.min(n(a.insLife), caps.insLifeHealth);
    add("insLife", "ประกันชีวิต", n(a.insLife), life);
    add("insHealth", "ประกันสุขภาพตนเอง", n(a.insHealth), Math.min(health, caps.insLifeHealth - life));
    add("insHealthParent", "ประกันสุขภาพพ่อแม่", n(a.insHealthParent), caps.insHealthParent);

    // กลุ่มเกษียณ: แต่ละตัวมีเพดานเอง แล้วรวมกันไม่เกิน retireGroup
    let room = caps.retireGroup;
    for (const [key, label, v, cap] of [
      ["pvd", "กองทุนสำรองเลี้ยงชีพ", n(a.pvd), pct(caps.pvdPct, caps.pvd)],
      ["rmf", "RMF", n(a.rmf), pct(caps.rmfPct, caps.rmf)],
      ["pension", "ประกันบำนาญ", n(a.pension), pct(caps.pensionPct, caps.pension)],
    ] as const) {
      const used = Math.max(0, Math.min(v, cap, room));
      room -= used;
      add(key, label, v, used);
    }
    add("esg", "Thai ESG", n(a.esg), pct(caps.esgPct, caps.esg));
    add("homeLoan", "ดอกเบี้ยบ้าน", n(a.homeLoan), caps.homeLoan);
    add("other", "อื่น ๆ", n(a.other), Infinity);

    // บริจาคคิดท้ายสุด — เพดาน % ของเงินได้หลังหักค่าใช้จ่ายและลดหย่อนตัวอื่นทั้งหมด
    let base = Number.isFinite(income)
      ? Math.max(0, income - expense - rows.reduce((s, r) => s + r.used, 0))
      : Infinity;
    for (const [key, label, v] of [
      ["donation2x", "บริจาคที่ลดได้ 2 เท่า", n(a.donation2x) * 2],
      ["donation", "บริจาคทั่วไป", n(a.donation)],
    ] as const) {
      const used = Math.min(v, (base * caps.donationPct) / 100);
      base -= used;
      add(key, label, v, used);
    }
  }
  return rows;
}

/** รายการที่กรอกเกินเพดาน — จอต้องบอกว่าใช้ได้แค่ไหน */
export function overCapRows(rows: AllowanceRow[]): AllowanceRow[] {
  return rows.filter((r) => r.used + 0.005 < r.entered);
}

/**
 * คัดลอกไปปีใหม่ — ไม่พาเงินบริจาค (นับได้เมื่อจ่ายจริงในปีนั้น) และยอดที่จ่ายนอกระบบ (เป็นของปีเดิม)
 */
export function copyAllowance(raw: TaxAllowance | undefined, caps: AllowanceCaps): TaxAllowance {
  const a = { ...(normalizeAllowance(raw, caps) ?? {}) };
  delete a.donation;
  delete a.donation2x;
  delete a.outside;
  return { ...a, v: 2 };
}

/** ปีล่าสุดก่อนหน้าที่มีข้อมูลให้คัดลอก — null = ไม่มี */
export function previousAllowanceYear(all: Record<string, TaxAllowance> | undefined, yearBE: string): string | null {
  const years = Object.keys(all ?? {}).filter((y) => y < yearBE).sort();
  return years[years.length - 1] ?? null;
}

/** ด่านฝั่ง server ก่อนบันทึก — null = ผ่าน */
export function allowanceError(all: unknown): string | null {
  if (all == null) return null;
  if (typeof all !== "object" || Array.isArray(all)) return "ข้อมูลลดหย่อนไม่ถูกต้อง — รีเฟรชหน้านี้แล้วกรอกใหม่";
  for (const [year, v] of Object.entries(all as Record<string, unknown>)) {
    if (!/^2[45]\d\d$/.test(year)) return `ปีของค่าลดหย่อนไม่ถูกต้อง (${year})`;
    if (!v || typeof v !== "object") return `ค่าลดหย่อนปี ${year} ไม่ถูกต้อง`;
    const a = v as TaxAllowance;
    const nums: unknown[] = [...ALLOWANCE_NUM_KEYS.map((k) => a[k]), a.outside?.income, a.outside?.sso, a.outside?.wht];
    if (nums.some((x) => x != null && !(typeof x === "number" && Number.isFinite(x) && x >= 0))) {
      return `ค่าลดหย่อนปี ${year} ต้องเป็นตัวเลขตั้งแต่ 0 ขึ้นไป`;
    }
    const counts = [a.children, a.childrenPlus, a.parents, a.disabled];
    if (counts.some((x) => x != null && !Number.isInteger(x))) return `จำนวนคนในค่าลดหย่อนปี ${year} ต้องเป็นจำนวนเต็ม`;
  }
  return null;
}

function n(v: unknown): number {
  const x = Number(v);
  return Number.isFinite(x) ? x : 0;
}
function round2(x: number): number {
  return Math.round(x * 100) / 100;
}

/**
 * ปีภาษี (พ.ศ.) ที่ต้องมีค่าลดหย่อนแล้วแต่ยังไม่กรอก — ปีนี้เสมอ · ตั้งแต่ ธ.ค. นับปีหน้าด้วย
 * (งวด ม.ค. ใช้ค่าลดหย่อนของปีใหม่ ถ้าไม่เตือนก่อน ภาษี ม.ค. จะคิดด้วยลดหย่อนส่วนตัวอย่างเดียว)
 */
export function allowanceYearsMissing(
  emp: { whtMode?: string; taxAllowances?: Record<string, TaxAllowance> },
  todayISO: string,
): string[] {
  if (emp.whtMode !== "auto") return [];
  const y = Number(todayISO.slice(0, 4)) + 543;
  const need = todayISO.slice(5, 7) === "12" ? [y, y + 1] : [y];
  return need.map(String).filter((k) => !emp.taxAllowances?.[k]);
}
