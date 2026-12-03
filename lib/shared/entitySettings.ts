/**
 * lib/shared/entitySettings — ค่าตั้ง (app_settings) ต่อกิจการ (ทาง Y เฟส 3 · D190 · migration 0118)
 *
 * `app_settings.entity_id` : null = ค่ากลางทั้ง tenant · มีค่า = ของกิจการนั้น
 * ตัวอ่านมีที่เดียวคือ SQL `settings_for(kinds, entity)` — ของกิจการ → ไม่มี ⇒ ค่ากลาง (สเปกส่วนที่ 6)
 *
 * 🚨 ฝาแฝด SQL: `ENTITY_SETTING_KINDS` ↔ CHECK `app_settings_entity_scope_check` (นิยามล่าสุด · 0121)
 *    (lib/sales + lib/bar + lib/payroll entityWorkspaceSql.test.ts อ่าน SQL มาเทียบ) — kind ในลิสต์นี้ **ต้องมี** entity_id · นอกลิสต์ **ห้ามมี**
 *    ⇒ ลืมส่งกิจการ = DB ล้มดัง ไม่ตกเป็นค่ากลางเงียบ ๆ (= บัญชีรับเงินของกิจการหนึ่งไปโผล่อีกกิจการ)
 * 🔁 เฟส 6 (LINE · D193 · 0122) ไม่ได้เติมที่นี่ — LINE เป็น "ค่ากลาง + ต่อกิจการได้" ⇒ ลิสต์แยก ENTITY_OPTIONAL_SETTING_KINDS
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { mapDbError } from "./dbError";

/**
 * D191 (0120) — ค่าตั้งบาร์ทั้งชุดเป็นของกิจการ (🚨 พร้อมเพย์/บัญชีรับเงินผิดกิจการ = เงินเข้าผิดบริษัท)
 * ★ `bar_entity` ไม่อยู่ในลิสต์ — ยุบแล้ว (Q9) แถวเก่าเป็นค่ากลางที่ไม่มีใครอ่าน
 * (แยกเป็นลิสต์ของตัวเองให้หน้าบาร์อ่าน/เขียนทั้งชุด)
 */
export const BAR_SETTING_KINDS = [
  "bar_revenue_account",
  "bar_cash_account",
  "bar_income_cat",
  "bar_promptpay_type",
  "bar_promptpay_id",
  "bar_channels",
  "bar_day_start",
  "bar_day_end",
  "bar_round_cash",
  "bar_block_negative",
  "bar_receipt_footer",
  "bar_receipt_layout",
] as const;
export type BarSettingKind = (typeof BAR_SETTING_KINDS)[number];

/**
 * D192 (0121) — ค่าตั้งเงินเดือนเป็นของกิจการ (Q6 · บัญชีจ่ายเงินเดือนผูกบริษัท · กติกาแยกต่อบริษัท)
 * ★ `payroll_entity` ไม่อยู่ในลิสต์ — ยุบแล้ว (Q9) แถวเก่าเป็นค่ากลางที่ไม่มีใครอ่าน
 * ★ `pay_group` เป็นลิสต์หลายแถว (กลุ่มพนักงาน) · ที่เหลือแถวเดียว
 */
export const PAYROLL_SETTING_KINDS = [
  "payroll_pay_account",
  "payroll_sso_account",
  "payroll_wht_account",
  "payroll_hours_per_day",
  "payroll_rounding",
  "pay_group",
] as const;
export type PayrollSettingKind = (typeof PAYROLL_SETTING_KINDS)[number];

export const ENTITY_SETTING_KINDS = [
  "sales_revenue_account",
  "sales_cash_account",
  "pos_walkin_contact",
  ...BAR_SETTING_KINDS,
  ...PAYROLL_SETTING_KINDS,
] as const;
export type EntitySettingKind = (typeof ENTITY_SETTING_KINDS)[number];

