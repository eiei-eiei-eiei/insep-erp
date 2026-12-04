"use client";

import { LoadMore } from "@/lib/shared/loadMoreButton";
import { LIST_STEP } from "@/lib/shared/loadMore";
import { useCallback, useEffect, useState } from "react";
import { getBatchBoardAction } from "../actions";
import type { BatchCard } from "../data";
import { Card, TextInput } from "./ui";
import { IconCheck, IconFlame, IconFlask, IconRefresh } from "@/lib/shared/icons";
import { useDateFmt } from "@/lib/shared/dateFormatContext";
import { SkeletonStats } from "@/lib/shared/page";
import { LoadError } from "@/lib/shared/ui";

const STAGE_STYLE: Record<BatchCard["stage"], string> = {
  "ลงหมัก": "bg-raised text-muted",
  "ติดตามหมัก": "bg-brand-soft text-brand",
  "กำลังกลั่น": "bg-warn-bg text-warn",
  "ปิด batch แล้ว": "bg-ok-bg text-ok",
  "รินน้ำสุราแล้ว": "bg-ok-bg text-ok",
};

/** ขั้นถัดไปที่ควรทำ → ปุ่มกระโดดไปแท็บที่ถูกต้อง (พร้อมเลือก batch ให้เลย) */
const NEXT_STEP: Record<BatchCard["stage"], { label: string; tab: string }> = {
  "ลงหมัก": { label: "บันทึกค่าติดตามหมัก", tab: "ติดตามหมัก" },
  "ติดตามหมัก": { label: "บันทึกค่าติดตามหมัก", tab: "ติดตามหมัก" },
  "กำลังกลั่น": { label: "ไปหน้ากลั่น (ต่อจากเดิม)", tab: "กลั่น" },
  "ปิด batch แล้ว": { label: "ดูประวัติ/เทียบ", tab: "ประวัติ/เทียบ" },
  // D78 สุราแช่: รินแล้วขั้นถัดไปคือบรรจุ (ไม่มีขั้นกลั่น/ปรุงแยก)
  "รินน้ำสุราแล้ว": { label: "ไปบรรจุ/จ่าย", tab: "บรรจุ/จ่าย" },
};

