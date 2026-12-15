/**
 * lib/payroll/filings — ชั้นสูตรของ **เอกสารยื่นราชการ** (ภงด.1 · สปส.1-10 · ภงด.1ก · 50ทวิ)
 *
 * 🚨 ทุกยอดในไฟล์นี้มาจากค่าที่ **แช่ไว้แล้ว** ใน `payroll_items` ตอนกดบันทึกงวด
 *    ห้ามรับ config (pay_components / pay_rates) เข้ามาคำนวณสดเด็ดขาด —
 *    ลูกค้าแก้เกณฑ์กลางปีเมื่อไหร่ ตัวเลขที่ยื่นราชการไปแล้วจะเปลี่ยนย้อนหลังเงียบ ๆ
 *    (กับดักเดียวกับ D66 ข้อ 2 · สังเกตว่า signature ทุกตัวไม่มี config เลยโดยตั้งใจ)
 *
 * 🚨 **ไม่มีตัวกรอง "ยอด > 0" ที่ไหนทั้งสิ้น** — ระบบเดิมบน GAS กรอง `wht > 0` / `sso > 0` ทิ้ง
 *    ซึ่งทำให้เอกสาร**ผิด** ไม่ใช่แค่ดูไม่ครบ:
 *      · ภงด.1/ภงด.1ก ถามจำนวน "ผู้มีเงินได้" ไม่ใช่ "ผู้ถูกหักภาษี" → คนที่ยังไม่ถึงเกณฑ์
 *        ก็ต้องแสดง · โรงที่ไม่มีใครถึงเกณฑ์เลยจะได้ใบแนบว่างเปล่าทั้งใบ
 *      · สปส.1-10 การหายไปจากแบบนำส่ง = สปส. อ่านได้ว่าคนนั้นสิ้นสภาพผู้ประกันตน
 *    **ข้อยกเว้นเดียว**: `ssoExempt` ไม่ขึ้น สปส.1-10 เพราะธงนั้นแปลว่า "ไม่ใช่ผู้ประกันตน"
 *    (คนละเรื่องกับ "เงินสมทบเป็น 0") และเป็นเจตนาที่ผู้ใช้ตั้งเองทีละคน ไม่ใช่การเดาของโค้ด
 */

/** 1 แถวของ payroll_items เท่าที่เอกสารยื่นต้องใช้ (ค่าที่แช่ไว้แล้วล้วน ๆ) */
export type FilingItem = {
  periodId: string;
  empId: string;
  empName: string;
  gross: number;
  /** เงินได้พึงประเมิน — งวดที่บันทึกก่อน D69 จะไม่มีค่านี้ (ดู taxBaseOf) */
  taxableIncome?: number | null;
  /** ฐานค่าจ้างที่ใช้คิดเงินสมทบ (บีบเพดานแล้ว) — งวดเก่าอาจไม่มี */
  ssoWageBase?: number | null;
  /** ค่าจ้างจริงที่เข้าเกณฑ์ ปกส. (ก่อนบีบเพดาน) — แช่ตั้งแต่ D220 · งวดก่อนหน้านั้นไม่มี (ดู ssoRealWageOf) */
  ssoWage?: number | null;
  /** ค่าจ้างฐานหลัง prorate (`payroll_items.base_amount`) — ใช้ประมาณค่าจ้างจริงของงวดเก่า */
  baseAmount?: number | null;
  /** เพดานค่าจ้าง ปกส. ที่แช่ไว้กับแถว (`rates_snapshot.ssoWageMax`) — บอกว่างวดเก่าชนเพดานไหม */
  ssoWageMax?: number | null;
  sso: number;
  ssoEmployer: number;
  wht: number;
};

/** ทะเบียนพนักงานเท่าที่เอกสารยื่นต้องใช้ */
export type FilingEmployee = {
  empId: string;
  name: string;
  nationalId?: string | null;
  ssoNo?: string | null;
  address?: string | null;
  ssoExempt?: boolean;
};

