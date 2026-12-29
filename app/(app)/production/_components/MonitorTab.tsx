"use client";

import { Combobox, LoadError, RowBtn, useConfirm } from "@/lib/shared/ui";
import { useCallback, useEffect, useState } from "react";
import { getFermentMonitorAction, saveFermentMonitorAction, updateFermentMonitorAction, deleteFermentMonitorAction } from "../actions";
import { Card, Field, MissingHint, NumInput, SaveButton, TextInput, todayISO, useSaver } from "./ui";
import { LineChart } from "./LineChart";
import { chartColor } from "@/lib/shared/chart";
import type { PendingBatch } from "./types";
import { IconEdit, IconTrash } from "@/lib/shared/icons";
import { useDateFmt } from "@/lib/shared/dateFormatContext";
import { useScreenEntity } from "@/lib/shared/screenEntityContext";
import { usePhone } from "@/lib/shared/usePhone";
import { ListCard } from "@/lib/shared/listCard";
import { logRowActions } from "@/lib/production/rowActions";
import { CardEdit, LogBtns } from "./RowKit";

type MonitorRow = {
  id: number;
  measure_date: string;
  measure_time: string | null;
  ph: number | null;
  brix: number | null;
  temp: number | null;
  note: string | null;
};
type EditFields = { measureDate: string; measureTime: string; ph: string; brix: string; temp: string; note: string };

