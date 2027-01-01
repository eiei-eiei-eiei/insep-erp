"use client";

/**
 * ประวัติเชื่อมระบบบนมือถือ (D251) — แตะ = ดูรายละเอียดเต็ม · ชิป "ล้มเหลว" หาแถวที่ต้องตามได้เลย
 * ข้อมูลอยู่ `SyncHistoryTab` — ไฟล์นี้แค่วาง
 */
import { useState } from "react";
import { Empty, Modal, ModalCancel } from "@/lib/shared/ui";
import { Group, InfoLine } from "@/lib/shared/phoneBits";
import { ListCard } from "@/lib/shared/listCard";
import { PullRefresh } from "@/lib/shared/pullRefresh";
import { useDateFmt } from "@/lib/shared/dateFormatContext";
import { SYNC_ACTION_LABEL, syncStatus } from "@/lib/sales/syncStatus";
import type { SyncRow } from "./types";
import { Chips } from "./phoneParts";
import { Badge } from "./ui";

export function SyncPhone({ rows, hasMore, active, more, onRefresh }: {
  rows: SyncRow[];
  hasMore: boolean;
  active: boolean;
  /** ปุ่มโหลดเพิ่ม (ตัวเดียวกับจอคอม) */
  more: React.ReactNode;
  onRefresh: () => Promise<void>;
}) {
  const d = useDateFmt();
  const [failedOnly, setFailedOnly] = useState(false);
  const [viewId, setViewId] = useState<SyncRow["id"] | null>(null);
  const failed = rows.filter((r) => syncStatus(r.status).tone === "crit");
  const shown = failedOnly ? failed : rows;
  const view = viewId === null ? undefined : rows.find((r) => r.id === viewId);
  return (
    <PullRefresh onRefresh={onRefresh}>
      <div className="mb-2">
        <Chips label="กรองประวัติ" options={[{ value: 0, label: `ทั้งหมด ${rows.length}` }, { value: 1, label: `ล้มเหลว ${failed.length}` }]} value={failedOnly ? 1 : 0} onChange={(v) => setFailedOnly(v === 1)} />
      </div>
      {shown.length > 0 && (
        <Group>
          {shown.map((r) => {
            const s = syncStatus(r.status);
            return (
              <ListCard key={r.id} flat title={SYNC_ACTION_LABEL[r.action] ?? r.action} amount={<Badge tone={s.tone}>{s.label}</Badge>} sub={d.dateTime(r.createdAt)}
                onOpen={() => setViewId(r.id)} openLabel={`ดู ${SYNC_ACTION_LABEL[r.action] ?? r.action} ${r.key}`} />
            );
          })}
        </Group>
      )}
      {shown.length === 0 && <Empty>{failedOnly ? `ไม่มีรายการล้มเหลวใน ${rows.length} รายการที่โหลดมา${hasMore ? " — เก่ากว่านี้กดโหลดเพิ่ม" : ""}` : "ยังไม่มีประวัติเชื่อมระบบ"}</Empty>}
      {more}
      {active && view && (
        <Modal title={SYNC_ACTION_LABEL[view.action] ?? view.action} onClose={() => setViewId(null)} footer={<ModalCancel onClick={() => setViewId(null)}>ปิด</ModalCancel>}>
          <InfoLine label="สถานะ"><Badge tone={syncStatus(view.status).tone}>{syncStatus(view.status).label}</Badge></InfoLine>
          <InfoLine label="เวลา">{d.dateTime(view.createdAt)}</InfoLine>
          <InfoLine label="อ้างอิง"><span className="break-all font-mono text-sm">{view.key}</span></InfoLine>
          {view.message && <p className="mt-3 break-words text-sm text-muted">{view.message}</p>}
        </Modal>
      )}
    </PullRefresh>
  );
}
