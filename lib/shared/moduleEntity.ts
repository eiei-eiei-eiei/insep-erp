/**
 * lib/shared/moduleEntity — กิจการเริ่มต้นของแต่ละแอป + แต่ละแอปจำกิจการของตัวเอง (D240)
 *
 * กติกา (ผู้ใช้เลือก 2026-12-25 · "ทาง 2 แบบ ก"):
 *   · เจ้าของตั้งที่ ตั้งค่า → แอป ว่าแอปไหนเริ่มที่กิจการไหน · ไม่ตั้ง = เหมือนเดิม (ใช้กิจการบนแถบบนร่วมกัน)
 *   · เข้าแอปที่ตั้งไว้เมื่อไร = กิจการที่ตั้งไว้เสมอ · สลับเองได้ อยู่จนกว่าจะออกจากแอปนั้น · รีเฟรชไม่เด้ง
 *   · บาร์ EID02 กับบัญชี EID01 เปิดคนละแท็บพร้อมกันได้ (แก้ Q8 "ทั้งเบราว์เซอร์กิจการเดียว" ของ D187)
 *
 * เส้นทางของค่า:
 *   middleware แปะ `x-insep-module` (แอปของ URL · server action ยิงกลับ URL ของหน้าเดิม จึงได้แอปเดียวกัน)
 *   → lib/supabase/server.ts ส่ง x-entity-id (เลือกเอง) / x-entity-module / x-entity-shared
 *   → my_current_entity() ใน DB (0142) ตัดสิน + ตรวจสิทธิ์ทุกชั้น
 * 🪤 `resolveModuleEntity()` เป็นฝาแฝด TS ของลำดับชั้นใน 0142 — ใช้แค่ "แสดง" (แถบบน · การ์ดหน้าแรก)
 *    เพราะ layout ไม่ render ใหม่ตอนเปลี่ยนหน้า จึงต้องรู้กิจการของทุกแอปล่วงหน้า · ด่านจริงอยู่ใน DB เสมอ
 */
import { ENTITY_HEADER, entityHeadersFromCookie, entityLabel, sanitizeEntityId, type EntityOption } from "./entityWorkspace";
import { MODULES, MODULE_LABEL, WORKSPACES, type ModuleKey } from "./workspaces";

/** kind ใน app_settings — ค่ากลางทั้งลูกค้า แถวละแอป รูปแบบ `bar:EID02` (CHECK ใน 0142) */
export const MODULE_ENTITY_KIND = "module_entity";

/** header ภายในแอป (middleware → server) · เขียนทับทุกคำขอ ค่าจากเบราว์เซอร์จึงปลอมมาไม่ได้ */
export const APP_MODULE_HEADER = "x-insep-module";
/** header ที่ส่งให้ DB (ฝาแฝดชื่อใน 0142) */
export const ENTITY_MODULE_HEADER = "x-entity-module";
export const ENTITY_SHARED_HEADER = "x-entity-shared";

/**
 * cookie "กิจการที่เลือกเองในแอปนั้น" — `accounting:EID02|bar:EID01`
 * ★ ไม่ httpOnly โดยตั้งใจ: ต้องล้างจากฝั่งเบราว์เซอร์ทันทีที่ออกจากแอป (ก่อนคำขอถัดไป) · ไม่ใช่ด่านความปลอดภัย
 * ★ ไม่ตั้งอายุ = หายเมื่อปิดเบราว์เซอร์
 */
export const MODULE_ENTITY_COOKIE = "insep_entity_mod";

export type ModuleEntities = Partial<Record<ModuleKey, string>>;

export function toModuleKey(v: unknown): ModuleKey | null {
  return (MODULES as readonly string[]).includes(v as string) ? (v as ModuleKey) : null;
}

/** แอปของ URL · หน้าแรก/ตั้งค่า = null (ใช้กิจการกลาง) */
export function moduleOfPath(pathname: string | null | undefined): ModuleKey | null {
  const p = pathname ?? "";
  return WORKSPACES.find((w) => p === w.href || p.startsWith(w.href + "/"))?.key ?? null;
}

function parsePairs(parts: readonly string[]): ModuleEntities {
  const out: ModuleEntities = {};
  for (const part of parts) {
    const i = part.indexOf(":");
    const m = i > 0 ? toModuleKey(part.slice(0, i)) : null;
    const id = m ? sanitizeEntityId(part.slice(i + 1)) : null;
    if (m && id && !out[m]) out[m] = id;
  }
  return out;
}

/** ค่าเริ่มต้นที่เจ้าของตั้งไว้ จากแถว app_settings */
export function moduleDefaultsFromSettings(rows: readonly { kind?: unknown; value?: unknown }[] | null | undefined): ModuleEntities {
  return parsePairs((rows ?? []).filter((r) => r.kind === MODULE_ENTITY_KIND).map((r) => String(r.value ?? "")));
}

export const moduleEntityValue = (m: ModuleKey, entityId: string) => `${m}:${entityId}`;

export const parseOverrides = (cookieValue: string | null | undefined): ModuleEntities => parsePairs((cookieValue ?? "").split("|"));
export const serializeOverrides = (o: ModuleEntities): string =>
  MODULES.filter((m) => o[m]).map((m) => moduleEntityValue(m, o[m]!)).join("|");

export function withoutModules(o: ModuleEntities, drop: readonly ModuleKey[]): ModuleEntities {
  const out = { ...o };
  for (const m of drop) delete out[m];
  return out;
}

