"use client";

import { LoadMore, useRecentList } from "@/lib/shared/loadMoreButton";
import { LIST_STEP } from "@/lib/shared/loadMore";
import { Combobox, useConfirm } from "@/lib/shared/ui";
import { useEffect, useState } from "react";
import { saveProductAction, getRecentProductsAction, deleteProductLogAction, updateProductLogAction } from "../actions";
import { Card, Field, IconBtn, MissingHint, NumInput, RowBtn, SaveButton, Select, TextInput, todayISO, useSaver } from "./ui";
import { PRODUCT_TYPES, type Product } from "./types";
import { IconEdit, IconTrash } from "@/lib/shared/icons";
import { useDateFmt } from "@/lib/shared/dateFormatContext";
import { useScreenEntity } from "@/lib/shared/screenEntityContext";
import { usePhone } from "@/lib/shared/usePhone";
import { ListCard } from "@/lib/shared/listCard";
import { logRowActions } from "@/lib/production/rowActions";
import { CardEdit } from "./RowKit";

type RecentProduct = Awaited<ReturnType<typeof getRecentProductsAction>>[number];
type EditFields = { date: string; transType: string; productId: string; amount: string; note: string };

export function ProductTab({ products, canWrite }: { products: Product[]; canWrite: boolean }) {
  // ทาง Y (D189) — กิจการของจอ: ส่งไปกับทุกปุ่มบันทึก (แท็บค้างจอกิจการเก่า = DB บล็อกให้รีเฟรช)
  const { entityId } = useScreenEntity();
  const d = useDateFmt();
  const { pending, run } = useSaver();
  const { confirmNode, ask } = useConfirm();
  const phone = usePhone();
  const [date, setDate] = useState(todayISO());
  const [transType, setTransType] = useState<string>("รับ");
  const [productId, setProductId] = useState("");
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  // D202 — รายการล่าสุดกดโหลดเพิ่มได้ (เดิมเห็นแค่ 30 รายการ แก้/ลบของเก่ากว่านั้นจากแอปไม่ได้)
  const recentList = useRecentList((n) => getRecentProductsAction(n) as Promise<RecentProduct[]>, LIST_STEP.prodRecent);
  const recent = recentList.rows;
  const [editId, setEditId] = useState<number | null>(null);
  const [edit, setEdit] = useState<EditFields>({ date: "", transType: "รับ", productId: "", amount: "", note: "" });
  const prodName = (id: string) => products.find((p) => p.product_id === id)?.name ?? id;

  function loadRecent() { void recentList.load(); }
  // โหลดครั้งแรกครั้งเดียว (loadRecent อ่านจำนวนที่โหลดไว้ล่าสุดเอง · D202)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { loadRecent(); }, []);

  function submit() {
    if (!productId || !amount) return;
    run(
      () =>
        saveProductAction({ entityId,
          date,
          transType,
          productId,
          amount: parseFloat(amount),
          note,
        }),
      "บันทึกขวดเรียบร้อย (สต็อกอัปเดตแล้ว)",
      () => {
        setAmount("");
        setNote("");
        loadRecent();
      },
    );
  }
  async function del(r: RecentProduct) {
    if (!(await ask({ title: `ลบรายการ ${prodName(r.product_id as string)} (${r.trans_type} ${r.amount} ขวด)? สต็อกจะปรับให้`, confirmText: "ลบ", danger: true }))) return;
    run(() => deleteProductLogAction(entityId, r.id as number), "ลบรายการเรียบร้อย (สต็อกอัปเดตแล้ว)", loadRecent);
  }
  function startEdit(r: RecentProduct) {
    setEditId(r.id as number);
    setEdit({
      date: String(r.doc_date).slice(0, 10),
      transType: (r.trans_type as string) ?? "รับ",
      productId: (r.product_id as string) ?? "",
      amount: String(r.amount ?? ""),
      note: (r.note as string) ?? "",
    });
  }
  function saveEdit() {
    if (editId == null) return;
    run(
      () => updateProductLogAction(entityId, editId, {
        date: edit.date, transType: edit.transType, productId: edit.productId,
        amount: parseFloat(edit.amount) || 0, note: edit.note,
      }),
      "แก้ไขรายการเรียบร้อย (สต็อกอัปเดตแล้ว)",
      () => { setEditId(null); loadRecent(); },
    );
  }

  // ช่องแก้ชุดเดียว ใช้ทั้งแถวตารางจอคอม (กว้างคงที่) และฟอร์มในการ์ดมือถือ (เต็มช่อง)
  const cell = (w: string) => (phone ? "" : w);
  const f = {
    when: <TextInput type="date" value={edit.date} onChange={(e) => setEdit({ ...edit, date: e.target.value })} className={cell("w-36")} />,
    type: <Select value={edit.transType} onChange={(e) => setEdit({ ...edit, transType: e.target.value })} className={cell("w-32")}>{PRODUCT_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}</Select>,
    product: <div className={cell("w-48")}>{/* D185 — พิมพ์ค้นได้ในแถวตาราง (รายการลอยพ้นกรอบเลื่อน) */}<Combobox aria-label="สินค้า" value={edit.productId} onChange={(v) => setEdit({ ...edit, productId: v })} options={products.map((p) => ({ value: p.product_id, label: `${p.name} ${p.degree ? `${p.degree}°` : ""}`.trim() }))} /></div>,
    amount: <NumInput value={edit.amount} onChange={(e) => setEdit({ ...edit, amount: e.target.value })} className={cell("w-24 text-right")} />,
    note: <TextInput value={edit.note} onChange={(e) => setEdit({ ...edit, note: e.target.value })} />,
  };
  const cantSave = pending || !edit.productId;
  const actionsOf = (r: RecentProduct) => logRowActions(canWrite).map((a) => ({
    ...a, disabled: pending,
    icon: a.key === "edit" ? <IconEdit size={16} /> : <IconTrash size={16} />,
    onClick: () => (a.key === "edit" ? startEdit(r) : void del(r)),
  }));

  return (
    <div className="space-y-5">
      {confirmNode}
    {canWrite && <Card title="บรรจุ / จ่ายขวด (สต็อกขยับให้อัตโนมัติ)">
      <p className="mb-3 text-xs text-faint">
        &quot;รับ&quot; = บรรจุเข้าสต็อก (+) · ประเภทอื่นทั้งหมด = จ่ายออก (−)
      </p>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <Field label="วันที่">
          <TextInput type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </Field>
        <Field label="ประเภท">
          <Select value={transType} onChange={(e) => setTransType(e.target.value)}>
            {PRODUCT_TYPES.map((t) => (
              <option key={t} value={t}>{t}</option>
            ))}
          </Select>
        </Field>
        <Field label="สินค้า">
          <Combobox
            options={products.map((p) => ({
              value: p.product_id,
              label: `${p.name} ${p.degree ? `${p.degree}°` : ""} ${p.bottle_size_l ? `${p.bottle_size_l}ล.` : ""}`.trim(),
            }))}
            value={productId}
            onChange={setProductId}
            placeholder="-- เลือกสินค้า --"
          />
        </Field>
        <Field label="จำนวน (ขวด)">
          <NumInput value={amount} onChange={(e) => setAmount(e.target.value)} />
        </Field>
        <Field label="หมายเหตุ / ลูกค้า">
          <TextInput value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
      </div>
      <div className="mt-4">
        <SaveButton pending={pending} onClick={submit} disabled={!productId || !amount}>
          บันทึกขวด
        </SaveButton>
        <MissingHint checks={[{ label: "สินค้า", ok: !!productId }, { label: "จำนวน (ขวด)", ok: !!amount }]} />
      </div>
    </Card>}

    <Card title={canWrite ? "รายการล่าสุด (แก้ไข / ลบ ได้จากแอป)" : "รายการล่าสุด"} help="แสดง 30 รายการล่าสุด · แก้/ลบแล้วสต็อกสินค้าปรับให้อัตโนมัติ">
      {recent.length === 0 ? <p className="text-sm text-faint">— ยังไม่มีรายการ —</p> : (<>
        {phone && <div className="space-y-2">
          {recent.map((r, i) => (
            <ListCard key={r.id as number} hint={i === 0}
              title={prodName(r.product_id as string)}
              amount={`${r.amount as number} ขวด`}
              meta={<span className="text-xs text-muted">{r.trans_type as string}</span>}
              sub={[d.date(String(r.doc_date)), r.note].filter(Boolean).join(" · ")}
              menuTitle={`${prodName(r.product_id as string)} · ${r.trans_type} ${r.amount} ขวด`}
              actions={actionsOf(r)}
              below={canWrite && editId === (r.id as number) && (
                <CardEdit onSave={saveEdit} onCancel={() => setEditId(null)} disabled={cantSave}>
                  <div className="col-span-2"><Field label="วันที่">{f.when}</Field></div>
                  <div className="col-span-2"><Field label="สินค้า">{f.product}</Field></div>
                  <Field label="ประเภท">{f.type}</Field>
                  <Field label="จำนวน (ขวด)">{f.amount}</Field>
                  <div className="col-span-2"><Field label="หมายเหตุ / ลูกค้า">{f.note}</Field></div>
                </CardEdit>
              )}
            />
          ))}
        </div>}
        {!phone && <div className="overflow-x-auto">
          <table className="tbl">
            <thead><tr><th className="whitespace-nowrap">วันที่</th><th className="whitespace-nowrap">ประเภท</th><th>สินค้า</th><th className="num whitespace-nowrap">ขวด</th><th>หมายเหตุ</th><th></th></tr></thead>
            <tbody>
              {recent.map((r) => (
                canWrite && editId === (r.id as number) ? (
                  <tr key={r.id as number} className="editing">
                    <td>{f.when}</td>
                    <td>{f.type}</td>
                    <td>{f.product}</td>
                    <td>{f.amount}</td>
                    <td>{f.note}</td>
                    <td className="whitespace-nowrap">
                      <RowBtn tone="green" onClick={saveEdit} disabled={cantSave}>บันทึก</RowBtn>
                      <RowBtn onClick={() => setEditId(null)} className="ml-1">ยกเลิก</RowBtn>
                    </td>
                  </tr>
                ) : (
                  <tr key={r.id as number}>
                    <td className="whitespace-nowrap">{d.date(String(r.doc_date))}</td>
                    <td className="whitespace-nowrap">{r.trans_type as string}</td>
                    <td>{prodName(r.product_id as string)}</td>
                    <td className="num whitespace-nowrap">{r.amount as number}</td>
                    <td className="text-faint">{(r.note as string) ?? ""}</td>
                    <td className="whitespace-nowrap">
                      {actionsOf(r).map((a) => (
                        <IconBtn key={a.key} tone={a.tone === "danger" ? "red" : "slate"} onClick={a.onClick} disabled={a.disabled} title={a.label}
                          aria-label={`${a.label}รายการ ${prodName(r.product_id as string)}`} className={`inline-grid ${a.key === "delete" ? "ml-1" : ""}`}>{a.icon}</IconBtn>
                      ))}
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
