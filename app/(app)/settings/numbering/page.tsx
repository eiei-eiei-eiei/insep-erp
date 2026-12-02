import { getDocNumberingSettings } from "../settings-data";
import { DocNumberingCard } from "../_components/DocNumberingCard";

/**
 * ตั้งค่า → เลขเอกสาร (D100)
 * `?bar=` / `?wht=` / `?prod=` / `?sales=` = กิจการที่การ์ดบาร์ / 50ทวิ / ผลิต / ขาย แสดงอยู่ (แยกกัน)
 * เลขขายนับแยกต่อกิจการ (D190 · `?sales=` ปริยาย = กิจการบนแถบบน) · batch/ล็อตนับแยกต่อกิจการ (D189)
 */
export default async function NumberingSettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ bar?: string; wht?: string; prod?: string; sales?: string }>;
}) {
  const sp = await searchParams;
  const { rows, entities, entityOf, modules } = await getDocNumberingSettings({ bar: sp.bar, wht: sp.wht, prod: sp.prod, sales: sp.sales });
  return <DocNumberingCard rows={rows} entities={entities} entityOf={entityOf} modules={modules} />;
}
