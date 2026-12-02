import { getDocNumberingSettings } from "../settings-data";
import { DocNumberingCard } from "../_components/DocNumberingCard";

/**
 * ตั้งค่า → เลขเอกสาร (D100)
 * `?bar=` / `?wht=` / `?prod=` = กิจการที่การ์ดบาร์ / การ์ด 50ทวิ / การ์ดผลิต แสดงอยู่ (แยกกัน)
 * เอกสารขายออกในนามกิจการเดียวเสมอ (จนเฟส 3) · batch/ล็อตนับแยกต่อกิจการ (D189)
 */
export default async function NumberingSettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ bar?: string; wht?: string; prod?: string }>;
}) {
  const sp = await searchParams;
  const { rows, entities, entityOf, modules } = await getDocNumberingSettings({ bar: sp.bar, wht: sp.wht, prod: sp.prod });
  return <DocNumberingCard rows={rows} entities={entities} entityOf={entityOf} modules={modules} />;
}
