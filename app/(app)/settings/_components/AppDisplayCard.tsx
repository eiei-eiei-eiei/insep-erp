"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { saveAppDisplayAction } from "../actions";
import { BRAND_COLORS, type BrandColor, type ColorMode } from "@/lib/shared/branding";
import { Field, Help, MissingHint, SaveButton, Select, TextInput, useSaver } from "@/lib/shared/ui";
import { SettingsCard } from "@/lib/shared/settings";
import { useUnsaved } from "@/lib/shared/pageGuardHost";
import { formDiffers } from "@/lib/shared/pageGuards";

/**
 * หน้าตาแอป (เดิม "แบรนด์ของกิจการ" D43) — ชื่อบนแถบเมนู · โหมดเริ่มต้น · โทนสีของแอป
 * ค่าเก็บใน app_settings ระดับลูกค้า (ทุกกิจการเห็นเหมือนกัน) → อัปเดตแอปกี่รอบก็ไม่หาย
 *
 * 🔁 D205 — เปลี่ยนชื่อจาก "แบรนด์" เป็น "แอป": สีให้เลือกจากชุดที่จำกัด (ตรวจแล้วว่าอ่านออกทั้ง 2 โหมด)
 *    เรียก "สีแบรนด์" แล้วแปลก เพราะสีแบรนด์จริงของลูกค้าอาจไม่อยู่ในชุด ⇒ "โทนสีของแอป"
 *    โลโก้ย้ายไป ตั้งค่า → กิจการ (แยกต่อกิจการ · entities.logo_url)
 *
 * ★ สีสถานะ (เขียว/เหลือง/แดง) ไม่มีให้ตั้งโดยตั้งใจ — ต้องแปลเหมือนกันทุกกิจการ
 * ★ key ใน DB ยังเป็น brand_name / brand_color (ไม่ย้ายข้อมูล — แค่คำบนจอ)
 */
export function AppDisplayCard({
  current,
}: {
  current: { name: string; color: BrandColor; defaultMode: ColorMode };
}) {
  const router = useRouter();
  const { pending, run } = useSaver();
  const [name, setName] = useState(current.name);
  const [color, setColor] = useState<BrandColor>(current.color);
  const [mode, setMode] = useState<ColorMode>(current.defaultMode);
  // D173 — `current` มาจาก server · อัปเดตเองหลัง router.refresh() ⇒ บันทึกแล้วเตือนหาย
  useUnsaved(
    formDiffers({ name, color, mode }, { name: current.name, color: current.color, mode: current.defaultMode }),
    "หน้าตาแอป",
  );

  function save() {
    run(
      () => saveAppDisplayAction({ name: name.trim(), color, defaultMode: mode }),
      "บันทึกหน้าตาแอปแล้ว",
      () => router.refresh(),
    );
  }

  return (
    <SettingsCard
      title="หน้าตาแอป"
      help={<>
        ใช้กับทุกคนและทุกกิจการในระบบนี้ · โลโก้ตั้งแยกต่อกิจการที่ ตั้งค่า → กิจการ ·
        สีสถานะ (เขียว = ปกติ · เหลือง = ค้าง · แดง = ผิดพลาด) ตั้งค่าไม่ได้โดยตั้งใจ —
        ต้องแปลเหมือนกันทุกกิจการเวลาสอนงานหรือแก้ปัญหาทางโทรศัพท์
      </>}
    >
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label="ชื่อที่แสดงบนแถบเมนู">
          <TextInput value={name} onChange={(e) => setName(e.target.value)} placeholder="เช่น ร้านของฉัน" />
        </Field>
        <Field label="โหมดเริ่มต้นเมื่อเปิดแอปครั้งแรก">
          <Select value={mode} onChange={(e) => setMode(e.target.value as ColorMode)}>
            <option value="light">สว่าง</option>
            <option value="dark">มืด</option>
          </Select>
        </Field>
        <div className="sm:col-span-2">
          <span className="mb-1 flex items-center gap-1.5 text-xs font-medium tracking-wide text-muted">
            โทนสีของแอป
            <Help>
              สีของปุ่ม แถบเมนู และตัวเน้นทั้งแอป · แต่ละโทนมีค่าคู่ สว่าง/มืด ที่ตรวจแล้วว่าอ่านออกทั้งสองโหมด —
              จึงเลือกจากลิสต์ ไม่ใช่กรอกรหัสสีเอง
            </Help>
          </span>
          <div className="flex flex-wrap gap-2">
            {BRAND_COLORS.map((c) => (
              <button
                key={c.key}
                type="button"
                onClick={() => setColor(c.key)}
                aria-pressed={color === c.key}
                className={`flex items-center gap-2 rounded-full border px-3 py-2 text-sm transition ${
                  color === c.key ? "border-ink font-semibold text-ink" : "border-line text-muted hover:bg-raised"
                }`}
              >
                <span className="h-4 w-4 shrink-0 rounded-full border border-line" style={{ background: c.swatch }} />
                {c.label}
              </button>
            ))}
          </div>
        </div>
      </div>
      <div className="mt-4">
        <SaveButton pending={pending} onClick={save} disabled={!name.trim()}>
          บันทึกหน้าตาแอป
        </SaveButton>
        <MissingHint checks={[{ label: "ชื่อที่แสดงบนแถบเมนู", ok: !!name.trim() }]} />
      </div>
    </SettingsCard>
  );
}
