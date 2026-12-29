/**
 * ตรรกะ "รับลูกค้าใหม่ / เพิ่มกิจการ / รีเซ็ตรหัส" — **แหล่งความจริงเดียว**
 *
 * ใช้ร่วมกัน 2 ทาง:
 *   1. server action ของแอปจัดการหลังบ้าน (app/(platform)/platform/actions.ts)
 *   2. สคริปต์ terminal เดิม (scripts/provision-tenant.ts · scripts/add-entity.ts)
 *
 * ★ ทำไมต้องอยู่ที่เดียว: ถ้าปล่อยให้ UI กับสคริปต์มีตรรกะคนละชุด วันหนึ่งจะสร้างลูกค้า
 *   ได้คนละแบบ (เช่น UI ลืมสร้าง app_settings แบรนด์) แล้วหาสาเหตุไม่เจอเพราะ "สคริปต์ทำถูก"
 *
 * 🚨 ไฟล์นี้ **ห้าม import "server-only"** — สคริปต์รันด้วย tsx บน node ธรรมดา
 *    ซึ่งแพ็กเกจนั้นจะ throw ทันที · ความปลอดภัยมาจากการที่ทุกฟังก์ชัน "รับ client เข้ามา"
 *    ไม่ได้อ่าน service role key เอง → ไฟล์นี้เข้า client bundle ก็ไม่มีกุญแจติดไป
 *
 * 🚨 ทุกฟังก์ชันที่แตะ DB ใช้ **service role (ข้าม RLS)** → ต้องระบุ tenant เองทุก query เสมอ
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { isValidTenantSlug, isReservedSlug } from "../shared/tenant";
import { usernameToEmail } from "../shared/auth-domain";
import { generateInitialPassword } from "../shared/password";
import { MODULES } from "../shared/workspaces";
import { BRAND_COLORS } from "../shared/branding";
import { defaultWorkDayRows } from "../payroll/workDays";

// ── รูปแบบข้อมูล ─────────────────────────────────────────────────────────────

export type NewTenantInput = {
  slug: string;
  name: string;
  color: string;
  entityId: string;
  maxEntities: number;
  modules: string[];
  /**
   * กิจการแรกจด VAT ไหม
   *
   * 🚨 เดิมฮาร์ดโค้ด `true` แล้ว **ไม่มีทางแก้ทีหลังได้เลยทั้งระบบ** (เจอ 2026-09-05)
   *    → ลูกค้าที่ไม่จด VAT ทุกรายถูกตรึงเป็น "จด VAT" ⇒ trigger ม.86/13 ของ D55
   *    ไม่มีวันทำงาน และลูกค้าถูกเตือนให้ยื่น ภพ.30 ที่ตัวเองไม่มีหน้าที่ยื่น
   */
  isVat: boolean;
};

export type NewTenantResult = {
  tenantId: string;
  username: string;
  /** ⚠️ แสดงบนจอครั้งเดียว — ห้ามเก็บลง DB / log ทุกกรณี */
  password: string;
};

export type NewEntityInput = {
  entityId: string;
  name: string;
  isVat: boolean;
};

export type TenantUserRow = {
  id: string;
  username: string | null;
  displayName: string | null;
  role: string;
  mustChangePassword: boolean;
};

export type TenantEntityRow = {
  entityId: string;
  name: string;
  isVat: boolean;
  isDefault: boolean;
};

export type TenantRow = {
  id: string;
  slug: string;
  name: string;
  color: string;
  modules: string[];
  maxEntities: number;
  isActive: boolean;
  createdAt: string;
  entities: TenantEntityRow[];
  users: TenantUserRow[];
};

/** รหัสกิจการ — ตัวพิมพ์ใหญ่/ตัวเลข/ขีด เช่น EID01 (DB ไม่ได้บังคับรูปแบบ จึงบังคับที่นี่) */
export const ENTITY_ID_RE = /^[A-Z0-9-]{2,12}$/;

// ── ตรวจ input (ล้วน — เทสออฟไลน์ได้) ────────────────────────────────────────

