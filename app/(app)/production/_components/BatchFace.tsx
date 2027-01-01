"use client";

/** การ์ด batch บนมือถือ (D251) — กระดาน + หน้าติดตามหมัก ใช้หน้าตาและปุ่มชุดเดียวกัน */
import type { BatchCard } from "../data";
import { isFermenting, nextStep, sideStep, type BatchStep } from "@/lib/production/batchStep";
import { isReadingDue, isReadingQuiet } from "@/lib/production/readingDue";
import { useDateFmt } from "@/lib/shared/dateFormatContext";
import { ListCard } from "@/lib/shared/listCard";
import { Button } from "@/lib/shared/page";
import { Spark, StageTag } from "./ProdBits";
import { todayISO } from "./ui";

const readingState = (b: BatchCard) => ({ fermenting: isFermenting(b.stage), fermentDate: b.fermentDate, readDates: b.reads.map((r) => r.date) });
/** batch ที่วันนี้ยังไม่ได้จดค่า */
export const dueOf = (cards: readonly BatchCard[]) => cards.filter((b) => isReadingDue(readingState(b), todayISO()));
/** batch ที่เงียบเกิน 60 วัน — ไม่ทวง ไม่นับในเลขแดง แต่ยังต้องเห็น */
export const quietOf = (cards: readonly BatchCard[]) => cards.filter((b) => isReadingQuiet(readingState(b), todayISO()));

/** ปุ่มขั้นถัดไป (ใต้การ์ด + ท้ายแผ่น) · null = ไม่มีอะไรให้กด */
export function stepButtons({ card, canWrite, onOpen, onMeasure }: {
  card: BatchCard;
  canWrite: boolean;
  onOpen: (tab: string) => void;
  onMeasure: () => void;
}): React.ReactNode {
  const btn = (s: BatchStep | null, tone: "primary" | "secondary") => {
    if (!s) return null;
    const cls = "min-h-[48px] flex-1 text-base";
    // ติดตามหมัก = เปิดแผ่นจดค่าตรงนี้เลย · ดูอย่างเดียว = แตะการ์ดก็เห็นค่าแล้ว ไม่ต้องมีปุ่ม
    if (s.tab === "ติดตามหมัก") return canWrite ? <Button key={s.tab} tone={tone} className={cls} onClick={onMeasure}>จดค่าหมัก</Button> : null;
    return <Button key={s.tab} tone={tone} className={cls} onClick={() => onOpen(s.tab)}>{s.label}</Button>;
  };
  const all = [btn(sideStep(card, canWrite), "secondary"), btn(nextStep(card, canWrite), "primary")].filter(Boolean);
  return all.length > 0 ? <div className="flex w-full gap-2">{all}</div> : null;
}

export function BatchFace({ card: b, flat, onView, children }: { card: BatchCard; flat?: boolean; onView: () => void; children?: React.ReactNode }) {
  const d = useDateFmt();
  const l = b.lastMeasure;
  return (
    <ListCard flat={flat}
      title={<span className="text-base">Batch {b.batch}</span>}
      amount={<StageTag stage={b.stage} />}
      sub={<>
        <div className="text-sm text-ink">{b.productName}</div>
        <div>ลงหมัก {d.date(b.fermentDate)}{b.tanks > 0 ? ` · ${b.tanks} ถัง` : ""}{b.fermVol > 0 ? ` · ${b.fermVol} (วัตถุดิบหลัก)` : ""}</div>
        <div>{l
          ? `จดแล้ว ${b.monitorCount} ครั้ง · ล่าสุด ${d.date(l.date)}${l.time ? ` ${l.time}` : ""}`
          : "ยังไม่เคยจดค่าหมัก"}</div>
        {l && <div className="tnum text-sm text-ink">{[l.brix !== null && `Brix ${l.brix}`, l.ph !== null && `pH ${l.ph}`, l.temp !== null && `${l.temp}°C`].filter(Boolean).join(" · ")}</div>}
        {b.pots > 0 && <div>กลั่น {b.pots} หม้อ{b.activePot !== null && <span className="font-medium text-warn"> · หม้อที่ {b.activePot} ยังไม่จบ</span>}</div>}
        {b.closed && <div className="text-ok">ปิด batch {d.date(b.closed.date)} · {b.closed.vol} ล. @ {b.closed.abv}°</div>}
        {b.drawn && <div className="text-ok">รินน้ำสุรา {d.date(b.drawn.date)} · {b.drawn.vol} ล. @ {b.drawn.abv}°</div>}
      </>}
      meta={<Spark label="Brix" values={b.reads.map((r) => r.brix)} />}
      onOpen={onView} openLabel={`ดู batch ${b.batch}`}
    >
      {children}
    </ListCard>
  );
}
