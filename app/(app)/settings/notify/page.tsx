import { getLineSettings } from "../settings-data";
import { LineCard } from "../_components/LineCard";
import { getTenantPlan } from "@/lib/shared/tenant-plan";
import { lineEventsFor } from "@/lib/shared/moduleScope";

export default async function NotifySettingsPage() {
  const [line, plan] = await Promise.all([getLineSettings(), getTenantPlan()]);
  const events = lineEventsFor(plan.modules);
  return (
    <div className="space-y-4">
      <LineCard current={line.central} events={events} />
      {/* D193 (Q10) — tenant ที่มี ≥ 2 กิจการ: กลุ่มแยกของกิจการที่เลือกบนแถบบน (ไม่ตั้ง = ใช้กลุ่มกลาง)
          🪤 key ตามกิจการ — สลับแถบบนแล้วช่องที่พิมพ์ค้างต้องไม่ติดไปกิจการใหม่ (D189) */}
      {line.entity && (
        <LineCard
          key={line.entity.entityId}
          current={line.entity}
          events={events}
          entity={{ entityId: line.entity.entityId, name: line.entity.name, colorIndex: line.entity.colorIndex }}
        />
      )}
    </div>
  );
}