/**
 * ชื่อย่อ + ชื่อลูกค้า — กติกาเดียวทั้งตอนรับลูกค้าใหม่และตอนแก้ชื่อ (ห้ามเขียนซ้ำสองชุด)
 */
export function validateTenantIdentity(rawSlug: string, rawName: string): string | null {
  const slug = rawSlug.trim().toLowerCase();
  if (!slug || !isValidTenantSlug(slug)) {
    return "ชื่อย่อลูกค้า (slug) ต้องเป็น a-z 0-9 และ - เท่านั้น ห้ามภาษาไทย เช่น rongsomchai";
  }
  if (isReservedSlug(slug)) {
    return `ชื่อย่อ "${slug}" เป็นชื่อสงวนของระบบ — ใช้ชื่ออื่น`;
  }
  if (!rawName.trim()) {
    return "ต้องใส่ชื่อกิจการที่จะแสดงในแอป";
  }
  return null;
}

/**
 * ตรวจให้ครบก่อนแตะ DB — สร้างครึ่งทางแล้วค้างคือสิ่งที่แก้ยากที่สุดในงานนี้
 * คืนข้อความภาษาไทยบอกสาเหตุ หรือ null ถ้าผ่าน
 */
export function validateNewTenant(input: NewTenantInput): string | null {
  const idBad = validateTenantIdentity(input.slug, input.name);
  if (idBad) return idBad;
  if (!BRAND_COLORS.some((c) => c.key === input.color)) {
    return "ชุดสีไม่ถูกต้อง";
  }
  // ★ ห้ามยอมให้ modules ว่าง: hasModule() ตั้งใจ fail-open (ว่าง = เปิดหมด — D53)
  //   ถ้าปล่อยผ่าน ลูกค้าที่ "ไม่ติ๊กอะไรเลย" จะได้ทุกโมดูลฟรี ซึ่งตรงข้ามกับที่คนกดตั้งใจ
  if (!input.modules.length) {
    return "ต้องเลือกอย่างน้อย 1 โมดูล (ไม่เลือกเลย = ระบบถือว่าเปิดทุกโมดูล ซึ่งไม่ใช่สิ่งที่ตั้งใจ)";
  }
  const bad = input.modules.find((m) => !MODULES.includes(m as (typeof MODULES)[number]));
  if (bad) return `โมดูล "${bad}" ไม่รู้จัก — ใช้ได้: ${MODULES.join(", ")}`;

  if (!Number.isInteger(input.maxEntities) || input.maxEntities < 1) {
    return "โควตากิจการต้องเป็นจำนวนเต็มตั้งแต่ 1 ขึ้นไป";
  }
  if (!ENTITY_ID_RE.test(input.entityId)) {
    return "รหัสกิจการต้องเป็นตัวพิมพ์ใหญ่/ตัวเลข 2-12 ตัว เช่น EID01";
  }
  return null;
}

export function validateNewEntity(input: NewEntityInput): string | null {
  if (!ENTITY_ID_RE.test(input.entityId)) {
    return "รหัสกิจการต้องเป็นตัวพิมพ์ใหญ่/ตัวเลข 2-12 ตัว เช่น EID02";
  }
  if (!input.name.trim()) return "ต้องใส่ชื่อกิจการใหม่";
  return null;
}

export function validateQuota(maxEntities: number, currentEntities: number): string | null {
  if (!Number.isInteger(maxEntities) || maxEntities < 1) {
    return "โควตากิจการต้องเป็นจำนวนเต็มตั้งแต่ 1 ขึ้นไป";
  }
  // 🚨 ลดโควตาต่ำกว่าจำนวนกิจการที่ลูกค้ามีอยู่จริงไม่ได้ — เหตุผลเดียวกับ D53:
  //    ข้อมูลที่ขัดกับความจริงเป็นต้นทางของบั๊ก "ลูกค้าเข้าถึงข้อมูลตัวเองไม่ได้"
  if (maxEntities < currentEntities) {
    return `ลดโควตาต่ำกว่าจำนวนกิจการที่มีอยู่จริงไม่ได้ (ตอนนี้มี ${currentEntities} กิจการ)`;
  }
  return null;
}

