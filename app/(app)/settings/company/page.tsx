import { getCompanySettings } from "../settings-data";
import { CompanyCard } from "../_components/CompanyCard";
import { getTenantPlan } from "@/lib/shared/tenant-plan";
import { companySectionsFor } from "@/lib/shared/moduleScope";

export default async function CompanySettingsPage() {
  const [{ entities, current, revenueAccountName, cashAccountName, accounts }, plan] = await Promise.all([
    getCompanySettings(),
    getTenantPlan(),
  ]);

  if (entities.length === 0 || !current) {
    return (
      <div className="rounded-lg bg-warn-bg px-3 py-2 text-sm text-warn">
        ยังไม่มีข้อมูลกิจการ (entities) — ติดต่อผู้ดูแลระบบเพื่อเปิดกิจการก่อน
      </div>
    );
  }
  return (
    <CompanyCard
      // D204 — ข้อมูลกิจการ = กิจการบนแถบบน · สลับแถบบน (ไม่ remount) แล้วฟอร์มต้องเริ่มใหม่ ไม่ค้างค่ากิจการเก่า (D189)
      key={current.entityId}
      sections={companySectionsFor(plan.modules)}
      entities={entities}
      current={current}
      revenueAccountName={revenueAccountName}
      cashAccountName={cashAccountName}
      accounts={accounts}
    />
  );
}
