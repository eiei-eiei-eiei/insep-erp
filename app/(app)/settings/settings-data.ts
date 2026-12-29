import "server-only";
import { createClient } from "@/lib/supabase/server";
import { brandingFromSettings, type Branding } from "@/lib/shared/branding";
import { EDIT_HISTORY_STEP, type EditLogRow } from "@/lib/shared/editLog";
import { mapDbError, mustRead } from "@/lib/shared/dbError";
import { fetchUpTo } from "@/lib/shared/paginate";
import { getTenantPlan } from "@/lib/shared/tenant-plan";
import { accountsFor } from "@/lib/accounting/bankAccounts";
import { readSettings, settingValue } from "@/lib/shared/entitySettings";
import { readScreenEntity, type ScreenEntity } from "@/lib/shared/screenEntity";
import type { DocNumberingRow } from "@/lib/shared/docNumbering";
import { DATE_FORMAT_KIND, DOC_DATE_FORMAT_KIND, dateFormatsFromSettings, type DateFormats } from "@/lib/shared/dateFormat";
import { LINE_GROUP_KIND, LINE_KINDS, LINE_TOKEN_KIND, lineStatusText, type LineRow } from "@/lib/shared/lineTarget";
import { MODULE_ENTITY_KIND, moduleDefaultsFromSettings, type ModuleEntities } from "@/lib/shared/moduleEntity";
import { WORKSPACES, hasModule, type ModuleKey } from "@/lib/shared/workspaces";
import type { EntityOption } from "@/lib/shared/entityWorkspace";

/**
 * ตั้งค่า → เลขเอกสาร (D100)
 *
 * 🔁 D204 — ทุกกลุ่ม (ขาย · บาร์ · 50ทวิ · ผลิต) แสดง/ตั้งของ **กิจการบนแถบบน** ที่เดียว
 *    (เดิมแต่ละการ์ดมีตัวเลือกกิจการของตัวเอง จำใน URL `?bar=&wht=&prod=&sales=` และ 50ทวิ/ผลิต ปริยาย = กิจการหลัก
 *    ไม่ใช่แถบบน — ขัดหลัก D203 เลือกกิจการที่เดียว) · ทุกกลุ่มนับเลขแยกต่อกิจการอยู่แล้ว ⇒ อ่าน RPC ครั้งเดียว
 * · เอกสารขาย: ตัวนำหน้าห้ามซ้ำกิจการอื่น (DB ตรวจ · D190)
 * 🚨 อ่านไม่ได้ = throw (D89) — หน้าที่ว่างเปล่าแล้วดูเหมือน "ยังไม่มีอะไรให้ตั้ง" คือคำโกหก
 */
export async function getDocNumberingSettings(): Promise<{
  rows: DocNumberingRow[];
  entities: { entity_id: string; name: string }[];
  /** กิจการบนแถบบน — null = ผู้ใช้ไม่มีสิทธิ์กิจการใดเลย */
  current: ScreenEntity | null;
  modules: string[];
}> {
  const supabase = await createClient();
  const [ents, plan, current] = await Promise.all([
    supabase.from("entities").select("entity_id, name").order("entity_id"),
    getTenantPlan(),
    readScreenEntity(supabase),
  ]);
  const entities = mustRead(ents, "รายชื่อกิจการ") as { entity_id: string; name: string }[];
  if (!current) return { rows: [], entities, current, modules: plan.modules };
  const list = await supabase.rpc("fn_doc_numbering_list", { p_entity: current.entityId });
  const rows = (mustRead(list, "รูปแบบเลขเอกสาร") ?? []) as DocNumberingRow[];
  return { rows, entities, current, modules: plan.modules };
}

