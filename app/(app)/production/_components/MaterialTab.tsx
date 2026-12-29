"use client";

import { LoadMore, useRecentList } from "@/lib/shared/loadMoreButton";
import { LIST_STEP } from "@/lib/shared/loadMore";
import { Combobox, useConfirm } from "@/lib/shared/ui";
import { useEffect, useState } from "react";
import { saveMaterialAction, getRecentMaterialsAction, deleteMaterialLogAction, updateMaterialLogAction } from "../actions";
import { Card, Field, MissingHint, NumInput, RowBtn, SaveButton, Select, TextInput, todayISO, useSaver } from "./ui";
import { MATERIAL_TYPES, type Material } from "./types";
import { IconEdit, IconTrash } from "@/lib/shared/icons";
import { useDateFmt } from "@/lib/shared/dateFormatContext";
import { useScreenEntity } from "@/lib/shared/screenEntityContext";
import { usePhone } from "@/lib/shared/usePhone";
import { ListCard } from "@/lib/shared/listCard";
import { logRowActions } from "@/lib/production/rowActions";
import { CardEdit, LogBtns } from "./RowKit";

type RecentMaterial = Awaited<ReturnType<typeof getRecentMaterialsAction>>[number];
type EditFields = { date: string; transType: string; materialId: string; amount: string; docRef: string; note: string };

