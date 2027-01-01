"use client";

import { LoadMore } from "@/lib/shared/loadMoreButton";
import { Combobox, useConfirm } from "@/lib/shared/ui";
import { useEffect, useState } from "react";
import { drawableBatches } from "@/lib/production/batchStep";
import { diluteCalc, isFermented } from "@/lib/production/calc";
import {
  getRecentDrawsAction,
  getRemainingFermentedVolAction,
  saveDrawAction,
  updateDrawLogAction,
  deleteDrawLogAction,
} from "../actions";
import { Card, Field, MissingHint, NumInput, RowBtn, SaveButton, Select, TextInput, todayISO, useSaver } from "./ui";
import type { PendingBatch, Product } from "./types";
import { IconEdit, IconTrash } from "@/lib/shared/icons";
import { useDateFmt } from "@/lib/shared/dateFormatContext";
import { useScreenEntity } from "@/lib/shared/screenEntityContext";
import { usePhone } from "@/lib/shared/usePhone";
import { logRowActions } from "@/lib/production/rowActions";
import { LogBtns } from "./RowKit";
import { Faces } from "./ProdBits";
import { DrawPhone } from "./DrawPhone";
import { useRecent } from "./useRecent";
import { useRemaining } from "./useRemaining";

export type RecentDraw = Awaited<ReturnType<typeof getRecentDrawsAction>>[number];
type EditFields = {
  date: string; productName: string; batch: string; vol: string; abv: string;
  adjustDate: string; water: string; finalVol: string; finalAbv: string; note: string;
};

/**
 * D78 — แท็บ "รินน้ำสุราแช่" (เส้นทางผลิตสุราแช่ · แทนแท็บกลั่น+ปรุงของสุรากลั่น)
 *
 * 1 ครั้งที่หมัก = 1 แถว (unique ที่ DB) เพราะฟอร์ม ภส. หักน้ำหมักของ batch นั้น **ทั้งก้อน**
 * ต่อ 1 แถว — รินซ้ำ = หักซ้ำ = เลขยื่นราชการผิด (กติกาเดียวกับ "ปิด batch" ของสุรากลั่น)
 *
 * ขั้นปรุง (เติมน้ำ/น้ำตาล/ปรับดีกรี) อยู่ในแถวเดียวกัน ไม่แยกเป็น log_dilute เพราะฟอร์มสุราแช่
 * ไม่มีคอลัมน์รองรับขั้นปรุง — ยอดที่ลงฟอร์มคือยอด **หลังปรุง** (พร้อมบรรจุ)
 */