/**
 * D215 — ช่อง "จำนวนราย" ในแบบ ภ.ง.ด.1 / ภ.ง.ด.1ก ใช้ค่าไหน (เรื่องค้างตั้งแต่ D69 · ผู้ใช้ตัดสิน 2026-12-05)
 * ★ จำนวนรายต้องตรงกับจำนวนคนในใบแนบ — ใบแนบที่ระบบออกใส่**ทุกคน** รวมคนที่ภาษีเป็น 0 (D69)
 *   ⇒ ใช้ `count` (ผู้มีเงินได้ทั้งหมด) · `countWithTax` เป็นข้อมูลประกอบเท่านั้น
 * 🚨 ถ้าวันหนึ่งเปลี่ยนให้ใบแนบรายเดือนใส่เฉพาะคนที่ถูกหัก ต้องเปลี่ยนตัวกรองใบแนบ + ข้อความนี้พร้อมกัน
 *    (จำนวนรายไม่ตรงกับใบแนบ = ผิดหนักกว่าเลือกผิดฝั่ง)
 */
export const PND1_COUNT_LABEL = "ผู้มีเงินได้ทั้งหมด · ใช้กรอก \"จำนวนราย\"";
export const PND1_TAXED_LABEL = "ในนั้นถูกหักภาษี (ข้อมูลประกอบ)";
export const PND1_COUNT_NOTE =
  "ช่อง \"จำนวนราย\" ในแบบ ให้กรอกจำนวนผู้มีเงินได้ทั้งหมด — ต้องตรงกับจำนวนคนในใบแนบ ซึ่งระบบใส่ทุกคนรวมคนที่ภาษีเป็น 0 · " +
  "ยอดเงินได้และภาษีรวมเท่ากันไม่ว่าจะนับแบบไหน";

export type Pnd1Row = {
  seq: number;
  empId: string;
  name: string;
  nationalId: string;
  income: number;
  wht: number;
};

export type Pnd1Result = {
  rows: Pnd1Row[];
  /** จำนวนผู้มีเงินได้ทั้งหมด */
  count: number;
  /** จำนวนเฉพาะผู้ที่ถูกหักภาษี — แบบมีช่องถามแยกจากจำนวนทั้งหมด */
  countWithTax: number;
  totalIncome: number;
  totalWht: number;
  /** true = มีอย่างน้อย 1 แถวที่ไม่มี taxableIncome แช่ไว้ → หน้าจอต้องขึ้นป้ายเตือน */
  usedGrossFallback: boolean;
};

export type Sso110Row = {
  seq: number;
  empId: string;
  name: string;
  /** เลขประกันสังคม ถ้าไม่มีใช้เลขบัตรประชาชนแทน (แบบยอมรับทั้งสอง) */
  ssoRef: string;
  /** D220 — ค่าจ้างจริงที่เข้าเกณฑ์ ปกส. (ไม่บีบเพดาน) · เงินสมทบยังคิดจากฐานที่บีบแล้ว */
  wage: number;
  /** true = งวดเก่าที่ไม่ได้แช่ค่าจ้างจริง และค่าจ้างเกินเพดาน → ใช้ค่าจ้างฐานแทน (ดู ssoRealWageOf) */
  wageEstimated: boolean;
  sso: number;
};

export type Sso110Result = {
  rows: Sso110Row[];
  count: number;
  /** รวมค่าจ้างจริง (ไม่บีบเพดาน) */
  totalWage: number;
  /** มีอย่างน้อย 1 แถวที่ค่าจ้างเป็นค่าประมาณ → หน้าจอต้องบอก */
  usedWageEstimate: boolean;
  totalEmployee: number;
  totalEmployer: number;
  /** ยอดนำส่งทั้งสิ้น = ลูกจ้าง + นายจ้าง */
  grandTotal: number;
};

export type Pnd1kRow = Pnd1Row & { periods: number };

export type Pnd1kResult = {
  rows: Pnd1kRow[];
  count: number;
  countWithTax: number;
  totalIncome: number;
  totalWht: number;
  usedGrossFallback: boolean;
};

// ── helper ───────────────────────────────────────────────────────────────────
function n(v: unknown): number {
  const x = Number(v);
  return Number.isFinite(x) ? x : 0;
}

function round2(x: number): number {
  return Math.round(x * 100) / 100;
}

/**
 * เงินได้พึงประเมินของแถวหนึ่ง
 * 🪤 งวดที่บันทึกไว้ก่อน D69 ไม่มี `taxableIncome` → **fallback เป็น gross**
 *    ซึ่งตรงกับระบบเดิมพอดี (ที่นั่นทุกรายการติดธงภาษีอยู่แล้ว) แต่ต้องบอกผู้ใช้ให้รู้ตัว
 *    จึงคืนสถานะ fallback ขึ้นไปด้วย ไม่ใช่เงียบ ๆ
 */
