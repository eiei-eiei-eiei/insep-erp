"use server";

import { redirect } from "next/navigation";
import { cookies, headers } from "next/headers";
import { createClient } from "@/lib/supabase/server";
import { isSessionCookie } from "@/lib/supabase/sessionCookie";
import { revalidatePath } from "next/cache";
import { ENTITY_COOKIE, ENTITY_COOKIE_MAX_AGE, sanitizeEntityId } from "@/lib/shared/entityWorkspace";
import {
  APP_MODULE_HEADER, MODULE_ENTITY_COOKIE, MODULE_ENTITY_KIND, moduleDefaultsFromSettings, parseOverrides, serializeOverrides, switchScope,
  toModuleKey, withoutModules, type ModuleEntities,
} from "@/lib/shared/moduleEntity";
import type { ModuleKey } from "@/lib/shared/workspaces";
import { mapDbError } from "@/lib/shared/dbError";
import { isPrefKey } from "@/lib/shared/uiPrefs";
import { LOGO_PURPOSES, type LogoPurpose } from "@/lib/shared/logo";
import { uploadLogoFile } from "@/lib/shared/logoStorage";

/**
 * ออกจากระบบ — 🚨 ต้องออกได้เสมอ แม้เซสชันหมดอายุ/ฝั่ง Auth ไม่ตอบ (D135)
 *
 * `supabase.auth.signOut()` ลบคุกกี้ให้ **เฉพาะเมื่อฝั่ง Auth ตอบสำเร็จ (หรือ 401/403/404)**
 *   ได้ 5xx/หมดเวลา = คืน error แล้ว**คงเซสชันเดิมไว้** ⇒ กดออกจากระบบแล้วยังติดอยู่ที่หน้าเดิม
 *   และนี่คือปุ่มที่ป้าย "โหลดนานผิดปกติ" บอกให้กด ⇒ ลบคุกกี้เซสชันเองหลังเรียกเสมอ
 */
export async function signOut() {
  const supabase = await createClient();
  try {
    await supabase.auth.signOut();
  } catch {
    // ฝั่ง Auth ล้ม — ลบคุกกี้เองข้างล่างอยู่ดี
  }
  const store = await cookies();
  for (const c of store.getAll()) if (isSessionCookie(c.name)) store.delete(c.name);
  // D187 — กิจการที่เลือกเป็นของผู้ใช้คนนี้ ไม่ใช่ของเครื่อง (คนถัดไปที่ล็อกอินเครื่องนี้ใช้ค่าของตัวเอง)
  store.delete(ENTITY_COOKIE);
  store.delete(MODULE_ENTITY_COOKIE);
  redirect("/login");
}

/**
 * สลับ "กิจการที่เลือกอยู่" (D187 · ทาง Y) — ขอบเขตตัดสินที่ `switchScope()` (D240)
 *   · อยู่ในแอปที่เจ้าของตั้งกิจการเริ่มต้นไว้ = สลับเฉพาะแอปนั้น จดใน cookie ของแอป
 *     🚨 ห้ามจด last_entity_id: Claude ในแชทใช้ค่านั้นกับแอปที่ไม่ได้ตั้ง — สลับบาร์ดูแป๊บเดียว บิลจะไปลงกิจการบาร์
 *   · นอกนั้น = กิจการกลาง (ทุกแอปที่ไม่ได้ตั้งค่าเริ่มต้น) แบบเดิม
 * คืน `scope` = แอปที่เปลี่ยน (null = กิจการกลาง) ให้จอบอกแท็บอื่นถูกตัว
 * ★ แอป = ของหน้าที่กด (header จาก middleware) ไม่รับจากจอ — ปุ่มสลับมี 3 ที่ (แถบบน · ป้ายบาร์/เงินเดือนอยู่กิจการอื่น) ลืมส่งไม่ได้
 *
 * ลำดับสำคัญ (กิจการกลาง): จดใน DB ก่อน (fn_set_last_entity ตรวจ tenant + สิทธิ์ D120 และ error ดัง ๆ ถ้าไม่มีสิทธิ์)
 *   แล้วค่อยตั้ง cookie ด้วย **ค่าที่ DB ยืนยันกลับมา** — ไม่ตั้ง cookie จากค่าที่ client ส่งตรง ๆ
 * 🔒 cookie ไม่ใช่ด่าน (ผู้ใช้แก้เองได้) — my_current_entity() ตรวจซ้ำทุกคำขออยู่แล้ว
 */
