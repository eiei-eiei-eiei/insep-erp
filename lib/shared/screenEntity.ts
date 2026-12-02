/**
 * lib/shared/screenEntity — "กิจการของจอ" ฝั่ง server (ทาง Y เฟส 2 · D189)
 *
 * ทุกหน้าของโมดูลที่ทำตามกิจการที่เลือก (ENTITY_SCOPED_MODULES) ทำแบบเดียวกัน:
 *   1. page.tsx อ่าน `my_current_entity()` ตอน render → ส่งลงจอเป็น "กิจการของจอ"
 *   2. ทุกปุ่มบันทึกส่งกิจการของจอกลับมากับ action (ไม่ใช่ให้ server คิดเอง)
 *   3. action เรียก `guardScreenEntity()` ก่อนเขียนตรงเข้าตาราง / RPC ส่ง `p_entity` ไปให้ entity_guard ใน DB
 *
 * 🚨 ทำไมต้องส่งจากจอ ไม่ให้ server อ่าน my_current_entity() เอง:
 *    แท็บที่ค้างจอกิจการ A ขณะอีกแท็บสลับเป็น B — ถ้า server อ่านเองจะได้ B แล้ว **บันทึกลง B เงียบ ๆ**
 *    ส่งจากจอ = DB เห็นว่า A ≠ B แล้วบล็อกพร้อมบอกให้รีเฟรช (Q8 · D187)
 * 🚨 ทำไมต้องเรียก guard ก่อน update/delete ตรง: RLS ปัดแถวของกิจการอื่นทิ้งเงียบ ๆ ⇒ ได้ 0 แถว ไม่มี error
 *    แล้วจอขึ้น "ลบแล้ว" ทั้งที่ไม่ได้ลบอะไร
 * 🔒 ไม่ใช่ด่านความปลอดภัย (ด่านจริงคือ RLS + entity_guard ใน DB) — เป็นตัวบอกผู้ใช้ให้ตรงเรื่อง
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { mapDbError } from "./dbError";
import { entityColorIndex, sanitizeEntityId, type EntityOption } from "./entityWorkspace";

/** กิจการของจอ — ส่งจาก page.tsx ลงคอมโพเนนต์ */
export type ScreenEntity = {
  entityId: string;
  name: string;
  /** ลำดับสีประจำกิจการ (chartColor) — ตรงกับจุดสีบนตัวสลับแถบบน */
  colorIndex: number;
};

/**
 * อ่าน "กิจการที่เลือกอยู่" ตอน render หน้า — null = ผู้ใช้ไม่มีสิทธิ์กิจการใดเลย (D120 array ว่าง)
 * 🚨 D89: อ่านไม่ได้ ≠ ไม่มีกิจการ ⇒ error โยนทิ้ง (หน้าโชว์ LoadError แทนจอว่าง)
 */
export async function readScreenEntity(db: SupabaseClient): Promise<ScreenEntity | null> {
  const [cur, ents] = await Promise.all([
    db.rpc("my_current_entity"),
    db.from("entities").select("entity_id, name").order("entity_id"),
  ]);
  if (cur.error) throw new Error(`อ่านกิจการที่เลือกอยู่ไม่สำเร็จ: ${mapDbError(cur.error)}`);
  if (ents.error) throw new Error(`อ่านรายชื่อกิจการไม่สำเร็จ: ${mapDbError(ents.error)}`);
  const id = sanitizeEntityId(cur.data as string | null);
  if (!id) return null;
  const list = (ents.data ?? []) as EntityOption[];
  return {
    entityId: id,
    name: list.find((e) => e.entity_id === id)?.name ?? id,
    colorIndex: entityColorIndex(list, id),
  };
}

/**
 * ด่านก่อนเขียน: กิจการของจอยังเป็นกิจการที่เลือกอยู่ + มีสิทธิ์ `cap` ไหม
 * คืนข้อความไทยเมื่อไม่ผ่าน (ข้อความจาก entity_guard ใน DB — ฝาแฝด ENTITY_MISMATCH_HINT) · ผ่าน = null
 */
export async function guardScreenEntity(
  db: SupabaseClient,
  entityId: string | null | undefined,
  cap: string,
): Promise<string | null> {
  const id = sanitizeEntityId(entityId);
  if (!id) return "ไม่รู้ว่าหน้านี้เป็นของกิจการไหน — รีเฟรชหน้านี้ก่อนบันทึก";
  const { error } = await db.rpc("entity_guard", { p_entity: id, p_cap: cap });
  return error ? mapDbError(error) : null;
}
