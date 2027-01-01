"use server";

import type { FiledDoc } from "@/lib/payroll/filingTasks";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { mapDbError, mustRead } from "@/lib/shared/dbError";
import { calcPayrollLine } from "@/lib/payroll/calc";
import { ssoEmployerContribution, ratesOn } from "@/lib/payroll/sso";
import { legAmount } from "@/lib/payroll/legs";
import type {
  PayComponent,
  PayPostLeg,
  PayRates,
  PayVariable,
  PayrollSettings,
  WorkDayWageType,
} from "@/lib/payroll/types";
import { getPayrollConfig, getPeriodDetail, getEmployees, type EmployeeRow, type PeriodRow } from "./data";
import { carriedValues, employeeForCalc } from "@/lib/payroll/periodView";
import { allowanceError } from "@/lib/payroll/allowance";
import { periodContext, type TaxPriorRow } from "@/lib/payroll/taxYear";
import {
  WORK_DAY_RULE_CODE, WORK_DAY_RULE_NAME, WORK_DAY_WAGE_TYPES, resolveWorkDays, storedOverride, workDayRuleError,
} from "@/lib/payroll/workDays";
import { isEmployedInPeriod } from "@/lib/payroll/employment";
import { saveCodedRow } from "@/lib/payroll/codedRow";
import { componentUsers, deleteBlockedText, inputUsers, methodUsesInputs, variableUsers } from "@/lib/payroll/refs";
import { guardScreenEntity } from "@/lib/shared/screenEntity";
import { sanitizeEntityId } from "@/lib/shared/entityWorkspace";
import { PAYROLL_SETTING_KINDS, saveEntitySetting, type PayrollSettingKind } from "@/lib/shared/entitySettings";

/**
 * server action ของโมดูลเงินเดือน
 *
 * 🪤 กฎที่ห้ามละเมิด: **เงินคำนวณที่ `lib/payroll` ที่เดียว** แล้วเก็บผลลงตาราง
 *    ทั้งพรีวิวบนหน้าจอและตอนกดบันทึกต้องเรียกฟังก์ชันตัวเดียวกัน
 *    (ระบบเดิมบน GAS เขียนสูตรเบี้ยขยันซ้ำ 2 ที่ ค่าตรงกันโดยบังเอิญ
 *     แก้ที่เดียวเมื่อไหร่ใบเบี้ยขยันจะโชว์ยอดไม่ตรงกับที่จ่ายจริง)
 *
 * ทาง Y เฟส 5 (D192 · migration 0121) — ทุก action ที่เขียนรับ `entityId` (= กิจการของจอ) เป็นอาร์กิวเมนต์แรก
 *   · เขียนตรงเข้าตาราง → ผ่าน `writer()` (guardScreenEntity) ก่อนเสมอ แล้วใส่/กรอง entity_id ของจอ
 *   · RPC ลงบัญชี/ถอน → ส่ง `p_entity` ให้ entity_guard ใน DB
 *   🚨 แท็บค้างจอกิจการ A ขณะอีกแท็บสลับเป็น B → บล็อกพร้อมบอกให้รีเฟรช ไม่บันทึกลง B เงียบ ๆ (Q8 · D187)
 *   ★ ยกเว้นชุดอัตราตามกฎหมาย (pay_rates) — ใช้ร่วมทั้ง tenant (Q6) ไม่ผูกกิจการ
 */

export type SaveResult = { ok: boolean; error?: string; data?: unknown };
const fail = (error: string): SaveResult => ({ ok: false, error });

const NO_ENTITY = "ไม่รู้ว่าหน้านี้เป็นของกิจการไหน — รีเฟรชหน้านี้ก่อนบันทึก";

/**
 * ด่านก่อนเขียน — กิจการของจอยังเป็นกิจการที่เลือกอยู่ + มีสิทธิ์ `cap`
 * 🚨 RLS ปัดแถวของกิจการอื่นทิ้งเงียบ ๆ ⇒ update/delete ได้ 0 แถว ไม่มี error → จอขึ้น "บันทึกแล้ว" ทั้งที่ไม่ได้บันทึก
 *    และตัวอ่านที่กรองกิจการของจอจะได้ "ไม่พบงวด" แทน "รีเฟรช" ⇒ ต้องเช็คก่อนทำอย่างอื่นทุกครั้ง
 */
async function writer(entityId: string | null | undefined, cap: "pay.write" | "pay.config") {
  const supabase = await createClient();
  const entity = sanitizeEntityId(entityId);
  const err = entity ? await guardScreenEntity(supabase, entity, cap) : NO_ENTITY;
  return { supabase, entity: entity ?? "", err };
}

// ── ตั้งค่า ─────────────────────────────────────────────────────────────────

/** ค่าตั้งแบบ 1 แถวต่อ kind **ของกิจการของจอ** (D192 · ค่าตั้งเงินเดือนเป็นของกิจการ · 0121) */
export async function savePayrollSettingAction(entityId: string, kind: string, value: string): Promise<SaveResult> {
  // 🚨 รับเฉพาะ kind ของเงินเดือน (กันยิง action นี้ไปเขียนค่าตั้งของโมดูลอื่น) · กลุ่มพนักงานใช้ add/delete ของตัวเอง
  if (!(PAYROLL_SETTING_KINDS as readonly string[]).includes(kind) || kind === "pay_group") {
    return fail("ค่าตั้งนี้ไม่ใช่ของเงินเดือน");
  }
  const { supabase, entity, err } = await writer(entityId, "pay.config");
  if (err) return fail(err);
  const e = await saveEntitySetting(supabase, entity, kind as PayrollSettingKind, value);
  if (e) return fail(e);
  revalidatePath("/payroll");
  return { ok: true };
}

/** กลุ่มพนักงาน = list หลายแถวใน kind เดียว (ของกิจการของจอ) */
export async function addPayGroupAction(entityId: string, value: string): Promise<SaveResult> {
  const v = value.trim();
  if (!v) return fail("กรอกชื่อกลุ่มก่อน");
  const { supabase, entity, err } = await writer(entityId, "pay.config");
  if (err) return fail(err);
  const { error } = await supabase.from("app_settings").insert({ kind: "pay_group", value: v, entity_id: entity });
  if (error) return fail(mapDbError(error));
  revalidatePath("/payroll");
  return { ok: true };
}

