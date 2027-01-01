"use client";

/** วัตถุดิบบนมือถือ (D251) — เห็นคงเหลือทุกตัว · แตะ → แผ่นรับ/จ่าย เห็นยอดหลังบันทึก · ไม่พอ = เตือน ไม่บล็อก */
import { useEffect, useState } from "react";
import { MATERIAL_TYPES, type Material } from "./types";
import type { MaterialLog, RecentMaterial } from "./MaterialTab";
import { PACK_IN, stockAfter } from "@/lib/production/packing";
import { missingText } from "@/lib/shared/forms";
import { useDateFmt } from "@/lib/shared/dateFormatContext";
import { ListCard } from "@/lib/shared/listCard";
import { SkeletonCard } from "@/lib/shared/page";
import { PickRow, PickSheet } from "@/lib/shared/phoneBits";
import { PullRefresh } from "@/lib/shared/pullRefresh";
import { LoadError, SearchInput, TextInput } from "@/lib/shared/ui";
import { BigNum, BigValue, FormSheet, LineField, RecentBox, TypeChips } from "./ProdBits";
import { useReloadOnReturn } from "./useRecent";

const num = (v: number) => v.toLocaleString("th-TH");

export function MaterialPhone({ active, materials, canWrite, f }: { active: boolean; materials: Material[]; canWrite: boolean; f: MaterialLog }) {
  const d = useDateFmt();
  const [q, setQ] = useState("");
  const { setEditId, setMaterialId, materialId, onHand } = f;
  useEffect(() => { if (!active) { setMaterialId(""); setEditId(null); } }, [active, setMaterialId, setEditId]);
  useReloadOnReturn(active, f.recentList.load);
  // 🚨 อ่านไม่ได้ = null (—) ห้ามเป็น 0 · อ่านได้แต่ไม่มีรายการ = 0
  const have = (id: string) => (onHand.data && !onHand.err ? onHand.data[id] ?? 0 : null);
  const list = materials.filter((m) => `${m.name} ${m.material_id}`.toLowerCase().includes(q.trim().toLowerCase()));
  const chosen = materials.find((m) => m.material_id === materialId);

  return (
    <PullRefresh onRefresh={async () => { onHand.reload(); await f.recentList.load(); }}>
      <LoadError err={onHand.err} onRetry={onHand.reload} what="ยอดคงเหลือวัตถุดิบ" />
      {materials.length > 8 && <SearchInput value={q} onChange={setQ} placeholder="ค้นวัตถุดิบ" aria-label="ค้นวัตถุดิบ" className="mb-3" />}
      {canWrite && materials.length > 0 && <p className="mb-3 px-1 text-sm text-muted">แตะวัตถุดิบเพื่อบันทึกรับเข้าหรือจ่ายออก</p>}
      {materials.length === 0 && <p className="py-8 text-center text-sm text-muted">ยังไม่มีวัตถุดิบในทะเบียน — เพิ่มที่แท็บ จัดการข้อมูล</p>}
      {materials.length > 0 && list.length === 0 && <p className="py-8 text-center text-sm text-muted">ไม่พบวัตถุดิบที่ค้น</p>}
      {onHand.loading && !onHand.data ? <SkeletonCard rows={5} cols={2} /> : (
        <div className="space-y-2">
          {list.map((m) => {
            const v = have(m.material_id);
            return (
              <ListCard key={m.material_id} title={m.name} sub={m.material_id}
                amount={<span className={v !== null && v < 0 ? "text-crit" : undefined}>{v === null ? "—" : num(v)} {m.unit}</span>}
                onOpen={canWrite ? () => { f.setTransType(PACK_IN); setMaterialId(m.material_id); } : undefined} openLabel={`รับ/จ่าย ${m.name}`} />
            );
          })}
        </div>
      )}

      <RecentBox<RecentMaterial> title="รายการล่าสุด" what="รายการวัตถุดิบล่าสุด" empty="ยังไม่มีรายการ" list={f.recentList}
        hint={canWrite && "แก้/ลบแล้วคงเหลือวัตถุดิบปรับให้อัตโนมัติ"}>
        {(r, i) => (
          <ListCard key={r.id as number} hint={i === 0}
            title={f.matName(r.material_id as string)}
            amount={`${num(Number(r.amount))} ${f.unitOf(r.material_id as string)}`}
            meta={<span className="text-xs text-muted">{r.trans_type as string}</span>}
            sub={[d.date(String(r.doc_date)), r.doc_ref, r.note].filter(Boolean).join(" · ")}
            menuTitle={`${f.matName(r.material_id as string)} · ${r.trans_type} ${r.amount}`}
            actions={f.actionsOf(r)}
          />
        )}
      </RecentBox>

      {active && canWrite && chosen && <MoveSheet material={chosen} balance={have(chosen.material_id)} f={f} />}
      {canWrite && f.editId !== null && <EditMove materials={materials} f={f} />}
    </PullRefresh>
  );
}