/**
 * D193 (0122 · ทาง Y เฟส 6 · Q10) — kind ที่เป็น **ได้ทั้ง 2 ระดับ**: ค่ากลาง (entity_id null) หรือของกิจการ
 * (LINE: กลุ่มกลาง + กลุ่มแยกต่อโรงได้) · ตัวอ่านคือ lib/line (service role · lib/shared/lineTarget เลือกทีละ kind)
 * 🚨 ฝาแฝด SQL: ท่อน `or kind in (…)` ของ CHECK `app_settings_entity_scope_check` (0122) — lib/shared/lineWorkspaceSql.test.ts เทียบ
 * ★ ไม่อยู่ใน ENTITY_SETTING_KINDS (ลิสต์นั้น = "ต้องมี" entity_id) และห้ามซ้ำกัน
 */
export const ENTITY_OPTIONAL_SETTING_KINDS = ["line_channel_token", "line_group_id"] as const;

export function isEntitySettingKind(kind: string): kind is EntitySettingKind {
  return (ENTITY_SETTING_KINDS as readonly string[]).includes(kind);
}

export type SettingRow = { kind: string; value: string; entity_id: string | null; sort: number };

/**
 * อ่านค่าตั้งหลาย kind ของกิจการหนึ่ง (ของกิจการ → ไม่มี ⇒ ค่ากลาง) — เรียงตาม sort
 * 🚨 D89: อ่านไม่ได้ = throw (คืนว่างเงียบ ๆ = "ยังไม่ได้ตั้ง" ทั้งที่ตั้งไว้แล้ว)
 */
export async function readSettings(
  db: SupabaseClient,
  kinds: readonly string[],
  entityId: string | null,
): Promise<SettingRow[]> {
  const { data, error } = await db.rpc("settings_for", { p_kinds: kinds, p_entity: entityId });
  if (error) throw new Error(`อ่านค่าตั้งไม่สำเร็จ: ${mapDbError(error)}`);
  return ((data ?? []) as SettingRow[]).map((r) => ({ ...r, value: String(r.value ?? "") }));
}

/** ค่าแรกของ kind (ค่าตั้งแบบแถวเดียว) · ไม่มี = "" */
export function settingValue(rows: readonly SettingRow[], kind: string): string {
  return rows.find((r) => r.kind === kind)?.value ?? "";
}

/**
 * เขียนค่าตั้งต่อกิจการ 1 kind (ลบแถวเดิมของกิจการนั้นแล้ว insert · ว่าง = ลบอย่างเดียว)
 * ★ แตะเฉพาะแถวของกิจการนี้ — ค่าของกิจการอื่น/ค่ากลางไม่ขยับ
 * 🪤 ผู้เรียกต้อง guardScreenEntity ก่อน (RLS ปัดแถวกิจการอื่นทิ้งเงียบ ๆ = ลบได้ 0 แถวแล้ว insert ล้มด้วยข้อความงง ๆ)
 */
export async function saveEntitySetting(
  db: SupabaseClient,
  entityId: string,
  kind: EntitySettingKind,
  value: string,
): Promise<string | null> {
  const del = await db.from("app_settings").delete().eq("kind", kind).eq("entity_id", entityId);
  if (del.error) return mapDbError(del.error);
  const v = value.trim();
  if (!v) return null;
  const { error } = await db.from("app_settings").insert({ kind, value: v, entity_id: entityId });
  return error ? mapDbError(error) : null;
}

/**
 * เขียนค่าตั้งต่อกิจการแบบหลายแถว (ลิสต์ เช่น `bar_channels`) — ลบของกิจการนั้นทั้ง kind แล้ว insert ใหม่ตามลำดับ
 * ★ ค่าว่าง/ช่องว่างถูกตัดทิ้ง · ลิสต์ว่าง = ลบอย่างเดียว · ไม่แตะกิจการอื่น/ค่ากลาง
 * 🪤 ผู้เรียกต้อง guardScreenEntity ก่อน (เหตุผลเดียวกับ saveEntitySetting)
 */
export async function saveEntitySettingList(
  db: SupabaseClient,
  entityId: string,
  kind: EntitySettingKind,
  values: readonly string[],
): Promise<string | null> {
  const del = await db.from("app_settings").delete().eq("kind", kind).eq("entity_id", entityId);
  if (del.error) return mapDbError(del.error);
  const rows = values
    .map((v) => v.trim())
    .filter(Boolean)
    .map((value, i) => ({ kind, value, entity_id: entityId, sort: i }));
  if (!rows.length) return null;
  const { error } = await db.from("app_settings").insert(rows);
  return error ? mapDbError(error) : null;
}