export async function deletePayGroupAction(entityId: string, value: string): Promise<SaveResult> {
  const { supabase, entity, err } = await writer(entityId, "pay.config");
  if (err) return fail(err);
  const { error } = await supabase.from("app_settings").delete()
    .eq("kind", "pay_group").eq("value", value).eq("entity_id", entity);
  if (error) return fail(mapDbError(error));
  revalidatePath("/payroll");
  return { ok: true };
}

export async function savePayInputAction(entityId: string, input: {
  code: string; label: string; unit: string; sort: number; active: boolean; carryForward?: boolean;
}): Promise<SaveResult> {
  if (!input.label.trim()) return fail("กรอกชื่อช่องที่จะให้แสดงบนหน้าจอ");
  const { supabase, entity, err } = await writer(entityId, "pay.config");
  if (err) return fail(err);
  // ★ ของใหม่ไม่ต้องคิดรหัสเอง · ของเดิมใช้รหัสเดิมเสมอ (ข้อมูลที่แช่ไว้อ้างรหัสนี้)
  const e = await saveCodedRow(supabase, { entity, table: "pay_inputs", code: input.code, row: {
    label: input.label.trim(), unit: input.unit.trim() || null,
    sort: input.sort, active: input.active, carry_forward: input.carryForward ?? false,
  } });
  if (e) return fail(e);
  revalidatePath("/payroll");
  return { ok: true };
}

/**
 * ด่านก่อนลบของที่สูตรอื่นอ้างได้ (D245) — คืนข้อความเมื่อห้ามลบ · null = ลบได้
 * 🚨 เช็คไม่ได้ = ไม่ลบ (D245) · อ่านด้วยตัวเดียวกับที่หน้าตั้งค่า/ตัวคำนวณใช้ จะได้เห็นชุดเดียวกัน
 */
async function deleteBlocked(
  entity: string,
  usersOf: (cfg: Awaited<ReturnType<typeof getPayrollConfig>>) => string[],
): Promise<string | null> {
  try {
    return deleteBlockedText(usersOf(await getPayrollConfig(entity)));
  } catch (e) {
    return `ยังไม่ได้ลบ — เช็คไม่ได้ว่ามีสูตรไหนใช้อยู่: ${(e as Error).message}`;
  }
}

export async function deletePayInputAction(entityId: string, code: string): Promise<SaveResult> {
  const { supabase, entity, err } = await writer(entityId, "pay.config");
  if (err) return fail(err);
  const blocked = await deleteBlocked(entity, (cfg) => inputUsers(code, cfg));
  if (blocked) return fail(blocked);
  const { error } = await supabase.from("pay_inputs").delete().eq("entity_id", entity).eq("code", code);
  if (error) return fail(mapDbError(error));
  revalidatePath("/payroll");
  return { ok: true };
}

export async function savePayComponentAction(entityId: string, c: PayComponent): Promise<SaveResult> {
  if (!c.name.trim()) return fail("กรอกชื่อรายการที่จะขึ้นบนสลิป");
  const { supabase, entity, err } = await writer(entityId, "pay.config");
  if (err) return fail(err);
  if (c.method === "variable") {
    if (!c.variableCode) return fail("เลือกตัวแปรกลางที่จะใช้เป็นฐานก่อน");
    if (!c.multiplier) return fail("ใส่ตัวคูณ (เช่น 1.5 / 2 · ไม่คูณอะไรใส่ 1)");
  }
  if (c.method === "tier_table" && (c.tiers ?? []).length === 0) return fail("ใส่ขั้นบันไดอย่างน้อย 1 ขั้น");

  const e = await saveCodedRow(supabase, { entity, table: "pay_components", code: c.code, row: {
    name: c.name.trim(), kind: c.kind, method: c.method,
    amount: c.amount ?? 0, rate: c.rate ?? 0, multiplier: c.multiplier ?? 0,
    tiers: c.tiers ?? [],
    // D245 — วิธีคิดที่ไม่ใช้ช่องกรอก/ตัวแปร ไม่เก็บรหัสเก่าค้างไว้ (ลบช่องแล้วสลับวิธีคิดกลับ = อ้างของที่ไม่มีแล้ว)
    input_keys: methodUsesInputs(c.method) ? c.inputKeys ?? [] : [], input_agg: c.inputAgg ?? "sum",
    group_codes: c.groupCodes ?? [],
    wage_types: c.wageTypes ?? [],
    taxable: c.taxable ?? true, sso_base: c.ssoBase ?? false,
    ot_base: c.otBase ?? false, prorate_base: c.prorateBase ?? false,
    regular: c.regular ?? null,
    variable_code: c.method === "variable" ? c.variableCode ?? null : null,
    sort: c.sort ?? 0, active: c.active ?? true,
  } });
  if (e) return fail(e);
  revalidatePath("/payroll");
  return { ok: true };
}

export async function deletePayComponentAction(entityId: string, code: string): Promise<SaveResult> {
  const { supabase, entity, err } = await writer(entityId, "pay.config");
  if (err) return fail(err);
  const blocked = await deleteBlocked(entity, (cfg) => componentUsers(code, cfg));
  if (blocked) return fail(blocked);
  const { error } = await supabase.from("pay_components").delete().eq("entity_id", entity).eq("code", code);
  if (error) return fail(mapDbError(error));
  revalidatePath("/payroll");
  return { ok: true };
}

/**
 * ชุดอัตราตามกฎหมาย — ★ ใช้ร่วมทั้ง tenant (Q6 · ไม่ผูกกิจการ · 0121 ไม่แตะ pay_rates)
 * จึงไม่รับ entityId (อัตรา สปส./ภาษี เป็นของกฎหมาย ไม่ใช่ของบริษัท)
 */
export async function savePayRatesAction(r: PayRates): Promise<SaveResult> {
  const supabase = await createClient();
  if (!r.effectiveFrom) return fail("ใส่วันที่เริ่มมีผลก่อน");
  if ((r.pitBrackets ?? []).length === 0) return fail("ใส่ขั้นบันไดภาษีอย่างน้อย 1 ขั้น");
  const { error } = await supabase.from("pay_rates").upsert({
    effective_from: r.effectiveFrom,
    sso_rate: r.ssoRate, sso_wage_min: r.ssoWageMin, sso_wage_max: r.ssoWageMax,
    pit_brackets: r.pitBrackets,
    personal_allowance: r.personalAllowance,
    expense_rate: r.expenseRate, expense_cap: r.expenseCap,
    allowance_caps: r.allowanceCaps ?? null,
  });
  if (error) return fail(mapDbError(error));
  revalidatePath("/payroll");
  return { ok: true };
}

