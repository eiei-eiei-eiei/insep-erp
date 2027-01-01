import type { SupabaseClient } from "@supabase/supabase-js";
import { mapDbError } from "@/lib/shared/dbError";

/**
 * บันทึกทะเบียนฝั่งผลิต (วัตถุดิบ · ภาชนะ · สินค้า) — รหัสเป็นคีย์ที่ **ผู้ใช้ตั้งเอง**
 *
 * 🚨 D251 — ของใหม่ต้อง `insert` ห้าม `upsert` (กติกาเดียวกับ `saveCodedRow` ของเงินเดือน · D245):
 *    เดิมพิมพ์รหัสซ้ำแล้วกด "+ เพิ่ม" ⇒ **ชื่อ/ดีกรี/ขนาดขวดของรายการเดิมถูกเขียนทับเงียบ ๆ** ขึ้น "เพิ่มแล้ว"
 *    แล้วรายการรับ/บรรจุ/ฟอร์ม ภส. ที่อ้างรหัสนั้นกลายเป็นของอีกอย่างทั้งหมด
 */
export const MASTER_TABLES = {
  materials: { pk: "material_id", name: "name" },
  containers: { pk: "container_id", name: "container_type" },
  products: { pk: "product_id", name: "name" },
} as const;
export type MasterTable = keyof typeof MASTER_TABLES;

const s = (v: unknown) => String(v ?? "").trim();

/** รหัสซ้ำ — บอกว่ารหัสนี้เป็นของอะไรอยู่ + ทางไปต่อ (D83) */
export function dupCodeText(code: string, name: string): string {
  return `รหัส "${code}" มีอยู่แล้ว${name ? ` (${name})` : ""} — ใช้รหัสอื่น หรือกดแก้ไขที่รายการเดิม`;
}
/** ชื่อซ้ำ — วัตถุดิบห้ามชื่อซ้ำในกิจการเดียวกัน (การรับเข้าจับคู่ด้วยชื่อ) */
export function dupNameText(name: string, code: string): string {
  return `ชื่อ "${name}" มีอยู่แล้ว (รหัส ${code}) — ใช้ชื่ออื่น หรือกดแก้ไขที่รายการเดิม`;
}

/** คืนข้อความ error ภาษาไทย หรือ null เมื่อบันทึกแล้ว · ★ ผู้เรียกต้องผ่านด่านกิจการของจอก่อน */
export async function saveMasterRow(
  db: SupabaseClient,
  o: { entity: string; table: MasterTable; row: Record<string, unknown>; isNew: boolean },
): Promise<string | null> {
  const { pk, name } = MASTER_TABLES[o.table];
  const code = s(o.row[pk]), label = s(o.row[name]);
  if (!code) return "ต้องระบุรหัส";
  // ★ D189 — PK = (tenant, กิจการ, รหัส) · entity ใส่ทับท้ายเสมอ ห้ามเชื่อค่าที่มากับ row
  const row = { ...o.row, entity_id: o.entity };
  const { error } = o.isNew ? await db.from(o.table).insert(row) : await db.from(o.table).upsert(row);
  if (!error) return null;
  if (error.code !== "23505") return mapDbError(error);
  // ซ้ำที่รหัสหรือที่ชื่อ — ดูของเดิมเพื่อบอกให้ตรง (อ่านไม่ได้ก็ยังบอกว่าซ้ำ ไม่เดาว่าซ้ำกับอะไร)
  const same = (col: string, v: string) => db.from(o.table).select(`${pk}, ${name}`).eq("entity_id", o.entity).eq(col, v).limit(1);
  const read = async (col: string, v: string) => {
    const r = await same(col, v);
    return r.error ? null : ((r.data ?? [])[0] as unknown as Record<string, unknown> | undefined) ?? null;
  };
  if (o.isNew) {
    const hit = await read(pk, code);
    if (hit) return dupCodeText(code, s(hit[name]));
  }
  const byName = label ? await read(name, label) : null;
  if (byName && s(byName[pk]) !== code) return dupNameText(label, s(byName[pk]));
  return mapDbError(error);
}