function MoveSheet({ material, balance, f }: { material: Material; balance: number | null; f: MaterialLog }) {
  const unit = material.unit ?? "";
  const next = stockAfter(balance, f.transType, f.amount, unit);
  const close = () => { f.setAmount(""); f.setDocRef(""); f.setNote(""); f.setMaterialId(""); };
  return (
    <FormSheet title={material.name} busy={f.pending} dirty={!!f.amount || !!f.docRef || !!f.note} missing={missingText(f.checks)} warn={next?.warn}
      save={`บันทึก${f.transType}`} onSave={() => f.submitThen(() => f.setMaterialId(""))} onClose={close}>
      <TypeChips value={f.transType} types={MATERIAL_TYPES} onChange={f.setTransType} />
      <BigNum label="จำนวน" unit={unit || undefined} name="amount" value={f.amount} onChange={f.setAmount} note={balance === null ? undefined : `คงเหลือ ${num(balance)}`} />
      <BigValue label="คงเหลือหลังบันทึก" tone={next?.warn ? "warn" : undefined}>{next ? num(next.after) : "—"}</BigValue>
      <LineField label="วันที่"><TextInput type="date" value={f.date} onChange={(e) => f.setDate(e.target.value)} className="min-h-[48px]!" /></LineField>
      <LineField label="หลักฐานเลขที่"><TextInput value={f.docRef} onChange={(e) => f.setDocRef(e.target.value)} className="min-h-[48px]!" /></LineField>
      <LineField label="หมายเหตุ"><TextInput value={f.note} onChange={(e) => f.setNote(e.target.value)} className="min-h-[48px]!" /></LineField>
    </FormSheet>
  );
}

function EditMove({ materials, f }: { materials: Material[]; f: MaterialLog }) {
  const [pick, setPick] = useState(false);
  const now = JSON.stringify(f.edit);
  const [start] = useState(now);
  const { edit, setEdit } = f;
  return (<>
    <FormSheet title="แก้รายการวัตถุดิบ" busy={f.pending} dirty={now !== start} save="บันทึกการแก้ไข" missing={missingText([{ label: "วัตถุดิบ", ok: !!edit.materialId }])} onSave={f.saveEdit} onClose={() => f.setEditId(null)}>
      <TypeChips value={edit.transType} types={MATERIAL_TYPES} onChange={(transType) => setEdit({ ...edit, transType })} />
      <PickRow label="วัตถุดิบ" value={edit.materialId && f.matName(edit.materialId)} empty="เลือกวัตถุดิบ" onClick={() => setPick(true)} />
      <BigNum label="จำนวน" unit={f.unitOf(edit.materialId) || undefined} name="eAmount" value={edit.amount} onChange={(amount) => setEdit({ ...edit, amount })} />
      <LineField label="วันที่"><TextInput type="date" value={edit.date} onChange={(e) => setEdit({ ...edit, date: e.target.value })} className="min-h-[48px]!" /></LineField>
      <LineField label="หลักฐานเลขที่"><TextInput value={edit.docRef} onChange={(e) => setEdit({ ...edit, docRef: e.target.value })} className="min-h-[48px]!" /></LineField>
      <LineField label="หมายเหตุ"><TextInput value={edit.note} onChange={(e) => setEdit({ ...edit, note: e.target.value })} className="min-h-[48px]!" /></LineField>
    </FormSheet>
    {pick && <PickSheet title="วัตถุดิบ" options={materials.map((m) => ({ value: m.material_id, label: m.name, sub: m.unit ?? undefined }))} value={edit.materialId} onPick={(materialId) => setEdit({ ...edit, materialId })} onClose={() => setPick(false)} />}
  </>);
}