export function validateModules(modules: string[]): string | null {
  if (!modules.length) {
    return "ต้องเปิดอย่างน้อย 1 โมดูล (ไม่เลือกเลย = ระบบถือว่าเปิดทุกโมดูล — D53)";
  }
  const bad = modules.find((m) => !MODULES.includes(m as (typeof MODULES)[number]));
  return bad ? `โมดูล "${bad}" ไม่รู้จัก` : null;
}

// ── งานที่แตะ DB ─────────────────────────────────────────────────────────────

const fail = (msg: string): never => {
  throw new Error(msg);
};

/** normalize ค่าที่คนพิมพ์มา (จากฟอร์มหรือ CLI) ให้อยู่ในรูปที่ DB คาดหวัง */
export function normalizeNewTenant(raw: NewTenantInput): NewTenantInput {
  return {
    slug: raw.slug.trim().toLowerCase(),
    name: raw.name.trim(),
    color: raw.color.trim(),
    entityId: raw.entityId.trim().toUpperCase(),
    maxEntities: raw.maxEntities,
    modules: raw.modules.map((m) => m.trim()).filter(Boolean),
    isVat: raw.isVat,
  };
}

/**
 * รับลูกค้าใหม่ 1 ราย — tenant + กิจการแรก + แบรนด์ + ผู้ใช้ role main
 *
 * ★ ได้ระบบเปล่า **ไม่มีข้อมูลตัวอย่างใด ๆ** (D53) — ห้าม import อะไรจาก tests/ เข้ามาที่นี่
 *   ตัวนั้นยัด "สุราทดสอบ"/ออเดอร์/บิลเข้าไปด้วย ซึ่งลูกค้าที่จ่ายเงินต้องไม่ได้รับ
 */
export async function createTenant(
  db: SupabaseClient,
  raw: NewTenantInput,
): Promise<NewTenantResult> {
  const input = normalizeNewTenant(raw);
  const bad = validateNewTenant(input);
  if (bad) fail(bad);

  const { data: dup } = await db.from("tenants").select("id").eq("slug", input.slug).maybeSingle();
  if (dup) fail(`มีลูกค้าชื่อย่อ "${input.slug}" อยู่แล้ว — ใช้ชื่ออื่น`);

  // ── 1. tenants ──
  const { data: t, error: tErr } = await db
    .from("tenants")
    .insert({
      slug: input.slug,
      name: input.name,
      modules_enabled: input.modules,
      max_entities: input.maxEntities,
    })
    .select("id")
    .single();
  if (tErr) fail(`สร้างลูกค้า: ${tErr.message}`);
  const tenantId = t!.id as string;

  // ── 2. กิจการแรก (is_default → my_default_entity() ใช้ตัวนี้) ──
  // 🚨 `is_vat` ต้องมาจาก input — ฮาร์ดโค้ดเมื่อไหร่ ลูกค้าไม่จด VAT จะตั้งค่าไม่ได้อีกเลย
  const { error: eErr } = await db.from("entities").insert({
    tenant_id: tenantId,
    entity_id: input.entityId,
    name: input.name,
    is_vat: input.isVat,
    is_default: true,
  });
  if (eErr) fail(`สร้างกิจการแรก: ${eErr.message}`);

  // ── 3. แบรนด์ (อยู่ที่ app_settings ที่เดียว — D47) ──
  const { error: sErr } = await db.from("app_settings").insert([
    { tenant_id: tenantId, kind: "brand_name", value: input.name },
    { tenant_id: tenantId, kind: "brand_color", value: input.color },
    { tenant_id: tenantId, kind: "default_mode", value: "light" },
  ]);
  if (sErr) fail(`ตั้งแบรนด์: ${sErr.message}`);

  // ★ สูตรวันทำงานเริ่มต้นเป็นแถวจริง ลูกค้าเห็นในหน้าตั้งค่าว่าระบบคิดจากอะไร (D152)
  const { error: wErr } = await db.from("pay_variables").insert(defaultWorkDayRows(tenantId, input.entityId));
  if (wErr) fail(`ตั้งสูตรวันทำงานเริ่มต้น: ${wErr.message}`);

  // ── 4. ผู้ใช้ role main ──
  //    ชื่อผู้ใช้ห้ามซ้ำ "ทั้งระบบ" (0032) → owner-<slug> ให้ชนยาก
  //    must_change_password ปล่อยให้ trigger handle_new_user (0031) ตั้งเอง — ห้ามส่ง skip
  const username = `owner-${input.slug}`;
  const password = generateInitialPassword();
  const { data: u, error: uErr } = await db.auth.admin.createUser({
    email: usernameToEmail(username),
    password,
    email_confirm: true,
    user_metadata: { username, display_name: `เจ้าของ${input.name}`, tenant_id: tenantId },
  });
  if (uErr) {
    fail(
      /already been registered|already exists/i.test(uErr.message)
        ? `ชื่อผู้ใช้ "${username}" ถูกใช้แล้ว (ชื่อผู้ใช้ห้ามซ้ำทั้งระบบ) — เปลี่ยนชื่อย่อลูกค้า`
        : `สร้างผู้ใช้: ${uErr.message}`,
    );
  }
  const { error: rErr } = await db.from("profiles").update({ role: "main" }).eq("id", u!.user!.id);
  if (rErr) fail(`ตั้งสิทธิ์เจ้าของกิจการ: ${rErr.message}`);

  return { tenantId, username, password };
}