export async function deletePayRatesAction(effectiveFrom: string): Promise<SaveResult> {
  const supabase = await createClient();
  const { error } = await supabase.from("pay_rates").delete().eq("effective_from", effectiveFrom);
  if (error) return fail(mapDbError(error));
  revalidatePath("/payroll");
  return { ok: true };
}

// ── ตัวแปรกลาง ───────────────────────────────────────────────────────────────

export async function savePayVariableAction(entityId: string, v: PayVariable): Promise<SaveResult> {
  if (!v.name.trim()) return fail("ตั้งชื่อตัวแปรที่คนอ่านรู้เรื่อง เช่น อัตราค่าล่วงเวลาต่อชั่วโมง");
  const { supabase, entity, err } = await writer(entityId, "pay.config");
  if (err) return fail(err);
  if (v.source === "input" && !v.inputKey) return fail("เลือกช่องกรอกที่จะใช้เป็นตัวตั้ง");

  // 🚨 ด่านจริงของ "ชุดปิด" อยู่ตรงนี้ — anon key เป็นค่าสาธารณะ ยิง PostgREST ตรงได้
  //    ปล่อย op แปลก ๆ เข้าไปแล้วโค้ดจะตีความเป็น div เงียบ ๆ = ตัวเลขผิดโดยไม่มีใครรู้
  const steps = v.steps ?? v.divisors ?? [];
  for (const st of steps) {
    if (st.op && !VAR_OPS.includes(st.op)) return fail("ตัวดำเนินการต้องเป็น บวก/ลบ/คูณ/หาร เท่านั้น");
    if (st.kind === "input" && !st.inputKey) return fail("ขั้นที่เลือกช่องกรอก ต้องระบุว่าช่องไหนด้วย");
  }
  if (v.rounding && !VAR_ROUNDINGS.includes(v.rounding)) return fail("ค่าความละเอียดไม่ถูกต้อง");

  const e = await saveCodedRow(supabase, { entity, table: "pay_variables", code: v.code, row: {
    name: v.name.trim(), source: v.source,
    const_value: v.constValue ?? 0, input_key: v.inputKey ?? null,
    // ★ เขียน op ลงไปเสมอ (ไม่ปล่อยว่างให้ไปพึ่งค่าปริยาย) — ข้อมูลที่อ่านแล้วเข้าใจได้เอง
    //   ปลอดภัยกว่าตอนมีคนมาไล่ดูใน DB ภายหลัง
    steps: steps.map((st) => ({ ...st, op: st.op ?? "div" })),
    rounding: v.rounding ?? "none",
    sort: v.sort ?? 0, active: v.active ?? true,
  } });
  if (e) return fail(e);
  revalidatePath("/payroll");
  return { ok: true };
}

export async function deletePayVariableAction(entityId: string, code: string): Promise<SaveResult> {
  const { supabase, entity, err } = await writer(entityId, "pay.config");
  if (err) return fail(err);
  const blocked = await deleteBlocked(entity, (cfg) => variableUsers(code, cfg));
  if (blocked) return fail(blocked);
  const { error } = await supabase.from("pay_variables").delete().eq("entity_id", entity).eq("code", code);
  if (error) return fail(mapDbError(error));
  revalidatePath("/payroll");
  return { ok: true };
}

/**
 * บันทึกสูตรวันทำงานของชนิดค่าจ้างหนึ่ง
 * 🚨 ด่านจริงของชุดตัวเลือกอยู่ตรงนี้ — สูตรที่อ้างค่าจ้างจะวนกลับมาหาตัวเอง
 */
export async function saveWorkDayRuleAction(
  entityId: string,
  wage: WorkDayWageType,
  rule: Pick<PayVariable, "source" | "constValue" | "inputKey" | "steps">,
): Promise<SaveResult> {
  if (!WORK_DAY_WAGE_TYPES.includes(wage)) return fail("ชนิดค่าจ้างนี้ไม่ใช้สูตรวันทำงาน");
  const err = workDayRuleError(rule);
  if (err) return fail(err);
  const steps = rule.steps ?? [];
  for (const st of steps) {
    if (st.op && !VAR_OPS.includes(st.op)) return fail("ตัวดำเนินการต้องเป็น บวก/ลบ/คูณ/หาร เท่านั้น");
  }
  const { supabase, entity, err: gErr } = await writer(entityId, "pay.config");
  if (gErr) return fail(gErr);
  const { error } = await supabase.from("pay_variables").upsert({
    entity_id: entity,
    code: WORK_DAY_RULE_CODE[wage],
    name: WORK_DAY_RULE_NAME[wage],
    source: rule.source,
    const_value: rule.constValue ?? 0,
    input_key: rule.inputKey ?? null,
    steps: steps.map((st) => ({ ...st, op: st.op ?? "div" })),
    rounding: "none",
    work_days_for: wage,
  });
  if (error) return fail(mapDbError(error));
  revalidatePath("/payroll");
  return { ok: true };
}

// ── ขาลงบัญชี ────────────────────────────────────────────────────────────────

export async function savePayPostLegAction(entityId: string, l: PayPostLeg): Promise<SaveResult> {
  if (!l.name.trim()) return fail("ตั้งชื่อขาที่จะขึ้นบนปุ่ม");
  if (!l.category.trim()) return fail("กรอกหมวดรายจ่ายที่จะขึ้นบนรายการบัญชี");
  if (l.amountSource === "component" && !l.componentCode) {
    return fail("เลือกรายการที่จะเอายอดมาลงบัญชี");
  }
  const { supabase, entity, err } = await writer(entityId, "pay.config");
  if (err) return fail(err);
  const e = await saveCodedRow(supabase, { entity, table: "pay_post_legs", code: l.code, row: {
    name: l.name.trim(), amount_source: l.amountSource,
    component_code: l.componentCode ?? null,
    split_by_employee: l.splitByEmployee ?? false,
    category: l.category.trim(),
    account_name: l.accountName?.trim() || null,
    contact_name: l.contactName?.trim() || null,
    suggest_day: l.suggestDay ?? 0,
    sort: l.sort ?? 0, active: l.active ?? true,
  } });
  if (e) return fail(e);
  revalidatePath("/payroll");
  return { ok: true };
}

