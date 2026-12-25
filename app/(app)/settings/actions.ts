"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { mapDbError } from "@/lib/shared/dbError";
import { toFilingMethod } from "@/lib/accounting/taxFiling";
import { guardScreenEntity } from "@/lib/shared/screenEntity";
import { saveEntitySetting } from "@/lib/shared/entitySettings";
import { LINE_GROUP_KIND, LINE_KINDS, LINE_TOKEN_KIND } from "@/lib/shared/lineTarget";
import { IMPORT_KINDS, type ImportKind, type ImportResult } from "@/lib/shared/entityImport";
import type { DocNumberCfg, DocNumberPreview, DocType } from "@/lib/shared/docNumbering";
import { DATE_FORMATS, DATE_FORMAT_KIND, DOC_DATE_FORMAT_KIND } from "@/lib/shared/dateFormat";
import { MODULE_ENTITY_KIND, moduleDefaultsFromSettings, moduleEntityValue } from "@/lib/shared/moduleEntity";
import { MODULES } from "@/lib/shared/workspaces";
import { logoUrlError } from "@/lib/shared/logo";
import { toDocLogoPosition, toDocLogoSize } from "@/lib/sales/docLogo";
import { cleanupLogoFiles } from "@/lib/shared/logoStorage";
import { promptPayError, toPromptPayType } from "@/lib/shared/promptpay";

/**
 * server action ของหน้าตั้งค่ากลาง — ย้ายมาจาก accounting/actions.ts (D63)
 * สิทธิ์บังคับที่ RLS ทั้งหมด (`app_settings_w` / `entities_upd` = main เท่านั้น)
 * ไม่ต้องเช็คซ้ำในนี้ — ซ่อน UI อย่างเดียวกันไม่อยู่ (anon key เป็นค่าสาธารณะ)
 */

export type SaveResult = { ok: boolean; error?: string; data?: unknown };
function fail(error: string): SaveResult {
  return { ok: false, error };
}

/**
 * หน้าตาแอป (D205 · เดิม saveBrandingAction D43) — upsert ทีละ kind (app_settings เก็บ 1 แถวต่อ kind)
 * ★ โลโก้ไม่อยู่ที่นี่แล้ว — ต่อกิจการ `saveEntityLogoAction` (0127 ย้าย logo_url ไป entities)
 */
export async function saveAppDisplayAction(input: {
  name: string;
  color: string;
  defaultMode: string;
}): Promise<SaveResult> {
  const supabase = await createClient();
  const pairs: [string, string][] = [
    ["brand_name", input.name],
    ["brand_color", input.color],
    ["default_mode", input.defaultMode],
  ];
  for (const [kind, value] of pairs) {
    await supabase.from("app_settings").delete().eq("kind", kind);
    if (!value) continue; // ค่าว่าง = ไม่ต้องเก็บแถว
    const { error } = await supabase.from("app_settings").insert({ kind, value });
    if (error) return fail(mapDbError(error));
  }
  revalidatePath("/", "layout"); // แถบเมนูอยู่ใน layout — ต้อง revalidate ทั้ง layout
  return { ok: true };
}

/**
 * รูปแบบวันที่ (D161) — หน้าจอ + เอกสารการค้า แยกกัน
 * ★ ตรวจกับชุดปิดก่อนเขียน (ค่าแปลกจะถูกอ่านเป็นค่าเริ่มต้นอยู่แล้ว แต่ไม่ควรเก็บของเสียลง DB)
 * ★ สิทธิ์: RLS `app_settings_w` + `app_setting_cap()` = admin (เจ้าของ) — ไม่ต้องเช็คซ้ำ
 */