/**
 * ข้อมูลของหน้าตั้งค่ากลาง (/settings)
 *
 * ★ ทำไมไม่ดึงจาก accounting/data.ts `getBootstrap()` เหมือนเดิม:
 *   การ์ดพวกนี้เคยอยู่ในแท็บตั้งค่าของ **แอปบัญชี** ซึ่งถูก `requireModule("accounting")` กั้น
 *   → ลูกค้าที่ซื้อแค่โมดูลผลิต ตั้งชื่อ/สีแบรนด์ หรือเลขสรรพสามิตของตัวเองไม่ได้เลย
 *   ทั้งที่แบรนด์ใช้ทั้งแอปและ LINE ใช้ฝั่งขาย → ย้ายมาเป็นหน้ากลางที่ไม่ผูกกับโมดูลใด (D63)
 */

export type SettingsEntity = {
  entity_id: string;
  name: string;
  excise_id: string | null;
  sso_employer_no: string | null;
  is_vat: boolean;
  name_eng: string | null;
  tax_id: string | null;
  branch: string | null;
  address: string | null;
  phone: string | null;
  bank_line: string | null;
  /** วิธียื่นแบบภาษี (D95) — 'paper' | 'efiling' · null = ยังไม่ได้ตั้ง (ระบบใช้กำหนดกระดาษ) */
  filing_method: string | null;
  /** D205 — โลโก้ของกิจการ (null = ตัวอักษรแรกของชื่อ) */
  logo_url: string | null;
  /** D208 — ตำแหน่ง/ขนาดโลโก้บนหัวเอกสารขาย (0128) */
  doc_logo_position: string | null;
  doc_logo_size: string | null;
  /** D222 — พร้อมเพย์บนใบเสนอราคา/ใบแจ้งหนี้ (0130) · null = ไม่มี QR */
  promptpay_type: string | null;
  promptpay_id: string | null;
};

/**
 * กิจการ + บัญชีรับรายได้ขายของกิจการที่เลือกบนแถบบน
 * 🔁 D190 (ทาง Y Q9) — เลิก "กิจการที่ออกเอกสาร" / "กิจการที่รับรายได้" (กิจการของขาย = กิจการที่เลือกอยู่)
 *    บัญชีรับเงิน/บัญชีเงินสด เป็นค่าตั้งต่อกิจการ (settings_for)
 */
export async function getCompanySettings(): Promise<{
  entities: SettingsEntity[];
  /** กิจการที่เลือกบนแถบบน (null = ผู้ใช้ไม่มีสิทธิ์กิจการใดเลย) — การ์ดบัญชีรับรายได้ตั้งให้กิจการนี้ */
  current: ScreenEntity | null;
  /** D80 — บัญชีที่รับรายได้ขายของกิจการที่เลือก (เดิมไม่มีหน้าจอตั้งเลย ต้องยิง SQL เอง) */
  revenueAccountName: string;
  /** D142 — บัญชีที่เงินสดจากการขายเข้า (ว่าง = ลงบัญชีหลักเหมือนเดิม) */
  cashAccountName: string;
  accounts: string[];
}> {
  const supabase = await createClient();
  const [entities, current, accounts] = await Promise.all([
    supabase
      .from("entities")
      .select("entity_id, name, excise_id, sso_employer_no, is_vat, name_eng, tax_id, branch, address, phone, bank_line, filing_method, logo_url, doc_logo_position, doc_logo_size, promptpay_type, promptpay_id")
      .order("entity_id"),
    readScreenEntity(supabase),
    supabase.from("bank_accounts").select("account_name, entity_ids, active").order("account_name"),
  ]);
  const st = current ? await readSettings(supabase, ["sales_revenue_account", "sales_cash_account"], current.entityId) : [];
  const revenueAccountName = settingValue(st, "sales_revenue_account");
  const cashAccountName = settingValue(st, "sales_cash_account");
  const accRows = mustRead(accounts, "บัญชีเงิน") as { account_name: string; entity_ids: string[] | null; active: boolean | null }[];
  return {
    entities: mustRead(entities, "ข้อมูลกิจการ") as SettingsEntity[],
    current,
    revenueAccountName,
    cashAccountName,
    // ★ D125: ตัดบัญชีที่ปิดใช้ออก แต่คงบัญชีที่ตั้งไว้อยู่แล้วทั้ง 2 ช่อง (ไม่งั้นช่องโชว์ว่างแล้วบันทึกทับ)
    // ★ D190: เฉพาะบัญชีที่ผูกกิจการนี้ (หรือไม่ผูกกิจการ) — บัญชีของบริษัทอื่นไม่ขึ้นให้เลือก
    accounts: [
      ...new Set([
        ...accountsFor(accRows, current?.entityId, revenueAccountName),
        ...accountsFor(accRows, current?.entityId, cashAccountName),
      ].map((a) => a.account_name)),
    ].sort(),
  };
}

