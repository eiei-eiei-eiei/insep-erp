import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { toRole, type Role } from "@/lib/shared/roles";
import { connectorAccess, hasAnyAccess, noAccessText, type ConnectorAccess } from "./access";
import { tenantDisplayName } from "./guard";
import { ENTITY_HEADER, sanitizeEntityId } from "@/lib/shared/entityWorkspace";
import { MODULE_ENTITY_KIND, moduleDefaultsFromSettings, type ModuleEntities } from "@/lib/shared/moduleEntity";

/**
 * ตัวตนของผู้ที่เรียก /api/mcp (D141)
 *
 * 🚨 ใช้ anon key + token ของผู้ใช้เท่านั้น — **ไม่มี service role** ⇒ RLS ทุกตัวทำงานเหมือนผู้ใช้
 *    คนนั้นเปิดแอปเอง · tenant มาจาก `my_tenant()` (profiles ของ auth.uid()) ไม่ได้รับจากคำขอ
 * ★ ถามใหม่ทุกคำขอ (stateless) — ถอนสิทธิ์ / ระงับลูกค้า / เปลี่ยนบทบาท มีผลทันที
 */
export type ConnectorMe = {
  userId: string;
  username: string;
  displayName: string;
  role: Role;
  tenantSlug: string;
  tenantName: string;
  /** tenants.modules_enabled (ว่าง = เปิดหมด · hasModule) */
  modules: string[] | null;
  /** D172 — สิ่งที่การเชื่อมต่อนี้ทำได้ (บทบาท × โมดูล) · เครื่องมือลงทะเบียนตามนี้ */
  access: ConnectorAccess;
  entities: { entity_id: string; name: string; is_vat: boolean }[];
  /**
   * D193 (ทาง Y Q14) — กิจการที่ connector ใช้เมื่อผู้ใช้ไม่ได้บอก = กิจการล่าสุดที่เลือกบนแถบบนของแอป
   * (connector ไม่มี cookie ⇒ my_current_entity() ตกชั้น profiles.last_entity_id) · null = ไม่มีสิทธิ์กิจการใดเลย
   */
  currentEntity: string | null;
  /** D240 — กิจการเริ่มต้นของแต่ละแอปที่เจ้าของตั้งไว้ (ชนะ currentEntity ของแอปนั้น) · ไม่มีคีย์ = ไม่ได้ตั้ง */
  moduleDefaults?: ModuleEntities;
};

export type AuthResult =
  | {
      ok: true;
      me: ConnectorMe;
      db: SupabaseClient;
      /**
       * D193 (Q14) — client ของผู้ใช้คนเดิมที่แนบ header กิจการ ⇒ my_current_entity() = กิจการนั้น (ถ้าอยู่ในสิทธิ์)
       * ใช้เมื่อผู้ใช้สั่งในแชทให้ทำในกิจการอื่น · 🔒 header ไม่ใช่ด่าน — กิจการนอกสิทธิ์ถูก DB ข้ามไปชั้นถัดไป
       *   ⇒ ผู้เรียกต้องตรวจซ้ำว่า my_current_entity() ได้กิจการที่ขอจริง (lib/connector/entityDb.ts)
       */
      entityDb: (entityId: string) => SupabaseClient;
    }
  /** 401 = ให้ Claude ไปล็อกอินใหม่ · 403 = ล็อกอินได้แต่ไม่มีสิทธิ์ (ล็อกอินใหม่ไม่ช่วย) */
  | { ok: false; status: 401 | 403; message: string; /** สาเหตุสำหรับ log ฝั่ง server (ไม่ส่งให้ Claude · ไม่มี token) */ detail?: string };

/** client ที่ทำงานในนามเจ้าของ token · entityId = แนบ header กิจการ (D193) — ค่าขยะถูกตัดทิ้ง (ไม่แนบ) */
export function tokenClient(token: string, entityId?: string | null): SupabaseClient {
  const ent = sanitizeEntityId(entityId);
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!.trim().replace(/\/+$/, ""),
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!.trim(),
    {
      global: { headers: { Authorization: `Bearer ${token}`, ...(ent ? { [ENTITY_HEADER]: ent } : {}) } },
      auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
    },
  );
}

