import type { SupabaseClient } from "@supabase/supabase-js";
import { mapDbError } from "@/lib/shared/dbError";

/**
 * บันทึกแถวตั้งค่าเงินเดือนที่ใช้ "รหัส" เป็นคีย์ (ช่องกรอก · รายการเพิ่ม/หัก · ตัวแปร · ขาลงบัญชี)
 *
 * ทำไมยังต้องมีรหัส (ผู้ใช้ไม่ต้องคิดเอง · D72): มันคือคีย์ที่ของอื่นอ้างถึง —
 * `pay_components.variable_code` · `pay_components.input_keys[]` · `pay_post_legs.component_code`
 * และที่สำคัญกว่านั้นคือ **`payroll_items.inputs`/`computed` ที่แช่ไว้แล้วอ้างด้วยรหัสนี้**
 * 🚨 จึงสร้างรหัสให้เฉพาะ**ของใหม่**เท่านั้น · ของที่บันทึกแล้วห้ามเปลี่ยนรหัสเด็ดขาด
 *    (เปลี่ยนเมื่อไหร่ = งวดเก่าอ่านค่าที่แช่ไว้ไม่เจอ แล้วยอดกลายเป็น 0 เงียบ ๆ)
 *
 * 🚨 D245 — ของใหม่ต้อง `insert` ห้าม `upsert`: เดิมอ่านรหัสที่มีอยู่พลาด (หรือสองคนกดเพิ่มพร้อมกัน)
 *    ได้รหัสซ้ำกับของเดิม แล้ว upsert **เขียนทับรายการเดิม** ขึ้น "เพิ่มแล้ว" ตามปกติ
 */
export type CodedTable = "pay_inputs" | "pay_variables" | "pay_components" | "pay_post_legs";

const PREFIX: Record<CodedTable, string> = {
  pay_inputs: "in",
  pay_variables: "var",
  pay_components: "item",
  pay_post_legs: "leg",
};

/** รหัสถัดไปจากรหัสที่มีอยู่ — นับเฉพาะรหัสที่ขึ้นต้นด้วยคำของตาราง (รหัสที่ตั้งเอง/ย้ายมาไม่นับ) */
export function nextCodeOf(codes: readonly string[], prefix: string): string {
  let max = 0;
  for (const c of codes) {
    const m = /^([a-z_]+)(\d+)$/.exec(c);
    if (m && m[1] === prefix) max = Math.max(max, Number(m[2]));
  }
  return `${prefix}${max + 1}`;
}

/** ชนรหัสกันได้กี่รอบก่อนยอมแพ้ (คนกดพร้อมกันจริง ๆ ชนครั้งเดียวก็ได้เลขถัดไปแล้ว) */
const TRIES = 4;

/**
 * `code` ว่าง = เพิ่มใหม่ (หารหัสให้) · มีรหัส = แก้ของเดิม
 * คืนข้อความ error ภาษาไทย หรือ null เมื่อบันทึกแล้ว
 * ★ D192: รหัสไม่ซ้ำ "ในกิจการ" (PK พ่วงกิจการ · Q6) — กิจการอื่นใช้รหัสเดียวกันได้
 */
export async function saveCodedRow(
  db: SupabaseClient,
  o: { entity: string; table: CodedTable; code: string; row: Record<string, unknown> },
): Promise<string | null> {
  const code = o.code.trim();
  if (code) {
    const { error } = await db.from(o.table).upsert({ ...o.row, entity_id: o.entity, code });
    return error ? mapDbError(error) : null;
  }
  for (let i = 0; i < TRIES; i++) {
    const { data, error: readErr } = await db.from(o.table).select("code").eq("entity_id", o.entity);
    if (readErr) return `เพิ่มไม่สำเร็จ — อ่านรายการเดิมไม่ได้: ${mapDbError(readErr)}`;
    const next = nextCodeOf((data ?? []).map((r) => String((r as { code: string }).code ?? "")), PREFIX[o.table]);
    const { error } = await db.from(o.table).insert({ ...o.row, entity_id: o.entity, code: next });
    if (!error) return null;
    if (error.code !== "23505") return mapDbError(error);
    // 23505 = อีกคนเพิ่งได้รหัสนี้ไป → อ่านใหม่แล้วลองรหัสถัดไป
  }
  return "เพิ่มไม่สำเร็จ — มีคนเพิ่มรายการพร้อมกันอยู่ รอสักครู่แล้วกดใหม่";
}