/**
 * header กิจการที่แนบไปกับทุกคำขอถึง DB
 * · ไม่ได้อยู่ในแอปไหน (หน้าแรก/ตั้งค่า) = กิจการกลางแบบเดิม (x-entity-id)
 * · อยู่ในแอป = เลือกเองในแอปนี้ (ถ้ามี) + ชื่อแอป + กิจการกลาง ⇒ DB ไล่ลำดับเอง
 *   (ส่งครบเสมอ: เลือกเองแล้วถูกถอนสิทธิ์ = DB ตกไปค่าเริ่มต้นของแอป ไม่ใช่กิจการมั่ว)
 */
export function entityRequestHeaders(
  sharedCookie: string | null | undefined,
  overrideCookie: string | null | undefined,
  module: ModuleKey | null,
): Record<string, string> {
  if (!module) return entityHeadersFromCookie(sharedCookie);
  const shared = sanitizeEntityId(sharedCookie);
  const own = parseOverrides(overrideCookie)[module];
  return {
    ...(own ? { [ENTITY_HEADER]: own } : {}),
    [ENTITY_MODULE_HEADER]: module,
    ...(shared ? { [ENTITY_SHARED_HEADER]: shared } : {}),
  };
}

const inList = (entities: readonly EntityOption[], id: string | null | undefined) =>
  id && entities.some((e) => e.entity_id === id) ? id : null;

/** ค่าเริ่มต้นของแอปที่ผู้ใช้คนนี้ใช้ได้จริง — กิจการนอกสิทธิ์/ถูกลบ = null (ถือว่าไม่ได้ตั้ง) */
export function usableDefault(entities: readonly EntityOption[], defaults: ModuleEntities, module: ModuleKey | null): string | null {
  return module ? inList(entities, defaults[module]) : null;
}

/** กิจการของแอปนี้ — ฝาแฝดลำดับใน my_current_entity() (0142) · `shared` = ค่าที่ DB ตอบเมื่อไม่ได้อยู่ในแอปไหน */
export function resolveModuleEntity(
  entities: readonly EntityOption[],
  s: { module: ModuleKey | null; overrides: ModuleEntities; defaults: ModuleEntities; shared: string | null },
): string | null {
  return (
    (s.module ? inList(entities, s.overrides[s.module]) : null) ??
    usableDefault(entities, s.defaults, s.module) ??
    s.shared
  );
}

/**
 * สลับเองแล้วจดที่ไหน
 * · แอปที่ตั้งค่าเริ่มต้นไว้ = จดเฉพาะแอปนั้น (ไม่ไปขยับแอปอื่น และไม่ขยับกิจการล่าสุดที่ Claude ใช้)
 * · แอปที่ไม่ได้ตั้ง / หน้าแรก / ตั้งค่า = กิจการกลางแบบเดิม
 */
export const switchScope = (entities: readonly EntityOption[], defaults: ModuleEntities, module: ModuleKey | null): ModuleKey | null =>
  usableDefault(entities, defaults, module) ? module : null;

/** ค่าใน sessionStorage ของแท็บ = แอปที่แท็บนี้อยู่ล่าสุด · "-" = หน้าแรก/ตั้งค่า */
export const VISIT_KEY = "insep-entity-visit";
export const visitMark = (module: ModuleKey | null): string => module ?? "-";

/**
 * เปลี่ยนแอป/เปิดหน้า แล้วต้องล้าง "กิจการที่เลือกเอง" ของแอปไหนบ้าง
 * · รีเฟรช (แอปเดิมในแท็บเดิม) = ไม่ล้าง
 * · ออกจากแอป = ล้างของแอปที่ออก · เข้าแอป (รวมเปิดแท็บใหม่ `prev = null`) = ล้างของแอปที่เข้า
 */
export function planModuleVisit(prev: string | null, module: ModuleKey | null, overrides: ModuleEntities): ModuleKey[] {
  if (prev === visitMark(module)) return [];
  const left = toModuleKey(prev);
  return [left, module].filter((m): m is ModuleKey => !!m && !!overrides[m]);
}

/** ข้อความระหว่างแท็บ — `module` = แอปที่เปลี่ยน · null = กิจการกลาง */
export type EntityMessage = { entityId: string; module: ModuleKey | null };

/** ข้อความจากอีกแท็บกระทบหน้านี้ไหม (บาร์สลับ = ไม่เกี่ยวกับแท็บบัญชี) */
export function messageAffects(
  msgModule: ModuleKey | null,
  here: { module: ModuleKey | null; hasDefault: boolean; hasOverride: boolean },
): boolean {
  if (msgModule) return msgModule === here.module;
  return !here.hasDefault && !here.hasOverride;
}

/** แถบใต้แถบบน เมื่ออยู่นอกกิจการเริ่มต้นของแอป — null = ไม่ต้องขึ้น */
export function offDefaultNotice(
  entities: readonly EntityOption[],
  s: { module: ModuleKey | null; defaults: ModuleEntities; current: string | null },
): { text: string; button: string; back: string } | null {
  const def = usableDefault(entities, s.defaults, s.module);
  if (!s.module || !def || !s.current || s.current === def) return null;
  return {
    text: `ปกติแอป${MODULE_LABEL[s.module]}ใช้กิจการ ${entityLabel(entities, def)} — ตอนนี้กำลังทำงานใน ${entityLabel(entities, s.current)}`,
    button: `กลับไป ${def}`,
    back: def,
  };
}