export async function saveDateFormatsAction(input: { screen: string; doc: string }): Promise<SaveResult> {
  const known = DATE_FORMATS as readonly string[];
  if (!known.includes(input.screen) || !known.includes(input.doc)) return fail("รูปแบบวันที่ไม่ถูกต้อง — รีเฟรชหน้าแล้วลองใหม่");
  const supabase = await createClient();
  // 🪤 ลบ 2 kind ในคำสั่งเดียว แล้ว insert 2 แถวในคำสั่งเดียว (ไม่วนทีละ kind แบบ saveAppDisplayAction)
  //    เจอตอนเทสบนจอ: คำขอถูกตัดกลางทาง → ค่าหน้าจอเป็นของใหม่ แต่ค่าเอกสารยังเป็นของเก่า
  //    ทำแบบนี้ ถ้าขาดกลางทางจะได้ "ค่าเริ่มต้นทั้งคู่" ซึ่งการ์ดอ่านจาก DB แล้วโชว์ตามจริง
  //    (unique คือ (tenant, kind, value) — upsert แทนค่าเดิมของ kind ไม่ได้)
  const del = await supabase.from("app_settings").delete().in("kind", [DATE_FORMAT_KIND, DOC_DATE_FORMAT_KIND]);
  if (del.error) return fail(mapDbError(del.error));
  const { error } = await supabase.from("app_settings").insert([
    { kind: DATE_FORMAT_KIND, value: input.screen },
    { kind: DOC_DATE_FORMAT_KIND, value: input.doc },
  ]);
  if (error) return fail(mapDbError(error));
  revalidatePath("/", "layout"); // ทุกหน้าอ่านรูปแบบจาก layout
  return { ok: true };
}

/**
 * กิจการเริ่มต้นของแต่ละแอป (D240) · "" = ไม่กำหนด · แอปที่ไม่ได้ส่งมา = คงเดิม
 * ★ แตะเฉพาะแอปที่เปลี่ยน — ล้มกลางทางไม่พาค่าของแอปอื่นหาย
 * ★ สิทธิ์: RLS `app_settings_w` + `app_setting_cap()` = admin (เจ้าของ)
 */
export async function saveModuleEntitiesAction(input: Record<string, string>): Promise<SaveResult> {
  const supabase = await createClient();
  const [conf, ents] = await Promise.all([
    supabase.from("app_settings").select("kind, value").eq("kind", MODULE_ENTITY_KIND),
    supabase.from("entities").select("entity_id"),
  ]);
  const bad = conf.error ?? ents.error;
  if (bad) return fail(mapDbError(bad));
  const before = moduleDefaultsFromSettings(conf.data);
  const changed = MODULES.filter((m) => typeof input[m] === "string" && input[m] !== (before[m] ?? ""));
  for (const m of changed) {
    if (input[m] && !(ents.data ?? []).some((e) => e.entity_id === input[m])) return fail(`ไม่พบกิจการ ${input[m]} — รีเฟรชหน้าแล้วเลือกใหม่`);
  }
  const old = changed.filter((m) => before[m]).map((m) => moduleEntityValue(m, before[m]!));
  if (old.length) {
    const { error } = await supabase.from("app_settings").delete().eq("kind", MODULE_ENTITY_KIND).in("value", old);
    if (error) return fail(mapDbError(error));
  }
  const rows = changed.filter((m) => input[m]).map((m) => ({ kind: MODULE_ENTITY_KIND, value: moduleEntityValue(m, input[m]) }));
  if (rows.length) {
    const { error } = await supabase.from("app_settings").insert(rows);
    if (error) return fail(mapDbError(error));
  }
  revalidatePath("/", "layout"); // แถบบน + การ์ดหน้าแรกอ่านจาก layout
  return { ok: true };
}

/**
 * โลโก้ของกิจการ (D205) + ตำแหน่ง/ขนาดบนหัวเอกสารขาย (D208) — กิจการบนแถบบนเท่านั้น (ด่านเดียวกับ saveEntityInfoAction · D204)
 * ★ ตำแหน่ง/ขนาดผ่านชุดปิด (`toDocLogo*`) ก่อนเขียน · CHECK ใน 0128 กันอีกชั้น
 * ★ แยกจากฟอร์มข้อมูลกิจการ: บันทึกแล้วเก็บกวาดไฟล์เก่าใน bucket ทันที (ต้องรู้ว่าบันทึกสำเร็จก่อนลบ)
 * ★ ลิงก์ตรวจซ้ำกับ CHECK ของ entities.logo_url (ข้อความภาษาคนแทน error ของ DB)
 */
