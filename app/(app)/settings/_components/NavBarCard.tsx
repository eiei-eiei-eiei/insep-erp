"use client";

import { useState } from "react";
import { barSizeLabel, type NavKey } from "@/lib/shared/navBar";
import { PageIcon } from "@/lib/shared/pageIcons";
import { Button } from "@/lib/shared/page";
import { SettingsCard } from "@/lib/shared/settings";
import { NavEditor } from "../../_components/NavEditor";
import { useBar, useShell } from "../../_components/shell";

/**
 * แถบล่างบนมือถือ (D246) — ทางเข้าที่สองของการจัดแถบ (ทางแรก = กดค้างที่แถบ)
 * ★ เป็นของผู้ใช้แต่ละคน ไม่ใช่ค่าของกิจการ — ต้องบอกบนการ์ด เพราะการ์ดอื่นในหน้านี้มีผลกับทุกคน
 */
export function NavBarCard() {
  const { apps, prefsFailed } = useShell();
  const [editing, setEditing] = useState<NavKey | null>(null);
  return (
    <SettingsCard
      title="แถบล่างบนมือถือ"
      help={<>
        <span className="block">เลือกว่าหน้าไหนอยู่บนแถบล่างของแต่ละแอป และแถบมีกี่ช่อง · หน้าที่เหลืออยู่ในปุ่ม เพิ่มเติม</span>
        <span className="mt-1 block">บนมือถือกดค้างที่แถบล่างก็จัดได้เลย — พนักงานที่เข้าหน้านี้ไม่ได้ใช้วิธีนั้น</span>
      </>}
    >
      <p className="mb-2 text-sm text-muted">แต่ละคนจัดของตัวเอง ไม่กระทบคนอื่น</p>
      {prefsFailed && <p className="mb-2 rounded-lg bg-warn-bg px-3 py-2 text-sm text-warn">อ่านแถบที่เคยจัดไว้ไม่ได้ — ที่เห็นคือค่าเริ่มต้น</p>}
      <div className="divide-y divide-line-soft">
        {apps.map((a) => <AppRow key={a.key} navKey={a.key} label={a.label} onEdit={() => setEditing(a.key)} />)}
      </div>
      {editing && <NavEditor navKey={editing} onClose={() => setEditing(null)} />}
    </SettingsCard>
  );
}

function AppRow({ navKey, label, onEdit }: { navKey: NavKey; label: string; onEdit: () => void }) {
  const { layout } = useBar(navKey);
  return (
    <div className="flex items-center gap-3 py-2">
      <div className="min-w-0 flex-1">
        <div className="text-sm font-medium text-ink">{label} <span className="font-normal text-faint">{barSizeLabel(layout.size)}</span></div>
        <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted">
          {layout.onBar.map((p) => (
            <span key={p.id} className="inline-flex items-center gap-1 whitespace-nowrap"><PageIcon name={p.icon} size={14} className="text-brand" />{p.short}</span>
          ))}
        </div>
      </div>
      <Button size="sm" onClick={onEdit} aria-label={`จัดแถบล่างของ${label}`}>จัดแถบ</Button>
    </div>
  );
}
