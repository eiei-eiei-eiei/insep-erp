"use client";

import { LoadMore, useRecentList } from "@/lib/shared/loadMoreButton";
import { LIST_STEP } from "@/lib/shared/loadMore";
import { Combobox, useConfirm } from "@/lib/shared/ui";
import { useUnsaved } from "@/lib/shared/pageGuardHost";
import { useEffect, useState } from "react";
import { diluteCalc, isFermented } from "@/lib/production/calc";
import { getRemainingDistillVolAction, saveDiluteAction, getRecentDilutesAction, deleteDiluteLogAction, updateDiluteLogAction } from "../actions";
import { Card, Field, MissingHint, NumInput, RowBtn, SaveButton, Select, TextInput, todayISO, useSaver } from "./ui";
import type { Product } from "./types";
import { AbvCalcCard } from "./AbvCalcCard";
import { IconEdit, IconTrash } from "@/lib/shared/icons";
import { useDateFmt } from "@/lib/shared/dateFormatContext";
import { useScreenEntity } from "@/lib/shared/screenEntityContext";
import { usePhone } from "@/lib/shared/usePhone";
import { ListCard } from "@/lib/shared/listCard";
import { diluteRowActions } from "@/lib/production/rowActions";
import { CardEdit, LogBtns } from "./RowKit";

type RecentDilute = Awaited<ReturnType<typeof getRecentDilutesAction>>[number];
type EditFields = { date: string; productName: string; bottleSize: string; startVol: string; startAbv: string; water: string; finalVol: string; finalAbv: string; note: string };