export async function findTenantBySlug(
  db: SupabaseClient,
  slug: string,
): Promise<{ id: string; name: string; maxEntities: number } | null> {
  const { data } = await db
    .from("tenants")
    .select("id, name, max_entities")
    .eq("slug", slug.trim().toLowerCase())
    .maybeSingle();
  return data
    ? { id: data.id as string, name: data.name as string, maxEntities: Number(data.max_entities) || 1 }
    : null;
}

/**
 * เพิ่มกิจการให้ลูกค้า — ★ **จุดบังคับโควตาจริง**
 *
 * RLS (0028) ห้ามลูกค้า insert `entities` เองอยู่แล้ว → สร้างได้เฉพาะ service role
 * = ผ่านทางนี้เท่านั้น → โควตาเลี่ยงผ่าน API ไม่ได้
 *
 * 🚨 จงใจ **ไม่ขยายโควตาให้อัตโนมัติ** — การเพิ่มกิจการกับการอนุมัติว่าลูกค้าจ่ายค่า add-on แล้ว
 *    ต้องเป็นคนละการตัดสินใจ (D53) · ฝั่ง UI จึงแยกเป็นคนละปุ่ม
 */
export async function addEntityToTenant(
  db: SupabaseClient,
  tenantId: string,
  raw: NewEntityInput,
): Promise<void> {
  const input = { ...raw, entityId: raw.entityId.trim().toUpperCase(), name: raw.name.trim() };
  const bad = validateNewEntity(input);
  if (bad) fail(bad);

  const { data: t } = await db
    .from("tenants")
    .select("max_entities")
    .eq("id", tenantId)
    .maybeSingle();
  if (!t) fail("ไม่พบลูกค้ารายนี้");
  const quota = Number(t!.max_entities) || 1;

  const { data: existing, error: exErr } = await db
    .from("entities")
    .select("entity_id")
    .eq("tenant_id", tenantId);
  if (exErr) fail(`อ่านรายการกิจการ: ${exErr.message}`);

  if (existing!.some((e) => e.entity_id === input.entityId)) {
    fail(`กิจการรหัส "${input.entityId}" มีอยู่แล้วในลูกค้ารายนี้`);
  }
  if (existing!.length >= quota) {
    fail(
      `ลูกค้ารายนี้ใช้โควตาครบแล้ว (${existing!.length}/${quota}) — ` +
        "ถ้าลูกค้าจ่ายค่า add-on แล้ว ให้ขยายโควตาก่อน " +
        "(ปุ่ม “บันทึกโควตา” ในแอปจัดการหลังบ้าน)",
    );
  }

  const { error } = await db.from("entities").insert({
    tenant_id: tenantId,
    entity_id: input.entityId,
    name: input.name,
    is_vat: input.isVat,
    is_default: false,
  });
  if (error) fail(`สร้างกิจการ: ${error.message}`);
}

