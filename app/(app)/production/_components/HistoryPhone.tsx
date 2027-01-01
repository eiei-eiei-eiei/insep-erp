"use client";

/** ประวัติ/เทียบบนมือถือ (D251) — เลือกหลาย batch ในแผ่นเดียว · ดูกราฟทีละค่า · การ์ดสรุปตัวเดียวกับจอคอม */
import { useEffect, useState } from "react";
import { D_METRICS, DistillTable, FermentTable, type DistillCmp, type FermentCmp, type History } from "./HistoryTab";
import { useDateFmt } from "@/lib/shared/dateFormatContext";
import { Button, SkeletonCard } from "@/lib/shared/page";
import { chipCls } from "@/lib/shared/phoneBits";
import { PullRefresh } from "@/lib/shared/pullRefresh";
import { LoadError, SegmentedToggle } from "@/lib/shared/ui";
import { PickMany } from "./PickMany";
import { XYChart } from "./XYChart";

type Kind = "ferment" | "distill" | "redistill";
const F_METRICS = [{ key: "brix", label: "Brix" }, { key: "ph", label: "pH" }, { key: "temp", label: "อุณหภูมิ" }] as const;
const WORD: Record<Kind, string> = { ferment: " batch ", distill: " batch ", redistill: "ล็อต" }; // คำอังกฤษเว้นวรรครอบ
const EMPTY: Record<Kind, string> = { ferment: "ยังไม่มี batch ที่หมัก", distill: "ยังไม่มี batch ที่กลั่น", redistill: "ยังไม่มีล็อตกลั่นซ้ำ" };

export function HistoryPhone({ active, f }: { active: boolean; f: History }) {
  const d = useDateFmt();
  const [kind, setKind] = useState<Kind>("ferment");
  const [picking, setPicking] = useState(false);
  useEffect(() => { if (!active) setPicking(false); }, [active]);
  const list = f.lists[kind], cmp = f[kind];
  const word = WORD[kind], pickTitle = `เลือก${word}ที่จะเทียบ`;
  // ล่าสุดอยู่บน (server ส่งเก่า → ใหม่)
  const options = [...list].reverse().map((b) => ({ value: b.batch, label: b.batch, sub: [b.productName, b.startDate && d.date(b.startDate)].filter(Boolean).join(" · ") }));
  // ล็อตกลั่นซ้ำไม่ปนกับ batch หมัก (D94) · ไม่มีล็อต = ไม่มีปุ่ม
  const kinds = [{ value: "ferment" as Kind, label: "การหมัก" }, { value: "distill" as Kind, label: "การกลั่น" }, ...(f.lists.redistill.length ? [{ value: "redistill" as Kind, label: "กลั่นซ้ำ" }] : [])];

  return (
    <PullRefresh onRefresh={async () => { f.retry(); if (cmp.sel.length) cmp.retry(); }}>
      <LoadError err={f.listErr} onRetry={f.retry} what="รายชื่อ batch" />
      <SegmentedToggle label="เทียบอะไร" value={kind} onChange={setKind} options={kinds} />
      {!f.listReady ? <div className="mt-4"><SkeletonCard rows={4} cols={2} /></div> : list.length === 0 ? !f.listErr && <p className="py-10 text-center text-sm text-muted">{EMPTY[kind]}</p> : (<>
        <div className="my-3 flex flex-wrap items-center gap-2">
          {cmp.sel.map((b) => <button key={b} type="button" onClick={() => cmp.toggle(b)} aria-label={`เอา ${b} ออก`} className={`${chipCls(true)} min-h-[44px]`}>{b} ✕</button>)}
          <Button tone={cmp.sel.length ? "secondary" : "primary"} className="min-h-[44px]" onClick={() => setPicking(true)}>{cmp.sel.length ? "เปลี่ยน" : pickTitle}</Button>
        </div>
        {cmp.sel.length === 0 ? <p className="py-8 text-center text-sm text-muted">เลือกได้หลาย{word} แล้วดูเส้นซ้อนกัน</p>
          : kind === "ferment" ? <FermentView f={f.ferment} /> : <DistillView f={f[kind]} />}
      </>)}
      {picking && <PickMany title={pickTitle} what={`${word}หรือชื่อสุรา`} options={options} sel={cmp.sel} done={(n) => (n ? `ดู ${n} ${word.trim()}` : "ไม่เลือก")} onDone={cmp.setSel} onClose={() => setPicking(false)} />}
    </PullRefresh>
  );
}

function Chips<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: readonly { key: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <div role="group" aria-label={label} className="mb-3 flex flex-wrap gap-2">
      {options.map((o) => <button key={o.key} type="button" aria-pressed={value === o.key} onClick={() => onChange(o.key)} className={`${chipCls(value === o.key)} min-h-[44px] min-w-[44px]`}>{o.label}</button>)}
    </div>
  );
}

function FermentView({ f }: { f: FermentCmp }) {
  const [metric, setMetric] = useState<(typeof F_METRICS)[number]["key"]>("brix");
  if (f.err) return <LoadError err onRetry={f.retry} what="ค่าติดตามหมัก" />;
  if (!f.ready) return <SkeletonCard rows={6} cols={2} />;
  if (!f.hasData) return <p className="py-8 text-center text-sm text-muted">ที่เลือกไว้ยังไม่มีค่าวัด</p>;
  return (<>
    <Chips label="ค่าที่ดู" value={metric} options={F_METRICS} onChange={setMetric} />
    <XYChart series={f.chart(metric)} xLabel="วันจากเริ่มหมัก" compact />
    <div className="mt-4"><FermentTable rows={f.rows} /></div>
    <p className="mt-2 text-sm text-muted">~ดีกรี = ดีกรีน้ำส่าประมาณจาก Brix ไม่ใช่ค่าทางการ</p>
  </>);
}

function DistillView({ f }: { f: DistillCmp }) {
  if (f.err) return <LoadError err onRetry={f.retry} what="ค่าที่อ่านระหว่างกลั่น" />;
  if (!f.ready) return <SkeletonCard rows={6} cols={2} />;
  if (!f.hasData) return <p className="py-8 text-center text-sm text-muted">ที่เลือกไว้ยังไม่มีข้อมูลการกลั่น</p>;
  return (<>
    <Chips label="ค่าที่ดู" value={f.metric} options={D_METRICS} onChange={f.setMetric} />
    <XYChart series={f.series} xLabel={f.xaxis === "cum" ? "ปริมาณสะสม (ล.)" : "นาทีที่"} compact />
    <div className="mt-3"><SegmentedToggle label="แกนนอน" value={f.xaxis} onChange={f.setXaxis} options={[{ value: "minute", label: "ตามนาที" }, { value: "cum", label: "ตามปริมาณสะสม" }]} /></div>
    <div className="mt-4"><DistillTable rows={f.rows} /></div>
    <p className="mt-2 text-sm text-muted">หัวใจ = ค่าที่กรอกตอนปิด batch (ถ้าปิดแล้ว) · Yield = ปริมาณที่ดีกรีเป้าหมาย ÷ น้ำหมักที่กลั่น</p>
  </>);
}