export async function saveEntityLogoAction(input: {
  entityId: string;
  logoUrl: string;
  position?: string;
  size?: string;
}): Promise<SaveResult> {
  const url = input.logoUrl.trim();
  const bad = logoUrlError(url);
  if (bad) return fail(bad);
  const supabase = await createClient();
  const g = await guardScreenEntity(supabase, input.entityId, "admin");
  if (g) return fail(g);
  const { error } = await supabase
    .from("entities")
    .update({
      logo_url: url || null,
      // ไม่ส่งมา = คงค่าเดิม (ผู้เรียกรุ่นเก่า/ลูกค้าที่ไม่มีโมดูลขายไม่มีช่องนี้บนจอ)
      ...(input.position !== undefined ? { doc_logo_position: toDocLogoPosition(input.position) } : {}),
      ...(input.size !== undefined ? { doc_logo_size: toDocLogoSize(input.size) } : {}),
    })
    .eq("entity_id", input.entityId);
  if (error) return fail(mapDbError(error));
  await cleanupLogoFiles(supabase, { entityId: input.entityId, purpose: "entity", keepUrl: url || null });
  revalidatePath("/", "layout"); // แถบเมนูอยู่ใน layout — ต้อง revalidate ทั้ง layout
  return { ok: true };
}

/**
 * พร้อมเพย์ของกิจการ — QR สแกนจ่ายบนใบเสนอราคา/ใบแจ้งหนี้ (D222 · 0130)
 * ★ กิจการบนแถบบนเท่านั้น (ด่านเดียวกับ saveEntityInfoAction · D204)
 * 🚨 เลขว่าง = เอา QR ออก (เขียน null ทั้งคู่) · เลขใช้ไม่ได้ = **ไม่บันทึก** (ตัวตรวจตัวเดียวกับบาร์/ตัวสร้าง QR)
 *    ชนิดนอกชุดปิด = ไม่บันทึก (ห้ามเดาเป็นเบอร์มือถือ — ชนิดผิด = แปลงเลขผิดรูป = เงินเข้าผิดคน)
 * ★ บันทึกแยกจากฟอร์มข้อมูลกิจการ — มีขั้นสแกนยืนยันชื่อบัญชีของตัวเอง
 */
export async function saveEntityPromptPayAction(input: {
  entityId: string;
  type: string;
  id: string;
}): Promise<SaveResult> {
  const entityId = input.entityId.trim();
  if (!entityId) return fail("ไม่รู้ว่าหน้านี้เป็นของกิจการไหน — รีเฟรชหน้านี้ก่อนบันทึก");
  const id = input.id.trim();
  const type = toPromptPayType(input.type);
  if (id) {
    if (!type) return fail("เลือกชนิดปลายทางพร้อมเพย์ก่อน");
    const bad = promptPayError({ type, id });
    if (bad) return fail(bad);
  }
  const supabase = await createClient();
  const g = await guardScreenEntity(supabase, entityId, "admin");
  if (g) return fail(g);
  const { error } = await supabase
    .from("entities")
    .update(id ? { promptpay_type: type, promptpay_id: id } : { promptpay_type: null, promptpay_id: null })
    .eq("entity_id", entityId);
  if (error) return fail(mapDbError(error));
  revalidatePath("/settings/company");
  revalidatePath("/sales");
  return { ok: true };
}

/**
 * ข้อมูลกิจการที่ขึ้นหัวเอกสาร (D44) + **เลขทะเบียนสรรพสามิต** (ใหม่)
 *
 * 🪤 แยกจาก `saveDocEntityAction` โดยตั้งใจ — ของเดิมใช้ dropdown ตัวเดียวเป็นทั้ง
 *    "กำลังแก้กิจการไหน" และ "กิจการไหนออกเอกสารการค้า" → พอมีเหตุให้เข้าไปแก้กิจการที่ 2
 *    (เช่นกรอกเลขสรรพสามิตของโรงที่สอง) การกดบันทึกจะย้ายกิจการที่ออกใบกำกับภาษีไปด้วย
 *    **เงียบ ๆ ไม่มีอะไรฟ้อง** = ออกใบกำกับในนามนิติบุคคลผิด
 *
 * ★ `exciseId` เก็บตามที่พิมพ์ ไม่ strip ขีด — เลขจริงมีรูปแบบ 0605567002178-1-001
 *   และ lib/pdf/excise ทำ replace(/\D/g,"") เองตอนวาดลงช่องอยู่แล้ว
 * ★ ไม่มี `is_vat` ที่นี่โดยตั้งใจ — การจด VAT เป็นข้อเท็จจริงทางกฎหมายที่ trigger ฝั่ง DB
 *   ใช้ตัดสินว่าออกใบกำกับภาษีได้ไหม (D55) ต้องให้เจ้าของระบบตั้งผ่านสคริปต์เท่านั้น
 */