/**
 * รีเซ็ตรหัสผ่านของผู้ใช้ในระบบลูกค้า → คืน "รหัสชั่วคราว" ที่ต้องแสดงบนจอครั้งเดียว
 *
 * ⚠️ ปุ่มส่งอีเมลรีเซ็ตของ Supabase ใช้ไม่ได้กับระบบนี้ — อีเมลเป็นของปลอม `@insep.local`
 *    (requirement ข้อ 1) → ต้องตั้งรหัสใหม่ให้แล้วบอกลูกค้าทางช่องทางอื่น
 * 🚨 ห้ามเก็บค่าที่คืนจากฟังก์ชันนี้ลง DB หรือ log
 */
export async function resetUserPassword(db: SupabaseClient, userId: string): Promise<string> {
  const password = generateInitialPassword();
  const { error } = await db.auth.admin.updateUserById(userId, { password });
  if (error) fail(`ตั้งรหัสใหม่: ${error.message}`);

  // รหัสที่คนอื่นตั้งให้ = รหัสชั่วคราว → เจ้าตัวต้องเปลี่ยนเองตอนล็อกอินครั้งถัดไป (0031)
  const { error: flagErr } = await db
    .from("profiles")
    .update({ must_change_password: true })
    .eq("id", userId);
  if (flagErr) fail(`ตั้งธงบังคับเปลี่ยนรหัส: ${flagErr.message}`);

  return password;
}

/**
 * รายชื่อลูกค้าทั้งหมด + กิจการ + ผู้ใช้ (สำหรับหน้าจอแอดมิน)
 *
 * ★ ยิง 3 query แล้วประกอบใน JS แทน join — ตั้งใจ: ลูกค้าหลักสิบราย ข้อมูลไม่กี่ร้อยแถว
 *   และ PostgREST embed ข้ามตารางที่ RLS คุมคนละแบบเป็นแหล่งของความประหลาดใจ
 * ★ กรอง `is_platform` ออก — แถวนั้นมีไว้ผูกบัญชีแอดมินเอง ไม่ใช่ลูกค้า
 */
export async function listTenants(db: SupabaseClient): Promise<TenantRow[]> {
  const [{ data: tenants, error: tErr }, { data: entities, error: eErr }, { data: profiles, error: pErr }, { data: settings, error: sErr }] =
    await Promise.all([
      db
        .from("tenants")
        .select("id, slug, name, modules_enabled, max_entities, is_active, created_at")
        .eq("is_platform", false)
        .order("created_at", { ascending: true }),
      db.from("entities").select("tenant_id, entity_id, name, is_vat, is_default"),
      db.from("profiles").select("id, tenant_id, username, display_name, role, must_change_password"),
      db.from("app_settings").select("tenant_id, value").eq("kind", "brand_color"),
    ]);
  if (tErr) fail(`อ่านรายชื่อลูกค้า: ${tErr.message}`);
  // D245 — อ่านไม่ได้ ≠ ลูกค้ารายนี้ไม่มีกิจการ/ไม่มีผู้ใช้
  const partErr = eErr ?? pErr ?? sErr;
  if (partErr) fail(`อ่านกิจการ/ผู้ใช้ของลูกค้า: ${partErr.message}`);

  const byTenant = <T extends { tenant_id: string }>(rows: T[] | null, id: string) =>
    (rows ?? []).filter((r) => r.tenant_id === id);

  return (tenants ?? []).map((t) => ({
    id: t.id as string,
    slug: t.slug as string,
    name: t.name as string,
    color: (byTenant(settings, t.id as string)[0]?.value as string) ?? "steel",
    modules: (t.modules_enabled as string[] | null) ?? [],
    maxEntities: Number(t.max_entities) || 1,
    isActive: t.is_active as boolean,
    createdAt: t.created_at as string,
    entities: byTenant(entities, t.id as string)
      .map((e) => ({
        entityId: e.entity_id as string,
        name: e.name as string,
        isVat: e.is_vat as boolean,
        isDefault: e.is_default as boolean,
      }))
      .sort((a, b) => a.entityId.localeCompare(b.entityId)),
    users: byTenant(profiles, t.id as string)
      .map((p) => ({
        id: p.id as string,
        username: p.username as string | null,
        displayName: p.display_name as string | null,
        role: p.role as string,
        mustChangePassword: Boolean(p.must_change_password),
      }))
      .sort((a, b) => (a.role === "main" ? -1 : b.role === "main" ? 1 : 0)),
  }));
}