export function MonitorTab({
  pending: batches,
  batch,
  onBatchChange,
  canWrite,
}: {
  pending: PendingBatch[];
  batch: string;              // batch ร่วมของ workspace (เลือกครั้งเดียวใช้ทุกแท็บ)
  onBatchChange: (b: string) => void;
  canWrite: boolean;
}) {
  // ทาง Y (D189) — กิจการของจอ: ส่งไปกับทุกปุ่มบันทึก (แท็บค้างจอกิจการเก่า = DB บล็อกให้รีเฟรช)
  const { entityId } = useScreenEntity();
  const d = useDateFmt();
  const { pending, run } = useSaver();
  const { confirmNode, ask } = useConfirm();
  const phone = usePhone();
  const setBatch = onBatchChange;
  const [date, setDate] = useState(todayISO());
  const [time, setTime] = useState("");
  const [ph, setPh] = useState("");
  const [brix, setBrix] = useState("");
  const [temp, setTemp] = useState("");
  const [note, setNote] = useState("");
  const [history, setHistory] = useState<MonitorRow[]>([]);
  const [histErr, setHistErr] = useState(false);
  const [editId, setEditId] = useState<number | null>(null);
  const [edit, setEdit] = useState<EditFields>({ measureDate: "", measureTime: "", ph: "", brix: "", temp: "", note: "" });

  const productName = batches.find((b) => b.batch === batch)?.productName ?? "";

  const load = useCallback(async (b: string) => {
    if (!b) { setHistory([]); setHistErr(false); return; }
    // D212 — อ่านไม่ได้ ≠ "ยังไม่มีค่าวัด" (D89)
    try {
      setHistory((await getFermentMonitorAction(b)) as MonitorRow[]);
      setHistErr(false);
    } catch {
      setHistory([]);
      setHistErr(true);
    }
  }, []);

  useEffect(() => { load(batch); }, [batch, load]);

  function submit() {
    if (!batch) return;
    run(
      () =>
        saveFermentMonitorAction({ entityId,
          date, time, batch, productName,
          ph: ph ? parseFloat(ph) : null,
          brix: brix ? parseFloat(brix) : null,
          temp: temp ? parseFloat(temp) : null,
          note,
        }),
      "บันทึกค่าติดตามหมักเรียบร้อย",
      () => { setPh(""); setBrix(""); setTemp(""); setNote(""); load(batch); },
    );
  }

  function startEdit(r: MonitorRow) {
    setEditId(r.id);
    setEdit({
      measureDate: String(r.measure_date).slice(0, 10),
      measureTime: r.measure_time?.slice(0, 5) ?? "",
      ph: r.ph?.toString() ?? "", brix: r.brix?.toString() ?? "", temp: r.temp?.toString() ?? "", note: r.note ?? "",
    });
  }
  function saveEdit() {
    if (editId == null) return;
    run(
      () => updateFermentMonitorAction(entityId, editId, {
        measureDate: edit.measureDate, measureTime: edit.measureTime || null,
        ph: edit.ph ? parseFloat(edit.ph) : null, brix: edit.brix ? parseFloat(edit.brix) : null, temp: edit.temp ? parseFloat(edit.temp) : null,
        note: edit.note,
      }),
      "แก้ไขค่าวัดเรียบร้อย",
      () => { setEditId(null); load(batch); },
    );
  }
  async function del(r: MonitorRow) {
    if (!(await ask({ title: "ลบค่าวัดแถวนี้?", confirmText: "ลบ", danger: true }))) return;
    run(() => deleteFermentMonitorAction(entityId, r.id), "ลบค่าวัดเรียบร้อย", () => load(batch));
  }

  // ช่องแก้ชุดเดียว ใช้ทั้งแถวตารางจอคอม (กว้างคงที่) และฟอร์มในการ์ดมือถือ (เต็มช่อง)
  const cell = (w: string) => (phone ? "" : w);
  const setE = (k: keyof EditFields) => (e: { target: { value: string } }) => setEdit({ ...edit, [k]: e.target.value });
  const f = {
    when: <TextInput type="date" value={edit.measureDate} onChange={setE("measureDate")} className={cell("w-32")} />,
    time: <TextInput type="time" value={edit.measureTime} onChange={setE("measureTime")} className={cell("w-24")} />,
    ph: <NumInput value={edit.ph} onChange={setE("ph")} className={cell("w-16")} />,
    brix: <NumInput value={edit.brix} onChange={setE("brix")} className={cell("w-16")} />,
    temp: <NumInput value={edit.temp} onChange={setE("temp")} className={cell("w-16")} />,
    note: <TextInput value={edit.note} onChange={setE("note")} />,
  };
  const actionsOf = (r: MonitorRow) => logRowActions(canWrite).map((a) => ({
    ...a, disabled: pending,
    icon: a.key === "edit" ? <IconEdit size={16} /> : <IconTrash size={16} />,
    onClick: () => (a.key === "edit" ? startEdit(r) : void del(r)),
  }));
  const whenOf = (r: MonitorRow) => `${d.day(String(r.measure_date))} ${r.measure_time?.slice(0, 5) ?? ""}`.trim();

  const labels = history.map((r) => `${d.day(String(r.measure_date))}${r.measure_time ? " " + r.measure_time.slice(0, 5) : ""}`);

  return (
    <div className="space-y-5">
      {confirmNode}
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
              {phone && <div className="mt-4">
                {history.map((r, i) => (
                  <ListCard key={r.id} flat hint={i === 0}
                    title={whenOf(r)}
                    sub={<>
                      <div className="tnum">{[r.ph != null && `pH ${r.ph}`, r.brix != null && `Brix ${r.brix}`, r.temp != null && `${r.temp}°C`].filter(Boolean).join(" · ") || "—"}</div>
                      {r.note && <div className="text-faint">{r.note}</div>}
                    </>}
                    menuTitle={`ค่าวัด ${whenOf(r)}`}
                    actions={actionsOf(r)}
                    below={canWrite && editId === r.id && (
                      <CardEdit onSave={saveEdit} onCancel={() => setEditId(null)} disabled={pending}>
                        <div className="col-span-2"><Field label="วันที่">{f.when}</Field></div>
                        <Field label="เวลา">{f.time}</Field>
                        <Field label="pH">{f.ph}</Field>
                        <Field label="Brix">{f.brix}</Field>
                        <Field label="อุณหภูมิ (°C)">{f.temp}</Field>
                        <div className="col-span-2"><Field label="หมายเหตุ">{f.note}</Field></div>
                      </CardEdit>
                    )}
                  />
                ))}
              </div>}
              {!phone && <div className="mt-4 overflow-x-auto">
                <table className="tbl">
                  <thead>
                    <tr><th>วันที่/เวลา</th><th>pH</th><th>Brix</th><th>°C</th><th>หมายเหตุ</th><th></th></tr>
                  </thead>
                  <tbody>
                    {history.map((r) => (
                      canWrite && editId === r.id ? (
                        <tr key={r.id} className="editing">
                          <td><div className="flex gap-1">{f.when}{f.time}</div></td>
                          <td>{f.ph}</td>
                          <td>{f.brix}</td>
                          <td>{f.temp}</td>
                          <td>{f.note}</td>
                          <td className="whitespace-nowrap"><RowBtn tone="green" onClick={saveEdit} disabled={pending}>บันทึก</RowBtn><RowBtn onClick={() => setEditId(null)} className="ml-1">ยกเลิก</RowBtn></td>
                        </tr>
                      ) : (
                        <tr key={r.id}>
                          <td>{whenOf(r)}</td>
                          <td>{r.ph ?? "—"}</td>
                          <td>{r.brix ?? "—"}</td>
                          <td>{r.temp ?? "—"}</td>
                          <td className="text-faint">{r.note ?? ""}</td>
                          <td className="whitespace-nowrap"><LogBtns actions={actionsOf(r)} /></td>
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
