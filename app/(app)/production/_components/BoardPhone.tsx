"use client";

/** กระดาน batch บนมือถือ (D251) — ชิปตามขั้น · ปุ่มขั้นถัดไปบนการ์ด · แตะ = แผ่น batch · จดค่าที่ค้างวันนี้ได้จากที่นี่เลย */
import { useEffect, useRef, useState } from "react";
import type { BatchCard } from "../data";
import type { BatchStage } from "@/lib/production/batchStep";
import { LIST_STEP } from "@/lib/shared/loadMore";
import { LoadMore } from "@/lib/shared/loadMoreButton";
import { Button, SkeletonCard } from "@/lib/shared/page";
import { FilterStrip } from "@/lib/shared/phoneBits";
import { PullRefresh } from "@/lib/shared/pullRefresh";
import { LoadError } from "@/lib/shared/ui";
import { BatchFace, dueOf, stepButtons } from "./BatchFace";
import { BatchSheet } from "./BatchSheet";
import type { Board } from "./BoardTab";
import { MeasureSheet } from "./MeasureSheet";

const DONE: readonly BatchStage[] = ["ปิด batch แล้ว", "รินน้ำสุราแล้ว"];
const STAGES: readonly BatchStage[] = ["ลงหมัก", "ติดตามหมัก", "กำลังกลั่น", ...DONE];
type Chip = "ยังไม่จบ" | BatchStage;
const fits = (c: Chip, b: BatchCard) => (c === "ยังไม่จบ" ? !DONE.includes(b.stage) : b.stage === c);

export function BoardPhone({ active, onOpen, canWrite, b }: { active: boolean; onOpen: (batch: string, tab: string) => void; canWrite: boolean; b: Board }) {
  const [chip, setChip] = useState<Chip>("ยังไม่จบ");
  const [finding, setFinding] = useState(false);
  const [view, setView] = useState<string | null>(null);
  const [queue, setQueue] = useState<BatchCard[] | null>(null);
  const list = useRef<HTMLDivElement>(null);
  // แท็บถูกซ่อนไม่ได้ถูกถอด — แผ่นที่เปิดค้างต้องปิด ไม่งั้นหน้าล็อกเลื่อน
  useEffect(() => { if (!active) { setView(null); setQueue(null); } }, [active]);

  const count = (c: Chip) => b.rows.filter((r) => fits(c, r)).length;
  const chips = (["ยังไม่จบ", ...STAGES] as const).map((c) => ({ value: c, label: c, n: count(c) })).filter((c) => c.n > 0 || c.value === "ยังไม่จบ" || c.value === chip);
  const q = b.q.trim().toLowerCase();
  const shown = b.rows.filter((r) => (q ? `${r.batch} ${r.productName}`.toLowerCase().includes(q) : fits(chip, r)));
  const due = dueOf(b.open ?? []);
  const viewing = b.rows.find((r) => r.batch === view);
  const reload = () => b.load(b.limitRows);
  const buttons = (r: BatchCard, leave: () => void) => stepButtons({
    card: r, canWrite, onOpen: (tab) => { leave(); onOpen(r.batch, tab); }, onMeasure: () => { leave(); setQueue([r]); },
  });

  return (
    <PullRefresh onRefresh={async () => reload()}>
      <FilterStrip what=" batch" placeholder="ค้นเลข batch / ชื่อสุรา…" chips={chips} on={chip} onPick={setChip}
        finding={finding} onFinding={setFinding} q={b.q} onQuery={b.setQ} list={list} />
      <div ref={list} className="scroll-mt-28 pt-2">
        <LoadError err={b.err} onRetry={reload} what="กระดาน batch" />
        {b.loading ? <SkeletonCard rows={5} cols={2} /> : (<>
          {canWrite && !finding && due.length > 0 && (
            <section className="mb-3 rounded-xl border border-warn-line bg-warn-bg p-4">
              <h3 className="font-bold text-ink">วันนี้ยังไม่ได้จดค่า {due.length} batch</h3>
              <p className="mt-0.5 text-sm text-ink">{due.slice(0, 4).map((r) => `${r.batch} ${r.productName}`).join(" · ")}{due.length > 4 && ` และอีก ${due.length - 4}`}</p>
              <Button tone="primary" className="mt-3 min-h-[48px] w-full text-base" onClick={() => setQueue(due)}>{due.length > 1 ? "จดค่าไล่ทีละ batch" : "จดค่า"}</Button>
            </section>
          )}
          {shown.length === 0 && !b.err && (
            <p className="py-10 text-center text-muted">{q ? `ไม่พบ “${b.q.trim()}”` : b.rows.length === 0 ? "ยังไม่มี batch" : "ไม่มี batch ในขั้นนี้"}</p>
          )}
          <div className="space-y-2">
            {shown.map((r) => <BatchFace key={r.batch} card={r} onView={() => setView(r.batch)}>{buttons(r, () => {})}</BatchFace>)}
          </div>
          <LoadMore shown={b.rows.length} hasMore={b.hasMore} step={LIST_STEP.batchBoardRows} onMore={() => b.load(b.limitRows + LIST_STEP.batchBoardRows)} pending={b.more} unit="แถวหมัก" />
        </>)}
      </div>
      {active && viewing && <BatchSheet card={viewing} canWrite={canWrite} onClose={() => setView(null)} footer={buttons(viewing, () => setView(null))} />}
      {active && queue && <MeasureSheet queue={queue} busy={b.saver.pending} onSave={b.saver.save} onClose={() => setQueue(null)} />}
    </PullRefresh>
  );
}