export function MaterialTab({ materials, canWrite }: { materials: Material[]; canWrite: boolean }) {
  // ทาง Y (D189) — กิจการของจอ: ส่งไปกับทุกปุ่มบันทึก (แท็บค้างจอกิจการเก่า = DB บล็อกให้รีเฟรช)
  const { entityId } = useScreenEntity();
  const d = useDateFmt();
  const { pending, run } = useSaver();
  const { confirmNode, ask } = useConfirm();
  const phone = usePhone();
  const [date, setDate] = useState(todayISO());
  const [transType, setTransType] = useState<string>("รับ");
  const [materialId, setMaterialId] = useState("");
  const [amount, setAmount] = useState("");
  const [docRef, setDocRef] = useState("");
  const [note, setNote] = useState("");
  // D202 — รายการล่าสุดกดโหลดเพิ่มได้ (เดิมเห็นแค่ 30 รายการ แก้/ลบของเก่ากว่านั้นจากแอปไม่ได้)
  const recentList = useRecentList((n) => getRecentMaterialsAction(n) as Promise<RecentMaterial[]>, LIST_STEP.prodRecent);
  const recent = recentList.rows;
  const [editId, setEditId] = useState<number | null>(null);
  const [edit, setEdit] = useState<EditFields>({ date: "", transType: "รับ", materialId: "", amount: "", docRef: "", note: "" });
  const matName = (id: string) => materials.find((m) => m.material_id === id)?.name ?? id;

  function loadRecent() { void recentList.load(); }
  // โหลดครั้งแรกครั้งเดียว (loadRecent อ่านจำนวนที่โหลดไว้ล่าสุดเอง · D202)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { loadRecent(); }, []);

  function submit() {
    if (!materialId || !amount) return;
    run(
      () =>
        saveMaterialAction({ entityId,
          date,
          transType,
          materialId,
          amount: parseFloat(amount),
          docRef,
          note,
        }),
      "บันทึกวัตถุดิบเรียบร้อย",
      () => {
        setAmount("");
        setDocRef("");
        setNote("");
        loadRecent();
      },
    );
  }
  async function del(r: RecentMaterial) {
    if (!(await ask({ title: `ลบรายการ ${matName(r.material_id as string)} (${r.trans_type} ${r.amount})?`, confirmText: "ลบ", danger: true }))) return;
    run(() => deleteMaterialLogAction(entityId, r.id as number), "ลบรายการเรียบร้อย", loadRecent);
  }
  function startEdit(r: RecentMaterial) {
    setEditId(r.id as number);
    setEdit({
      date: String(r.doc_date).slice(0, 10),
      transType: (r.trans_type as string) ?? "รับ",
      materialId: (r.material_id as string) ?? "",
      amount: String(r.amount ?? ""),
      docRef: (r.doc_ref as string) ?? "",
      note: (r.note as string) ?? "",
    });
  }
  function saveEdit() {
    if (editId == null) return;
    run(
      () => updateMaterialLogAction(entityId, editId, {
        date: edit.date, transType: edit.transType, materialId: edit.materialId,
        amount: parseFloat(edit.amount) || 0, docRef: edit.docRef, note: edit.note,
      }),
      "แก้ไขรายการเรียบร้อย (สต็อกวัตถุดิบปรับให้แล้ว)",
      () => { setEditId(null); loadRecent(); },
    );
  }

  // ช่องแก้ชุดเดียว ใช้ทั้งแถวตารางจอคอม (กว้างคงที่) และฟอร์มในการ์ดมือถือ (เต็มช่อง)
  const cell = (w: string) => (phone ? "" : w);
  const f = {
    when: <TextInput type="date" value={edit.date} onChange={(e) => setEdit({ ...edit, date: e.target.value })} className={cell("w-36")} />,
    type: <Select value={edit.transType} onChange={(e) => setEdit({ ...edit, transType: e.target.value })} className={cell("w-28")}>{MATERIAL_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}</Select>,
    material: <div className={cell("w-44")}>{/* D185 — พิมพ์ค้นได้ในแถวตาราง (รายการลอยพ้นกรอบเลื่อน) */}<Combobox aria-label="วัตถุดิบ" value={edit.materialId} onChange={(v) => setEdit({ ...edit, materialId: v })} options={materials.map((m) => ({ value: m.material_id, label: m.name }))} /></div>,
    amount: <NumInput value={edit.amount} onChange={(e) => setEdit({ ...edit, amount: e.target.value })} className={cell("w-24 text-right")} />,
    docRef: <TextInput value={edit.docRef} onChange={(e) => setEdit({ ...edit, docRef: e.target.value })} className={cell("w-28")} placeholder="หลักฐาน" />,
    note: <TextInput value={edit.note} onChange={(e) => setEdit({ ...edit, note: e.target.value })} placeholder="หมายเหตุ" />,
  };
  const cantSave = pending || !edit.materialId;
  const actionsOf = (r: RecentMaterial) => logRowActions(canWrite).map((a) => ({
    ...a, disabled: pending,
    icon: a.key === "edit" ? <IconEdit size={16} /> : <IconTrash size={16} />,
    onClick: () => (a.key === "edit" ? startEdit(r) : void del(r)),
  }));
  const unitOf = (id: string) => materials.find((m) => m.material_id === id)?.unit ?? "";

  return (
    <div className="space-y-5">
      {confirmNode}
    {canWrite && <Card title="บันทึกวัตถุดิบ (รับ/จ่าย)">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <Field label="วันที่">
          <TextInput type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </Field>
        <Field label="ประเภท">
          <Select value={transType} onChange={(e) => setTransType(e.target.value)}>
            {MATERIAL_TYPES.map((t) => (
              <option key={t} value={t}>{t}</option>
            ))}
          </Select>
        </Field>
        <Field label="วัตถุดิบ">
          <Combobox
            options={materials.map((m) => ({ value: m.material_id, label: `${m.name} ${m.unit ? `(${m.unit})` : ""}`.trim() }))}
            value={materialId}
            onChange={setMaterialId}
            placeholder="-- เลือกวัตถุดิบ --"
          />
        </Field>
        <Field label="จำนวน">
          <NumInput value={amount} onChange={(e) => setAmount(e.target.value)} />
        </Field>
        <Field label="หลักฐานเลขที่ (ถ้ามี)">
          <TextInput value={docRef} onChange={(e) => setDocRef(e.target.value)} />
        </Field>
        <Field label="หมายเหตุ">
          <TextInput value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
      </div>
      <div className="mt-4">
        <SaveButton pending={pending} onClick={submit} disabled={!materialId || !amount}>
          บันทึกวัตถุดิบ
        </SaveButton>
        <MissingHint checks={[{ label: "วัตถุดิบ", ok: !!materialId }, { label: "จำนวน", ok: !!amount }]} />
      </div>
    </Card>}

    <Card title={canWrite ? "รายการล่าสุด (แก้ไข / ลบ ได้จากแอป)" : "รายการล่าสุด"} help="แสดง 30 รายการล่าสุด · แก้/ลบแล้วสต็อกวัตถุดิบปรับให้อัตโนมัติ">
      {recent.length === 0 ? <p className="text-sm text-faint">— ยังไม่มีรายการ —</p> : (<>
        {phone && <div className="space-y-2">
          {recent.map((r, i) => (
            <ListCard key={r.id as number} hint={i === 0}
              title={matName(r.material_id as string)}
              amount={`${r.amount as number} ${unitOf(r.material_id as string)}`.trim()}
              meta={<span className="text-xs text-muted">{r.trans_type as string}</span>}
              sub={[d.date(String(r.doc_date)), r.doc_ref, r.note].filter(Boolean).join(" · ")}
              menuTitle={`${matName(r.material_id as string)} · ${r.trans_type} ${r.amount}`}
              actions={actionsOf(r)}
              below={canWrite && editId === (r.id as number) && (
                <CardEdit onSave={saveEdit} onCancel={() => setEditId(null)} disabled={cantSave}>
                  <div className="col-span-2"><Field label="วันที่">{f.when}</Field></div>
                  <div className="col-span-2"><Field label="วัตถุดิบ">{f.material}</Field></div>
                  <Field label="ประเภท">{f.type}</Field>
                  <Field label="จำนวน">{f.amount}</Field>
                  <Field label="หลักฐานเลขที่">{f.docRef}</Field>
                  <Field label="หมายเหตุ">{f.note}</Field>
                </CardEdit>
              )}
            />
          ))}
        </div>}
        {!phone && <div className="overflow-x-auto">
          <table className="tbl">
            <thead><tr><th>วันที่</th><th>ประเภท</th><th>วัตถุดิบ</th><th className="num">จำนวน</th><th>หลักฐาน/หมายเหตุ</th><th></th></tr></thead>
            <tbody>
              {recent.map((r) => (
                canWrite && editId === (r.id as number) ? (
                  <tr key={r.id as number} className="editing">
                    <td>{f.when}</td>
                    <td>{f.type}</td>
                    <td>{f.material}</td>
                    <td>{f.amount}</td>
                    <td><div className="flex gap-1">{f.docRef}{f.note}</div></td>
                    <td className="whitespace-nowrap">
                      <RowBtn tone="green" onClick={saveEdit} disabled={cantSave}>บันทึก</RowBtn>
                      <RowBtn onClick={() => setEditId(null)} className="ml-1">ยกเลิก</RowBtn>
                    </td>
                  </tr>
                ) : (
                  <tr key={r.id as number}>
                    <td className="whitespace-nowrap">{d.date(String(r.doc_date))}</td>
                    <td>{r.trans_type as string}</td>
                    <td>{matName(r.material_id as string)}</td>
                    <td className="num">{r.amount as number}</td>
                    <td className="text-faint">{[r.doc_ref, r.note].filter(Boolean).join(" · ")}</td>
                    <td className="whitespace-nowrap">
                      <LogBtns actions={actionsOf(r)} />
                    </td>
                  </tr>
                )
              ))}
            </tbody>
          </table>
        </div>}
        <LoadMore shown={recent.length} hasMore={recentList.hasMore} step={recentList.step} onMore={() => void recentList.more()} pending={recentList.pending} />
      </>)}
    </Card>
    </div>
  );
}