export async function saveEntityInfoAction(input: {
  entityId: string;
  name: string;
  nameEng: string;
  taxId: string;
  branch: string;
  address: string;
  phone: string;
  bankLine: string;
  exciseId: string;
  ssoEmployerNo: string;
  /**
   * วิธียื่นแบบภาษีของกิจการนี้ (D95) — "" = ยังไม่ได้ตั้ง
   * ★ อยู่ในฟอร์มเดียวกับข้อมูลกิจการได้ เพราะเป็น **ข้อมูลของกิจการที่กำลังแก้** จริง ๆ
   *   (ต่างจาก `sales_doc_entity` ที่เป็นค่าระดับระบบ ซึ่ง D63 แยก action ออกไป)
   * 🚨 ห้ามเอา `is_vat` มาไว้ในนี้ — เจตนา D55/D93 คือให้ตั้งได้จากฝั่งแพลตฟอร์มเท่านั้น
   *   (มีเทสทิศตรงข้ามล็อกไว้ใน `tests/`)
   */
  filingMethod: string;
}): Promise<SaveResult> {
  const supabase = await createClient();
  const entityId = input.entityId.trim();
  if (!entityId) return fail("ไม่รู้ว่าหน้านี้เป็นของกิจการไหน — รีเฟรชหน้านี้ก่อนบันทึก");
  if (!input.name.trim()) return fail("กรอกชื่อกิจการ (ขึ้นหัวเอกสาร)");
  // D204 — แก้ได้เฉพาะกิจการบนแถบบน (หน้าจอไม่มีตัวเลือกเองแล้ว) · แท็บค้างกิจการเก่า = บล็อก ไม่เขียนทับข้อมูลอีกบริษัท
  //   (RLS entities_upd เปิดทุกกิจการให้ admin — ด่านนี้ทำให้ "กิจการที่เห็นบนจอ = กิจการที่ถูกแก้")
  const g = await guardScreenEntity(supabase, entityId, "admin");
  if (g) return fail(g);

  const { error } = await supabase
    .from("entities")
    .update({
      name: input.name.trim(),
      name_eng: input.nameEng.trim() || null,
      tax_id: input.taxId.trim() || null,
      branch: input.branch.trim() || null,
      address: input.address.trim() || null,
      phone: input.phone.trim() || null,
      bank_line: input.bankLine.trim() || null,
      excise_id: input.exciseId.trim() || null,
      sso_employer_no: input.ssoEmployerNo.trim() || null,
      filing_method: toFilingMethod(input.filingMethod),
    })
    .eq("entity_id", entityId);
  if (error) return fail(mapDbError(error));

  revalidatePath("/settings/company");
  revalidatePath("/accounting");
  revalidatePath("/sales");
  revalidatePath("/production");
  revalidatePath("/payroll");
  return { ok: true };
}

// 🔁 D190 (ทาง Y Q9) — `saveDocEntityAction` (sales_doc_entity) ถูกลบ: กิจการที่ออกเอกสารขาย = กิจการที่เลือกบนแถบบน
//    (kind เดิมคงไว้ใน CHECK · แถวเก่าไม่มีใครอ่าน แบบ tax_account D124)