export function taxBaseOf(it: FilingItem): { value: number; fallback: boolean } {
  const t = it.taxableIncome;
  if (t == null || !Number.isFinite(Number(t))) return { value: n(it.gross), fallback: true };
  return { value: n(t), fallback: false };
}

function has(v: unknown): boolean {
  return v != null && Number.isFinite(Number(v));
}

/**
 * D220 — ค่าจ้างจริงที่เข้าเกณฑ์ประกันสังคม (ไม่บีบเพดาน) สำหรับช่อง "ค่าจ้าง" ของ สปส.1-10
 *
 * ★ งวดที่บันทึกตั้งแต่ D220 แช่ `ssoWage` ไว้ → ใช้ตรง ๆ (แม่นยำ)
 * 🪤 งวดก่อน D220 มีแค่ฐานที่บีบเพดานแล้ว (`ssoWageBase`) — ค่าจ้างจริงของคนที่**ชนเพดาน**หายไปแล้ว
 *    · ไม่ชนเพดาน → ฐาน = ค่าจ้างจริงพอดี (แม่นยำ)
 *    · ชนเพดาน → ใช้ค่าจ้างฐาน (`base_amount`) ถ้ามากกว่า = **ค่าประมาณ** (ขาดรายการเพิ่มที่เข้าฐาน ปกส.)
 *      ต้องคืนธง `estimated` ให้หน้าจอบอกผู้ใช้ ห้ามเงียบ
 *    ห้ามไปไล่อ่านธง ssoBase สดจาก config มาประกอบใหม่ (กติกาหัวไฟล์)
 */
export function ssoRealWageOf(it: FilingItem): { value: number; estimated: boolean } {
  if (has(it.ssoWage)) return { value: n(it.ssoWage), estimated: false };
  if (!has(it.ssoWageBase)) return { value: n(it.gross), estimated: true };
  const capped = n(it.ssoWageBase);
  const max = it.ssoWageMax;
  const base = has(it.baseAmount) ? n(it.baseAmount) : 0;
  // ไม่มีทั้งเพดานและค่าจ้างฐาน (ข้อมูลไม่ครบ) → บอกไม่ได้ว่าชนเพดานไหม: ใช้ฐาน แต่ถ้าเงินได้มากกว่าให้ติดธงประมาณ
  if (!has(max) && !has(it.baseAmount)) return { value: capped, estimated: n(it.gross) > capped };
  const hitCap = has(max) ? capped >= n(max) : base > capped;
  if (!hitCap) return { value: capped, estimated: false };
  return { value: Math.max(capped, base), estimated: true };
}

function empOf(emps: FilingEmployee[], empId: string): FilingEmployee | undefined {
  return emps.find((e) => e.empId === empId);
}

/**
 * ชื่อที่ขึ้นเอกสาร — **ชื่อปัจจุบันในทะเบียนพนักงานเสมอ** (กติกา D75, D80)
 *
 * 🚨 `payroll_items.emp_name` เป็น snapshot ตอนสร้างแถวงวด → เหลือเป็น **fallback อย่างเดียว**
 *    ใช้เมื่อพนักงานถูกลบออกจากทะเบียนไปแล้วเท่านั้น
 *
 * 🪤 อาการตอนสลับข้าง (บั๊กเดิม D69 ที่ D75 กวาดไม่ถึง): ภงด.1 พิมพ์ชื่อเก่าคู่กับเลขบัตร
 *    ที่ดึงจากทะเบียนปัจจุบัน = **ชื่อกับเลขประจำตัวเป็นคนละคนบนแบบที่ยื่นสรรพากร**
 *    (เจอจริงตอนเทส: "นายรัง" คู่เลขบัตรของ "นายอำนวย ตระกูลทุม")
 *
 * ★ ตัวเงินไม่เกี่ยวกับฟังก์ชันนี้ — ยอดยังมาจากค่าที่แช่ไว้เหมือนเดิมทุกตัว
 */
export function empDisplayName(
  emps: FilingEmployee[],
  empId: string,
  snapshot?: string | null,
): string {
  return empOf(emps, empId)?.name || snapshot || "";
}

