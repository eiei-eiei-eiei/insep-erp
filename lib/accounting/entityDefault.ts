/**
 * lib/accounting/entityDefault — ตัวเลือกกิจการของหน้าบัญชี ตั้งต้นตามแถบบน (ทาง Y เฟส 6 · Q3 · D193)
 *
 * บัญชี **ไม่ใช่** โมดูลที่ถูกล็อกตามกิจการ — RLS บัญชียังเป็น `my_entities()` (D120) ดู "ทุกกิจการ" ได้
 * แต่ค่าเริ่มต้นของตัวเลือก = กิจการที่เลือกบนแถบบน (เปิดหน้าบัญชีหลังสลับแถบบน = ได้กิจการเดียวกับโมดูลอื่น)
 * ★ บันทึกต้องเป็นกิจการเดียวเสมอ ("ทุกกิจการ" = ดูอย่างเดียว · ฟอร์มให้เลือกกิจการชัด ๆ — ของเดิม)
 */
export const ALL_ENTITIES = "ALL";

/**
 * กิจการเริ่มต้นของตัวเลือก — กิจการบนแถบบน ถ้าผู้ใช้เห็นกิจการนั้น · ไม่งั้นกิจการแรก (พฤติกรรมเดิม)
 * (แถบบนเลือกกิจการที่หน้าบัญชีไม่มีในลิสต์ไม่ได้จริง — my_current_entity() อยู่ในสิทธิ์เสมอ — กันไว้เผื่ออ่านพลาด)
 */
export function accountingDefaultEntity(entities: readonly { entity_id: string }[], screenEntity: string | null): string {
  if (screenEntity && entities.some((e) => e.entity_id === screenEntity)) return screenEntity;
  return entities[0]?.entity_id ?? "";
}

/**
 * กิจการที่ "บันทึกเข้า" เมื่อหน้าบัญชีเลือก "ทุกกิจการ" — ตั้งต้นเป็นกิจการบนแถบบน (เดิม = กิจการแรกตามรหัส)
 * ฟอร์มยังบังคับให้เห็น/เลือกกิจการชัด ๆ อยู่ (EntryTab ambiguous)
 */
export function accountingEntryEntity(
  selected: string,
  entities: readonly { entity_id: string }[],
  screenEntity: string | null,
): string {
  return selected === ALL_ENTITIES ? accountingDefaultEntity(entities, screenEntity) : selected;
}

/**
 * ข้อความบนจอเมื่อตัวเลือกของหน้าบัญชี ≠ แถบบน (ตัดสินที่นี่ · D84/D91) — null = ตรงกัน/ไม่ต้องบอก
 * บอกเพราะ: ส่วนที่อ่านข้อมูลโมดูลอื่น (ออเดอร์ค้างในลูกหนี้ · รายชื่อวัตถุดิบในฟอร์ม) ยังตามแถบบน
 */
export function accountingScopeNote(selected: string, screenEntity: { entityId: string; name: string } | null): string | null {
  if (!screenEntity || !selected || selected === screenEntity.entityId) return null;
  const what = selected === ALL_ENTITIES ? "ทุกกิจการ" : `กิจการ ${selected}`;
  return (
    `หน้าบัญชีกำลังดู${what} · แถบบนเลือก ${screenEntity.entityId} — ${screenEntity.name} อยู่ ` +
    `(ออเดอร์ขายค้างรับ และรายชื่อวัตถุดิบในฟอร์มบันทึก เป็นของกิจการบนแถบบน)`
  );
}