/**
 * บันทึกว่าแอดมินทำอะไรไป — silent fail โดยตั้งใจ
 * (log ล้มต้องไม่ทำให้งานที่ทำสำเร็จไปแล้วดูเหมือนล้มเหลว)
 * 🚨 ห้ามใส่รหัสผ่านลง detail เด็ดขาด
 */
export async function logPlatformAction(
  db: SupabaseClient,
  entry: { actor: string; action: string; tenantSlug?: string | null; detail?: unknown },
): Promise<void> {
  await db
    .from("platform_admin_log")
    .insert({
      actor: entry.actor,
      action: entry.action,
      tenant_slug: entry.tenantSlug ?? null,
      detail: entry.detail ?? null,
    })
    .then(undefined, () => undefined);
}

/**
 * เปลี่ยนสถานะจด VAT ของกิจการที่มีอยู่แล้ว
 *
 * ★ **จุดเดียวในทั้งระบบที่ `entities.is_vat` ถูกแก้ได้** — `saveEntityInfoAction`
 *   ฝั่งลูกค้าจงใจไม่มีคอลัมน์นี้ (D55: การจด VAT เป็นข้อเท็จจริงทางกฎหมาย
 *   ไม่ใช่ค่าที่ผู้ใช้ติ๊กเล่นได้ เพราะติ๊กผิด = ออกใบกำกับภาษีได้ทั้งที่ไม่ควร)
 *
 * 🚨 ก่อนหน้านี้ไม่มีฟังก์ชันนี้เลย และคอมเมนต์ในโค้ดชี้ให้ไปใช้สคริปต์
 *   `provision:add-entity --no-vat` ซึ่ง **เพิ่มกิจการใหม่อย่างเดียว แก้ของเดิมไม่ได้**
 *   ⇒ ทางออกที่เอกสารบอกไว้ไม่มีอยู่จริง (เจอตอนเทสลูกค้าใหม่จากศูนย์ 2026-09-05)
 *
 * 🪤 **ไม่บล็อกเมื่อกิจการเคยออกใบกำกับภาษีไปแล้ว** — คนที่กดคือเจ้าของระบบที่กำลัง
 *   *แก้ข้อมูลให้ตรงความจริง* การบล็อกจะทำให้ลูกค้าที่ตั้งผิดตั้งแต่วันแรกติดกับถาวร
 *   (กติกาเดียวกับทั้งแอป: เตือนแล้วให้คนตัดสิน) → ฝั่ง UI เป็นคนเตือน
 */