export async function deletePayPostLegAction(entityId: string, code: string): Promise<SaveResult> {
  const { supabase, entity, err } = await writer(entityId, "pay.config");
  if (err) return fail(err);
  const { error } = await supabase.from("pay_post_legs").delete().eq("entity_id", entity).eq("code", code);
  if (error) return fail(mapDbError(error));
  revalidatePath("/payroll");
  return { ok: true };
}

// ── พนักงาน ─────────────────────────────────────────────────────────────────

export async function saveEmployeeAction(entityId: string, e: Partial<EmployeeRow>): Promise<SaveResult> {
  if (!e.name?.trim()) return fail("กรอกชื่อ-สกุล");
  if (!e.wageType) return fail("เลือกวิธีคิดค่าจ้าง");
  if (!(Number(e.baseWage) > 0)) return fail("ใส่ค่าจ้างมากกว่า 0");

  // เลขบัตรประชาชน: เก็บเฉพาะตัวเลข · ระบบเดิมไม่เช็คเลย ทำให้ 50ทวิ ออกมาเลขไม่ครบ
  const nid = (e.nationalId ?? "").replace(/\D/g, "");
  if (nid && nid.length !== 13) return fail("เลขประจำตัวประชาชนต้องมี 13 หลัก");
  const allowErr = allowanceError(e.taxAllowances);
  if (allowErr) return fail(allowErr);

  const row = {
    name: e.name.trim(),
    national_id: nid || null,
    sso_no: e.ssoNo?.trim() || null,
    bank_name: e.bankName?.trim() || null,
    bank_acct: e.bankAcct?.trim() || null,
    start_date: e.startDate || null,
    end_date: e.endDate || null,
    group_code: e.groupCode || null,
    wage_type: e.wageType,
    base_wage: Number(e.baseWage),
    sso_exempt: e.ssoExempt ?? false,
    wht_mode: e.whtMode ?? "none",
    wht_fixed: Number(e.whtFixed ?? 0),
    tax_allowances: e.taxAllowances ?? {},
    active: e.active ?? true,
  };

  // ★ D192: พนักงานเป็นของกิจการของจอ (ย้ายบริษัท = ปิดใช้ที่เดิม เพิ่มใหม่ที่ใหม่ · สเปกส่วนที่ 5)
  const { supabase, entity, err } = await writer(entityId, "pay.write");
  if (err) return fail(err);

  if (e.empId) {
    const { data: upd, error } = await supabase.from("employees").update(row)
      .eq("entity_id", entity).eq("emp_id", e.empId).select("emp_id");
    if (error) return fail(mapDbError(error));
    // RLS ปัดแถวกิจการอื่นทิ้งเงียบ ๆ — 0 แถว = ไม่ได้บันทึกจริง ต้องบอก ไม่ใช่ขึ้น "บันทึกแล้ว"
    if (!upd?.length) return fail(`ไม่พบพนักงาน ${e.empId} ในกิจการ ${entity} — รีเฟรชหน้านี้ก่อน`);
    revalidatePath("/payroll");
    return { ok: true, data: { empId: e.empId } };
  }

  const { data: idData, error: idErr } = await supabase.rpc("next_emp_id");
  if (idErr) return fail(mapDbError(idErr));
  const empId = idData as string;
  const { error } = await supabase.from("employees").insert({ ...row, emp_id: empId, entity_id: entity });
  if (error) return fail(mapDbError(error));
  revalidatePath("/payroll");
  return { ok: true, data: { empId } };
}

// ── งวดจ่าย ─────────────────────────────────────────────────────────────────

/** สร้างงวด + เติมบรรทัดให้พนักงานที่ยัง active (เรียกซ้ำได้ ไม่สร้างซ้ำ) */
export async function createPeriodAction(entityId: string, input: {
  year: number; month: number; workDaysStd: number; payDate: string;
}): Promise<SaveResult> {
  if (!(input.workDaysStd > 0)) return fail("ใส่จำนวนวันทำงานมาตรฐานของเดือนนี้");
  // ★ D192 (Q7): งวดเป็นของกิจการของจอ — 2 กิจการมีงวดเดือนเดียวกัน (PR-YYYY-MM) ของตัวเองได้
  const { supabase, entity, err } = await writer(entityId, "pay.write");
  if (err) return fail(err);
  const periodId = `PR-${input.year}-${String(input.month).padStart(2, "0")}`;

  const { data: exist, error: existErr } = await supabase
    .from("payroll_periods").select("status, work_days_std")
    .eq("entity_id", entity).eq("period_id", periodId).maybeSingle();
  if (existErr) return fail(mapDbError(existErr));
  if (exist && exist.status !== "draft") {
    return fail("งวดนี้ลงบัญชีไปแล้ว แก้วันทำงานมาตรฐานไม่ได้ — ต้องถอนการลงบัญชีก่อน");
  }

  // 🚨 D245 — อ่านทะเบียน + บรรทัดของงวดให้ครบ**ก่อน**เขียนงวด · อ่านไม่ได้ ≠ ไม่มีพนักงาน
  //    (เดิมทิ้ง error ของทะเบียน ⇒ ได้งวดที่ไม่มีใครเลย ขึ้น "สำเร็จ")
  //    ★ D192: พนักงานของกิจการของงวดเท่านั้น (FK บรรทัดงวด → พนักงาน พ่วงกิจการ · 0121)
  const [{ data: emps, error: empsErr }, { data: rows, error: rowsErr }] = await Promise.all([
    supabase.from("employees").select("emp_id, name, group_code, wage_type, start_date, end_date, active").eq("entity_id", entity),
    supabase.from("payroll_items").select("emp_id, inputs").eq("entity_id", entity).eq("period_id", periodId),
  ]);
  if (empsErr) return fail(`ยังไม่ได้บันทึกงวด — อ่านทะเบียนพนักงานไม่ได้: ${mapDbError(empsErr)}`);
  if (rowsErr) return fail(`ยังไม่ได้บันทึกงวด — อ่านรายการของงวดไม่ได้: ${mapDbError(rowsErr)}`);

  if (!exist) {
    const { error } = await supabase.from("payroll_periods").insert({
      entity_id: entity,
      period_id: periodId, year: input.year, month: input.month,
      work_days_std: input.workDaysStd, pay_date: input.payDate || null,
    });
    if (error) return fail(mapDbError(error));
  } else {
    const { error } = await supabase.from("payroll_periods")
      .update({ work_days_std: input.workDaysStd, pay_date: input.payDate || null })
      .eq("entity_id", entity).eq("period_id", periodId);
    if (error) return fail(mapDbError(error));
  }

  // เติมบรรทัดของคนที่ยังไม่มีในงวดนี้
  // 🚨 กรองด้วย **ช่วงเวลาที่เป็นลูกจ้างจริง** ไม่ใช่ธง active อย่างเดียว —
  //    คนที่ลาออกกลางเดือนยังต้องได้เงินงวดนั้น (ดูเหตุผลเต็มใน lib/payroll/employment)
  const have = new Set((rows ?? []).map((r) => r.emp_id as string));

  // D151/D152 — เปลี่ยนวันมาตรฐานของงวดเดิม: แถวที่ใช้สูตรตามเอง แถวที่แก้รายคนคงไว้
  //   🪤 แถวก่อน D152 ไม่มี workDaysOverride ต้องตัดสินด้วยวันมาตรฐาน**เดิม** แล้วเขียนกลับ
  //      ไม่งั้นรอบถัดไปเทียบกับค่าใหม่ แล้วแถวที่ไม่มีใครแตะกลายเป็น "แก้รายคน"
  let rebased = 0;
  let kept = 0;
  const oldStd = Number(exist?.work_days_std ?? input.workDaysStd);
  if (oldStd !== input.workDaysStd) {
    const wageOf = new Map((emps ?? []).map((e) => [e.emp_id as string, e.wage_type as string]));
    for (const r of rows ?? []) {
      if (wageOf.get(r.emp_id as string) === "monthly") continue;
      const inputs = (r.inputs ?? {}) as { workDays?: number; workDaysOverride?: number | null };
      const override = storedOverride(inputs, oldStd);
      if (override != null) kept++; else rebased++;
      if ("workDaysOverride" in inputs) continue;
      const { error } = await supabase.from("payroll_items")
        .update({ inputs: { ...inputs, workDaysOverride: override } })
        .eq("entity_id", entity).eq("period_id", periodId).eq("emp_id", r.emp_id);
      if (error) return fail(mapDbError(error));
    }
  }

  const toAdd = (emps ?? []).filter(
    (e) =>
      !have.has(e.emp_id as string) &&
      isEmployedInPeriod(
        { startDate: e.start_date as string | null, endDate: e.end_date as string | null, active: e.active as boolean },
        input.year,
        input.month,
      ),
  );
  if (toAdd.length > 0) {
    const carried = await carriedByEmployee(supabase, entity, toAdd.map((e) => e.emp_id as string), periodId);
    if (!carried.ok) return fail(carried.error);
    const { error } = await supabase.from("payroll_items").insert(
      toAdd.map((e) => ({
        entity_id: entity,
        period_id: periodId, emp_id: e.emp_id, emp_name: e.name, group_code: e.group_code,
        inputs: {
          workDays: input.workDaysStd,
          workDaysOverride: null,
          values: carried.byEmp.get(e.emp_id as string) ?? {},
          manual: {},
        },
      })),
    );
    if (error) return fail(mapDbError(error));
  }

  revalidatePath("/payroll");
  return { ok: true, data: { periodId, rebased, kept } };
}

