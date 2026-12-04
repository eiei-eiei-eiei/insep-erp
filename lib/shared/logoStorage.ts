import "server-only"; // ⛔ ใช้ service role — ห้ามหลุดเข้า client bundle
import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createAdminClient } from "@/lib/supabase/admin";
import { guardScreenEntity } from "@/lib/shared/screenEntity";
import {
  LOGO_BUCKET,
  LOGO_PURPOSE_CAP,
  logoFileError,
  logoFileName,
  logoFilesToRemove,
  logoFolder,
  sniffLogoType,
  type LogoPurpose,
} from "@/lib/shared/logo";

/**
 * อัปโหลด/เก็บกวาดไฟล์โลโก้ใน bucket `branding` (D205)
 *
 * 🚨 ทำไมต้อง service role: role ของ migration สร้าง policy บน storage.objects ไม่ได้ (0127)
 *    ⇒ ไม่มีสิทธิ์เขียนสำหรับผู้ใช้ปกติเลย · server เป็นคนเขียนแทน **หลังตรวจเองครบ 3 ชั้น**:
 *    1. ด่านกิจการของจอ + สิทธิ์ของช่อง (`entity_guard` — cap เดียวกับปุ่มบันทึกของช่องนั้น)
 *    2. tenant มาจาก profiles ของผู้เรียก (ไม่รับจาก client)
 *    3. ชนิดไฟล์จากไบต์จริง + ขนาด (bucket ตรวจซ้ำอีกชั้น)
 */

/** tenant ของผู้ที่ล็อกอินอยู่ — null = อ่านไม่ได้/ไม่ผูก tenant (ห้ามเดา) */
async function callerTenant(db: SupabaseClient): Promise<string | null> {
  const { data: { user } } = await db.auth.getUser();
  if (!user) return null;
  const { data } = await db.from("profiles").select("tenant_id").eq("id", user.id).maybeSingle();
  return (data?.tenant_id as string | null) ?? null;
}

export async function uploadLogoFile(
  db: SupabaseClient,
  input: { entityId: string; purpose: LogoPurpose; file: File },
): Promise<{ ok: true; url: string } | { ok: false; error: string }> {
  const g = await guardScreenEntity(db, input.entityId, LOGO_PURPOSE_CAP[input.purpose]);
  if (g) return { ok: false, error: g };
  const tenantId = await callerTenant(db);
  if (!tenantId) return { ok: false, error: "อ่านข้อมูลบัญชีผู้ใช้ไม่ได้ — รีเฟรชหน้าแล้วลองใหม่" };

  const bytes = new Uint8Array(await input.file.arrayBuffer());
  const mime = sniffLogoType(bytes);
  const bad = logoFileError(bytes.length, mime);
  if (bad || !mime) return { ok: false, error: bad ?? "ไฟล์ไม่ใช่รูป" };

  const path = `${logoFolder(tenantId, input.entityId)}/${logoFileName(input.purpose, randomUUID(), mime)}`;
  const admin = createAdminClient();
  const { error } = await admin.storage.from(LOGO_BUCKET).upload(path, bytes, {
    contentType: mime,
    cacheControl: "31536000", // ชื่อไฟล์สุ่มใหม่ทุกครั้ง ⇒ แคชยาวได้ ไม่มีวันค้างรูปเก่า
    upsert: false,
  });
  if (error) {
    // bucket ยังไม่มี = migration 0127 ยังไม่ลง DB ก้อนนี้
    if (/bucket not found/i.test(error.message)) {
      return { ok: false, error: "ที่เก็บรูปยังไม่พร้อม (ระบบยังไม่ได้อัปเดตฐานข้อมูล) — ติดต่อผู้ดูแลระบบ หรือวางลิงก์รูปแทน" };
    }
    return { ok: false, error: `อัปโหลดไม่สำเร็จ — ${error.message}` };
  }
  return { ok: true, url: admin.storage.from(LOGO_BUCKET).getPublicUrl(path).data.publicUrl };
}

/**
 * ลบไฟล์ของช่อง `purpose` ที่ไม่ได้ใช้แล้ว (เรียก **หลังบันทึกลิงก์สำเร็จ** เท่านั้น)
 * ★ ล้มเงียบ — ไฟล์ค้างแค่กินที่ ไม่ทำให้อะไรพัง · ห้ามให้การเก็บกวาดทำการบันทึกที่สำเร็จแล้วกลายเป็น error
 * ★ ผู้เรียกต้องผ่านด่านกิจการ/สิทธิ์ของการบันทึกมาแล้ว (ที่นี่ใช้ tenant ของผู้เรียกเป็นโฟลเดอร์)
 */
export async function cleanupLogoFiles(
  db: SupabaseClient,
  input: { entityId: string; purpose: LogoPurpose; keepUrl: string | null },
): Promise<void> {
  try {
    const tenantId = await callerTenant(db);
    if (!tenantId) return;
    const folder = logoFolder(tenantId, input.entityId);
    const admin = createAdminClient();
    const { data } = await admin.storage.from(LOGO_BUCKET).list(folder, { limit: 100 });
    const names = logoFilesToRemove((data ?? []).map((f) => f.name), input.purpose, input.keepUrl);
    if (names.length) await admin.storage.from(LOGO_BUCKET).remove(names.map((n) => `${folder}/${n}`));
  } catch {
    // ดูเหตุผลด้านบน
  }
}
