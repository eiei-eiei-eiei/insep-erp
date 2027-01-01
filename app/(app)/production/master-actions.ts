"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { guardScreenEntity } from "@/lib/shared/screenEntity";
import { MASTER_TABLES, saveMasterRow, type MasterTable } from "@/lib/production/masterSave";

export type MasterResult = { ok: boolean; error?: string };

/** whitelist ตาราง (กัน table name หลุด) — ชื่อที่มาจาก client ต้องอยู่ในทะเบียนนี้เท่านั้น */
const isMaster = (t: string): t is MasterTable => Object.prototype.hasOwnProperty.call(MASTER_TABLES, t);

/**
 * เพิ่ม/แก้ 1 แถว — 🚨 D251: `isNew` = insert (รหัสซ้ำ = ไม่บันทึก) · แก้ = upsert by pk
 *
 * ★ D189 (ทาง Y Q1): ทะเบียนแยกต่อกิจการ — PK = (tenant_id, entity_id, รหัส)
 *   ⇒ ต้องส่ง entity_id ของจอไปใน payload เสมอ (ไม่มีค่าปริยายแล้ว) · upsert อนุมาน on conflict จาก PK ใหม่เอง
 *   🚨 ห้ามรับ entity_id จาก row ที่ client ส่งมา — เขียนทับด้วยกิจการของจอที่ผ่านด่านแล้วเท่านั้น
 */
export async function saveMaster(
  entityId: string,
  table: MasterTable,
  row: Record<string, unknown>,
  isNew: boolean,
): Promise<MasterResult> {
  if (!isMaster(table)) return { ok: false, error: "ไม่รู้จักทะเบียนนี้" };
  const supabase = await createClient();
  const err = await guardScreenEntity(supabase, entityId, "prod.write");
  if (err) return { ok: false, error: err };
  const error = await saveMasterRow(supabase, { entity: entityId, table, row, isNew });
  if (error) return { ok: false, error };
  revalidatePath("/production");
  return { ok: true };
}

/**
 * ลบ — ถ้ามี log/สต็อกอ้างอยู่ FK จะห้ามลบ → ข้อความชัดเจน
 * ★ D189: รหัสเดียวกันมีได้หลายกิจการแล้ว ⇒ ลบด้วย (รหัส + กิจการของจอ) เท่านั้น
 *   + ด่านก่อน — RLS ปัดแถวของกิจการอื่นทิ้งเงียบ ๆ (0 แถว ไม่มี error) แล้วจอจะขึ้น "ลบแล้ว"
 */
export async function deleteMaster(
  entityId: string,
  table: MasterTable,
  id: string,
): Promise<MasterResult> {
  if (!isMaster(table)) return { ok: false, error: "ไม่รู้จักทะเบียนนี้" };
  const { pk } = MASTER_TABLES[table];
  const supabase = await createClient();
  const err = await guardScreenEntity(supabase, entityId, "prod.write");
  if (err) return { ok: false, error: err };
  // ★ D227 (0133) — สินค้าลบผ่าน RPC: แถวสต็อกยอด 0 (ไม่มีประวัติ) ลบจากแอปตรง ๆ ไม่ได้ (stock_product
  //   ไม่มี policy เขียน) ⇒ เคยติด FK ตลอดไป · RPC ด่าน entity_guard + บอกว่าติดอะไร/ไปแก้ที่ไหน (D83)
  if (table === "products") {
    const { error } = await supabase.rpc("fn_delete_product", { p_entity: entityId, p_product_id: id });
    if (error) return { ok: false, error: error.message };
    revalidatePath("/production");
    return { ok: true };
  }
  const { error } = await supabase.from(table).delete().eq(pk, id).eq("entity_id", entityId);
  if (error) {
    const msg = /foreign key|violates|referenced/i.test(error.message)
      ? "ลบไม่ได้ — มีรายการ (log/สต็อก/เมนูขาย) ใช้ข้อมูลนี้อยู่ · ให้ลบรายการที่อ้างอิงก่อน"
      : error.message;
    return { ok: false, error: msg };
  }
  revalidatePath("/production");
  return { ok: true };
}