/**
 * ค่าของช่องที่เปิด "จำค่าจากงวดก่อน" ต่อพนักงาน — จากงวดล่าสุดที่คนนั้นมีแถว
 * 🚨 อ่านไม่ได้ต้องฟ้อง ไม่งั้นงวดใหม่ขาดค่าตำแหน่งเงียบ ๆ (D89)
 */
async function carriedByEmployee(
  supabase: Awaited<ReturnType<typeof createClient>>,
  entity: string,
  empIds: string[],
  periodId: string,
): Promise<{ ok: true; byEmp: Map<string, Record<string, number>> } | { ok: false; error: string }> {
  const byEmp = new Map<string, Record<string, number>>();
  const { data: flagged, error: fErr } = await supabase
    .from("pay_inputs").select("code").eq("entity_id", entity).eq("carry_forward", true);
  if (fErr) return { ok: false, error: mapDbError(fErr) };
  const codes = (flagged ?? []).map((r) => r.code as string);
  if (codes.length === 0) return { ok: true, byEmp };

  // ★ รหัสงวดเป็น PR-YYYY-MM เรียงตามตัวอักษรได้ · ใหม่สุดมาก่อน → แถวแรกของคนนั้นคือแถวล่าสุด
  const { data: prev, error: pErr } = await supabase
    .from("payroll_items").select("emp_id, inputs")
    .eq("entity_id", entity).in("emp_id", empIds).lt("period_id", periodId)
    .order("period_id", { ascending: false }).limit(empIds.length * 36);
  if (pErr) return { ok: false, error: mapDbError(pErr) };

  const seen = new Set<string>();
  for (const r of prev ?? []) {
    const id = r.emp_id as string;
    if (seen.has(id)) continue;
    seen.add(id);
    byEmp.set(id, carriedValues(codes, (r.inputs as { values?: Record<string, number> })?.values));
  }
  return { ok: true, byEmp };
}

export type LineInput = {
  empId: string;
  /** null = ใช้สูตรวันทำงาน */
  workDaysOverride: number | null;
  values: Record<string, number>;
  manual: Record<string, number>;
  whtOverride: number | null;
};

/**
 * คำนวณทั้งงวดแล้วบันทึก — **แช่ผลลัพธ์ไว้** (computed + rates_snapshot)
 * 🪤 ห้ามคำนวณสดตอนเปิดดู ไม่งั้นลูกค้าแก้เกณฑ์กลางปีแล้วงวดที่ยื่นไปแล้วเปลี่ยนตัวเลขย้อนหลัง
 */