/** เรียงตามรหัสพนักงาน — ลำดับที่ผู้ใช้ต้องคีย์เข้าเว็บราชการต้องคงที่ทุกครั้งที่เปิด */
function byEmpId<T extends { empId: string }>(rows: T[]): T[] {
  return [...rows].sort((a, b) => a.empId.localeCompare(b.empId));
}

// ── ภ.ง.ด.1 (ใบแนบ) รายเดือน ─────────────────────────────────────────────────
export function pnd1Rows(items: FilingItem[], emps: FilingEmployee[]): Pnd1Result {
  let usedGrossFallback = false;
  const sorted = byEmpId(items);

  const rows: Pnd1Row[] = sorted.map((it, i) => {
    const base = taxBaseOf(it);
    if (base.fallback) usedGrossFallback = true;
    const e = empOf(emps, it.empId);
    return {
      seq: i + 1,
      empId: it.empId,
      name: empDisplayName(emps, it.empId, it.empName),
      nationalId: e?.nationalId ?? "",
      income: round2(base.value),
      wht: round2(n(it.wht)),
    };
  });

  return {
    rows,
    count: rows.length,
    countWithTax: rows.filter((r) => r.wht > 0).length,
    totalIncome: round2(rows.reduce((s, r) => s + r.income, 0)),
    totalWht: round2(rows.reduce((s, r) => s + r.wht, 0)),
    usedGrossFallback,
  };
}

// ── สปส.1-10 รายเดือน ────────────────────────────────────────────────────────
export function sso110Rows(items: FilingItem[], emps: FilingEmployee[]): Sso110Result {
  // ★ ตัดเฉพาะคนที่ผู้ใช้ตั้งไว้ว่า "ไม่ใช่ผู้ประกันตน" — ไม่ได้ตัดตามยอดเงิน
  const insured = byEmpId(items).filter((it) => empOf(emps, it.empId)?.ssoExempt !== true);

  const rows: Sso110Row[] = insured.map((it, i) => {
    const e = empOf(emps, it.empId);
    const wage = ssoRealWageOf(it);
    return {
      seq: i + 1,
      empId: it.empId,
      name: empDisplayName(emps, it.empId, it.empName),
      ssoRef: e?.ssoNo || e?.nationalId || "",
      wage: round2(wage.value),
      wageEstimated: wage.estimated,
      sso: round2(n(it.sso)),
    };
  });

  const totalEmployee = round2(rows.reduce((s, r) => s + r.sso, 0));
  const totalEmployer = round2(insured.reduce((s, it) => s + n(it.ssoEmployer), 0));

  return {
    rows,
    count: rows.length,
    totalWage: round2(rows.reduce((s, r) => s + r.wage, 0)),
    usedWageEstimate: rows.some((r) => r.wageEstimated),
    totalEmployee,
    totalEmployer,
    grandTotal: round2(totalEmployee + totalEmployer),
  };
}

// ── ภ.ง.ด.1ก รายปี ───────────────────────────────────────────────────────────
export function pnd1kRows(yearItems: FilingItem[], emps: FilingEmployee[]): Pnd1kResult {
  let usedGrossFallback = false;
  const agg = new Map<string, { name: string; income: number; wht: number; periods: number }>();

  for (const it of yearItems) {
    const base = taxBaseOf(it);
    if (base.fallback) usedGrossFallback = true;
    const cur = agg.get(it.empId) ?? { name: "", income: 0, wht: 0, periods: 0 };
    cur.income += base.value;
    cur.wht += n(it.wht);
    cur.periods += 1;
    // snapshot ล่าสุดของปี — เก็บไว้เป็น fallback เฉย ๆ (คนที่ถูกลบจากทะเบียนไปแล้ว)
    // 🪤 ของเดิมเขียนว่า "ชื่อล่าสุดชนะ · เอกสารสิ้นปีควรเป็นชื่อปัจจุบัน" ซึ่งเจตนาถูก
    //    แต่หยิบ **snapshot ล่าสุด** ไม่ใช่ชื่อจริงปัจจุบัน → คนเปลี่ยนนามสกุลแล้วยังได้ชื่อเก่าอยู่ดี
    if (it.empName) cur.name = it.empName;
    agg.set(it.empId, cur);
  }

  const rows: Pnd1kRow[] = [...agg.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([empId, v], i) => ({
      seq: i + 1,
      empId,
      name: empDisplayName(emps, empId, v.name),
      nationalId: empOf(emps, empId)?.nationalId ?? "",
      income: round2(v.income),
      wht: round2(v.wht),
      periods: v.periods,
    }));

  return {
    rows,
    count: rows.length,
    countWithTax: rows.filter((r) => r.wht > 0).length,
    totalIncome: round2(rows.reduce((s, r) => s + r.income, 0)),
    totalWht: round2(rows.reduce((s, r) => s + r.wht, 0)),
    usedGrossFallback,
  };
}

