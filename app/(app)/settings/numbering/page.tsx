import { getDocNumberingSettings } from "../settings-data";
import { DocNumberingCard } from "../_components/DocNumberingCard";

/**
 * ตั้งค่า → เลขเอกสาร (D100)
 * 🔁 D204 — ทุกกลุ่มเป็นของกิจการบนแถบบน (เลิกตัวเลือกต่อการ์ด + `?bar=&wht=&prod=&sales=`)
 *    key ตามแถบบน ⇒ สลับแล้วป๊อปอัพแก้ที่เปิดค้างปิด ไม่ไปบันทึกเข้ากิจการเก่า (D189)
 */
export default async function NumberingSettingsPage() {
  const { rows, entities, current, modules } = await getDocNumberingSettings();
  if (!current) {
    return (
      <div className="rounded-lg bg-warn-bg px-3 py-2 text-sm text-warn">
        บัญชีนี้ยังไม่มีสิทธิ์กิจการใดเลย — ให้เจ้าของกิจการเพิ่มสิทธิ์ที่ ตั้งค่า → ผู้ใช้
      </div>
    );
  }
  return <DocNumberingCard key={current.entityId} rows={rows} multiEntity={entities.length > 1} current={current} modules={modules} />;
}
