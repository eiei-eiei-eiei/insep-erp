import { createClient } from "@/lib/supabase/server";
import { readScreenEntity } from "@/lib/shared/screenEntity";
import { getTenantPlan } from "@/lib/shared/tenant-plan";
import { mustRead } from "@/lib/shared/dbError";
import { importKindsFor, importSources } from "@/lib/shared/entityImport";
import { ImportCard } from "../_components/ImportCard";

/**
 * ตั้งค่า → นำเข้าจากอีกกิจการ (ทาง Y เฟส 7 · D194 · สเปกส่วนที่ 8)
 * ★ ปลายทาง = กิจการบนแถบบนเสมอ (ไม่ให้เลือกปลายทางบนจอ — สเปก 8.1) · key ตามกิจการ (D189)
 * ★ main เท่านั้น — layout ของ /settings กันแล้ว + DB บังคับซ้ำ (entity_guard cap admin)
 */
export default async function ImportSettingsPage() {
  const supabase = await createClient();
  const [screen, ents, plan] = await Promise.all([
    readScreenEntity(supabase),
    supabase.from("entities").select("entity_id, name").order("entity_id"),
    getTenantPlan(),
  ]);
  const entities = mustRead(ents, "รายชื่อกิจการ") as { entity_id: string; name: string }[];
  if (!screen) {
    return <p className="rounded-lg border border-line bg-card p-4 text-sm text-ink">บัญชีของคุณยังไม่มีสิทธิ์เข้ากิจการใดเลย</p>;
  }
  const sources = importSources(entities, screen.entityId);
  if (sources.length === 0) {
    return (
      <p className="rounded-lg border border-line bg-card p-4 text-sm text-muted">
        มีกิจการเดียว — ไม่มีกิจการอื่นให้นำเข้า (เมนูนี้ใช้เมื่อมีหลายโรง/หลายบริษัท: คัดลอกของตั้งต้นจากกิจการหนึ่งไปอีกกิจการ)
      </p>
    );
  }
  const kinds = importKindsFor(plan.modules);
  return <ImportCard key={screen.entityId} entity={screen} sources={sources} kinds={kinds} />;
}
