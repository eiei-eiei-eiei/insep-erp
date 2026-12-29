"use client";

import { useEffect, useMemo, useState } from "react";
import {
  fermentSummary,
  fermentSeriesPoints,
  distillSummary,
  globalCum,
  groupPots,
  equivVol,
  type FermentRead,
  type DistillRead,
} from "@/lib/production/history";
import {
  getHistoryBatchesAction,
  getFermentMultiAction,
  getDistillMultiAction,
} from "../actions";
import { XYChart, type XYSeries } from "./XYChart";
import { Card, Help, Select } from "./ui";
import { CHART_COLORS } from "@/lib/shared/chart";
import { LoadError, ToggleChip } from "@/lib/shared/ui";
import type { Product } from "./types";

const PAL = CHART_COLORS; // ชุดสีกราฟตาม token (เปลี่ยนตามโหมดสว่าง/มืด)
const fmt = (v: number, d = 1) => (v == null || isNaN(v) ? "—" : v.toFixed(d));

type BatchInfo = { batch: string; startDate: string | null; productName: string };

function BatchPicker({ list, sel, onToggle }: { list: BatchInfo[]; sel: string[]; onToggle: (b: string) => void }) {
  if (list.length === 0) return <p className="text-sm text-faint">ยังไม่มี batch</p>;
  return (
    <div className="flex flex-wrap gap-1">
      {list.map((b) => (
        <ToggleChip
          key={b.batch}
          onClick={() => onToggle(b.batch)}
          look="solid"
          on={sel.includes(b.batch)}
        >
          {b.batch} <span className="text-xs opacity-70">({b.productName})</span>
        </ToggleChip>
      ))}
    </div>
  );
}

export function HistoryTab({ products }: { products: Product[] }) {
  const [lists, setLists] = useState<{ ferment: BatchInfo[]; distill: BatchInfo[]; redistill: BatchInfo[] }>(
    { ferment: [], distill: [], redistill: [] },
  );
  const degreeMap = useMemo(() => {
    const m: Record<string, number> = {};
    for (const p of products) if (p.name && p.degree != null) m[p.name] = Number(p.degree);
    return m;
  }, [products]);

  // D212 — อ่านรายชื่อ batch ไม่ได้ต้องฟ้อง ไม่ใช่รายชื่อว่าง (D89)
  const [listErr, setListErr] = useState(false);
  const [listTick, setListTick] = useState(0);
  useEffect(() => {
    setListErr(false);
    getHistoryBatchesAction().then(setLists).catch(() => setListErr(true));
  }, [listTick]);

  return (
    <div className="space-y-6">
      <LoadError err={listErr} onRetry={() => setListTick((n) => n + 1)} what="รายชื่อ batch" />
      <FermentCompare list={lists.ferment} />
      <DistillCompare list={lists.distill} degreeMap={degreeMap} />
      {/*
        D94 — ล็อตกลั่นซ้ำเป็นการ์ดของตัวเอง **ไม่ปนกับ batch หมัก**
        (ปนแล้วจะเทียบเส้นข้ามชนิดกันมั่ว และล็อตไม่มีแถวใน log_distill = Yield ว่างเสมอ)
      */}
      {lists.redistill.length > 0 && (
        <DistillCompare list={lists.redistill} degreeMap={degreeMap} redistill />
      )}
    </div>
  );
}

