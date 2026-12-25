"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { saveModuleEntitiesAction } from "../actions";
import type { ModuleEntities } from "@/lib/shared/moduleEntity";
import { entityLabel, type EntityOption } from "@/lib/shared/entityWorkspace";
import { MODULE_LABEL, type ModuleKey } from "@/lib/shared/workspaces";
import { Field, SaveButton, Select, useSaver } from "@/lib/shared/ui";
import { SettingsCard } from "@/lib/shared/settings";
import { useUnsaved } from "@/lib/shared/pageGuardHost";

/**
 * กิจการเริ่มต้นของแต่ละแอป (D240) — เข้าแอปไหนให้เริ่มที่กิจการไหน
 *
 * ★ นี่ไม่ใช่ตัวเลือกกิจการตัวที่ 2 (ขัด D203/D204) — ตั้งแค่ "จุดเริ่มต้น" · กิจการที่กำลังทำงานยังเลือกที่แถบบนที่เดียว
 * ★ โชว์เฉพาะแอปที่ซื้อไว้ (D133) · กิจการเดียว = page ไม่แสดงการ์ด
 */
export function ModuleEntityCard({
  current,
  entities,
  modules,
}: {
  current: ModuleEntities;
  entities: EntityOption[];
  modules: ModuleKey[];
}) {
  const router = useRouter();
  const { pending, run } = useSaver();
  const [picked, setPicked] = useState<ModuleEntities>(current);
  const dirty = modules.some((m) => (picked[m] ?? "") !== (current[m] ?? ""));
  useUnsaved(dirty, "กิจการเริ่มต้นของแต่ละแอป");

  function save() {
    const input = Object.fromEntries(modules.map((m) => [m, picked[m] ?? ""]));
    run(() => saveModuleEntitiesAction(input), "บันทึกกิจการเริ่มต้นแล้ว", () => router.refresh());
  }

  return (
    <SettingsCard
      title="กิจการเริ่มต้นของแต่ละแอป"
      help={<>
        <span className="block">เข้าแอปที่ตั้งไว้เมื่อไร จะเริ่มที่กิจการนั้นเสมอ — สลับเป็นกิจการอื่นบนแถบบนได้ และอยู่จนกว่าจะออกจากแอปนั้น</span>
        <span className="mt-1 block">แอปที่ไม่กำหนด ใช้กิจการที่เลือกล่าสุดบนแถบบนร่วมกัน</span>
        <span className="mt-1 block">ผู้ใช้ที่ไม่มีสิทธิ์ในกิจการที่ตั้งไว้ จะได้กิจการของตัวเองตามเดิม</span>
        <span className="mt-1 block">Claude ในแชทใช้ค่านี้ด้วย เมื่อไม่ได้บอกว่าให้ทำในกิจการไหน</span>
      </>}
    >
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        {modules.map((m) => {
          const v = picked[m] ?? "";
          const gone = v !== "" && !entities.some((e) => e.entity_id === v);
          return (
            <Field key={m} label={MODULE_LABEL[m]}>
              <Select value={v} onChange={(e) => setPicked({ ...picked, [m]: e.target.value || undefined })}>
                <option value="">ไม่กำหนด</option>
                {gone && <option value={v}>{v} — ไม่พบกิจการนี้แล้ว</option>}
                {entities.map((e) => (
                  <option key={e.entity_id} value={e.entity_id}>{entityLabel(entities, e.entity_id)}</option>
                ))}
              </Select>
            </Field>
          );
        })}
      </div>
      <div className="mt-4">
        <SaveButton pending={pending} onClick={save} disabled={!dirty}>บันทึกกิจการเริ่มต้น</SaveButton>
        {dirty && <p className="mt-2 text-xs text-warn">ยังไม่ได้บันทึก — กด บันทึกกิจการเริ่มต้น ก่อน จึงจะมีผล</p>}
      </div>
    </SettingsCard>
  );
}
