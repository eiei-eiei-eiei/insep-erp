"use client";

/** บรรจุ/จ่ายบนมือถือ (D251) — แตะสินค้า → ใส่จำนวน → เห็นยอดหลังบันทึก · บันทึกทีละสินค้าเหมือนจอคอม */
import { useEffect, useState } from "react";
import { PRODUCT_TYPES, type Product, type StockRow } from "./types";
import type { ProductLog, RecentProduct } from "./ProductTab";
import { bottleName, PACK_IN, stockAfter } from "@/lib/production/packing";
import { missingText } from "@/lib/shared/forms";
import { useReloadOnReturn } from "./useRecent";
import { useDateFmt } from "@/lib/shared/dateFormatContext";
import { ListCard } from "@/lib/shared/listCard";
import { PickRow, PickSheet } from "@/lib/shared/phoneBits";
import { PullRefresh } from "@/lib/shared/pullRefresh";
import { SearchInput, SegmentedToggle, TextInput } from "@/lib/shared/ui";
import { BigNum, BigValue, FormSheet, LineField, RecentBox, TypeChips } from "./ProdBits";

const OUT_TYPES = PRODUCT_TYPES.filter((t) => t !== PACK_IN);
const n0 = (v: number) => v.toLocaleString("th-TH");

export function ProductPhone({ active, products, stock, canWrite, f }: { active: boolean; products: Product[]; stock: StockRow[]; canWrite: boolean; f: ProductLog }) {
  const d = useDateFmt();
  const [q, setQ] = useState("");
  const { setEditId, setProductId, productId } = f;
  useEffect(() => { if (!active) { setProductId(""); setEditId(null); } }, [active, setProductId, setEditId]);
  // ไม่มีแถวสต็อก = ยังไม่เคยมีรายการ ⇒ 0 ขวด (หน้าโหลดไม่สำเร็จ = ทั้งหน้าฟ้อง ไม่มาถึงตรงนี้)
  const have = (id: string) => Number(stock.find((s) => s.product_id === id)?.balance ?? 0);
  useReloadOnReturn(active, f.recentList.load);
  const inn = f.transType === PACK_IN;
  const list = products.filter((p) => `${bottleName(p)} ${p.product_id}`.toLowerCase().includes(q.trim().toLowerCase()));
  const chosen = products.find((p) => p.product_id === productId);

  return (
    <PullRefresh onRefresh={() => f.recentList.load()}>
      {canWrite && (<>
        <SegmentedToggle label="บรรจุเข้าหรือจ่ายออก" value={inn ? "in" : "out"} onChange={(v) => f.setTransType(v === "in" ? PACK_IN : "จ่าย")}
          options={[{ value: "in", label: "บรรจุเข้า (+)" }, { value: "out", label: "จ่ายออก (−)" }]} />
        {!inn && <TypeChips value={f.transType} types={OUT_TYPES} onChange={f.setTransType} />}
        <p className="my-3 px-1 text-sm text-muted">{inn ? "แตะสินค้าที่บรรจุ แล้วใส่จำนวนขวด" : "แตะสินค้าที่จ่ายออก แล้วใส่จำนวนขวด"}</p>
        {products.length > 8 && <SearchInput value={q} onChange={setQ} placeholder="ค้นสินค้า" aria-label="ค้นสินค้า" className="mb-3" />}
        {products.length === 0 && <p className="py-8 text-center text-sm text-muted">ยังไม่มีสินค้าในทะเบียน — เพิ่มที่แท็บ จัดการข้อมูล</p>}
        {products.length > 0 && list.length === 0 && <p className="py-8 text-center text-sm text-muted">ไม่พบสินค้าที่ค้น</p>}
        <div className="space-y-2">
          {list.map((p) => (
            <ListCard key={p.product_id} title={bottleName(p)} sub={p.product_id}
              amount={<span className={have(p.product_id) < 0 ? "text-crit" : undefined}>{n0(have(p.product_id))} ขวด</span>}
              onOpen={() => setProductId(p.product_id)} openLabel={`${inn ? "บรรจุ" : "จ่ายออก"} ${bottleName(p)}`} />
          ))}
        </div>
      </>)}

      <RecentBox<RecentProduct> title="รายการล่าสุด" what="รายการบรรจุ/จ่ายล่าสุด" empty="ยังไม่มีรายการ" list={f.recentList}
        hint={canWrite && "แก้/ลบแล้วสต็อกสินค้าปรับให้อัตโนมัติ"}>
        {(r, i) => (
          <ListCard key={r.id as number} hint={i === 0}
            title={f.prodName(r.product_id as string)}
            amount={`${n0(Number(r.amount))} ขวด`}
            meta={<span className="text-xs text-muted">{r.trans_type as string}</span>}
            sub={[d.date(String(r.doc_date)), r.note].filter(Boolean).join(" · ")}
            menuTitle={`${f.prodName(r.product_id as string)} · ${r.trans_type} ${r.amount} ขวด`}
            actions={f.actionsOf(r)}
          />
        )}
      </RecentBox>

      {active && canWrite && chosen && <PackSheet product={chosen} balance={have(chosen.product_id)} types={inn ? [] : OUT_TYPES} f={f} />}
      {canWrite && f.editId !== null && <EditPack products={products} f={f} />}
    </PullRefresh>
  );
}