export async function setEntityVat(
  db: SupabaseClient,
  tenantId: string,
  entityId: string,
  isVat: boolean,
): Promise<void> {
  const id = entityId.trim().toUpperCase();
  if (!id) fail("ไม่ได้ระบุกิจการ");

  const { data: e, error: readErr } = await db
    .from("entities")
    .select("entity_id, is_vat")
    .eq("tenant_id", tenantId)
    .eq("entity_id", id)
    .maybeSingle();
  // 🚨 อ่านไม่สำเร็จ ≠ ไม่มีกิจการ (D89) — เงียบแล้วเขียนต่อ = แก้ผิดลูกค้าได้
  if (readErr) fail(`อ่านข้อมูลกิจการ: ${readErr.message}`);
  if (!e) fail(`ไม่พบกิจการ "${id}" ของลูกค้ารายนี้`);
  if (e!.is_vat === isVat) return; // ไม่มีอะไรเปลี่ยน — ไม่ต้องเขียนและไม่ต้อง error

  const { error } = await db
    .from("entities")
    .update({ is_vat: isVat })
    .eq("tenant_id", tenantId)
    .eq("entity_id", id);
  if (error) fail(`เปลี่ยนสถานะ VAT: ${error.message}`);
}

/**
 * แก้ชื่อย่อ (slug) / ชื่อลูกค้า — **เปลี่ยนแค่แถว `tenants` แถวเดียว**
 *
 * ★ ปลอดภัยเพราะทุกตารางผูกลูกค้าด้วย `tenants.id` (uuid) ไม่มีตารางไหนเก็บ slug
 *   ข้อมูลกิจการ · การตั้งค่า · แบรนด์ (`app_settings.brand_name` — D47) · ผู้ใช้ จึงไม่ขยับ
 * ★ ชื่อผู้ใช้ไม่ผูกกับ slug (ชื่อไม่ซ้ำทั้งระบบ — D48) ⇒ `owner-<slug เดิม>` ยังล็อกอินได้เหมือนเดิม
 * 🪤 slug ยังใช้กับ: หน้าล็อกอินแบบ subdomain (แต่งหน้า co-brand) · ชื่อไฟล์ดาวน์โหลดข้อมูล
 *   · `restore:tenant` เทียบ slug ในไฟล์สำรอง (ไฟล์เก่าต้องระบุ --tenant เอง) → หน้าจอต้องบอก
 * 🚨 ห้ามแก้ tenant แพลตฟอร์ม (`is_platform`) — ชื่อ `platform` ถูกอ้างตายตัวใน migration 0035
 */
export async function renameTenant(
  db: SupabaseClient,
  tenantId: string,
  raw: { slug: string; name: string },
): Promise<{ from: { slug: string; name: string }; to: { slug: string; name: string }; changed: boolean }> {
  const to = { slug: raw.slug.trim().toLowerCase(), name: raw.name.trim() };
  const bad = validateTenantIdentity(to.slug, to.name);
  if (bad) fail(bad);

  const { data: t, error: readErr } = await db
    .from("tenants")
    .select("id, slug, name, is_platform")
    .eq("id", tenantId)
    .maybeSingle();
  // 🚨 อ่านไม่สำเร็จ ≠ ไม่มีลูกค้า (D89)
  if (readErr) fail(`อ่านข้อมูลลูกค้า: ${readErr.message}`);
  if (!t) fail("ไม่พบลูกค้ารายนี้");
  if (t!.is_platform) fail("แก้ชื่อ tenant ของแพลตฟอร์มไม่ได้");
  const from = { slug: t!.slug as string, name: t!.name as string };
  if (from.slug === to.slug && from.name === to.name) return { from, to, changed: false };

  if (from.slug !== to.slug) {
    const { data: dup, error: dupErr } = await db
      .from("tenants")
      .select("id")
      .eq("slug", to.slug)
      .neq("id", tenantId)
      .maybeSingle();
    if (dupErr) fail(`ตรวจชื่อย่อซ้ำ: ${dupErr.message}`);
    if (dup) fail(`มีลูกค้าชื่อย่อ "${to.slug}" อยู่แล้ว — ใช้ชื่ออื่น`);
  }

  const { error } = await db.from("tenants").update(to).eq("id", tenantId);
  // unique index ของ slug จับกรณีชนกันพร้อมกันอีกชั้น
  if (error) fail(/duplicate|unique/i.test(error.message) ? `มีลูกค้าชื่อย่อ "${to.slug}" อยู่แล้ว — ใช้ชื่ออื่น` : `แก้ชื่อลูกค้า: ${error.message}`);
  return { from, to, changed: true };
}