// ── 50 ทวิ (รายคน/ปี) ────────────────────────────────────────────────────────
/**
 * ยอดทั้งปีของพนักงาน 1 คน สำหรับเติมลงหนังสือรับรองการหักภาษี ณ ที่จ่าย
 * ★ ออกให้ได้แม้ `wht` เป็น 0 — ม.50 ทวิ ไม่ได้ยกเว้นกรณีไม่มีภาษี
 *   และลูกจ้างต้องใช้ใบนี้ไปยื่น ภงด.91 ของตัวเอง
 */
export function wht50Totals(
  yearItems: FilingItem[],
  empId: string,
): { income: number; wht: number; sso: number; periods: number; usedGrossFallback: boolean } {
  const mine = yearItems.filter((it) => it.empId === empId);
  let usedGrossFallback = false;
  let income = 0;
  for (const it of mine) {
    const base = taxBaseOf(it);
    if (base.fallback) usedGrossFallback = true;
    income += base.value;
  }
  return {
    income: round2(income),
    wht: round2(mine.reduce((s, it) => s + n(it.wht), 0)),
    sso: round2(mine.reduce((s, it) => s + n(it.sso), 0)),
    periods: mine.length,
    usedGrossFallback,
  };
}

/** ปี พ.ศ. จากปี ค.ศ. (ระบบเก็บ period เป็น ค.ศ. ทั้งหมด — เอกสารราชการใช้ พ.ศ.) */
export function yearBEfromCE(yearCE: number): number {
  return yearCE + 543;
}

// ── งวดไหนนับเข้าเอกสารยื่นได้ (D81) ─────────────────────────────────────────
/**
 * สถานะงวด — DB derive ให้เองจาก `post_state` (0040 §142 · 0042 §228)
 * ฝั่ง TS มีหน้าที่แค่ "อ่าน" ห้ามคำนวณสถานะเอง
 */
export type PeriodFilingStatus = "draft" | "partial" | "posted";

/**
 * งวดนี้นับเข้าเอกสารยื่นราชการได้ไหม
 *
 * 🚨 `draft` = `post_state` ว่าง = **ยังไม่ลงบัญชีสักขา** = ยังไม่เกิดการจ่ายจริง → ห้ามนับ
 *    ของเดิมไม่มีตัวกรองนี้เลย ทั้งที่หน้าจอเขียนว่า "งวดร่างยังไม่นับ" →
 *    ภ.ง.ด.1ก ของ tenant ทดสอบขึ้น 925,171 ทั้งที่งวดที่ลงบัญชีจริงมีแค่ 254,860
 *
 * 🪤 `partial` ต้อง **นับ** — ลงยอดสุทธิแล้วแต่ยังไม่ลงขา WHT คือสภาพปกติของคนที่
 *    *กำลังจะยื่น* ภ.ง.ด.1 · ตัดออกเมื่อไหร่ = งวดที่จ่ายเงินให้ลูกจ้างไปแล้วจริง
 *    หายจากแบบที่ใช้นำส่งภาษีของงวดนั้นเอง ซึ่งผิดหนักกว่าที่ตั้งใจจะแก้
 */
export function countsForFiling(status: PeriodFilingStatus | null | undefined): boolean {
  return status === "posted" || status === "partial";
}

/**
 * คัดเหลือเฉพาะแถวของงวดที่นับได้
 * ★ กฎอยู่ที่นี่ที่เดียว — ฝั่ง server (รายเดือน/รายปี) และดร็อปดาวน์บนจอเรียกตัวเดียวกัน
 *   ห้ามเขียน `status !== "draft"` ซ้ำที่อื่น (เหตุผลเดียวกับ periodView.ts ของ D75)
 */
export function keepFiledItems<T extends { periodId: string }>(
  items: readonly T[],
  filedPeriodIds: Iterable<string>,
): T[] {
  const ok = new Set(filedPeriodIds);
  return items.filter((it) => ok.has(it.periodId));
}