/**
 * หน้าตาแอป (D205 · เดิม "แบรนด์" D43) — ชื่อบนแถบเมนู · โทนสี · โหมดเริ่มต้น (ระดับลูกค้า)
 * ★ โลโก้ไม่อยู่ที่นี่แล้ว — ต่อกิจการ (entities.logo_url · การ์ดในแท็บกิจการ)
 * 🚨 อ่านไม่ได้ = throw (D89) — คืนค่าเริ่มต้นเงียบ ๆ แล้วผู้ใช้กดบันทึกทับชื่อ/สีที่ตั้งไว้โดยไม่รู้ตัว
 */
export async function getAppDisplaySettings(): Promise<Omit<Branding, "logoUrl">> {
  const supabase = await createClient();
  const rows = mustRead(
    await supabase.from("app_settings").select("kind, value").in("kind", ["brand_name", "brand_color", "default_mode"]),
    "หน้าตาแอป",
  );
  const { name, color, defaultMode } = brandingFromSettings(rows as { kind: string; value: string }[]);
  return { name, color, defaultMode };
}

/**
 * รูปแบบวันที่ (D161)
 * 🚨 อ่านไม่ได้ = throw (D89) — ถ้าคืนค่าเริ่มต้นเงียบ ๆ การ์ดจะโชว์ค่าที่ไม่ได้ตั้งไว้จริง
 *    แล้วผู้ใช้กดบันทึกทับค่าที่เลือกไว้โดยไม่รู้ตัว
 */
export async function getDateFormatSettings(): Promise<DateFormats> {
  const supabase = await createClient();
  const rows = mustRead(
    await supabase.from("app_settings").select("kind, value").in("kind", [DATE_FORMAT_KIND, DOC_DATE_FORMAT_KIND]),
    "รูปแบบวันที่",
  );
  return dateFormatsFromSettings(rows as { kind: string; value: string }[]);
}

/** กิจการเริ่มต้นของแต่ละแอป (D240) — 🚨 อ่านไม่ได้ = throw (D89) ไม่ใช่โชว์ "ไม่กำหนด" แล้วบันทึกทับ */
export async function getModuleEntitySettings(): Promise<{ defaults: ModuleEntities; entities: EntityOption[]; modules: ModuleKey[] }> {
  const supabase = await createClient();
  const [conf, ents, ten] = await Promise.all([
    supabase.from("app_settings").select("kind, value").eq("kind", MODULE_ENTITY_KIND),
    supabase.from("entities").select("entity_id, name").order("entity_id"),
    supabase.from("tenants").select("modules_enabled").limit(1),
  ]);
  const bought = (mustRead(ten, "โมดูลที่ใช้")[0]?.modules_enabled as string[] | null) ?? null;
  return {
    defaults: moduleDefaultsFromSettings(mustRead(conf, "กิจการเริ่มต้นของแต่ละแอป")),
    entities: mustRead(ents, "กิจการ") as EntityOption[],
    modules: WORKSPACES.filter((w) => hasModule(bought, w.module)).map((w) => w.key),
  };
}