export async function savePeriodLinesAction(entityId: string, periodId: string, lines: LineInput[]): Promise<SaveResult> {
  const { supabase, entity, err } = await writer(entityId, "pay.write");
  if (err) return fail(err);
  // D197 — อ่านงวดไม่ได้ = getPeriodDetail throw · แปลงเป็นข้อความบนจอ (throw ใน server action ข้อความหายตอน production)
  // 🚨 D245 — งวด · กติกา · ทะเบียนพนักงาน อ่านให้ครบ**ก่อน**เขียนแถวแรก (ขาดอย่างใดอย่างหนึ่ง = ไม่บันทึกเลย)
  let detail: Awaited<ReturnType<typeof getPeriodDetail>>;
  let cfg: Awaited<ReturnType<typeof getPayrollConfig>>;
  let employees: EmployeeRow[];
  try {
    // ★ D192: กติกา/ค่าตั้งของกิจการของงวด (Q6) — สูตรคำนวณไม่เปลี่ยน เปลี่ยนแค่ "ชุดกติกาของบริษัทไหน"
    [detail, cfg, employees] = await Promise.all([
      getPeriodDetail(entity, periodId), getPayrollConfig(entity), getEmployees(entity),
    ]);
  } catch (e) {
    return fail((e as Error).message);
  }
  const { period, taxPrior } = detail;
  if (!period) return fail("ไม่พบงวด " + periodId);
  if (period.status !== "draft") {
    return fail("งวดนี้ลงบัญชีไปแล้วบางส่วน — ต้องถอนการลงบัญชีให้ครบก่อนถึงจะแก้ตัวเลขได้");
  }

  const periodEnd = lastDayISO(period.year, period.month);
  const rates = ratesOn(cfg.rates, periodEnd);
  if (!rates) return fail(`ยังไม่มีชุดอัตราที่มีผลถึงวันที่ ${periodEnd} — ไปตั้งที่แท็บตั้งค่าการคำนวณก่อน`);

  // ★ ใช้ตัวอ่านเดียวกับที่หน้าจอใช้ (mapper เดียวกัน) → ประกอบ Employee ได้เหมือนกันเป๊ะ
  const empById = new Map(employees.map((e) => [e.empId, e]));
  // 🚨 D245 — เดิมคนที่หาไม่เจอ (หรือถูกเอาออกจากงวดในอีกจอ) ถูกข้ามเงียบ ๆ แล้วขึ้น "บันทึกแล้ว"
  const inPeriod = new Set(detail.items.map((i) => i.empId));
  const missing = lines.filter((l) => !empById.has(l.empId) || !inPeriod.has(l.empId)).map((l) => l.empId);
  if (missing.length > 0) return fail(`ยังไม่ได้บันทึก — ไม่พบ ${missing.join(", ")} ในงวดนี้แล้ว · รีเฟรชหน้านี้แล้วลองใหม่`);

  for (const ln of lines) {
    const r = empById.get(ln.empId)!;
    // 🚨 server คิดวันทำงานเอง ไม่เชื่อค่าจากหน้าจอ · รายเดือนเต็มไม่มีค่าแก้รายคน
    const workDaysOverride = r.wageType === "monthly" ? null : ln.workDaysOverride;
    const workDays = resolveWorkDays(r.wageType, cfg.workDayRules, period.workDaysStd, ln.values, workDaysOverride);
    const result = calcLine(r, workDays, ln, cfg.components, cfg.variables, rates, cfg.settings, period, taxPrior);
    const { error } = await supabase.from("payroll_items").update({
      inputs: { workDays, workDaysOverride, values: ln.values, manual: ln.manual, whtOverride: ln.whtOverride },
      computed: result.line as unknown as Record<string, unknown>,
      rates_snapshot: rates as unknown as Record<string, unknown>,
      base_amount: result.line.baseAmount,
      gross: result.line.gross,
      sso: result.line.sso,
      sso_employer: result.ssoEmployer,
      wht: result.line.wht,
      deductions: result.line.deductions,
      net: result.line.net,
      updated_at: new Date().toISOString(),
    }).eq("entity_id", entity).eq("period_id", periodId).eq("emp_id", ln.empId);
    if (error) return fail(mapDbError(error));
  }

  revalidatePath("/payroll");
  return { ok: true };
}

// ── ลงบัญชี ─────────────────────────────────────────────────────────────────

export async function postPayrollAction(
  entityId: string,
  periodId: string,
  legCode: string,
  date: string,
): Promise<SaveResult> {
  // ★ D192: ด่านก่อนอ่าน — แท็บค้างจอกิจการเก่าต้องได้ "รีเฟรช" ไม่ใช่ "ไม่พบงวด"
  const { supabase, entity, err } = await writer(entityId, "pay.write");
  if (err) return fail(err);
  // 🚨 D197 — เดิมอ่านรายการของงวดพลาดแล้วได้ items ว่าง = ลงบัญชียอด 0 · ตอนนี้อ่านไม่ได้ = ไม่ลง พร้อมบอกเหตุ
  let detail: Awaited<ReturnType<typeof getPeriodDetail>>;
  let cfg: Awaited<ReturnType<typeof getPayrollConfig>>;
  try {
    [detail, cfg] = await Promise.all([getPeriodDetail(entity, periodId), getPayrollConfig(entity)]);
  } catch (e) {
    return fail((e as Error).message);
  }
  const { period, items } = detail;
  if (!period) return fail("ไม่พบงวด " + periodId);
  if (!date) return fail("เลือกวันที่ลงบัญชีก่อน");

  const leg = cfg.legs.find((l) => l.code === legCode && l.active !== false);
  if (!leg) return fail("ไม่พบขาลงบัญชีนี้ (อาจถูกลบหรือปิดไปแล้ว)");

  const account = leg.accountName || cfg.payAccount;
  if (!account) return fail("ยังไม่ได้ตั้งบัญชีเงินของขานี้ หรือบัญชีเงินหลัก (แท็บตั้งค่าการคำนวณ)");

  const monthLabel = `${String(period.month).padStart(2, "0")}/${period.year}`;
  const lines = items.map((i) => ({ ...i, items: itemsOf(i) }));

  // ★ D192 (Q9): บิลเข้ากิจการของงวด = กิจการของจอ (RPC ใช้ p_entity เป็นตัวจริง · entityId ในก้อนนี้แค่จดลง log)
  //   เลิก payroll_entity — ปิด "2 นิยาม" (ลงบัญชีตามค่าตั้ง vs เอกสารยื่นตามงวด · R1)
  const base = {
    entityId: entity,
    accountName: account,
    category: leg.category,
    contactName: leg.contactName ?? "",
  };

  let payload: Record<string, unknown>;
  if (leg.splitByEmployee) {
    // 1 รายการต่อคน → ตรวจกับสลิปได้ทีละใบ
    payload = {
      ...base,
      lines: lines.map((l) => ({
        empId: l.empId,
        contactName: leg.contactName || l.empName,
        description: `${leg.name} ${monthLabel} — ${l.empName}`,
        amount: legAmount(leg, l),
      })),
    };
  } else {
    payload = {
      ...base,
      description: `${leg.name} ${monthLabel}`,
      amount: lines.reduce((sum, l) => sum + legAmount(leg, l), 0),
    };
  }

  const { data, error } = await supabase.rpc("fn_post_payroll", {
    p_entity: entity, p_period_id: periodId, p_kind: leg.code, p_date: date, p_payload: payload,
  });
  if (error) return fail(mapDbError(error));
  const res = data as { ok: boolean; error?: string; duplicate?: boolean };
  if (!res?.ok) return fail(res?.error ?? "ลงบัญชีไม่สำเร็จ");

  revalidatePath("/payroll");
  revalidatePath("/accounting");
  return { ok: true, data: res };
}
export async function unpostPayrollAction(entityId: string, periodId: string, legCode: string): Promise<SaveResult> {
  const entity = sanitizeEntityId(entityId);
  if (!entity) return fail(NO_ENTITY);
  const supabase = await createClient();
  // ด่านจริงอยู่ใน RPC (entity_guard) — ส่งกิจการของจอไปให้ DB ตัดสิน
  const { data, error } = await supabase.rpc("fn_unpost_payroll", { p_entity: entity, p_period_id: periodId, p_kind: legCode });
  if (error) return fail(mapDbError(error));
  const res = data as { ok: boolean; error?: string };
  if (!res?.ok) return fail(res?.error ?? "ถอนการลงบัญชีไม่สำเร็จ");
  revalidatePath("/payroll");
  revalidatePath("/accounting");
  return { ok: true, data: res };
}