/**
 * บัญชีเงินที่ **รับรายได้จากการขาย** ของกิจการหนึ่ง (D80 · D190 ต่อกิจการ)
 *
 * 🚨 ก่อนหน้านี้ค่าคู่นี้ (`sales_revenue_entity` / `sales_revenue_account`) **ไม่มีที่ไหนเขียนเลย
 *    สักจุดในทั้งระบบ** — ตั้งได้ทางเดียวคือยิง SQL เอง · ผลคือลูกค้าใหม่กด "รับมัดจำ & ส่งคลัง"
 *    แล้วตัน ปิดการขายใบแรกไม่ได้เลย และข้อความ error ยังชี้ให้ไปเปิดไฟล์เอกสารแทนหน้าตั้งค่า
 *    (ตระกูล D74/D77: ฟีเจอร์ที่ไม่มีทางเข้าถึง = บั๊กที่ยังไม่ถูกนับ)
 *
 * 🔁 D190 — เลิกเลือก "กิจการที่รับรายได้" (ยุบแล้ว) · บันทึกเป็นค่าของ `entityId` = กิจการที่เลือกบนแถบบน
 *    (ผ่าน guardScreenEntity — แท็บค้างกิจการเก่า = บล็อก ไม่ไปตั้งบัญชีให้ผิดบริษัท)
 *
 * ★ ชื่อบัญชีต้องตรงกับ `bank_accounts.account_name` เป๊ะ (ฝั่งขายเอาไปเขียนลง
 *   `transactions.account_name` ตรง ๆ) → หน้าจอให้เลือกจากดร็อปดาวน์ ไม่ให้พิมพ์เอง
 */
export async function saveSalesRevenueAction(input: {
  entityId: string;
  accountName: string;
  /** D142 — บัญชีเงินสด · ว่าง = ลบค่าตั้ง (เงินสดกลับไปลงบัญชีหลักเหมือนเดิม) */
  cashAccountName?: string;
}): Promise<SaveResult> {
  const supabase = await createClient();
  const entityId = input.entityId.trim();
  const accountName = input.accountName.trim();
  // เลือกบัญชีเดียวกับบัญชีหลัก = ไม่ได้แยก → เก็บเป็น "ไม่ตั้ง" (ความหมายเดียวกัน ไม่มีค่าค้างให้งง)
  const cashRaw = (input.cashAccountName ?? "").trim();
  const cashAccountName = cashRaw === input.accountName.trim() ? "" : cashRaw;
  if (!entityId) return fail("ไม่รู้ว่าหน้านี้เป็นของกิจการไหน — รีเฟรชหน้านี้ก่อนบันทึก");
  if (!accountName) return fail("เลือกบัญชีที่เงินเข้าก่อน");
  // RLS app_settings_w = cap ของ kind (admin) + กิจการที่เลือกอยู่ — ด่านก่อนเพื่อข้อความที่ตรงเรื่อง
  const g = await guardScreenEntity(supabase, entityId, "admin");
  if (g) return fail(g);

  for (const [kind, value] of [
    ["sales_revenue_account", accountName],
    ["sales_cash_account", cashAccountName], // ว่าง = ลบค่าตั้ง (เงินสดกลับไปลงบัญชีหลัก)
  ] as const) {
    const err = await saveEntitySetting(supabase, entityId, kind, value);
    if (err) return fail(err);
  }

  revalidatePath("/settings/company");
  revalidatePath("/sales");
  return { ok: true };
}

/**
 * แจ้งเตือน LINE (0033) — ของเดิมอ่านจาก env ของ Vercel
 * → ลูกค้าทุกเจ้าใน deployment เดียวกันยิงเข้ากลุ่มเดียวกันหมด (เห็นออเดอร์กัน)
 *
 * ★ D193 (ทาง Y เฟส 6 · Q10): 2 ระดับ — `entityId = null` = กลุ่มกลางของ tenant · มีค่า = กลุ่มแยกของกิจการนั้น
 *   (ไม่ตั้ง ⇒ ใช้กลุ่มกลาง · เลือกทีละค่า: ตั้งแค่ Group ID ก็ใช้โทเคนกลางต่อได้ — lib/shared/lineTarget)
 *   🚨 ทุกคำสั่งลบ/เขียนกรองระดับของตัวเองเสมอ — เดิมลบตาม kind อย่างเดียว ⇒ หลัง 0122 กดบันทึกกลุ่มกลาง
 *      จะลบกลุ่มของกิจการที่เลือกอยู่ทิ้งไปด้วยเงียบ ๆ (RLS เห็นทั้งค่ากลางและของกิจการที่เลือก)
 *   🚨 กิจการ: ด่าน guardScreenEntity ก่อน (RLS ปัดแถวของกิจการอื่นทิ้งเงียบ ๆ = ลบ 0 แถวแล้วขึ้น "บันทึกแล้ว")
 * ★ `token = null` แปลว่า "ไม่เปลี่ยนโทเคนเดิม" — หน้าจอไม่เคยได้ค่าเต็มกลับไป
 *   จึงส่งกลับมาไม่ได้ · ส่งสตริงว่างมาไม่ได้แปลว่าลบ (ใช้ปุ่มลบแยก)
 */