type Props = {
  products: Product[];
  pending: PendingBatch[];
  batch: string;
  onBatchChange: (b: string) => void;
  canWrite: boolean;
};
/** สมองของแท็บริน — จอคอมกับมือถือใช้ก้อนเดียวกัน (D251) */
function useDraw({ products, pending, batch, onBatchChange, canWrite }: Props) {
  // ทาง Y (D189) — กิจการของจอ: ส่งไปกับทุกปุ่มบันทึก (แท็บค้างจอกิจการเก่า = DB บล็อกให้รีเฟรช)
  const { entityId } = useScreenEntity();
  const d = useDateFmt();
  const { pending: busy, run } = useSaver();
  const { confirmNode, ask } = useConfirm();
  const [date, setDate] = useState(todayISO());
  const [productName, setProductName] = useState("");
  const [vol, setVol] = useState("");
  const [abv, setAbv] = useState("");
  const [adjust, setAdjust] = useState(false);
  const [adjustDate, setAdjustDate] = useState("");
  const [water, setWater] = useState("");
  const [finalVol, setFinalVol] = useState("");
  const [finalAbv, setFinalAbv] = useState("");
  const [note, setNote] = useState("");
  // เฉพาะสินค้าประเภท "สุราแช่" — ห้ามให้เลือกสุรากลั่นมาลงที่นี่ (ฟอร์มคนละฉบับ)
  const fermentedNames = Array.from(new Set(products.filter((p) => isFermented(p.liquor_type)).map((p) => p.name)));
  // 🚨 D251 — batch เป็น state ร่วมทุกแท็บ ⇒ มาจากแท็บกลั่นอาจเป็นสุรากลั่น: แท็บนี้ถือว่า "ยังไม่ได้เลือก"
  //    (เดิมจอคอมรินได้ทั้งที่เป็นสุรากลั่น = ลงฟอร์ม ภส. ผิดฉบับ · มือถือกันไว้แล้ว)
  const product = fermentedNames.includes(productName) ? productName : "";
  // ครั้งที่หมักที่ยังไม่ได้ริน (pendingBatches ตัด batch ที่รินแล้วออกให้ที่ฝั่ง server)
  const batchOptions = drawableBatches(pending, product);
  const picked = batchOptions.find((b) => b.batch === batch);
  // D89/D245 — อ่านไม่ได้ = ไม่รู้ (null) ไม่ใช่ 0 ที่อ่านว่าของหมด · บันทึกแล้วอ่านใหม่เอง
  const remain = useRemaining(product, getRemainingFermentedVolAction);
  const remaining = remain.value;
  // D202 — รายการล่าสุดกดโหลดเพิ่มได้ (เดิมเห็นแค่ 30 รายการ แก้/ลบของเก่ากว่านั้นจากแอปไม่ได้)
  const recentList = useRecent<RecentDraw>((n) => getRecentDrawsAction(n) as Promise<RecentDraw[]>);
  const recent = recentList.rows;
  const [editId, setEditId] = useState<number | null>(null);
  const [edit, setEdit] = useState<EditFields>({
    date: "", productName: "", batch: "", vol: "", abv: "",
    adjustDate: "", water: "", finalVol: "", finalAbv: "", note: "",
  });

  function loadRecent() { void recentList.load(); }
  // โหลดครั้งแรกครั้งเดียว (loadRecent อ่านจำนวนที่โหลดไว้ล่าสุดเอง · D202)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { loadRecent(); }, []);
  // เลือก batch แล้วเติมชื่อสุราให้ (batch เป็น state ร่วมของทั้ง workspace)
  useEffect(() => {
    if (!batch) return;
    const b = pending.find((x) => x.batch === batch);
    if (b && b.productName && b.productName !== productName) setProductName(b.productName);
  }, [batch, pending, productName]);

  /** ช่วยคำนวณขั้นปรุง 2 ทาง (C1·V1 = C2·V2) — ใช้ตัวเดียวกับแท็บปรุงของสุรากลั่น */
  function recalc(source: "v1" | "v2", next: { v1?: string; c1?: string; c2?: string; v2?: string }) {
    const nv1 = next.v1 ?? vol, nc1 = next.c1 ?? abv, nc2 = next.c2 ?? finalAbv, nv2 = next.v2 ?? finalVol;
    if (next.v1 !== undefined) setVol(next.v1);
    if (next.c1 !== undefined) setAbv(next.c1);
    if (next.c2 !== undefined) setFinalAbv(next.c2);
    if (next.v2 !== undefined) setFinalVol(next.v2);
    if (!adjust) return;
    const r = diluteCalc(source, {
      v1: parseFloat(nv1) || 0, c1: parseFloat(nc1) || 0,
      c2: parseFloat(nc2) || 0, v2: parseFloat(nv2) || 0,
    });
    if (source === "v1") setFinalVol(String(r.v2));
    else setVol(String(r.v1));
    setWater(String(r.water));
  }

  function submit() {
    if (checks.some((c) => !c.ok)) return;
    const n = (v: string) => (v === "" ? null : parseFloat(v));
    run(
      () => saveDrawAction({ entityId,
        date,
        productName: product,
        batch,
        vol: parseFloat(vol),
        abv: parseFloat(abv),
        adjustDate: adjust ? adjustDate || null : null,
        water: adjust ? n(water) : null,
        finalVol: adjust ? n(finalVol) : null,
        finalAbv: adjust ? n(finalAbv) : null,
        note,
      }),
      `บันทึกรินน้ำสุราแช่ ครั้งที่หมัก ${batch} เรียบร้อย`,
      () => {
        setVol(""); setAbv(""); setWater(""); setFinalVol(""); setFinalAbv(""); setNote(""); setAdjustDate("");
        onBatchChange("");
        loadRecent();
      },
    );
  }

  async function del(r: RecentDraw) {
    if (!(await ask({ title: `ลบรายการรินน้ำสุราแช่ ครั้งที่หมัก ${r.batch} (${d.date(String(r.draw_date))})?`, detail: `น้ำหมักของ batch นี้จะกลับมาเป็นยอดคงเหลือ`, confirmText: "ลบ", danger: true }))) return;
    run(() => deleteDrawLogAction(entityId, r.id as number), "ลบรายการเรียบร้อย", loadRecent);
  }
  function startEdit(r: RecentDraw) {
    const s = (v: unknown) => (v === null || v === undefined ? "" : String(v));
    setEditId(r.id as number);
    setEdit({
      date: String(r.draw_date).slice(0, 10),
      productName: (r.product_name as string) ?? "",
      batch: (r.batch as string) ?? "",
      vol: s(r.vol), abv: s(r.abv),
      adjustDate: r.adjust_date ? String(r.adjust_date).slice(0, 10) : "",
      water: s(r.water), finalVol: s(r.final_vol), finalAbv: s(r.final_abv),
      note: (r.note as string) ?? "",
    });
  }
  function saveEdit() {
    if (editId == null) return;
    const n = (v: string) => (v === "" ? null : parseFloat(v));
    run(
      () => updateDrawLogAction(entityId, editId, {
        date: edit.date, productName: edit.productName, batch: edit.batch,
        vol: n(edit.vol), abv: n(edit.abv), adjustDate: edit.adjustDate || null,
        water: n(edit.water), finalVol: n(edit.finalVol), finalAbv: n(edit.finalAbv),
        note: edit.note,
      }),
      "แก้ไขรายการเรียบร้อย",
      () => { setEditId(null); loadRecent(); },
    );
  }

  const setE = (k: keyof EditFields) => (v: string) => setEdit({ ...edit, [k]: v });
  const cantSave = busy || !edit.productName || !edit.batch;
  const actionsOf = (r: RecentDraw) => logRowActions(canWrite).map((a) => ({
    ...a, disabled: busy,
    icon: a.key === "edit" ? <IconEdit size={16} /> : <IconTrash size={16} />,
    onClick: () => (a.key === "edit" ? startEdit(r) : void del(r)),
  }));
  const checks = [
    { label: "ชื่อสุรา", ok: !!product },
    { label: "ครั้งที่หมัก", ok: !!picked },
    { label: "ปริมาณน้ำสุราแช่ที่รินได้", ok: !!vol },
    { label: "ดีกรีตอนริน", ok: !!abv },
  ];
  return {
    date, setDate, product, pickProduct: (v: string) => { setProductName(v); onBatchChange(""); }, onBatchChange, batchOptions, picked, remain, remaining,
    vol, abv, adjust, setAdjust, adjustDate, setAdjustDate, water, setWater, finalVol, finalAbv, note, setNote, recalc, submit, checks, busy, confirmNode,
    recentList, recent, editId, setEditId, edit, setE, saveEdit, cantSave, actionsOf, fermentedNames,
  };
}
export type Draw = ReturnType<typeof useDraw>;

