"use client";

/**
 * แผ่นดู batch บนมือถือ (D251) — แตะการ์ดบนกระดาน/หน้าติดตาม
 * · กราฟแตะแล้วเห็นค่า (สลับ Brix / pH / °C) · ค่าทุกครั้ง ใหม่→เก่า (ปัด/⋮ = แก้ · ลบ) · ค่าที่จดระหว่างกลั่น
 */
import { useState } from "react";
import type { BatchCard } from "../data";
import { getDistillRunsAction } from "../actions";
import { READING_LABEL, READING_UNIT, type ReadingKey } from "@/lib/production/readingDue";
import { useDateFmt } from "@/lib/shared/dateFormatContext";
import { ListCard } from "@/lib/shared/listCard";
import { SkeletonText } from "@/lib/shared/page";
import { Group, InfoLine, Row } from "@/lib/shared/phoneBits";
import { LoadError, Modal, SegmentedToggle, useRead } from "@/lib/shared/ui";
import { StageTag, TapChart } from "./ProdBits";
import type { Reading } from "./RowKit";
import { ReadingEdit, useReadings, whenText } from "./useMonitor";

const KEYS: readonly ReadingKey[] = ["brix", "ph", "temp"];
const TITLE: Record<ReadingKey, string> = { brix: "Brix", ph: "pH", temp: "°C" };

export function BatchSheet({ card: c, canWrite, footer, onClose }: {
  card: BatchCard;
  canWrite: boolean;
  footer: React.ReactNode;
  onClose: () => void;
}) {
  const df = useDateFmt();
  const m = useReadings(c.batch, canWrite);
  const [key, setKey] = useState<ReadingKey>("brix");
  const pots = useRead(async () => (await getDistillRunsAction(c.batch)) as Reading[], [c.batch], { skip: c.pots === 0 });
  const newest = [...m.history].reverse();

  return (
    <Modal title={<span className="flex flex-wrap items-center gap-2">Batch {c.batch} <StageTag stage={c.stage} /></span>} onClose={onClose} busy={m.pending} footer={footer}>
      {m.confirmNode}
      <div className="mb-3 text-sm text-muted">{c.productName}</div>
      <InfoLine label="ลงหมัก">{[df.date(c.fermentDate), c.tanks > 0 && `${c.tanks} ถัง`, c.fermVol > 0 && `วัตถุดิบหลัก ${c.fermVol}`].filter(Boolean).join(" · ")}</InfoLine>
      <InfoLine label="กลั่น">{c.pots > 0 && `${c.pots} หม้อ${c.activePot !== null ? ` · หม้อที่ ${c.activePot} ยังไม่จบ` : ""}`}</InfoLine>
      <InfoLine label="ปิด batch">{c.closed && `${df.date(c.closed.date)} · ${c.closed.vol} ล. @ ${c.closed.abv}°`}</InfoLine>
      <InfoLine label="ริน">{c.drawn && `${df.date(c.drawn.date)} · ${c.drawn.vol} ล. @ ${c.drawn.abv}°`}</InfoLine>

      <LoadError err={m.histErr} onRetry={() => m.load(c.batch)} what="ค่าติดตามหมัก" />
      {m.loading ? <SkeletonText lines={4} what="ค่าติดตามหมัก" /> : !m.histErr && (m.history.length === 0 ? (
        <p className="py-4 text-center text-sm text-faint">ยังไม่มีค่าวัดของ batch นี้</p>
      ) : (<>
        <div className="mt-2"><SegmentedToggle label="ค่าที่ดูในกราฟ" options={KEYS.map((k) => ({ value: k, label: TITLE[k] }))} value={key} onChange={setKey} /></div>
        <div className="mt-3">
          <TapChart name={READING_LABEL[key]} unit={READING_UNIT[key]} points={m.history.map((r) => ({ label: whenText(df, r), value: r[key] == null ? null : Number(r[key]) }))} />
        </div>
        <Group label={`จดไว้ ${m.history.length} ครั้ง (ใหม่ → เก่า)`}>
          {newest.map((r) => (
            <ListCard key={r.id} flat
              title={whenText(df, r)}
              sub={<>
                <div className="tnum text-sm text-ink">{[r.brix != null && `Brix ${r.brix}`, r.ph != null && `pH ${r.ph}`, r.temp != null && `${r.temp}°C`].filter(Boolean).join(" · ") || "—"}</div>
                {r.note && <div>{r.note}</div>}
              </>}
              menuTitle={`ค่าวัด ${whenText(df, r)}`}
              actions={m.actionsOf(r)}
              below={canWrite && m.editId === r.id && <ReadingEdit m={m} />}
            />
          ))}
        </Group>
      </>))}

      {c.pots > 0 && (<>
        <LoadError err={pots.err} onRetry={pots.reload} what="ค่าระหว่างกลั่น" />
        {pots.loading ? <SkeletonText lines={3} what="ค่าระหว่างกลั่น" /> : pots.data && (
          <Group label="ค่าระหว่างกลั่น (ใหม่ → เก่า)">
            {[...pots.data].reverse().map((r) => (
              <Row key={r.id} title={`หม้อ ${r.pot_no}${r.phase ? ` · ${r.phase}` : ""}`} amount={r.abv20 == null ? undefined : `${r.abv20}° @20`}
                sub={[r.abv_obs != null && `อ่าน ${r.abv_obs}`, r.temp_spirit != null && `${r.temp_spirit}°C`, r.cum_vol != null && `สะสม ${r.cum_vol} ล.`].filter(Boolean).join(" · ") || undefined} />
            ))}
          </Group>
        )}
      </>)}
    </Modal>
  );
}