export async function saveLineAction(input: {
  entityId: string | null;
  token: string | null;
  groupId: string;
}): Promise<SaveResult> {
  const supabase = await createClient();
  const groupId = input.groupId.trim();
  const token = input.token?.trim() ?? null;
  const scope = await lineScope(supabase, input.entityId);
  if (typeof scope === "string") return fail(scope);

  const del = await scope.only(supabase.from("app_settings").delete().eq("kind", LINE_GROUP_KIND));
  if (del.error) return fail(mapDbError(del.error));
  if (groupId) {
    const { error } = await supabase.from("app_settings").insert({ kind: LINE_GROUP_KIND, value: groupId, entity_id: scope.entityId });
    if (error) return fail(mapDbError(error));
  }

  if (token !== null) {
    const delT = await scope.only(supabase.from("app_settings").delete().eq("kind", LINE_TOKEN_KIND));
    if (delT.error) return fail(mapDbError(delT.error));
    if (token) {
      const { error } = await supabase.from("app_settings").insert({ kind: LINE_TOKEN_KIND, value: token, entity_id: scope.entityId });
      if (error) return fail(mapDbError(error));
    }
  }

  revalidatePath("/settings/notify");
  return { ok: true };
}

/** ปิดแจ้งเตือน LINE ของระดับนั้น — ลบทั้งโทเคนและกลุ่ม (กิจการ: กลับไปใช้กลุ่มกลาง · กลาง: ไม่แตะกลุ่มแยกของกิจการ) */
export async function clearLineAction(entityId: string | null): Promise<SaveResult> {
  const supabase = await createClient();
  const scope = await lineScope(supabase, entityId);
  if (typeof scope === "string") return fail(scope);
  const { error } = await scope.only(supabase.from("app_settings").delete().in("kind", [...LINE_KINDS]));
  if (error) return fail(mapDbError(error));
  revalidatePath("/settings/notify");
  return { ok: true };
}

/** ระดับที่จะเขียน: กลาง (entity_id is null) หรือของกิจการ (ผ่านด่านกิจการของจอก่อน) */
async function lineScope(
  supabase: Awaited<ReturnType<typeof createClient>>,
  entityId: string | null,
): Promise<string | { entityId: string | null; only: <Q extends { is: (c: string, v: null) => Q; eq: (c: string, v: string) => Q }>(q: Q) => Q }> {
  const id = (entityId ?? "").trim();
  if (!id) return { entityId: null, only: (q) => q.is("entity_id", null) };
  const g = await guardScreenEntity(supabase, id, "admin");
  if (g) return g;
  return { entityId: id, only: (q) => q.eq("entity_id", id) };
}

// ── เลขเอกสาร (D100 · 0076) ──────────────────────────────────────────────────
// ★ ตรรกะทั้งหมดอยู่ใน RPC (ตรวจรูปแบบ · จัดรูปเลข · กันเลขซ้ำ · สิทธิ์ admin) — ที่นี่แค่ส่งต่อ
//   ไม่ตรวจซ้ำฝั่ง TS เพื่อไม่ให้มีกฎ 2 ชุดที่วันหนึ่งไม่ตรงกัน

/** ตัวอย่างเลขถัดไปของรูปแบบที่ยังไม่บันทึก — ไม่กินเลขจริง */
export async function previewDocNumberAction(input: {
  docType: DocType;
  entityId: string | null;
  cfg: DocNumberCfg;
  next: number | null;
}): Promise<DocNumberPreview> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("fn_doc_numbering_preview", {
    p_type: input.docType,
    p_entity: input.entityId,
    p_cfg: input.cfg,
    p_next: input.next,
  });
  if (error) return { ok: false, error: mapDbError(error) };
  return data as DocNumberPreview;
}

