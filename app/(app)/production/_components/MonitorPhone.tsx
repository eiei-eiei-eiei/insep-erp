"use client";

/** หน้าติดตามหมักบนมือถือ (D251) — ทุก batch ที่ยังไม่จบ · ตัวไหนวันนี้ยังไม่ได้จด · จดไล่ทีละ batch */
import { useEffect, useState } from "react";
import type { BatchCard } from "../data";
import { isFermenting } from "@/lib/production/batchStep";
import { READING_QUIET_DAYS } from "@/lib/production/readingDue";
import { Button, SkeletonCard } from "@/lib/shared/page";
import { Dock, Group } from "@/lib/shared/phoneBits";
import { PullRefresh } from "@/lib/shared/pullRefresh";
import { LoadError, type useRead } from "@/lib/shared/ui";
import { BatchFace, dueOf, quietOf, stepButtons } from "./BatchFace";
import { BatchSheet } from "./BatchSheet";
import { MeasureSheet } from "./MeasureSheet";
import type { useSaveReading } from "./useMonitor";

export function MonitorPhone({ active, cards, saver, canWrite, onOpen }: {
  active: boolean;
  cards: ReturnType<typeof useRead<BatchCard[]>>;
  saver: ReturnType<typeof useSaveReading>;
  canWrite: boolean;
  onOpen: (batch: string, tab: string) => void;
}) {
  const [view, setView] = useState<string | null>(null);
  const [queue, setQueue] = useState<BatchCard[] | null>(null);
  // แท็บถูกซ่อนไม่ได้ถูกถอด — แผ่นที่เปิดค้างต้องปิด ไม่งั้นหน้าล็อกเลื่อน
  useEffect(() => { if (!active) { setView(null); setQueue(null); } }, [active]);
  const rows = cards.data ?? [];
  const due = dueOf(rows);
  const quiet = quietOf(rows);
  const done = rows.filter((b) => isFermenting(b.stage) && !due.includes(b) && !quiet.includes(b));
  const still = rows.filter((b) => !isFermenting(b.stage));
  const viewing = rows.find((b) => b.batch === view);

  const group = (label: string, list: BatchCard[]) => list.length > 0 && (
    <Group label={`${label} ${list.length} batch`}>
      {list.map((b) => (
        <BatchFace key={b.batch} card={b} flat onView={() => setView(b.batch)}>
          {canWrite && <Button tone={due.includes(b) ? "primary" : "secondary"} className="min-h-[48px] w-full" onClick={() => setQueue([b])}>{due.includes(b) ? "จดค่า" : "จดค่าเพิ่ม"}</Button>}
        </BatchFace>
      ))}
    </Group>
  );

  return (
    <PullRefresh onRefresh={async () => cards.reload()}>
      <LoadError err={cards.err} onRetry={cards.reload} what="batch ที่กำลังหมัก" />
      {cards.loading || (!cards.data && !cards.err) ? <SkeletonCard rows={5} cols={2} /> : cards.data && (<>
        {rows.length === 0 && <p className="py-10 text-center text-muted">ไม่มี batch ที่กำลังหมัก — ลงหมักก่อนที่แท็บ ลงหมัก</p>}
        {done.length > 0 && due.length === 0 && <p className="mb-3 rounded-xl bg-ok-bg px-4 py-3 text-ok">วันนี้จดค่าครบแล้ว</p>}
        {group("วันนี้ยังไม่ได้จด", due)}
        {group("จดแล้ววันนี้", done)}
        {group("เริ่มกลั่นแล้ว", still)}
        {quiet.length > 0 && <>
          {group(`เงียบเกิน ${READING_QUIET_DAYS} วัน`, quiet)}
          <p className="-mt-2 mb-3 px-1 text-sm text-muted">ไม่นับในเลขแดงแล้ว · จบแล้วแต่ยังไม่เคยปิด ให้ปิดที่แท็บกลั่น หรือริน (สุราแช่) แล้วจะหายจากหน้านี้</p>
        </>}
      </>)}
      <Dock show={active && canWrite && due.length > 0 && !queue && !view}>
        <div className="flex items-center gap-3">
          <div className="min-w-0 flex-1"><b className="block text-ink">เหลือ {due.length} batch</b><span className="text-sm text-muted">วันนี้ยังไม่ได้จด</span></div>
          <Button tone="primary" className="min-h-[48px] shrink-0 px-5 text-base" onClick={() => setQueue(due)}>{due.length > 1 ? "จดไล่ทีละ batch" : "จดค่า"}</Button>
        </div>
      </Dock>
      {active && viewing && (
        <BatchSheet card={viewing} canWrite={canWrite} onClose={() => setView(null)}
          footer={stepButtons({ card: viewing, canWrite, onOpen: (tab) => { setView(null); onOpen(viewing.batch, tab); }, onMeasure: () => { setView(null); setQueue([viewing]); } })} />
      )}
      {active && queue && <MeasureSheet queue={queue} busy={saver.pending} onSave={saver.save} onClose={() => setQueue(null)} />}
    </PullRefresh>
  );
}
