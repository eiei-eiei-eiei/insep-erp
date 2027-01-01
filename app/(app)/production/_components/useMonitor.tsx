"use client";

/**
 * ค่าติดตามหมัก (D251) — อ่าน/แก้/ลบ/บันทึกค่าวัด ที่เดียวของ ตารางจอคอม · แผ่น batch · แผ่นจดค่าบนมือถือ
 */
import { useCallback, useEffect, useState } from "react";
import { getFermentMonitorAction, saveFermentMonitorAction, updateFermentMonitorAction, deleteFermentMonitorAction } from "../actions";
import { useConfirm } from "@/lib/shared/ui";
import { IconEdit, IconTrash } from "@/lib/shared/icons";
import type { useDateFmt } from "@/lib/shared/dateFormatContext";
import { useScreenEntity } from "@/lib/shared/screenEntityContext";
import { logRowActions } from "@/lib/production/rowActions";
import { CardEdit } from "./RowKit";
import { Field, NumInput, TextInput, useSaver } from "./ui";

export type MonitorRow = {
  id: number;
  measure_date: string;
  measure_time: string | null;
  ph: number | null;
  brix: number | null;
  temp: number | null;
  note: string | null;
};
/** ค่าที่พิมพ์ก่อนบันทึก (ช่องว่าง = ไม่ได้วัด) */
export type ReadingDraft = { date: string; time: string; ph: string; brix: string; temp: string; note: string };
type EditFields = { measureDate: string; measureTime: string; ph: string; brix: string; temp: string; note: string };

export const whenText = (d: ReturnType<typeof useDateFmt>, r: Pick<MonitorRow, "measure_date" | "measure_time">) =>
  `${d.day(String(r.measure_date))} ${r.measure_time?.slice(0, 5) ?? ""}`.trim();

/** จดค่าใหม่ — จอคอมกับมือถือส่งค่าชุดเดียวกัน */
export function useSaveReading() {
  // ทาง Y (D189) — กิจการของจอ: ส่งไปกับทุกปุ่มบันทึก (แท็บค้างจอกิจการเก่า = DB บล็อกให้รีเฟรช)
  const { entityId } = useScreenEntity();
  const { pending, run } = useSaver();
  function save(batch: string, productName: string, d: ReadingDraft, onOk: () => void) {
    run(
      () =>
        saveFermentMonitorAction({ entityId,
          date: d.date, time: d.time, batch, productName,
          ph: d.ph ? parseFloat(d.ph) : null,
          brix: d.brix ? parseFloat(d.brix) : null,
          temp: d.temp ? parseFloat(d.temp) : null,
          note: d.note,
        }),
      "บันทึกค่าติดตามหมักเรียบร้อย",
      onOk,
    );
  }
  return { pending, save };
}

/** ค่าที่จดไว้ของ batch เดียว (เก่า→ใหม่) + แก้/ลบ */
export function useReadings(batch: string, canWrite: boolean) {
  const { entityId } = useScreenEntity();
  const { pending, run } = useSaver();
  const { confirmNode, ask } = useConfirm();
  const [history, setHistory] = useState<MonitorRow[]>([]);
  const [histErr, setHistErr] = useState(false);
  const [loading, setLoading] = useState(Boolean(batch));
  const [editId, setEditId] = useState<number | null>(null);
  const [edit, setEdit] = useState<EditFields>({ measureDate: "", measureTime: "", ph: "", brix: "", temp: "", note: "" });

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
    setLoading(false);
  }, []);

  useEffect(() => { load(batch); }, [batch, load]);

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
  const setE = (k: keyof EditFields) => (e: { target: { value: string } }) => setEdit({ ...edit, [k]: e.target.value });
  const actionsOf = (r: MonitorRow) => logRowActions(canWrite).map((a) => ({
    ...a, disabled: pending,
    icon: a.key === "edit" ? <IconEdit size={16} /> : <IconTrash size={16} />,
    onClick: () => (a.key === "edit" ? startEdit(r) : void del(r)),
  }));
  return { history, histErr, loading, load, pending, editId, edit, setE, saveEdit, cancelEdit: () => setEditId(null), actionsOf, confirmNode };
}
export type Readings = ReturnType<typeof useReadings>;

/** ช่องแก้ชุดเดียว ใช้ทั้งแถวตารางจอคอม (กว้างคงที่) และฟอร์มในการ์ดมือถือ (`full` = เต็มช่อง) */
export function readingFields({ edit, setE }: Readings, full = false) {
  const cell = (w: string) => (full ? "" : w);
  return {
    when: <TextInput type="date" value={edit.measureDate} onChange={setE("measureDate")} className={cell("w-32")} />,
    time: <TextInput type="time" value={edit.measureTime} onChange={setE("measureTime")} className={cell("w-24")} />,
    ph: <NumInput value={edit.ph} onChange={setE("ph")} className={cell("w-16")} />,
    brix: <NumInput value={edit.brix} onChange={setE("brix")} className={cell("w-16")} />,
    temp: <NumInput value={edit.temp} onChange={setE("temp")} className={cell("w-16")} />,
    note: <TextInput value={edit.note} onChange={setE("note")} />,
  };
}

/** ฟอร์มแก้ค่าวัดที่กางใต้การ์ด (มือถือ) */
export function ReadingEdit({ m }: { m: Readings }) {
  const f = readingFields(m, true);
  return (
    <CardEdit onSave={m.saveEdit} onCancel={m.cancelEdit} disabled={m.pending}>
      <Field label="วันที่">{f.when}</Field>
      <Field label="เวลา">{f.time}</Field>
      <Field label="pH">{f.ph}</Field>
      <Field label="Brix">{f.brix}</Field>
      <Field label="อุณหภูมิ (°C)">{f.temp}</Field>
      <Field label="หมายเหตุ">{f.note}</Field>
    </CardEdit>
  );
}
