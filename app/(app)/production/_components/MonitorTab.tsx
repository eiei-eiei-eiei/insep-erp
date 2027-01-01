"use client";

import { Combobox, LoadError, RowBtn, useRead } from "@/lib/shared/ui";
import { useState } from "react";
import { getOpenBatchCardsAction } from "../actions";
import { Card, Field, MissingHint, NumInput, SaveButton, TextInput, todayISO } from "./ui";
import { LineChart } from "./LineChart";
import { chartColor } from "@/lib/shared/chart";
import type { PendingBatch } from "./types";
import { useDataVersion } from "@/lib/shared/dataChanged";
import { useDateFmt } from "@/lib/shared/dateFormatContext";
import { usePhone } from "@/lib/shared/usePhone";
import { LogBtns } from "./RowKit";
import { MonitorPhone } from "./MonitorPhone";
import { Faces } from "./ProdBits";
import { readingFields, useReadings, useSaveReading, whenText, type ReadingDraft } from "./useMonitor";

type Props = {
  active: boolean;
  pending: PendingBatch[];
  batch: string;              // batch ร่วมของ workspace (เลือกครั้งเดียวใช้ทุกแท็บ)
  onBatchChange: (b: string) => void;
  /** ไปแท็บอื่นพร้อมเลือก batch (ปุ่มขั้นถัดไปบนมือถือ) */
  onOpen: (batch: string, tab: string) => void;
  canWrite: boolean;
};

export function MonitorTab(p: Props) {
  const phone = usePhone();
  const v = useDataVersion("production");
  // มือถือดูทุก batch ที่ยังไม่จบพร้อมกัน (จอคอมเลือกทีละ batch) — จอคอมจึงไม่อ่านชุดนี้
  const cards = useRead(getOpenBatchCardsAction, [v, p.active], { skip: !phone || !p.active });
  const saver = useSaveReading();
  return <Faces phone={<MonitorPhone {...p} cards={cards} saver={saver} />} desk={<MonitorDesk {...p} saver={saver} />} />;
}

function MonitorDesk({ pending: batches, batch, onBatchChange: setBatch, canWrite, saver }: Props & { saver: ReturnType<typeof useSaveReading> }) {
  const d = useDateFmt();
  const phone = usePhone();
  const m = useReadings(batch, canWrite);
  const { history, histErr, load } = m;
  const pending = saver.pending || m.pending;
  const [date, setDate] = useState(todayISO());
  const [time, setTime] = useState("");
  const [ph, setPh] = useState("");
  const [brix, setBrix] = useState("");
  const [temp, setTemp] = useState("");
  const [note, setNote] = useState("");

  const productName = batches.find((b) => b.batch === batch)?.productName ?? "";

  function submit() {
    if (!batch) return;
    const draft: ReadingDraft = { date, time, ph, brix, temp, note };
    saver.save(batch, productName, draft, () => { setPh(""); setBrix(""); setTemp(""); setNote(""); load(batch); });
  }
  const f = readingFields(m);

  const labels = history.map((r) => `${d.day(String(r.measure_date))}${r.measure_time ? " " + r.measure_time.slice(0, 5) : ""}`);

  return (
    <div className="space-y-5">
      {m.confirmNode}
      <Card title="ติดตามการหมัก (pH / Brix / อุณหภูมิ)">
        {batches.length === 0 && (
          <p className="mb-3 text-sm text-warn">ยังไม่มี batch ที่กำลังหมัก (ลงหมักก่อน)</p>
        )}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="Batch">
            <Combobox
              options={batches.map((b) => ({ value: b.batch, label: `${b.batch} (${b.productName})` }))}
              value={batch}
              onChange={setBatch}
              placeholder="-- เลือก batch --"
            />
          </Field>
          {canWrite && <>
          <Field label="วันที่"><TextInput type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
          <Field label="เวลา"><TextInput type="time" value={time} onChange={(e) => setTime(e.target.value)} /></Field>
          <Field label="pH"><NumInput value={ph} onChange={(e) => setPh(e.target.value)} /></Field>
          <Field label="Brix"><NumInput value={brix} onChange={(e) => setBrix(e.target.value)} /></Field>
          <Field label="อุณหภูมิ (°C)"><NumInput value={temp} onChange={(e) => setTemp(e.target.value)} /></Field>
          <Field label="หมายเหตุ"><TextInput value={note} onChange={(e) => setNote(e.target.value)} /></Field>
          </>}
        </div>
        {canWrite && <div className="mt-4">
          <SaveButton pending={pending} onClick={submit} disabled={!batch}>บันทึกค่าวัด</SaveButton>
          <MissingHint checks={[{ label: "Batch", ok: !!batch }]} prefix="ยังเลือกไม่ครบ" />
        </div>}
      </Card>

      {batch && (
        <Card title={`กราฟแนวโน้มการหมัก — ${batch}`}>
          <LoadError err={histErr} onRetry={() => load(batch)} what="ค่าติดตามหมัก" />
          {histErr ? null : history.length === 0 ? (
            <p className="text-sm text-faint">ยังไม่มีค่าวัดของ batch นี้</p>
          ) : (
            <>
              <LineChart
                labels={labels}
                xLabel="ครั้งที่วัด (เก่า→ใหม่)"
                series={[
                  { name: "pH", color: chartColor(0), axis: "L", values: history.map((r) => r.ph) },
                  { name: "Brix", color: chartColor(1), axis: "R", values: history.map((r) => r.brix) },
                  { name: "อุณหภูมิ °C", color: chartColor(2), axis: "R", values: history.map((r) => r.temp) },
                ]}
              />
              {!phone && <div className="mt-4 overflow-x-auto">
                <table className="tbl">
                  <thead>
                    <tr><th>วันที่/เวลา</th><th>pH</th><th>Brix</th><th>°C</th><th>หมายเหตุ</th><th></th></tr>
                  </thead>
                  <tbody>
                    {history.map((r) => (
                      canWrite && m.editId === r.id ? (
                        <tr key={r.id} className="editing">
                          <td><div className="flex gap-1">{f.when}{f.time}</div></td>
                          <td>{f.ph}</td>
                          <td>{f.brix}</td>
                          <td>{f.temp}</td>
                          <td>{f.note}</td>
                          <td className="whitespace-nowrap"><RowBtn tone="green" onClick={m.saveEdit} disabled={pending}>บันทึก</RowBtn><RowBtn onClick={m.cancelEdit} className="ml-1">ยกเลิก</RowBtn></td>
                        </tr>
                      ) : (
                        <tr key={r.id}>
                          <td>{whenText(d, r)}</td>
                          <td>{r.ph ?? "—"}</td>
                          <td>{r.brix ?? "—"}</td>
                          <td>{r.temp ?? "—"}</td>
                          <td className="text-faint">{r.note ?? ""}</td>
                          <td className="whitespace-nowrap"><LogBtns actions={m.actionsOf(r)} /></td>
                        </tr>
                      )
                    ))}
                  </tbody>
                </table>
              </div>}
            </>
          )}
        </Card>
      )}
    </div>
  );
}