// ── helpers ─────────────────────────────────────────────────────────────────

function calcLine(
  r: EmployeeRow,
  workDays: number,
  ln: LineInput,
  components: PayComponent[],
  variables: PayVariable[],
  rates: PayRates,
  settings: PayrollSettings,
  period: PeriodRow,
  taxPrior: TaxPriorRow[],
) {
  // 🚨 ประกอบด้วยตัวเดียวกับฝั่งพรีวิว — ห้ามเขียนซ้ำที่นี่อีก (ดูเหตุผลใน employeeForCalc)
  const emp = employeeForCalc(r);
  const line = calcPayrollLine(
    emp,
    { workDays, values: ln.values, manual: ln.manual, whtOverride: ln.whtOverride },
    components,
    rates,
    settings,
    periodContext(period, r, taxPrior, components),
    variables,
  );
  return { line, ssoEmployer: ssoEmployerContribution(line.ssoWageBase, rates, emp.ssoExempt) };
}

/**
 * รายการที่แจกแจงไว้ของพนักงาน 1 คน — อ่านจาก `computed` ที่ **แช่ไว้ตอนกดบันทึก**
 * ★ ห้ามคำนวณสดที่นี่ ไม่งั้นขาที่อ้างรายการจะได้ยอดคนละชุดกับที่บันทึกไว้
 */
function itemsOf(i: { computed: Record<string, unknown> }) {
  const raw = (i.computed?.items ?? []) as { code: string; kind: "earning" | "deduction"; amount: number }[];
  return Array.isArray(raw) ? raw : [];
}

/** วันสุดท้ายของเดือน (ISO) — ใช้เลือกชุดอัตราที่มีผล ณ งวดนั้น */
function lastDayISO(year: number, month: number): string {
  const d = new Date(Date.UTC(year, month, 0));
  return d.toISOString().slice(0, 10);
}

// ── "ยื่นแล้ว" ของเอกสารเงินเดือน (D251 · 0146) ───────────────────────────────

/** จดว่ายื่นแล้ว — ด่านสิทธิ์/กิจการ/งวดที่ลงบัญชีแล้ว อยู่ใน RPC · ไม่แตะยอดเงิน */
export async function fileDocAction(entityId: string, input: { kind: FiledDoc; period: string; filedOn: string }): Promise<SaveResult> {
  const { supabase, entity, err } = await writer(entityId, "pay.write");
  if (err) return fail(err);
  const { data, error } = await supabase.rpc("fn_file_payroll_doc", { p_entity: entity, p_kind: input.kind, p_period: input.period, p_filed_on: input.filedOn || null, p_note: "" });
  if (error) return fail(mapDbError(error));
  const res = data as { ok: boolean; error?: string };
  if (!res?.ok) return fail(res?.error ?? "บันทึกการยื่นไม่สำเร็จ");
  revalidatePath("/payroll");
  return { ok: true, data: res };
}
export async function unfileDocAction(entityId: string, kind: FiledDoc, period: string): Promise<SaveResult> {
  const { supabase, entity, err } = await writer(entityId, "pay.config");
  if (err) return fail(err);
  const { data, error } = await supabase.rpc("fn_unfile_payroll_doc", { p_entity: entity, p_kind: kind, p_period: period, p_note: "" });
  if (error) return fail(mapDbError(error));
  const res = data as { ok: boolean; error?: string };
  if (!res?.ok) return fail(res?.error ?? "ถอนการบันทึกยื่นไม่สำเร็จ");
  revalidatePath("/payroll");
  return { ok: true, data: res };
}

// ── 50 ทวิ ของพนักงาน (D69) ─────────────────────────────────────────────────

/**
 * เลขที่ 50ทวิ ใบถัดไป
 * 🚨 **ชุดเดียวกับใบของคู่ค้าฝั่งบัญชี ต่อ entity** (ระบบเดิมก็ใช้ชีต pnd3-53 ร่วมกัน)
 *    แยกชุดเมื่อไหร่ = เลขซ้ำกันข้ามชุดในกิจการเดียว ซึ่งกรมสรรพากรไล่ไม่ได้
 */
export async function nextEmpWhtDocNoAction(entityId: string): Promise<string> {
  const supabase = await createClient();
  // 🚨 ต้องผ่าน RPC — ตั้งแต่ D85 ฝ่ายเงินเดือนเห็นแถวใน wht_certificates เฉพาะใบของ
  //    **พนักงาน** (policy กรอง emp_id) · select ตรง ๆ จะเห็นแค่ครึ่งเดียวแล้วออกเลขซ้ำ
  //    กับใบของคู่ค้า ซึ่งเป็นเอกสารที่ยื่นสรรพากรไปแล้ว (เลขชุดเดียวกันต่อกิจการ — D69)
  //    D100: `fn_suggest_doc_no` เป็น definer ที่ตรวจเลขซ้ำครบทั้งสองชุดในตัว · รูปแบบตาม ตั้งค่า → เลขเอกสาร
  // 🚨🚨 D89 — RPC พังแล้วปล่อยผ่าน = ออกเลข 50ทวิ ซ้ำกับใบที่ยื่นสรรพากรไปแล้ว
  const data = mustRead(
    await supabase.rpc("fn_suggest_doc_no", { p_type: "acct_wht", p_entity: entityId, p_date: null }),
    "เลขใบ 50 ทวิ ถัดไป",
  );
  return String(data ?? "");
}