export function DrawTab({ active, ...p }: Props & { active: boolean }) {
  const f = useDraw(p);
  if (f.fermentedNames.length === 0) {
    return (
      <Card title="รินน้ำสุราแช่">
        <p className="text-sm text-muted">
          ยังไม่มีสินค้าที่ตั้ง <b>ประเภทสุรา = สุราแช่</b> — ไปที่แท็บ <b>จัดการข้อมูล → สินค้า / สุรา</b>
          แล้วเลือกประเภทสุราให้สินค้าก่อน
        </p>
      </Card>
    );
  }
  return <>{f.confirmNode}<Faces phone={<DrawPhone active={active} canWrite={p.canWrite} f={f} />} desk={<DrawDesk canWrite={p.canWrite} f={f} />} /></>;
}

function DrawDesk({ canWrite, f }: { canWrite: boolean; f: Draw }) {
  const d = useDateFmt();
  const phone = usePhone();
  const { date, setDate, product, onBatchChange, batchOptions, picked, remaining, vol, abv, adjust, setAdjust, adjustDate, setAdjustDate, water, setWater, finalVol, finalAbv, note, setNote, recalc, submit, busy, recentList, recent, editId, setEditId, edit, saveEdit, cantSave, actionsOf, fermentedNames } = f;
  // ช่องแก้ในแถวตาราง
  const setE = (k: keyof EditFields) => (e: { target: { value: string } }) => f.setE(k)(e.target.value);
  const cell = {
    when: <TextInput type="date" value={edit.date} onChange={setE("date")} className="w-36" />,
    adjusted: <TextInput type="date" value={edit.adjustDate} onChange={setE("adjustDate")} className="mt-1 w-36" title="วันที่ปรุงเสร็จ" />,
    product: (
      <Select value={edit.productName} onChange={setE("productName")} className="w-40">
        {!fermentedNames.includes(edit.productName) && edit.productName && <option value={edit.productName}>{edit.productName}</option>}
        {fermentedNames.map((n) => <option key={n} value={n}>{n}</option>)}
      </Select>
    ),
    batch: <TextInput value={edit.batch} onChange={setE("batch")} className="w-20" />,
    vol: <NumInput value={edit.vol} onChange={setE("vol")} className="w-20 text-right" />,
    abv: <NumInput value={edit.abv} onChange={setE("abv")} className="w-16 text-right" />,
    finalVol: <NumInput value={edit.finalVol} onChange={setE("finalVol")} className="w-20 text-right" />,
    water: <NumInput value={edit.water} onChange={setE("water")} className="mt-1 w-20 text-right" placeholder="น้ำที่เติม" />,
    finalAbv: <NumInput value={edit.finalAbv} onChange={setE("finalAbv")} className="w-16 text-right" />,
    note: <TextInput value={edit.note} onChange={setE("note")} />,
  };
  const pickProduct = (
    <Field label="ชื่อสุรา (ประเภทสุราแช่)">
      <Combobox
        options={fermentedNames.map((n) => ({ value: n, label: n }))}
        value={product}
        onChange={f.pickProduct}
        placeholder="-- เลือกชื่อสุรา --"
      />
    </Field>
  );
  const remainText = remaining !== null && (
    <span className="rounded-lg bg-raised px-3 py-1 text-sm text-muted">
      น้ำสุราแช่คงเหลือรอบรรจุ: <b>{remaining.toFixed(2)}</b> ล.
    </span>
  );

  return (
    <div className="space-y-5">
      {!canWrite && (
        <Card title="น้ำสุราแช่คงเหลือรอบรรจุ">
          <div className="grid grid-cols-1 items-end gap-3 sm:grid-cols-2">{pickProduct}<div>{remainText}</div></div>
        </Card>
      )}
      {canWrite && <Card title="รินน้ำสุราแช่ออกจากถังหมัก (1 ครั้งที่หมัก = 1 รายการ)">
        <div className="mb-4 flex flex-wrap items-center gap-3">
          {remainText}
          {picked && (
            <span className="rounded-lg bg-warn-bg px-3 py-1 text-sm text-warn">
              น้ำหมักของ {picked.batch} = <b>{picked.fermVol.toFixed(2)}</b> ล. — บันทึกแล้ว
              จะถูกหักออกจากยอดคงเหลือ<b>ทั้งก้อน</b>
            </span>
          )}
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <Field label="วันที่ริน">
            <TextInput type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </Field>
          {pickProduct}
          <Field label="ครั้งที่หมัก (ที่ยังไม่ริน)">
            <Combobox
              options={batchOptions.map((b) => ({ value: b.batch, label: `${b.batch} · น้ำหมัก ${b.fermVol} ล.` }))}
              value={picked?.batch ?? ""}
              onChange={onBatchChange}
              placeholder="-- เลือกครั้งที่หมัก --"
            />
          </Field>

          <Field label="ปริมาณน้ำสุราแช่ที่รินได้ (ล.)">
            <NumInput value={vol} onChange={(e) => recalc("v1", { v1: e.target.value })} />
          </Field>
          <Field label="ดีกรีตอนริน">
            <NumInput value={abv} onChange={(e) => recalc("v1", { c1: e.target.value })} />
          </Field>
          <Field label="หมายเหตุ">
            <TextInput value={note} onChange={(e) => setNote(e.target.value)} />
          </Field>
        </div>

        <div className="mt-4 rounded-lg border border-line p-3">
          <label className="flex items-center gap-2 text-sm text-muted">
            <input type="checkbox" checked={adjust} onChange={(e) => setAdjust(e.target.checked)} />
            <span>ปรุง/ปรับดีกรีก่อนบรรจุ (เติมน้ำ/น้ำตาล) — <b>ยอดหลังปรุงคือยอดที่ลงฟอร์ม ภส.</b></span>
          </label>
          {adjust && (
            <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <Field label="ดีกรีหลังปรุง">
                <NumInput value={finalAbv} onChange={(e) => recalc("v1", { c2: e.target.value })} />
              </Field>
              <Field label="ปริมาณหลังปรุง (ล.)">
                <NumInput value={finalVol} onChange={(e) => recalc("v2", { v2: e.target.value })} />
              </Field>
              <Field label="น้ำ/ส่วนผสมที่เติม (ล.)">
                <NumInput value={water} onChange={(e) => setWater(e.target.value)} />
              </Field>
              <Field label="วันที่ปรุงเสร็จ (ว่าง = วันเดียวกัน)">
                <TextInput type="date" value={adjustDate} onChange={(e) => setAdjustDate(e.target.value)} />
              </Field>
            </div>
          )}
        </div>

        <div className="mt-4">
          <SaveButton pending={busy} onClick={submit} disabled={f.checks.some((c) => !c.ok)}>
            บันทึกการริน
          </SaveButton>
          <MissingHint checks={f.checks} />
        </div>
      </Card>}

      <Card title={canWrite ? "รายการล่าสุด (แก้ไข / ลบ ได้จากแอป)" : "รายการล่าสุด"}>
        {recent.length === 0 ? <p className="text-sm text-faint">— ยังไม่มีรายการ —</p> : (<>
          {!phone && <div className="overflow-x-auto">
            <table className="tbl">
              <thead>
                <tr>
                  <th>วันที่</th><th>ชื่อสุรา</th><th>ครั้งที่หมัก</th>
                  <th className="num">รินได้ (ล.)</th><th className="num">ดีกรี</th>
                  <th className="num">หลังปรุง (ล.)</th><th className="num">ดีกรีหลังปรุง</th>
                  <th>หมายเหตุ</th><th></th>
                </tr>
              </thead>
              <tbody>
                {recent.map((r) => (
                  canWrite && editId === (r.id as number) ? (
                    <tr key={r.id as number} className="editing">
                      <td>{cell.when}{cell.adjusted}</td>
                      <td>{cell.product}</td>
                      <td>{cell.batch}</td>
                      <td>{cell.vol}</td>
                      <td>{cell.abv}</td>
                      <td>{cell.finalVol}{cell.water}</td>
                      <td>{cell.finalAbv}</td>
                      <td>{cell.note}</td>
                      <td className="whitespace-nowrap">
                        <RowBtn tone="green" onClick={saveEdit} disabled={cantSave}>บันทึก</RowBtn>
                        <RowBtn onClick={() => setEditId(null)} className="ml-1">ยกเลิก</RowBtn>
                      </td>
                    </tr>
                  ) : (
                    <tr key={r.id as number}>
                      <td className="whitespace-nowrap">
                        {d.date(String(r.draw_date))}
                        {r.adjust_date && <span className="block text-xs text-faint">ปรุง {d.date(String(r.adjust_date))}</span>}
                      </td>
                      <td>{r.product_name as string}</td>
                      <td className="whitespace-nowrap">{r.batch as string}</td>
                      <td className="num">{(r.vol as number) ?? "—"}</td>
                      <td className="num">{(r.abv as number) ?? "—"}°</td>
                      <td className="num">{(r.final_vol as number) ?? "—"}</td>
                      <td className="num">{r.final_abv === null ? "—" : `${r.final_abv as number}°`}</td>
                      <td className="text-faint">{(r.note as string) ?? ""}</td>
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
          <p className="mt-1 text-xs text-faint">
            แสดง 30 รายการล่าสุด · ช่อง &quot;หลังปรุง&quot; ว่าง = ไม่ได้ปรุง (ฟอร์มจะใช้ยอดตอนริน)
            {canWrite && " · แก้/ลบแล้วยอดคงเหลือทั้งน้ำหมักและน้ำสุราแช่ปรับให้อัตโนมัติ"}
          </p>
        </>)}
      </Card>
    </div>
  );
}