// ── เทียบการหมัก ────────────────────────────────────────────────────────────────
function FermentCompare({ list }: { list: BatchInfo[] }) {
  const [sel, setSel] = useState<string[]>([]);
  const [data, setData] = useState<Record<string, FermentRead[]>>({});
  const [err, setErr] = useState(false);
  const [tick, setTick] = useState(0);
  const startMap = useMemo(() => Object.fromEntries(list.map((b) => [b.batch, b.startDate])), [list]);

  useEffect(() => {
    if (sel.length === 0) { setData({}); return; }
    setErr(false);
    getFermentMultiAction(sel)
      .then((d) => setData(d as Record<string, FermentRead[]>))
      .catch(() => setErr(true)); // D212 — อ่านไม่ได้ ≠ ไม่มีค่าวัด
  }, [sel, tick]);

  const toggle = (b: string) => setSel((s) => (s.includes(b) ? s.filter((x) => x !== b) : [...s, b]));

  const chart = (metric: "brix" | "ph" | "temp"): XYSeries[] =>
    sel.map((b, i) => ({
      name: b,
      color: PAL[i % PAL.length],
      points: fermentSeriesPoints(data[b] ?? [], startMap[b] ?? null, metric),
    }));

  const hasData = sel.some((b) => (data[b] ?? []).length);

  return (
    <Card title="เทียบการหมัก (Brix / pH / อุณหภูมิ) — วันจากเริ่มหมัก">
      <LoadError err={err} onRetry={() => setTick((n) => n + 1)} what="ค่าติดตามหมัก" />
      <BatchPicker list={list} sel={sel} onToggle={toggle} />
      {sel.length === 0 ? (
        <p className="mt-3 text-sm text-faint">เลือก batch (คลิกได้หลายอัน) เพื่อเทียบกราฟ</p>
      ) : !hasData ? (
        <p className="mt-3 text-sm text-faint">batch ที่เลือกยังไม่มีค่าวัด</p>
      ) : (
        <div className="mt-4 space-y-5">
          <div><p className="mb-1 text-sm font-medium text-muted">Brix (°Bx)</p><XYChart series={chart("brix")} xLabel="วันจากเริ่มหมัก" /></div>
          <div><p className="mb-1 text-sm font-medium text-muted">pH</p><XYChart series={chart("ph")} xLabel="วันจากเริ่มหมัก" /></div>
          <div><p className="mb-1 text-sm font-medium text-muted">อุณหภูมิ (°C)</p><XYChart series={chart("temp")} xLabel="วันจากเริ่มหมัก" /></div>

          <p className="text-xs text-faint md:hidden">~ดีกรี = ดีกรีน้ำส่าประมาณจาก Brix (apparent) ไม่ใช่ค่าทางการ</p>
          <div className="overflow-x-auto">
            <table className="tbl tbl-cards">
              <thead>
                <tr><th>Batch</th><th className="num">วันหมัก</th><th className="num">Brix เริ่ม→จบ</th><th className="num">Atten%</th><th className="num"><span className="inline-flex items-center gap-1.5">~ดีกรี<Help>~ดีกรีน้ำส่าประมาณจาก Brix (apparent) ไม่ใช่ค่าทางการ</Help></span></th><th className="num">pH เริ่ม→จบ</th><th className="num">Temp พีค</th></tr>
              </thead>
              <tbody>
                {sel.filter((b) => (data[b] ?? []).length).map((b) => {
                  const s = fermentSummary(data[b] ?? [], startMap[b] ?? null);
                  return (
                    <tr key={b}>
                      <td className="c-t font-medium">{b}</td>
                      <td className="c-a num">{fmt(s.days)}<span className="font-normal text-muted md:hidden"> วัน</span></td>
                      <td className="c-k num" data-l="Brix เริ่ม→จบ">{fmt(s.firstBrix)}→{fmt(s.lastBrix)}</td>
                      <td className="c-k num" data-l="Atten%">{fmt(s.atten)}%</td>
                      <td className="c-k num" data-l="~ดีกรี">~{fmt(s.estAbv)}</td>
                      <td className="c-k num" data-l="pH เริ่ม→จบ">{fmt(s.firstPh, 2)}→{fmt(s.lastPh, 2)}</td>
                      <td className="c-k num" data-l="Temp พีค">{fmt(s.tempPeak)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </Card>
  );
}

// ── เทียบการกลั่น ────────────────────────────────────────────────────────────────
const D_METRICS: { key: "abv20" | "vapor_temp" | "cum_vol"; label: string }[] = [
  { key: "abv20", label: "ดีกรี@20" },
  { key: "vapor_temp", label: "อุณหภูมิไอ" },
  { key: "cum_vol", label: "ปริมาณสะสม" },
];

function DistillCompare({ list, degreeMap, redistill = false }: {
  list: BatchInfo[];
  degreeMap: Record<string, number>;
  /** D94 — true = รายการนี้คือ **ล็อตกลั่นซ้ำ** (ค่าระหว่างกลั่นอยู่คนละชุดกับ batch หมัก) */
  redistill?: boolean;
}) {
  const [sel, setSel] = useState<string[]>([]);
  const [data, setData] = useState<Record<string, DistillRead[]>>({});
  const [err, setErr] = useState(false);
  const [tick, setTick] = useState(0);
  const [final, setFinal] = useState<Record<string, { vol: number; abv: number }>>({});
  const [metric, setMetric] = useState<"abv20" | "vapor_temp" | "cum_vol">("abv20");
  const [xaxis, setXaxis] = useState<"minute" | "cum">("minute");
  const nameMap = useMemo(() => Object.fromEntries(list.map((b) => [b.batch, b.productName])), [list]);

  useEffect(() => {
    if (sel.length === 0) { setData({}); setFinal({}); return; }
    setErr(false);
    getDistillMultiAction(sel, redistill)
      .then((res) => {
        setData(res.data as Record<string, DistillRead[]>);
        setFinal(res.final as Record<string, { vol: number; abv: number }>);
      })
      .catch(() => setErr(true)); // D212 — อ่านไม่ได้ ≠ ไม่มีค่าที่อ่าน
  }, [sel, redistill, tick]);

  const toggle = (b: string) => setSel((s) => (s.includes(b) ? s.filter((x) => x !== b) : [...s, b]));

  const series: XYSeries[] = useMemo(() => {
    const out: XYSeries[] = [];
    let ci = 0;
    for (const b of sel) {
      const pots = groupPots(data[b] ?? []);
      for (const potNo of Object.keys(pots).map(Number).sort((a, z) => a - z)) {
        let points: { x: number; y: number | null }[];
        if (xaxis === "cum") {
          points = globalCum(pots[potNo]).map((r) => ({ x: r.globalCum, y: r[metric] as number | null })).filter((p) => !isNaN(p.x));
        } else {
          points = pots[potNo]
            .slice()
            .sort((a, z) => (Number(a.minute) || 0) - (Number(z.minute) || 0))
            .map((r) => ({ x: Number(r.minute), y: r[metric] as number | null }))
            .filter((p) => !isNaN(p.x));
        }
        if (points.length) { out.push({ name: `${b}·หม้อ${potNo}`, color: PAL[ci % PAL.length], points }); ci++; }
      }
    }
    return out;
  }, [sel, data, metric, xaxis]);

  const hasData = series.length > 0;

  return (
    <Card
      title={redistill ? "เทียบการกลั่นซ้ำ (overlay ต่อหม้อ)" : "เทียบการกลั่น (overlay ต่อหม้อ) + สรุปหัวใจ/Yield"}
      help="หัวใจ = ค่าจริงที่กรอกตอนปิด batch (ถ้าปิดแล้ว) · Yield = ปริมาณ@ดีกรีเป้าหมาย ÷ น้ำหมักที่กลั่น"
    >
      <LoadError err={err} onRetry={() => setTick((n) => n + 1)} what="ค่าที่อ่านระหว่างกลั่น" />
      <BatchPicker list={list} sel={sel} onToggle={toggle} />
      {sel.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-3 text-sm">
          <label>ค่าที่ดู:{" "}
            <span className="inline-block w-48 align-middle">
              <Select value={metric} onChange={(e) => setMetric(e.target.value as typeof metric)}>
                {D_METRICS.map((m) => <option key={m.key} value={m.key}>{m.label}</option>)}
              </Select>
            </span>
          </label>
          <label>แกนนอน:{" "}
            <span className="inline-block w-40 align-middle">
              <Select value={xaxis} onChange={(e) => setXaxis(e.target.value as typeof xaxis)}>
                <option value="minute">นาทีที่</option>
                <option value="cum">ปริมาณสะสม</option>
              </Select>
            </span>
          </label>
        </div>
      )}
      {sel.length === 0 ? (
        <p className="mt-3 text-sm text-faint">เลือก batch (หลายอันได้) เพื่อเทียบเส้นโค้งการกลั่น</p>
      ) : !hasData ? (
        <p className="mt-3 text-sm text-faint">batch ที่เลือกยังไม่มีข้อมูลการกลั่น</p>
      ) : (
        <div className="mt-4 space-y-4">
          <XYChart series={series} xLabel={xaxis === "cum" ? "ปริมาณสะสม (ล.)" : "นาทีที่"} height={300} />
          <div className="overflow-x-auto">
            <table className="tbl tbl-cards">
              <thead>
                <tr><th>Batch</th><th className="num">หม้อ</th><th className="num">หัวใจ(ล.)</th><th className="num">ดีกรี@20</th><th className="num">เป้าหมาย°</th><th className="num">ปริมาณ@เป้า(ล.)</th><th className="num">Yield</th></tr>
              </thead>
              <tbody>
                {sel.filter((b) => (data[b] ?? []).length).map((b) => {
                  const s = distillSummary(data[b] ?? []);
                  const useLog = !!(final[b] && final[b].vol > 0);
                  const vol = useLog ? final[b].vol : s.totalVol;
                  const abv = useLog ? final[b].abv : s.abv;
                  const target = degreeMap[nameMap[b] ?? ""] ?? NaN;
                  const eq = equivVol(vol, abv, target);
                  const yld = !isNaN(eq) && s.charge > 0 ? (eq / s.charge) * 100 : NaN;
                  return (
                    <tr key={b}>
                      <td className="c-t font-medium">{b}</td>
                      <td className="c-a num">{s.potCount}<span className="font-normal text-muted md:hidden"> หม้อ</span></td>
                      <td className="c-k num" data-l="หัวใจ (ล.)">{fmt(vol, 2)}</td>
                      <td className="c-k num" data-l="ดีกรี@20">{fmt(abv)}%</td>
                      <td className="c-k num" data-l="เป้าหมาย">{isNaN(target) ? "—" : fmt(target, 0) + "°"}</td>
                      <td className="c-k num" data-l="ปริมาณ@เป้า (ล.)">{isNaN(eq) ? "—" : fmt(eq, 2)}</td>
                      <td className="c-k num" data-l="Yield">{isNaN(yld) ? "—" : fmt(yld) + "%"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </Card>
  );
}
