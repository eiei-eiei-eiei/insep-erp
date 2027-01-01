"use client";

/** ชิ้นส่วนมือถือของแอปผลิต (D251) — วางอย่างเดียว ไม่อ่าน/เขียนข้อมูล */
import { useEffect, useState } from "react";
import { CHART_GRID, CHART_LABEL, chartColor } from "@/lib/shared/chart";
import { LoadMore } from "@/lib/shared/loadMoreButton";
import { Button, SkeletonCard } from "@/lib/shared/page";
import { BIG, chipCls, EditSheet } from "@/lib/shared/phoneBits";
import { LoadError } from "@/lib/shared/ui";
import { usePhone } from "@/lib/shared/usePhone";
import { NumInput } from "./ui";
import type { BatchStage } from "@/lib/production/batchStep";
import type { Recent } from "./useRecent";

/** มือถือหรือจอคอม อย่างใดอย่างหนึ่ง · server วาดจอคอมมาก่อน ⇒ ซ่อนไว้บนจอแคบ ไม่ให้กะพริบ (แบบเดียวกับ PosTab ของบาร์) */
export function Faces({ phone, desk }: { phone: React.ReactNode; desk: React.ReactNode }) {
  if (usePhone()) return phone;
  return (
    <>
      <div className="md:hidden"><SkeletonCard rows={5} cols={2} /></div>
      <div className="max-md:hidden">{desk}</div>
    </>
  );
}

export const STAGE_STYLE: Record<BatchStage, string> = {
  "ลงหมัก": "bg-raised text-muted",
  "ติดตามหมัก": "bg-brand-soft text-brand",
  "กำลังกลั่น": "bg-warn-bg text-warn",
  "ปิด batch แล้ว": "bg-ok-bg text-ok",
  "รินน้ำสุราแล้ว": "bg-ok-bg text-ok",
};
export function StageTag({ stage }: { stage: BatchStage }) {
  return <span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-medium ${STAGE_STYLE[stage]}`}>{stage}</span>;
}

type Pt = { x: number; y: number };
const line = (pts: Pt[]) => pts.map((p, i) => `${i ? "L" : "M"}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");

/** เส้นย่อบนการ์ด (Brix ลงถึงไหนแล้ว) — มีค่าน้อยกว่า 2 ครั้ง = ไม่มีเส้นให้ดู ไม่วาด */
export function Spark({ values, label }: { values: readonly (number | null)[]; label: string }) {
  const v = values.filter((x): x is number => x != null);
  if (v.length < 2) return null;
  const W = 96, H = 30, lo = Math.min(...v), hi = Math.max(...v);
  const pts = v.map((y, i) => ({ x: 3 + ((W - 6) * i) / (v.length - 1), y: 3 + (H - 6) * (1 - (hi === lo ? 0.5 : (y - lo) / (hi - lo))) }));
  const end = pts[pts.length - 1];
  return (
    <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} role="img" aria-label={`${label} ${v[0]} → ${v[v.length - 1]}`} className="shrink-0">
      <path d={line(pts)} fill="none" stroke={chartColor(1)} strokeWidth={2} strokeLinejoin="round" />
      <circle cx={end.x} cy={end.y} r={3} fill={chartColor(1)} />
    </svg>
  );
}