/**
 * แจ้งเตือน LINE ต่อกิจการ (0033)
 * ★ ไม่ส่งโทเคนเต็มกลับหน้าจอ — ส่งแค่ "ตั้งค่าแล้วหรือยัง" + 4 ตัวท้ายไว้ยืนยันด้วยตา
 *   (role ที่ไม่ใช่ main จะได้ค่าว่างจาก RLS เองอยู่แล้ว)
 */
export type LineScopeView = {
  hasToken: boolean;
  tokenTail: string;
  groupId: string;
  /** ผลจริงตอนส่ง (lineStatusText) — "ส่งเข้ากลุ่มกลาง" / "ส่งเข้ากลุ่มของกิจการนี้ · ใช้โทเคนกลาง" … */
  status: string;
};

/**
 * D193 (ทาง Y เฟส 6 · Q10) — LINE มี 2 ระดับ: กลุ่มกลาง (entity_id null) + กลุ่มแยกของกิจการที่เลือกบนแถบบน
 * ★ RLS app_settings_sel ให้เห็นค่ากลาง + ของกิจการที่เลือกอยู่เท่านั้น (0118) · โทเคนเฉพาะ admin
 * 🚨 D89: อ่านไม่ได้ = throw (โชว์ "ยังไม่ได้ตั้ง" ทั้งที่ตั้งไว้ = ผู้ใช้กรอกทับ)
 * @returns entity = null เมื่อ tenant มีกิจการเดียว (ไม่มีอะไรให้แยก — การ์ดเดียวเหมือนเดิม)
 */
export async function getLineSettings(): Promise<{
  central: LineScopeView;
  entity: (LineScopeView & { entityId: string; name: string; colorIndex: number }) | null;
}> {
  const supabase = await createClient();
  const [st, ents, current] = await Promise.all([
    supabase.from("app_settings").select("kind, value, entity_id").in("kind", [...LINE_KINDS]),
    supabase.from("entities").select("entity_id").order("entity_id"),
    readScreenEntity(supabase),
  ]);
  const rows = mustRead(st, "ค่าตั้ง LINE") as LineRow[];
  const entityCount = (mustRead(ents, "รายชื่อกิจการ") as unknown[]).length;
  const view = (entityId: string | null): LineScopeView => {
    const own = (k: string) => (rows.find((r) => r.kind === k && r.entity_id === entityId)?.value ?? "").trim();
    return {
      hasToken: own(LINE_TOKEN_KIND) !== "",
      tokenTail: own(LINE_TOKEN_KIND).slice(-4),
      groupId: own(LINE_GROUP_KIND),
      status: lineStatusText(rows, entityId),
    };
  };
  return {
    central: view(null),
    entity: current && entityCount >= 2 ? { ...view(current.entityId), entityId: current.entityId, name: current.name, colorIndex: current.colorIndex } : null,
  };
}

/**
 * ประวัติการแก้ไข (`edit_log`) — หน้า ตั้งค่า → ประวัติการแก้ไข (D80)
 *
 * 🚨 ก่อนหน้านี้ `edit_log` **ไม่มีทางเปิดดูจากแอปเลยแม้แต่หน้าเดียว** ทั้งที่หน้าแก้บิลเขียนบอกผู้ใช้
 *    ว่า "การแก้จะถูกบันทึกใน edit_log" = บอกว่าบันทึกไว้ แต่ไม่มีที่ให้ดู (ตระกูล D74/D77)
 *
 * ★ สิทธิ์บังคับที่ RLS: policy `edit_log_sel` เปิดให้ role main และกรอง tenant ให้แล้ว (0028)
 *   ไม่ต้องเช็คซ้ำที่นี่ · layout ของ /settings กัน role ไว้อีกชั้นอยู่แล้ว
 *
 * ★ ไม่ใช้ fetchAllRows โดยตั้งใจ — log โตไม่มีเพดาน ดึงทั้งก้อนคือทางไปสู่หน้าค้าง
 *   ดึงเฉพาะหน้าล่าสุดตามตัวกรอง แล้วบอกยอดรวมด้วย count ให้ผู้ใช้รู้ว่ายังมีเก่ากว่านี้อีก
 */
