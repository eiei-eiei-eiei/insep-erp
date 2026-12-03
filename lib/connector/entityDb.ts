import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { mapDbError } from "@/lib/shared/dbError";
import { sanitizeEntityId } from "@/lib/shared/entityWorkspace";
import type { ConnectorMe } from "./session";

/**
 * บริบทของเครื่องมือ connector (ใช้ร่วม tools.ts + salesTools.ts — แยกไฟล์กัน import วน)
 * @param entityDb D193 — client คนเดิมที่แนบ header กิจการ (ไม่ส่ง = สั่งกิจการอื่นในแชทไม่ได้ — เทสเก่า/เส้นทางที่ยังไม่ต่อ)
 */
export type Ctx = { db: SupabaseClient; me: ConnectorMe; entityDb?: (entityId: string) => SupabaseClient };

export type EntityDb = { db: SupabaseClient; entity: { id: string; name: string } };

/** ข้อความเมื่อขอกิจการที่ผู้ใช้ไม่มีสิทธิ์/ไม่มีอยู่ — บอกรหัสที่ใช้ได้ (Claude จะได้ถามผู้ใช้ถูก) */
export function unknownEntityText(asked: string, me: Pick<ConnectorMe, "entities">): string {
  const list = me.entities.map((e) => `${e.entity_id} (${e.name})`).join(", ") || "(ไม่มี)";
  return `ไม่พบกิจการ ${asked} ในสิทธิ์ของบัญชีนี้ — ใช้ได้: ${list}`;
}

/**
 * client + กิจการที่เครื่องมือฝั่ง "ทำตามกิจการที่เลือก" (ขาย · รับวัตถุดิบ) จะใช้ (ทาง Y Q14 · D193)
 *
 * · ไม่ระบุกิจการ ⇒ กิจการล่าสุดที่ผู้ใช้เลือกบนแถบบนของแอป (my_current_entity ตกชั้น profiles.last_entity_id)
 * · ระบุกิจการ (ผู้ใช้สั่งในแชท) ⇒ client ที่แนบ header กิจการนั้น — ต้องอยู่ใน my_entities() (รายชื่อกิจการที่ RLS ให้เห็น)
 *
 * 🚨 header ไม่ใช่ด่าน: กิจการนอกสิทธิ์ถูก my_current_entity() **ข้ามไปชั้นถัดไปเงียบ ๆ** (= กิจการล่าสุด)
 *    ⇒ ถามซ้ำแล้วต้องได้กิจการที่ขอเป๊ะ ไม่งั้นหยุด (ไม่งั้นขาย/ลงของเข้ากิจการที่ผู้ใช้ไม่ได้สั่งเงียบ ๆ)
 * 🚨 D89: อ่านไม่ได้/ไม่มีสิทธิ์กิจการใดเลย = หยุด (ห้ามเดากิจการหลัก)
 */
export async function entityDbFor(ctx: Ctx, asked?: string | null): Promise<EntityDb | string> {
  const raw = (asked ?? "").trim();
  let db = ctx.db;
  if (raw) {
    const id = sanitizeEntityId(raw);
    if (!id || !ctx.me.entities.some((e) => e.entity_id === id)) return unknownEntityText(raw, ctx.me);
    if (!ctx.entityDb) return "การเชื่อมต่อนี้สั่งทำในกิจการอื่นไม่ได้ — ให้ผู้ใช้สลับกิจการบนแถบบนในแอปก่อน แล้วสั่งใหม่";
    db = ctx.entityDb(id);
  }
  const cur = await db.rpc("my_current_entity");
  if (cur.error) return "อ่านกิจการที่เลือกอยู่ไม่สำเร็จ: " + mapDbError(cur.error);
  const id = String(cur.data ?? "");
  if (!id) return "บัญชีนี้ยังไม่มีสิทธิ์เข้ากิจการใดเลย — ให้เจ้าของเปิดสิทธิ์กิจการที่ ตั้งค่า → ผู้ใช้";
  if (raw && id !== raw) return unknownEntityText(raw, ctx.me);
  return { db, entity: { id, name: ctx.me.entities.find((e) => e.entity_id === id)?.name ?? id } };
}