const dayOf = (label: string) => label.replace(/ \d\d:\d\d$/, "");
/** กราฟเส้นเดียวที่แตะ/ลากนิ้วแล้วเห็นค่าของครั้งนั้น · ยังไม่แตะ = ค่าล่าสุด */
export function TapChart({ name, unit = "", points, color = 1 }: { name: string; unit?: string; points: readonly { label: string; value: number | null }[]; color?: number }) {
  const pts = points.filter((p): p is { label: string; value: number } => p.value != null);
  const [at, setAt] = useState<number | null>(null);
  if (pts.length === 0) return <p className="py-6 text-center text-sm text-faint">ยังไม่มีค่า {name}</p>;
  const W = 340, H = 150, L = 34, R = 8, T = 10, B = 20;
  const vals = pts.map((p) => p.value);
  let lo = Math.min(...vals), hi = Math.max(...vals);
  if (lo === hi) { lo -= 1; hi += 1; }
  const pad = (hi - lo) * 0.12;
  lo -= pad; hi += pad;
  const x = (i: number) => L + (pts.length === 1 ? (W - L - R) / 2 : ((W - L - R) * i) / (pts.length - 1));
  const y = (v: number) => T + (H - T - B) * (1 - (v - lo) / (hi - lo));
  const i = at === null || at >= pts.length ? pts.length - 1 : at;
  const pick = (e: React.PointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * W;
    setAt(Math.max(0, Math.min(pts.length - 1, Math.round(((px - L) / (W - L - R)) * (pts.length - 1)))));
  };
  return (
    <div>
      <div className="flex items-baseline justify-between gap-3" aria-live="polite">
        <span className="text-sm text-muted">{pts[i].label}</span>
        <span className="text-ink">{name} <b className="tnum text-xl">{pts[i].value}</b>{unit}</span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full touch-pan-y select-none" role="img" aria-label={`กราฟ ${name} ${pts.length} ครั้ง`}
        onPointerDown={pick} onPointerMove={(e) => { if (e.buttons) pick(e); }}>
        {[0, 0.5, 1].map((g) => {
          const v = hi - (hi - lo) * g;
          return (
            <g key={g}>
              <line x1={L} x2={W - R} y1={y(v)} y2={y(v)} stroke={CHART_GRID} />
              <text x={L - 5} y={y(v) + 4} textAnchor="end" fontSize={11} fill={CHART_LABEL}>{v.toFixed(1)}</text>
            </g>
          );
        })}
        <line x1={x(i)} x2={x(i)} y1={T} y2={H - B} stroke={CHART_LABEL} strokeDasharray="3 3" />
        <path d={line(pts.map((p, k) => ({ x: x(k), y: y(p.value) })))} fill="none" stroke={chartColor(color)} strokeWidth={2.5} strokeLinejoin="round" />
        {pts.map((p, k) => <circle key={k} cx={x(k)} cy={y(p.value)} r={k === i ? 6 : 3} fill={chartColor(color)} />)}
        <text x={L} y={H - 4} fontSize={11} fill={CHART_LABEL}>{dayOf(pts[0].label)}</text>
        {pts.length > 1 && <text x={W - R} y={H - 4} textAnchor="end" fontSize={11} fill={CHART_LABEL}>{dayOf(pts[pts.length - 1].label)}</text>}
      </svg>
    </div>
  );
}

/** ช่องตัวเลขขนาดใหญ่ หนึ่งแถวต่อหนึ่งค่า — ป้าย + ค่าครั้งก่อนซ้าย · ช่องพิมพ์ขวา · `warn` = เตือน ไม่กันบันทึก */
export function BigNum({ label, note, warn, value, onChange, unit, ...rest }: {
  label: string;
  note?: React.ReactNode;
  warn?: string | null;
  value: string;
  onChange: (v: string) => void;
  unit?: string;
} & Pick<React.InputHTMLAttributes<HTMLInputElement>, "enterKeyHint" | "onKeyDown" | "name">) {
  return (
    <label className="block border-t border-line-soft py-2 first:border-t-0">
      <span className="flex items-center gap-3">
        <span className="min-w-0 flex-1">
          <span className="block font-semibold text-ink">{label}{unit && <span className="font-normal text-muted"> ({unit})</span>}</span>
          {note && <span className="tnum block text-sm text-muted">{note}</span>}
        </span>
        <span className="w-36 shrink-0"><NumInput enterKeyHint="next" {...rest} value={value} onChange={(e) => onChange(e.target.value)} className="min-h-[56px]! text-2xl! font-semibold" /></span>
      </span>
      {warn && <span className="mt-1 block text-right text-sm text-warn">{warn}</span>}
    </label>
  );
}

/** ตัวเลขที่ระบบคิดให้ (ดีกรี@20 · คงเหลือ) — แถวเดียวกับ BigNum แต่พิมพ์ไม่ได้ */
export function BigValue({ label, note, children, tone }: { label: string; note?: React.ReactNode; children: React.ReactNode; tone?: "warn" }) {
  return (
    <div className="flex min-h-[56px] items-center gap-3 border-t border-line-soft py-2">
      <span className="min-w-0 flex-1">
        <span className="block font-semibold text-ink">{label}</span>
        {note && <span className="block text-sm text-muted">{note}</span>}
      </span>
      <span className={`tnum shrink-0 text-2xl font-bold ${tone === "warn" ? "text-warn" : "text-brand"}`}>{children}</span>
    </div>
  );
}

/** แถวช่องพิมพ์สั้น ๆ ในกล่อง `Group` (วันที่ · เวลา · รหัส) — ป้ายซ้าย ช่องขวา */
export function LineField({ label, note, children }: { label: string; note?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="border-t border-line-soft py-2 first:border-t-0">
      <label className="flex min-h-[44px] items-center gap-3">
        <span className="w-28 shrink-0 text-sm text-muted">{label}</span>
        <span className="min-w-0 flex-1">{children}</span>
      </label>
      {note && <div className="mt-1 text-sm text-muted">{note}</div>}
    </div>
  );
}