export async function saveDocNumberAction(input: {
  docType: DocType;
  entityId: string | null;
  cfg: DocNumberCfg;
  next: number | null;
}): Promise<SaveResult> {
  const supabase = await createClient();
  // D204 — หน้าเลขเอกสารเป็นของกิจการบนแถบบน · แท็บค้างกิจการเก่า = บล็อก (ไม่ไปตั้งรูปแบบเลขให้อีกบริษัท)
  const g = await guardNumberingEntity(supabase, input.entityId);
  if (g) return fail(g);
  const { data, error } = await supabase.rpc("fn_doc_numbering_save", {
    p_type: input.docType,
    p_entity: input.entityId,
    p_cfg: input.cfg,
    p_next: input.next,
  });
  if (error) return fail(mapDbError(error));
  revalidatePath("/settings/numbering");
  return { ok: true, data };
}

/**
 * D204 — ด่านกิจการของหน้าเลขเอกสาร: แถวที่มีกิจการต้องเป็นกิจการบนแถบบน (ฝั่ง SQL ยังตรวจสิทธิ์เอง)
 * แถวไม่มีกิจการ (ไม่มีกลุ่มแบบนี้แล้ว · เผื่อชนิดใช้ร่วมในอนาคต) = ไม่ตรวจ
 */
async function guardNumberingEntity(supabase: Awaited<ReturnType<typeof createClient>>, entityId: string | null): Promise<string | null> {
  if (!entityId) return null;
  return guardScreenEntity(supabase, entityId, "admin");
}

export async function resetDocNumberAction(input: { docType: DocType; entityId: string | null }): Promise<SaveResult> {
  const supabase = await createClient();
  const g = await guardNumberingEntity(supabase, input.entityId);
  if (g) return fail(g);
  const { error } = await supabase.rpc("fn_doc_numbering_reset", {
    p_type: input.docType,
    p_entity: input.entityId,
  });
  if (error) return fail(mapDbError(error));
  revalidatePath("/settings/numbering");
  return { ok: true };
}

// ── นำเข้าจากอีกกิจการ (ทาง Y เฟส 7 · D194 · migration 0123) ─────────────────────
/**
 * พรีวิว (`apply = false`) หรือนำเข้าจริง 1 หมวด จากกิจการ `from` เข้า **กิจการของจอ** (`entityId`)
 *
 * ★ ตรรกะทั้งหมดอยู่ใน `fn_import_from_entity` (definer · ทรานแซกชันเดียว): main เท่านั้น ·
 *   ปลายทางต้องเป็นกิจการที่เลือกอยู่ (แท็บค้าง = บล็อก "รีเฟรช") · ต้นทางในสิทธิ์ · ชื่อซ้ำ = ข้าม ·
 *   พรีวิวรันโค้ดเดียวกับของจริงแล้วถอย ⇒ ที่เห็นในพรีวิว = ที่จะเกิดจริง (ถ้าไม่มีใครแก้ข้อมูลระหว่างนั้น)
 * ★ ไม่ตรวจซ้ำฝั่ง TS — กฎ 2 ชุดวันหนึ่งไม่ตรงกัน (แพตเทิร์นเดียวกับเลขเอกสาร D100)
 */
export async function importFromEntityAction(input: {
  entityId: string;
  kind: ImportKind;
  from: string;
  apply: boolean;
}): Promise<SaveResult> {
  if (!(input.kind in IMPORT_KINDS)) return fail(`ไม่รู้จักหมวดนำเข้า ${input.kind}`);
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("fn_import_from_entity", {
    p_to: input.entityId,
    p_kind: input.kind,
    p_from: input.from,
    p_apply: input.apply,
  });
  if (error) return fail(mapDbError(error));
  if (input.apply) {
    revalidatePath("/bar");
    revalidatePath("/payroll");
    revalidatePath("/settings/import");
  }
  return { ok: true, data: data as ImportResult };
}
