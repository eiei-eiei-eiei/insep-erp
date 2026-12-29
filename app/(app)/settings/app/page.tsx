import { getAppDisplaySettings, getDateFormatSettings, getModuleEntitySettings } from "../settings-data";
import { AppDisplayCard } from "../_components/AppDisplayCard";
import { DateFormatCard } from "../_components/DateFormatCard";
import { ModuleEntityCard } from "../_components/ModuleEntityCard";
import { NavBarCard } from "../_components/NavBarCard";
import { showEntitySwitcher } from "@/lib/shared/entityWorkspace";
import { bangkokDateISO } from "@/lib/shared/datetime";

/** ตั้งค่า → แอป (D205 · เดิม "แบรนด์") — ค่าระดับลูกค้า ใช้ทุกกิจการ: หน้าตาแอป + รูปแบบวันที่ · ยกเว้นแถบล่างมือถือ = ของแต่ละคน (D246) */
export default async function AppSettingsPage() {
  const [display, dateFormats, modEnt] = await Promise.all([getAppDisplaySettings(), getDateFormatSettings(), getModuleEntitySettings()]);
  return (
    <div className="space-y-6">
      <AppDisplayCard current={display} />
      {/* D240 — มีกิจการเดียว = ไม่มีอะไรให้เลือก (เงื่อนไขเดียวกับตัวสลับบนแถบบน) */}
      {showEntitySwitcher(modEnt.entities) && (
        <ModuleEntityCard key={JSON.stringify(modEnt.defaults)} current={modEnt.defaults} entities={modEnt.entities} modules={modEnt.modules} />
      )}
      <NavBarCard />
      {/* ★ ส่ง "วันนี้" จาก server — ตัวอย่างบนการ์ดจะได้ตรงกันทั้ง SSR และเบราว์เซอร์ */}
      <DateFormatCard current={dateFormats} todayISO={bangkokDateISO()} nowISO={new Date().toISOString()} />
    </div>
  );
}