export async function switchEntityAction(
  entityId: string,
): Promise<{ ok: true; entityId: string; scope: ModuleKey | null } | { ok: false; error: string }> {
  const id = sanitizeEntityId(entityId);
  if (!id) return { ok: false, error: "รหัสกิจการไม่ถูกต้อง" };

  const supabase = await createClient();
  const store = await cookies();
  const appModule = toModuleKey((await headers()).get(APP_MODULE_HEADER));
  const others = withoutModules(parseOverrides(store.get(MODULE_ENTITY_COOKIE)?.value), appModule ? [appModule] : []);
  // ★ ไม่ httpOnly / ไม่ตั้งอายุ — ดูเหตุผลที่ MODULE_ENTITY_COOKIE
  const saveOverrides = (o: ModuleEntities) => {
    const v = serializeOverrides(o);
    if (v) store.set(MODULE_ENTITY_COOKIE, v, { path: "/", sameSite: "lax", secure: process.env.NODE_ENV === "production" });
    else store.delete(MODULE_ENTITY_COOKIE);
  };

  if (appModule) {
    // 🚨 อ่านไม่ได้ ≠ ไม่ได้ตั้ง (D89) — เดาว่าไม่ได้ตั้ง = ไปขยับกิจการของแอปอื่นทั้งหมด
    const [ents, conf] = await Promise.all([
      supabase.from("entities").select("entity_id, name"),
      supabase.from("app_settings").select("kind, value").eq("kind", MODULE_ENTITY_KIND),
    ]);
    const bad = ents.error ?? conf.error;
    if (bad) return { ok: false, error: `สลับกิจการไม่สำเร็จ: ${mapDbError(bad)}` };
    const list = ents.data ?? [];
    const defaults = moduleDefaultsFromSettings(conf.data);
    if (switchScope(list, defaults, appModule)) {
      if (!list.some((e) => e.entity_id === id)) return { ok: false, error: `ไม่มีสิทธิ์เข้าถึงกิจการ ${id}` };
      // กลับมาเท่าค่าเริ่มต้น = ไม่ต้องจำอะไร
      saveOverrides(defaults[appModule] === id ? others : { ...others, [appModule]: id });
      revalidatePath("/", "layout");
      return { ok: true, entityId: id, scope: appModule };
    }
  }

  const { data, error } = await supabase.rpc("fn_set_last_entity", { p_entity: id });
  if (error) return { ok: false, error: error.message };
  const confirmed = sanitizeEntityId(data as string | null);
  if (!confirmed) return { ok: false, error: "ระบบไม่ยืนยันกิจการที่เลือก — ลองใหม่อีกครั้ง" };

  // เจ้าของเลิกตั้งค่าเริ่มต้นของแอปนี้แล้วแต่ยังมีค่าที่เคยเลือกเองค้าง — ไม่ล้าง = กดสลับแล้วไม่เปลี่ยน
  saveOverrides(others);
  store.set(ENTITY_COOKIE, confirmed, {
    path: "/",
    httpOnly: true, // อ่านเฉพาะฝั่ง server (แนบ header) — สคริปต์ในหน้าไม่ต้องรู้
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    maxAge: ENTITY_COOKIE_MAX_AGE,
  });
  // ทุกหน้าต้องโหลดข้อมูลใหม่ของกิจการที่สลับไป
  revalidatePath("/", "layout");
  return { ok: true, entityId: confirmed, scope: null };
}