/** แผ่นจำนวนของสินค้า 1 ตัว — ใช้ทั้งแท็บบรรจุ/จ่าย และแตะสินค้าในแท็บสต็อก · `types` = ประเภทที่เลือกได้ในแผ่น */
export function PackSheet({ product, balance, types, f }: { product: Pick<Product, "product_id" | "name" | "degree" | "bottle_size_l">; balance: number; types: readonly string[]; f: ProductLog }) {
  const inn = f.transType === PACK_IN;
  const next = stockAfter(balance, f.transType, f.amount);
  const close = () => { f.setAmount(""); f.setNote(""); f.setProductId(""); };
  return (
    <FormSheet title={`${inn ? "บรรจุเข้า" : f.transType} · ${bottleName(product)}`} busy={f.pending} dirty={!!f.amount || !!f.note} missing={missingText(f.checks)} warn={next?.warn}
      save={inn ? "บันทึกบรรจุ" : "บันทึกจ่ายออก"} onSave={() => f.submitThen(() => f.setProductId(""))} onClose={close}>
      {types.length > 0 && <TypeChips value={f.transType} types={types} onChange={f.setTransType} />}
      <BigNum label="จำนวน" unit="ขวด" name="amount" value={f.amount} onChange={f.setAmount} note={`คงเหลือ ${n0(balance)}`} />
      <BigValue label="คงเหลือหลังบันทึก" tone={next?.warn ? "warn" : undefined}>{next ? n0(next.after) : "—"}</BigValue>
      <LineField label="วันที่"><TextInput type="date" value={f.date} onChange={(e) => f.setDate(e.target.value)} className="min-h-[48px]!" /></LineField>
      <LineField label="หมายเหตุ / ลูกค้า"><TextInput value={f.note} onChange={(e) => f.setNote(e.target.value)} className="min-h-[48px]!" /></LineField>
    </FormSheet>
  );
}

function EditPack({ products, f }: { products: Product[]; f: ProductLog }) {
  const [pick, setPick] = useState(false);
  const now = JSON.stringify(f.edit);
  const [start] = useState(now);
  const { edit, setEdit } = f;
  const p = products.find((x) => x.product_id === edit.productId);
  return (<>
    <FormSheet title="แก้รายการบรรจุ/จ่าย" busy={f.pending} dirty={now !== start} save="บันทึกการแก้ไข" missing={missingText([{ label: "สินค้า", ok: !!edit.productId }])} onSave={f.saveEdit} onClose={() => f.setEditId(null)}>
      <TypeChips value={edit.transType} types={PRODUCT_TYPES} onChange={(transType) => setEdit({ ...edit, transType })} />
      <PickRow label="สินค้า" value={p ? bottleName(p) : edit.productId} empty="เลือกสินค้า" onClick={() => setPick(true)} />
      <BigNum label="จำนวน" unit="ขวด" name="eAmount" value={edit.amount} onChange={(amount) => setEdit({ ...edit, amount })} />
      <LineField label="วันที่"><TextInput type="date" value={edit.date} onChange={(e) => setEdit({ ...edit, date: e.target.value })} className="min-h-[48px]!" /></LineField>
      <LineField label="หมายเหตุ / ลูกค้า"><TextInput value={edit.note} onChange={(e) => setEdit({ ...edit, note: e.target.value })} className="min-h-[48px]!" /></LineField>
    </FormSheet>
    {pick && <PickSheet title="สินค้า" options={products.map((x) => ({ value: x.product_id, label: bottleName(x), sub: x.product_id }))} value={edit.productId} onPick={(productId) => setEdit({ ...edit, productId })} onClose={() => setPick(false)} />}
  </>);
}
