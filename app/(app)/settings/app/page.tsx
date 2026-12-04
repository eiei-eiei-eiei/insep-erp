import { getAppDisplaySettings, getDateFormatSettings } from "../settings-data";
import { AppDisplayCard } from "../_components/AppDisplayCard";
import { DateFormatCard } from "../_components/DateFormatCard";
import { bangkokDateISO } from "@/lib/shared/datetime";

/** ตั้งค่า → แอป (D205 · เดิม "แบรนด์") — ค่าระดับลูกค้า ใช้ทุกกิจการ: หน้าตาแอป + รูปแบบวันที่ */
export default async function AppSettingsPage() {
  const [display, dateFormats] = await Promise.all([getAppDisplaySettings(), getDateFormatSettings()]);
  return (
    <div className="space-y-6">
      <AppDisplayCard current={display} />
      {/* ★ ส่ง "วันนี้" จาก server — ตัวอย่างบนการ์ดจะได้ตรงกันทั้ง SSR และเบราว์เซอร์ */}
      <DateFormatCard current={dateFormats} todayISO={bangkokDateISO()} nowISO={new Date().toISOString()} />
    </div>
  );
}