export function DiluteTab({ products, canWrite }: { products: Product[]; canWrite: boolean }) {
  // ทาง Y (D189) — กิจการของจอ: ส่งไปกับทุกปุ่มบันทึก (แท็บค้างจอกิจการเก่า = DB บล็อกให้รีเฟรช)
  const { entityId } = useScreenEntity();
  const d = useDateFmt();
  const { pending, run } = useSaver();
  const { confirmNode, ask } = useConfirm();
  const phone = usePhone();
  const [date, setDate] = useState(todayISO());
  const [productName, setProductName] = useState("");
  const [remaining, setRemaining] = useState<number | null>(null);
  const [calcMode, setCalcMode] = useState(true);
  const [bottleSize, setBottleSize] = useState("");
  const [note, setNote] = useState("");

  // ช่องคำนวณ
  const [v1, setV1] = useState(""); // ปริมาตรตั้งต้น
  const [c1, setC1] = useState(""); // ดีกรีตั้งต้น
  const [c2, setC2] = useState(""); // ดีกรีปลายทาง
  const [v2, setV2] = useState(""); // ปริมาตรปลายทาง
  const [water, setWater] = useState("");
  // D202 — รายการล่าสุดกดโหลดเพิ่มได้ (เดิมเห็นแค่ 30 รายการ แก้/ลบของเก่ากว่านั้นจากแอปไม่ได้)
  const recentList = useRecentList((n) => getRecentDilutesAction(n) as Promise<RecentDilute[]>, LIST_STEP.prodRecent);
  const recent = recentList.rows;
  const [editId, setEditId] = useState<number | null>(null);
  const [edit, setEdit] = useState<EditFields>({ date: "", productName: "", bottleSize: "", startVol: "", startAbv: "", water: "", finalVol: "", finalAbv: "", note: "" });

  // D78: ตัดสินค้าประเภท "สุราแช่" ออก — ขั้นปรุงของสุราแช่อยู่ในแท็บ "รินน้ำสุราแช่" แถวเดียวกับการริน
  //   ★ ปล่อยให้ลงที่นี่ด้วย = ปรุงถูกนับ 2 ที่ (log_dilute + log_ferment_draw) ยอดพองโดยไม่มีอะไรฟ้อง
  const productNames = Array.from(new Set(products.filter((p) => !isFermented(p.liquor_type)).map((p) => p.name)));

  // ช่องคำนวณ V1/C1/C2/V2/น้ำ ถูกล้างหลังบันทึกสำเร็จ (onOk ใน submit) → กลับเป็น false เอง
  useUnsaved(!!(v1 || c1 || c2 || v2 || water), "ปรุง/ปรับดีกรี");

  function loadRecent() { void recentList.load(); }
  // D245 — อ่านไม่ได้ = ไม่รู้ (ซ่อน) ห้ามค้างยอดก่อนบันทึกไว้
  function refreshRemaining() { if (productName) getRemainingDistillVolAction(productName).then(setRemaining).catch(() => setRemaining(null)); }
  // โหลดครั้งแรกครั้งเดียว (loadRecent อ่านจำนวนที่โหลดไว้ล่าสุดเอง · D202)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { loadRecent(); }, []);
  async function del(r: RecentDilute) {
    if (!(await ask({ title: `ลบรายการปรุง ${r.product_name} (${d.date(String(r.dilute_date))})?`, confirmText: "ลบ", danger: true }))) return;
    run(() => deleteDiluteLogAction(entityId, r.id as number), "ลบรายการเรียบร้อย", () => { loadRecent(); refreshRemaining(); });
  }
  function startEdit(r: RecentDilute) {
    setEditId(r.id as number);
    const s = (v: unknown) => (v === null || v === undefined ? "" : String(v));
    setEdit({
      date: String(r.dilute_date).slice(0, 10),
      productName: (r.product_name as string) ?? "",
      bottleSize: (r.bottle_size as string) ?? "",
      startVol: s(r.start_vol), startAbv: s(r.start_abv), water: s(r.water),
      finalVol: s(r.final_vol), finalAbv: s(r.final_abv),
      note: (r.note as string) ?? "",
    });
  }
  function saveEdit() {
    if (editId == null) return;
    const n = (v: string) => (v === "" ? null : parseFloat(v));
    run(
      () => updateDiluteLogAction(entityId, editId, {
        date: edit.date, productName: edit.productName, bottleSize: edit.bottleSize,
        startVol: n(edit.startVol), startAbv: n(edit.startAbv), water: n(edit.water),
        finalVol: n(edit.finalVol), finalAbv: n(edit.finalAbv), note: edit.note,
      }),
      "แก้ไขรายการปรุงเรียบร้อย",
      () => { setEditId(null); loadRecent(); refreshRemaining(); },
    );
  }

  useEffect(() => {
    if (!productName) {
      setRemaining(null);
      return;
    }
    let active = true;
    // 🚨 D89 — อ่านไม่ได้ = ต้องแสดงว่า "ไม่รู้" ไม่ใช่แสดง 0 ให้เข้าใจว่าไม่มีของเหลือ
    getRemainingDistillVolAction(productName)
      .then((r) => {
        if (active) setRemaining(r);
      })
      .catch(() => {
        if (active) setRemaining(null);
      });
    return () => {
      active = false;
    };
  }, [productName]);

  function recalc(source: "v1" | "v2", next: { v1?: string; c1?: string; c2?: string; v2?: string }) {
    const nv1 = next.v1 ?? v1, nc1 = next.c1 ?? c1, nc2 = next.c2 ?? c2, nv2 = next.v2 ?? v2;
    if (next.v1 !== undefined) setV1(next.v1);
    if (next.c1 !== undefined) setC1(next.c1);
    if (next.c2 !== undefined) setC2(next.c2);
    if (next.v2 !== undefined) setV2(next.v2);
    if (!calcMode) return;
    const r = diluteCalc(source, {
      v1: parseFloat(nv1) || 0,
      c1: parseFloat(nc1) || 0,
      c2: parseFloat(nc2) || 0,
      v2: parseFloat(nv2) || 0,
    });
    if (source === "v1") setV2(String(r.v2));
    else setV1(String(r.v1));
    setWater(String(r.water));
  }

  function submit() {
    if (!productName) return;
    run(
      () =>
        saveDiluteAction({ entityId,
          date,
          productName,
          bottleSize: bottleSize || null,
          startVol: v1 ? parseFloat(v1) : null,
          startAbv: c1 ? parseFloat(c1) : null,
          water: water ? parseFloat(water) : null,
          finalVol: v2 ? parseFloat(v2) : null,
          finalAbv: c2 ? parseFloat(c2) : null,
          note,
        }),
      "บันทึกปรุง/ปรับดีกรีเรียบร้อย",
      () => {
        setV1(""); setC1(""); setC2(""); setV2(""); setWater(""); setNote("");
        refreshRemaining();
        loadRecent();
      },
    );
  }

  // ช่องแก้ชุดเดียว ใช้ทั้งแถวตารางจอคอม (กว้างคงที่) และฟอร์มในการ์ดมือถือ (เต็มช่อง)
  const cell = (w: string) => (phone ? "" : w);
  const setE = (k: keyof EditFields) => (e: { target: { value: string } }) => setEdit({ ...edit, [k]: e.target.value });
  const f = {
    when: <TextInput type="date" value={edit.date} onChange={setE("date")} className={cell("w-36")} />,
    product: (
      <Select value={edit.productName} onChange={setE("productName")} className={cell("w-40")}>
        {!productNames.includes(edit.productName) && edit.productName && <option value={edit.productName}>{edit.productName}</option>}
        {productNames.map((n) => <option key={n} value={n}>{n}</option>)}
      </Select>
    ),
    bottle: <TextInput value={edit.bottleSize} onChange={setE("bottleSize")} className={cell("mt-1 w-40")} placeholder="ขนาดขวด" />,
    v1: <NumInput value={edit.startVol} onChange={setE("startVol")} className={cell("w-20 text-right")} />,
    v2: <NumInput value={edit.finalVol} onChange={setE("finalVol")} className={cell("w-20 text-right")} />,
    water: <NumInput value={edit.water} onChange={setE("water")} className={cell("mt-1 w-full text-right")} placeholder="น้ำที่เติม" />,
    c1: <NumInput value={edit.startAbv} onChange={setE("startAbv")} className={cell("w-16 text-right")} />,
    c2: <NumInput value={edit.finalAbv} onChange={setE("finalAbv")} className={cell("w-16 text-right")} />,
    note: <TextInput value={edit.note} onChange={setE("note")} />,
  };
  const cantSave = pending || !edit.productName;
  /*
    🚨 D94 — แถวที่ระบบสร้างจากล็อตกลั่นซ้ำ **แก้/ลบที่นี่ไม่ได้** (เหตุผล + กติกาอยู่ที่ diluteRowActions)
    🪤 ปุ่มยังอยู่แต่ปิดไว้ + บอกว่าต้องไปกดที่ไหน — ซ่อนปุ่มแย่กว่าปุ่มเทา (D86)
  */
  const actionsOf = (r: RecentDilute) => diluteRowActions(r, canWrite).map((a) => ({
    ...a, disabled: pending,
    icon: a.key === "edit" ? <IconEdit size={16} /> : <IconTrash size={16} />,
    onClick: () => (a.key === "edit" ? startEdit(r) : void del(r)),
  }));
  const pickProduct = (
    <Field label="ชื่อสุรา">
      <Combobox
        options={productNames.map((n) => ({ value: n, label: n }))}
        value={productName}
        onChange={setProductName}
        placeholder="-- เลือกชื่อสุรา --"
      />
    </Field>
  );
  const remainText = remaining !== null && (
    <span className="rounded-lg bg-raised px-3 py-1 text-sm text-muted">
      คงเหลือรอปรุง: <b>{remaining.toFixed(2)}</b> ล.
    </span>
  );

  return (
    <div className="space-y-5">
      {confirmNode}
    <AbvCalcCard onUse={canWrite ? (abv20) => recalc("v1", { c1: abv20 }) : undefined} />

    {!canWrite && (
      <Card title="สุรากลั่นคงเหลือรอปรุง">
        <div className="grid grid-cols-1 items-end gap-3 sm:grid-cols-2">{pickProduct}<div>{remainText}</div></div>
      </Card>
    )}
    {canWrite && <Card title="ปรุง / ปรับดีกรี (C1·V1 = C2·V2)">
      <div className="mb-4 flex flex-wrap items-center gap-4">
        <label className="flex items-center gap-2 text-sm text-muted">
          <input type="checkbox" checked={calcMode} onChange={(e) => setCalcMode(e.target.checked)} />
          ระบบช่วยคำนวณ 2 ทาง (กรอกปริมาตรตั้งต้นหรือปลายทาง อีกช่อง+น้ำจะคำนวณให้)
        </label>
        {remainText}
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <Field label="วันที่ปรุงแต่ง">
          <TextInput type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </Field>
        {pickProduct}
        <Field label="ขนาดขวด">
          <TextInput value={bottleSize} onChange={(e) => setBottleSize(e.target.value)} />
        </Field>

        <Field label="ปริมาตรตั้งต้น V1 (ล.)">
          <NumInput value={v1} onChange={(e) => recalc("v1", { v1: e.target.value })} />
        </Field>
        <Field label="ดีกรีตั้งต้น C1 (%)">
          <NumInput value={c1} onChange={(e) => recalc("v1", { c1: e.target.value })} />
        </Field>
        <Field label="ดีกรีปลายทาง C2 (%)">
          <NumInput value={c2} onChange={(e) => recalc("v1", { c2: e.target.value })} />
        </Field>
        <Field label="ปริมาตรปลายทาง V2 (ล.)">
          <NumInput value={v2} onChange={(e) => recalc("v2", { v2: e.target.value })} />
        </Field>
        <Field label="น้ำที่เติม (ล.)">
          <NumInput value={water} readOnly={calcMode} onChange={(e) => setWater(e.target.value)} />
        </Field>
        <Field label="หมายเหตุ">
          <TextInput value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
      </div>

      <div className="mt-4">
        <SaveButton pending={pending} onClick={submit} disabled={!productName}>
          บันทึกปรุง
        </SaveButton>
        <MissingHint checks={[{ label: "ชื่อสุรา", ok: !!productName }]} />
      </div>
    </Card>}

    <Card title={canWrite ? "รายการล่าสุด (แก้ไข / ลบ ได้จากแอป)" : "รายการล่าสุด"} help="แสดง 30 รายการล่าสุด · แก้/ลบแล้วปริมาณคงเหลือรอปรุงปรับให้อัตโนมัติ">
      {recent.length === 0 ? <p className="text-sm text-faint">— ยังไม่มีรายการ —</p> : (<>
        {phone && <div className="space-y-2">
          {recent.map((r, i) => (
            <ListCard key={r.id as number} hint={i === 0}
              title={r.product_name as string}
              amount={<>{(r.start_vol as number) ?? "—"} → {(r.final_vol as number) ?? "—"} ล.</>}
              meta={<span className="text-xs text-muted">{(r.start_abv as number) ?? "—"}° → {(r.final_abv as number) ?? "—"}°</span>}
              sub={<>
                <div>{[d.date(String(r.dilute_date)), r.note].filter(Boolean).join(" · ")}</div>
                {r.redistill_lot ? <div className="text-brand">ล็อต {r.redistill_lot as string} · {r.redistill_leg as string}</div> : null}
              </>}
              menuTitle={`${r.product_name} · ${d.date(String(r.dilute_date))}`}
              actions={actionsOf(r)}
              below={canWrite && editId === (r.id as number) && (
                <CardEdit onSave={saveEdit} onCancel={() => setEditId(null)} disabled={cantSave}>
                  <div className="col-span-2"><Field label="วันที่ปรุงแต่ง">{f.when}</Field></div>
                  <div className="col-span-2"><Field label="ชื่อสุรา">{f.product}</Field></div>
                  <Field label="ตั้งต้น V1 (ล.)">{f.v1}</Field>
                  <Field label="ปลายทาง V2 (ล.)">{f.v2}</Field>
                  <Field label="ดีกรีตั้งต้น C1">{f.c1}</Field>
                  <Field label="ดีกรีปลายทาง C2">{f.c2}</Field>
                  <Field label="น้ำที่เติม (ล.)">{f.water}</Field>
                  <Field label="ขนาดขวด">{f.bottle}</Field>
                  <div className="col-span-2"><Field label="หมายเหตุ">{f.note}</Field></div>
                </CardEdit>
              )}
            />
          ))}
        </div>}
        {!phone && <div className="overflow-x-auto">
          <table className="tbl">
            <thead><tr><th>วันที่</th><th>ชื่อสุรา</th><th className="num">V1→V2 (ล.)</th><th className="num">ดีกรี</th><th>หมายเหตุ</th><th></th></tr></thead>
            <tbody>
              {recent.map((r) => (
                canWrite && editId === (r.id as number) ? (
                  <tr key={r.id as number} className="editing">
                    <td>{f.when}</td>
                    <td>{f.product}{f.bottle}</td>
                    <td><div className="flex items-center gap-1">{f.v1}→{f.v2}</div>{f.water}</td>
                    <td><div className="flex items-center gap-1">{f.c1}→{f.c2}</div></td>
                    <td>{f.note}</td>
                    <td className="whitespace-nowrap">
                      <RowBtn tone="green" onClick={saveEdit} disabled={cantSave}>บันทึก</RowBtn>
                      <RowBtn onClick={() => setEditId(null)} className="ml-1">ยกเลิก</RowBtn>
                    </td>
                  </tr>
                ) : (
                  <tr key={r.id as number}>
                    <td className="whitespace-nowrap">{d.date(String(r.dilute_date))}</td>
                    <td>
                      {r.product_name as string}
                      {r.redistill_lot ? (
                        <span className="ml-1 whitespace-nowrap text-xs text-brand">
                          ล็อต {r.redistill_lot as string} · {r.redistill_leg as string}
                        </span>
                      ) : null}
                    </td>
                    <td className="whitespace-nowrap num">{(r.start_vol as number) ?? "—"} → {(r.final_vol as number) ?? "—"}</td>
                    <td className="whitespace-nowrap num">{(r.start_abv as number) ?? "—"}° → {(r.final_abv as number) ?? "—"}°</td>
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
        {canWrite && recent.some((r) => r.redistill_lot) && (
          <p className="mt-1 text-xs text-warn">
            แถวที่ติดป้าย <b>ล็อต …</b> ถูกสร้างจากแท็บ <b>กลั่นซ้ำ</b> — แก้หรือลบได้ที่แท็บนั้นทางเดียว
            เพื่อไม่ให้ตัวเลขในล็อตกับตัวเลขบนฟอร์ม ภส. ไม่ตรงกัน
          </p>
        )}
      </>)}
    </Card>
    </div>
  );
}