/**
 * D246 — บันทึกค่าหน้าจอ 1 ค่าของผู้ใช้เอง (แถบล่าง · ลำดับแอป) · `null` = กลับไปใช้ค่าเริ่มต้น
 * ★ ไม่ revalidate — จอที่กดเปลี่ยนไปแล้ว (`ShellProvider`) โหลดหน้าใหม่ทั้งชุดเพราะสลับไอคอนไม่คุ้ม
 */
export async function saveUiPrefAction(key: string, value: unknown): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!isPrefKey(key)) return { ok: false, error: "ไม่รู้จักค่าหน้าจอนี้ — รีเฟรชหน้าแล้วลองใหม่" };
  const supabase = await createClient();
  const { error } = await supabase.rpc("fn_set_ui_pref", { p_key: key, p_value: value ?? null });
  if (!error) return { ok: true };
  // โค้ดขึ้นก่อน migration 0144 — ใช้แถบเริ่มต้นได้ตามปกติ แค่ยังจำที่จัดเองไม่ได้
  if (error.code === "PGRST202") return { ok: false, error: "ยังจำแบบที่จัดไว้ไม่ได้ — ฐานข้อมูลยังไม่ได้อัปเดต แจ้งผู้ดูแลระบบ" };
  return { ok: false, error: `บันทึกไม่ได้ (กลับไปเป็นแบบเดิมแล้ว): ${mapDbError(error)}` };
}

/**
 * signed URL ของไฟล์ใน bucket `pdf-templates` (หมดอายุ 120 วิ) — client fetch ไปทำ PDF
 *
 * ★ อยู่ที่ไฟล์กลางเพราะใช้ 2 โดเมน: ฟอร์ม ภส. (ผลิต) และ 50ทวิ (บัญชี)
 *   เดิมอยู่ใน app/(app)/reports/actions.ts แล้วบัญชี import ข้ามโดเมนมา —
 *   พอยุบ workspace รายงานราชการทิ้ง บัญชีจะ build ไม่ผ่าน จึงย้ายมาไว้ตรงกลาง
 */
export async function getPdfAssetUrl(path: string): Promise<{ url: string | null; error?: string }> {
  const supabase = await createClient();
  const { data, error } = await supabase.storage
    .from("pdf-templates")
    .createSignedUrl(path, 120);
  if (error) return { url: null, error: error.message };
  return { url: data.signedUrl };
}

/**
 * D205 — อัปโหลดรูปโลโก้ (ช่องโลโก้ของกิจการ · โลโก้บิลบาร์) → คืนลิงก์ถาวรให้ช่องลิงก์ในฟอร์ม
 * ★ ยังไม่บันทึกอะไรลงฐานข้อมูล — ผู้ใช้กดบันทึกของการ์ดเอง แล้วไฟล์เก่าถูกเก็บกวาดตอนนั้น
 * ★ ด่านทั้งหมดอยู่ใน `uploadLogoFile` (กิจการของจอ + cap ของช่อง + tenant จาก session + ไบต์จริง)
 */
export async function uploadLogoAction(fd: FormData): Promise<{ ok: boolean; error?: string; data?: unknown }> {
  const purpose = String(fd.get("purpose") ?? "");
  const file = fd.get("file");
  if (!(LOGO_PURPOSES as readonly string[]).includes(purpose)) return { ok: false, error: "ไม่รู้ว่าเป็นโลโก้ของช่องไหน — รีเฟรชหน้าแล้วลองใหม่" };
  if (!(file instanceof File)) return { ok: false, error: "ยังไม่ได้เลือกไฟล์รูป" };
  const supabase = await createClient();
  const r = await uploadLogoFile(supabase, { entityId: String(fd.get("entityId") ?? ""), purpose: purpose as LogoPurpose, file });
  return r.ok ? { ok: true, data: r.url } : { ok: false, error: r.error };
}