/** กล่องรายการล่าสุดใต้ฟอร์ม — อ่านไม่ได้ฟ้อง · ยังโหลดไม่เสร็จไม่ขึ้นว่า "ยังไม่มี" · โหลดเพิ่มได้ */
export function RecentBox<T>({ title, what, empty, list, hint, children }: {
  title: string;
  /** ของที่อ่าน ใช้ในข้อความอ่านไม่ได้ */
  what: string;
  empty: string;
  list: Recent<T>;
  hint?: React.ReactNode;
  children: (row: T, i: number) => React.ReactNode;
}) {
  return (
    <section className="mt-6">
      <h2 className="px-1 pb-2 text-base font-bold text-ink">{title}</h2>
      <LoadError err={list.err} onRetry={() => void list.load()} what={what} />
      {!list.ready ? <SkeletonCard rows={4} cols={2} /> : (<>
        {list.rows.length === 0 && !list.err && <p className="py-6 text-center text-sm text-muted">{empty}</p>}
        <div className="space-y-2">{list.rows.map((r, i) => children(r, i))}</div>
        <LoadMore shown={list.rows.length} hasMore={list.hasMore} step={list.step} onMore={() => void list.more()} pending={list.pending} />
        {hint && list.rows.length > 0 && <p className="mt-2 text-sm text-muted">{hint}</p>}
      </>)}
    </section>
  );
}

function Held({ dirty, onDirty }: { dirty: boolean; onDirty: (key: string, dirty: boolean) => void }) {
  useEffect(() => onDirty("form", dirty), [dirty, onDirty]);
  return null;
}
/**
 * แผ่นกรอก 1 งาน (หม้อ · รอบ · ปิด batch · ปรุง · บรรจุ) — ปิดตอนกรอกค้าง = ถามก่อนทิ้ง · ปุ่มบันทึกอยู่ขอบล่างเสมอ
 * · Enter / "ถัดไป" บนคีย์บอร์ด = ไปช่องถัดไป ไม่ส่งฟอร์มเอง (กดพลาดกลางทาง = บันทึกครึ่ง ๆ)
 */
export function FormSheet({ title, dirty, busy, missing, warn, save, onSave, onClose, children }: {
  title: React.ReactNode;
  dirty: boolean;
  busy: boolean;
  /** เหตุผลที่ยังบันทึกไม่ได้ (ปุ่มเทา) */
  missing?: string | null;
  /** เตือนเหนือปุ่ม — ยังบันทึกได้ */
  warn?: string | null;
  save: string;
  onSave: () => void;
  onClose: () => void;
  children: React.ReactNode;
}) {
  const next = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const el = e.target as HTMLElement;
    if (e.key !== "Enter" || e.nativeEvent.isComposing || el.tagName !== "INPUT") return;
    e.preventDefault();
    const all = [...e.currentTarget.querySelectorAll<HTMLInputElement>("input:not([readonly]):not([disabled])")];
    const to = all[all.indexOf(el as HTMLInputElement) + 1];
    if (to) to.focus(); else el.blur();
  };
  return (
    <EditSheet title={title} busy={busy} onClose={onClose} footer={(leave) => (
      <div className="w-full">
        {(missing ?? warn) && <p className="mb-2 text-sm text-warn">{missing ?? warn}</p>}
        <div className="flex gap-2">
          <Button className={BIG} disabled={busy} onClick={() => void leave()}>ยกเลิก</Button>
          <Button tone="primary" className={BIG} disabled={busy || !!missing} onClick={onSave}>{busy ? "กำลังบันทึก…" : save}</Button>
        </div>
      </div>
    )}>
      {(onDirty) => <div data-enter="own" onKeyDown={next}><Held dirty={dirty} onDirty={onDirty} />{children}</div>}
    </EditSheet>
  );
}

/** ปุ่มเลือกประเภทรายการ (รับ/จ่าย/เสียหาย …) — ค่าเป็นคำเดิมในระบบทุกตัว */
export function TypeChips({ value, types, onChange }: { value: string; types: readonly string[]; onChange: (t: string) => void }) {
  return (
    <div role="group" aria-label="ประเภท" className="my-2 flex flex-wrap gap-2">
      {types.map((t) => <button key={t} type="button" aria-pressed={value === t} onClick={() => onChange(t)} className={`${chipCls(value === t)} min-h-[44px] min-w-[44px]`}>{t}</button>)}
    </div>
  );
}