/**
 * ออก 50ทวิ ให้พนักงาน 1 คนสำหรับทั้งปี
 *
 * ★ ออกให้ได้แม้ภาษีเป็น 0 — ม.50 ทวิ ไม่ได้ยกเว้นกรณีไม่มีภาษี และลูกจ้างต้องใช้
 *   ใบนี้ไปยื่น ภงด.91 ของตัวเอง
 * ★ ไม่ส่ง `p_tx_ids` — ใบของพนักงานไม่ผูกกับ transaction ใบใดใบหนึ่ง (ขา NET ลงเป็นรายเดือน)
 *   ถ้าส่งไป RPC จะไปเขียน `payment_date` ทับรายการบัญชี ซึ่งไม่ใช่ความหมายของใบนี้
 */
export async function issueEmp50TawiAction(entityId: string, input: {
  docNo: string;
  empId: string;
  empName: string;
  address?: string;
  taxYearBE: number;
  income: number;
  whtAmount: number;
  issueDate?: string;
}): Promise<SaveResult> {
  if (!input.docNo.trim()) return fail("ยังไม่ได้ระบุเลขที่เอกสาร");
  if (!input.empId) return fail("ยังไม่ได้เลือกพนักงาน");

  // ★ D192 (Q7): 50ทวิ ของพนักงานออกในนามกิจการของงวด = กิจการของจอ (ด่านก่อน — แท็บค้างจอ = บล็อก)
  const { supabase, entity, err } = await writer(entityId, "pay.write");
  if (err) return fail(err);
  const { data, error } = await supabase.rpc("fn_issue_wht", {
    p_doc_no: input.docNo.trim(),
    p_tx_ids: [],
    p_issue_date: input.issueDate ?? null,
    p_contact_name: input.empName,
    p_address: input.address ?? "",
    p_wht_amount: input.whtAmount,
    p_pnd_type: "ภ.ง.ด.1ก",
    p_income_type: "เงินเดือน",
    p_income_seq: 1, // มาตรา 40(1) เงินเดือน ค่าจ้าง
    p_base_amount: input.income,
    p_payment_date: null,
    p_entity_id: entity,
    p_contact_id: null, // ★ ลูกจ้างไม่ได้อยู่ใน contacts โดยตั้งใจ (D66)
    p_emp_id: input.empId,
    p_tax_year: input.taxYearBE,
  });
  if (error) return fail(mapDbError(error));
  const res = data as { ok: boolean; error?: string; doc_no?: string };
  if (!res.ok) return fail(res.error ?? "ออกเอกสารไม่สำเร็จ");
  revalidatePath("/payroll");
  return { ok: true, data: res };
}

/** ชุดปิดที่ยอมรับ — ต้องตรงกับ `VarOp` / `VarRounding` ใน types.ts เป๊ะ */
const VAR_OPS: string[] = ["add", "sub", "mul", "div"];
const VAR_ROUNDINGS: string[] = ["none", "int", "dec2"];

/**
 * สลับลำดับคอลัมน์ "ช่องที่ต้องกรอกต่อคนต่องวด"
 *
 * ทำไมต้องมี: ตารางงวดจ่ายเรียงคอลัมน์ตาม `sort` ซึ่งเดิมได้ค่ามาจาก "ลำดับที่เพิ่ม"
 * → ช่องที่เพิ่มทีหลังไปอยู่ท้ายสุดเสมอ ทั้งที่อาจเป็นช่องที่ต้องกรอกทุกงวด
 *
 * ★ เขียนใหม่ทั้งชุดตามลำดับที่ส่งมา (ไม่ใช่สลับทีละคู่) — ลำดับที่เห็นบนจอ
 *   คือลำดับที่บันทึก ไม่มีทางเหลื่อมกัน แม้ค่า sort เดิมจะซ้ำ/ข้ามเลข
 */
export async function reorderPayInputsAction(entityId: string, codes: string[]): Promise<SaveResult> {
  if (codes.length === 0) return { ok: true };
  const { supabase, entity, err } = await writer(entityId, "pay.config");
  if (err) return fail(err);
  for (let i = 0; i < codes.length; i++) {
    const { error } = await supabase.from("pay_inputs").update({ sort: i }).eq("entity_id", entity).eq("code", codes[i]);
    if (error) return fail(mapDbError(error));
  }
  revalidatePath("/payroll");
  return { ok: true };
}

/**
 * เอาพนักงาน 1 คนออกจากงวด (เฉพาะงวดร่าง)
 *
 * ทำไมต้องมี: ตัวกรองตอน "เติมพนักงาน" แก้เฉพาะ**การเติมครั้งใหม่** —
 * แถวที่ถูกเติมไปแล้วก่อนที่จะติ๊ก "ยังทำงานอยู่" ออก / ก่อนใส่วันพ้นสภาพ **ยังค้างอยู่ในงวด**
 * ★ กติกาของโปรเจกต์: ทุกจุดที่บันทึกข้อมูลได้ต้องลบจากแอปได้ (FLOW_REDESIGN sec 10)
 *
 * 🚨 งวดที่ลงบัญชีไปแล้วห้ามลบ — ยอดที่ลงบัญชี/ยื่นไปแล้วจะไม่ตรงกับงวดทันที
 */
export async function removePeriodLineAction(entityId: string, periodId: string, empId: string): Promise<SaveResult> {
  const { supabase, entity, err } = await writer(entityId, "pay.write");
  if (err) return fail(err);
  const { data: period, error: perErr } = await supabase
    .from("payroll_periods").select("status").eq("entity_id", entity).eq("period_id", periodId).maybeSingle();
  if (perErr) return fail(mapDbError(perErr));
  if (!period) return fail("ไม่พบงวด " + periodId);
  if (period.status !== "draft") {
    return fail("งวดนี้ลงบัญชีไปแล้ว — ต้องถอนการลงบัญชีให้ครบก่อนถึงจะเอาคนออกจากงวดได้");
  }
  const { error } = await supabase
    .from("payroll_items").delete().eq("entity_id", entity).eq("period_id", periodId).eq("emp_id", empId);
  if (error) return fail(mapDbError(error));
  revalidatePath("/payroll");
  return { ok: true };
}