export async function authenticate(token: string): Promise<AuthResult> {
  const db = tokenClient(token);
  const { data: u, error: ue } = await db.auth.getUser(token);
  if (ue || !u.user) return { ok: false, status: 401, message: "token หมดอายุหรือใช้ไม่ได้ — เชื่อมต่อ connector ใหม่", detail: `getUser: ${ue?.message ?? "no user"}` };

  // 🚨 อ่านไม่ได้ ≠ ไม่อนุญาต ≠ อนุญาต — ตอบ 403 (ปิดตาย) ไม่ใช่ปล่อยผ่าน
  const allowed = await db.rpc("connector_allowed");
  if (allowed.error) return { ok: false, status: 403, message: "ตรวจสิทธิ์ connector ไม่สำเร็จ — ลองใหม่อีกครั้ง", detail: `connector_allowed: ${allowed.error.message}` };
  if (allowed.data !== true) {
    return {
      ok: false,
      status: 403,
      message:
        "บัญชีนี้ยังไม่ได้รับอนุญาตให้ใช้ Claude connector (หรือกิจการถูกระงับ / ยังไม่ได้ตั้งรหัสผ่านใหม่) — " +
        "ให้ผู้ดูแลระบบเปิดสิทธิ์ที่หน้า /platform แท็บ Claude connector",
    };
  }

  const [prof, ten, ents, brand, cur, modEnt] = await Promise.all([
    db.from("profiles").select("username, display_name, role").eq("id", u.user.id).maybeSingle(),
    // 🪤 tenants ไม่มีคอลัมน์ brand_name แล้ว (แบรนด์ย้ายไป app_settings · D47) — เคยอ่านแล้วล้มทั้งเส้น (D141)
    db.from("tenants").select("slug, name, modules_enabled").maybeSingle(),
    db.from("entities").select("entity_id, name, is_vat").order("entity_id"),
    db.from("app_settings").select("value").eq("kind", "brand_name").limit(1),
    // D193 — ไม่มี header ⇒ กิจการล่าสุดที่เลือกในแอป (profiles.last_entity_id) → กิจการหลัก → กิจการแรก (0115)
    db.rpc("my_current_entity"),
    // D240 — 🚨 อ่านไม่ได้ = หยุด: เดาว่า "ไม่ได้ตั้ง" = บิล/ของบาร์ไปเข้ากิจการที่เลือกล่าสุดเงียบ ๆ
    db.from("app_settings").select("kind, value").eq("kind", MODULE_ENTITY_KIND),
  ]);
  if (prof.error || ten.error || ents.error || cur.error || modEnt.error || !prof.data || !ten.data) {
    const why = [prof.error && `profiles: ${prof.error.message}`, ten.error && `tenants: ${ten.error.message}`, ents.error && `entities: ${ents.error.message}`, cur.error && `my_current_entity: ${cur.error.message}`, modEnt.error && `module_entity: ${modEnt.error.message}`, !prof.data && "profiles: no row", !ten.data && "tenants: no row"].filter(Boolean).join(" · ");
    return { ok: false, status: 403, message: "อ่านข้อมูลผู้ใช้/กิจการไม่สำเร็จ — ลองใหม่อีกครั้ง", detail: why };
  }

  const role = toRole(prof.data.role as string);
  // D172 — เดิมบังคับ acct.write + โมดูลบัญชีที่ด่านแรก ⇒ แอคเค้าฝ่ายขาย/ลูกค้าที่ซื้อแค่ขายต่อไม่ได้เลย
  //   ตอนนี้ด่านแรกถามแค่ว่า "ทำอะไรได้สักอย่างไหม" · แต่ละกลุ่มเครื่องมือลงทะเบียนตาม access
  // ★ ธงโมดูล fail-open ตามกติกาเดิม (hasModule ค่าว่าง = เปิดหมด · D53)
  const modules = (ten.data.modules_enabled as string[] | null) ?? null;
  const access = connectorAccess(role, modules);
  if (!hasAnyAccess(access)) return { ok: false, status: 403, message: noAccessText(role) };

  return {
    ok: true,
    db,
    entityDb: (entityId: string) => tokenClient(token, entityId),
    me: {
      userId: u.user.id,
      username: String(prof.data.username ?? ""),
      displayName: String(prof.data.display_name ?? prof.data.username ?? ""),
      role,
      tenantSlug: String(ten.data.slug),
      // ชื่อแบรนด์ (D47) · อ่านแบรนด์ไม่ได้ = ใช้ชื่อลูกค้าแทน (เป็นแค่ชื่อที่พูดในแชท ไม่ใช่ด่านสิทธิ์)
      tenantName: tenantDisplayName(brand.data?.[0]?.value as string | undefined, ten.data.name as string),
      modules,
      access,
      entities: (ents.data ?? []).map((e) => ({
        entity_id: String(e.entity_id),
        name: String(e.name ?? ""),
        // is_vat null = จด VAT (ค่าปริยายเดียวกับ entity_is_vat ใน 0036)
        is_vat: e.is_vat !== false,
      })),
      currentEntity: sanitizeEntityId(cur.data as string | null),
      moduleDefaults: moduleDefaultsFromSettings(modEnt.data),
    },
  };
}