export function BoardTab({
  active,
  onOpen,
}: {
  active: boolean;
  onOpen: (batch: string, tab: string) => void;
}) {
  const d = useDateFmt();
  const [rows, setRows] = useState<BatchCard[]>([]);
  const [loading, setLoading] = useState(true);
  // D202 — ปุ่ม "โหลดเพิ่ม" ทีละ 400 แถวหมัก (batch เก่ากว่านั้นเดิมหายจากกระดานเงียบ ๆ) · รีโหลด = คงจำนวนเดิม
  const [limitRows, setLimitRows] = useState<number>(LIST_STEP.batchBoardRows);
  const [hasMore, setHasMore] = useState(false);
  const [more, setMore] = useState(false);
  const [showClosed, setShowClosed] = useState(false);
  const [q, setQ] = useState("");

  const [err, setErr] = useState(false);
  const load = useCallback((lim: number = LIST_STEP.batchBoardRows) => {
    setMore(true);
    setErr(false);
    getBatchBoardAction(lim)
      .then((r) => { setRows(r.cards); setHasMore(r.hasMore); setLimitRows(lim); setLoading(false); setMore(false); })
      // D212 — เดิมไม่มี catch = ค้างโครงร่าง "กำลังโหลด" ตลอดไป · ★ ไม่ล้างการ์ดเดิม (D89)
      .catch(() => { setErr(true); setLoading(false); setMore(false); });
  }, []);
  useEffect(() => { if (active) load(); }, [active, load]);

  const filtered = rows
    .filter((r) => (showClosed ? true : r.stage !== "ปิด batch แล้ว" && r.stage !== "รินน้ำสุราแล้ว"))
    .filter((r) => (!q ? true : (r.batch + " " + r.productName).toLowerCase().includes(q.toLowerCase())));

  return (
    <Card
      title="กระดาน batch — ทุก batch อยู่ขั้นไหน ทำอะไรต่อ"
      help="กดปุ่มในการ์ด = เปลี่ยนแท็บพร้อมเลือก batch นี้ให้อัตโนมัติ (ไม่ต้องเลือกซ้ำในแต่ละแท็บ)"
    >
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <TextInput placeholder="batch / ชื่อสุรา" value={q} onChange={(e) => setQ(e.target.value)} className="w-56" />
        <label className="flex items-center gap-2 text-sm text-muted">
          <input type="checkbox" checked={showClosed} onChange={(e) => setShowClosed(e.target.checked)} />
          แสดง batch ที่จบแล้วด้วย (ปิด batch / รินน้ำสุราแล้ว)
        </label>
        <button onClick={() => load(limitRows)} className="min-h-[44px] rounded border border-line px-3 text-sm text-muted hover:bg-raised sm:min-h-0 sm:py-1.5"><IconRefresh size={15} className="mr-1 inline align-[-2px]" />รีโหลด</button>
        <span className="ml-auto text-xs text-faint">{filtered.length} batch</span>
      </div>

      {/* D212 — อ่านไม่ได้ต้องฟ้อง ไม่ใช่ "ยังไม่มี batch" (D89) */}
      <LoadError err={err} onRetry={() => load(limitRows)} what="กระดาน batch" />
      {loading ? (
        <SkeletonStats count={6} mdCols={3} what="กระดาน batch" />
      ) : err && rows.length === 0 ? null : filtered.length === 0 ? (
        <p className="py-8 text-center text-faint">— ยังไม่มี batch —</p>
      ) : (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
          {filtered.map((b) => {
            const next = NEXT_STEP[b.stage];
            return (
              <div key={b.batch} className="rounded-lg border border-line p-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-bold text-ink">Batch {b.batch}</div>
                    <div className="truncate text-sm text-muted">{b.productName}</div>
                    <div className="text-xs text-faint">ลงหมัก {d.date(b.fermentDate)}{b.tanks > 0 ? ` · ${b.tanks} ถัง` : ""}{b.fermVol > 0 ? ` · ${b.fermVol} (วัตถุดิบหลัก)` : ""}</div>
                  </div>
                  <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium ${STAGE_STYLE[b.stage]}`}>{b.stage}</span>
                </div>

                <div className="mt-2 space-y-0.5 text-xs text-muted">
                  <div>
                    <IconFlask size={13} className="mr-1 inline align-[-2px]" />ค่าวัดหมัก {b.monitorCount} ครั้ง
                    {b.lastMeasure && (
                      <span className="text-faint">
                        {" "}· ล่าสุด {d.date(b.lastMeasure.date)}{b.lastMeasure.time && ` ${b.lastMeasure.time}`}
                        {b.lastMeasure.brix !== null && ` · Brix ${b.lastMeasure.brix}`}
                        {b.lastMeasure.ph !== null && ` · pH ${b.lastMeasure.ph}`}
                      </span>
                    )}
                  </div>
                  {/* D78: สุราแช่ไม่มีขั้นกลั่น — แสดงบรรทัด "ริน" แทน ไม่งั้นการ์ดจะขึ้น "กลั่น ยังไม่เริ่ม" ตลอดกาล */}
                  {b.fermented ? (
                    <div>
                      <IconFlame size={13} className="mr-1 inline align-[-2px]" />รินน้ำสุราแช่ {b.drawn ? "แล้ว" : "ยังไม่ริน"}
                    </div>
                  ) : (
                    <div>
                      <IconFlame size={13} className="mr-1 inline align-[-2px]" />กลั่น {b.pots > 0 ? `${b.pots} หม้อ` : "ยังไม่เริ่ม"}
                      {b.activePot !== null && <span className="font-medium text-warn"> · หม้อที่ {b.activePot} ยังไม่จบ</span>}
                    </div>
                  )}
                  {b.closed && <div className="text-ok"><IconCheck size={13} className="mr-1 inline align-[-2px]" />ปิด batch {d.date(b.closed.date)} · {b.closed.vol} ล. @ {b.closed.abv}°</div>}
                  {b.drawn && <div className="text-ok"><IconCheck size={13} className="mr-1 inline align-[-2px]" />รินน้ำสุรา {d.date(b.drawn.date)} · {b.drawn.vol} ล. @ {b.drawn.abv}°</div>}
                </div>

                <div className="mt-3 flex flex-wrap gap-1.5">
                  <button
                    onClick={() => onOpen(b.batch, next.tab)}
                    className="min-h-[44px] flex-1 rounded-lg bg-brand px-3 text-sm font-medium text-on-brand hover:opacity-90 sm:min-h-0 sm:py-2"
                  >
                    {next.label}
                  </button>
                  {!b.closed && !b.drawn && b.stage !== "ลงหมัก" && (
                    <button
                      onClick={() => onOpen(b.batch, b.fermented ? "รินน้ำสุราแช่" : b.stage === "กำลังกลั่น" ? "ติดตามหมัก" : "กลั่น")}
                      className="min-h-[44px] rounded-lg border border-line px-3 text-sm text-muted hover:bg-raised sm:min-h-0 sm:py-2"
                    >
                      {b.fermented ? "ไปรินน้ำสุรา" : b.stage === "กำลังกลั่น" ? "ค่าหมัก" : "ไปกลั่น"}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
      {!loading && (
        <LoadMore shown={rows.length} hasMore={hasMore} step={LIST_STEP.batchBoardRows} onMore={() => load(limitRows + LIST_STEP.batchBoardRows)} pending={more} unit="แถวหมัก" />
      )}
    </Card>
  );
}