export type EditHistoryFilter = {
  table?: string;
  action?: string;
  q?: string;
  /** ย้อนหลังกี่วัน (0 = ไม่จำกัด) */
  days?: number;
  limit?: number;
};

export async function getEditHistory(f: EditHistoryFilter = {}): Promise<{
  rows: EditLogRow[];
  total: number;
  limit: number;
}> {
  const supabase = await createClient();
  // D202 — ปุ่ม "โหลดเพิ่ม" ทีละ EDIT_HISTORY_STEP (limit มากับ URL ?limit=) · เกิน 1,000 fetchUpTo วนอ่านเป็นก้อน
  const limit = Math.max(EDIT_HISTORY_STEP, Math.floor(Number(f.limit) || EDIT_HISTORY_STEP));
  const since = f.days && f.days > 0 ? new Date(Date.now() - f.days * 86400_000).toISOString() : null;
  const COLS = "id, table_name, row_pk, action, before, after, user_id, created_at";
  const base = (head: boolean) => supabase.from("edit_log").select(COLS, head ? { count: "exact", head: true } : undefined);
  // ตัวกรองชุดเดียว ใช้ทั้งนับและดึงรายการ
  const where = (x: ReturnType<typeof base>) => {
    let q = x;
    if (f.table) q = q.eq("table_name", f.table);
    if (f.action) q = q.eq("action", f.action);
    if (f.q?.trim()) q = q.ilike("row_pk", `%${f.q.trim()}%`);
    if (since) q = q.gte("created_at", since);
    return q;
  };

  const [cnt, list, profiles] = await Promise.all([
    where(base(true)),
    fetchUpTo<Record<string, unknown>>(async (from, to) => {
      const { data, error } = await where(base(false)).order("id", { ascending: false }).range(from, to);
      return { data: (data ?? []) as Record<string, unknown>[], error };
    }, limit),
    supabase.from("profiles").select("id, display_name, username"),
  ]);
  // 🚨 D89 — เดิมทิ้ง error ⇒ อ่านไม่ได้แล้วขึ้น "ไม่พบการแก้ไข" (อ่านว่าไม่มีใครแก้อะไร) · ★ แก้ไปด้วยใน D202
  if (cnt.error) throw new Error(`โหลดประวัติการแก้ไขไม่สำเร็จ — ${mapDbError(cnt.error)}`);
  const data = list.rows;
  const count = cnt.count;

  // ใครแก้ — user_id เป็น uuid ที่ผู้ใช้อ่านไม่รู้เรื่อง ต้องแปลงเป็นชื่อคน
  const nameOf = new Map(
    (mustRead(profiles, "ชื่อผู้แก้ไข") ?? []).map((p: { id: string; display_name: string | null; username: string | null }) => [
      p.id,
      p.display_name || p.username || "",
    ]),
  );

  return {
    limit,
    total: count ?? 0,
    rows: (data ?? []).map((r: Record<string, unknown>) => ({
      id: Number(r.id),
      tableName: String(r.table_name),
      rowPk: String(r.row_pk ?? ""),
      action: String(r.action) as EditLogRow["action"],
      before: (r.before ?? null) as Record<string, unknown> | null,
      after: (r.after ?? null) as Record<string, unknown> | null,
      userId: (r.user_id as string) ?? null,
      // ระบบเขียนเอง (RPC/สคริปต์) จะไม่มี user_id — บอกตรง ๆ ดีกว่าปล่อยว่าง
      userName: nameOf.get(r.user_id as string) || (r.user_id ? "(ผู้ใช้ที่ถูกลบแล้ว)" : "ระบบ"),
      createdAt: String(r.created_at),
    })),
  };
}
