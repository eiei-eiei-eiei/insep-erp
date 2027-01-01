"use client";

/** รินน้ำสุราแช่บนมือถือ (D251) — 1 ครั้งที่หมัก = 1 รายการ · หักน้ำหมักทั้งก้อน (บอกก่อนบันทึก) */
import { useEffect, useState } from "react";
import type { Draw, RecentDraw } from "./DrawTab";
import { missingText } from "@/lib/shared/forms";
import { useDateFmt } from "@/lib/shared/dateFormatContext";
import { ListCard } from "@/lib/shared/listCard";
import { Dock, Group, PickRow, PickSheet } from "@/lib/shared/phoneBits";
import { PullRefresh } from "@/lib/shared/pullRefresh";
import { LoadError, TextInput } from "@/lib/shared/ui";
import { BigNum, FormSheet, LineField, RecentBox } from "./ProdBits";
import { SaveButton } from "./ui";
import { useReloadOnReturn } from "./useRecent";

export function DrawPhone({ active, canWrite, f }: { active: boolean; canWrite: boolean; f: Draw }) {
  const d = useDateFmt();
  const [pick, setPick] = useState<"product" | "batch" | null>(null);
  const { setEditId } = f;
  useReloadOnReturn(active, f.recentList.load);
  const { product, picked, batchOptions: options } = f;
  useEffect(() => { if (!active) { setPick(null); setEditId(null); } }, [active, setEditId]);
  const missing = missingText(f.checks);
  const left = !product || f.remaining === null ? undefined : `น้ำสุราแช่คงเหลือรอบรรจุ ${f.remaining.toFixed(2)} ล.`;

  return (
    <PullRefresh onRefresh={async () => { f.remain.reload(); await f.recentList.load(); }}>
      <Group label={canWrite ? "ครั้งที่หมักที่จะริน" : "น้ำสุราแช่คงเหลือรอบรรจุ"}>
        <PickRow label="ชื่อสุรา" value={product} empty="เลือกสุรา" note={left} onClick={() => setPick("product")} />
        <LoadError err={f.remain.err} onRetry={f.remain.reload} what="น้ำสุราแช่คงเหลือ" />
        {canWrite && <PickRow label="ครั้งที่หมัก" value={picked?.batch} empty="เลือกครั้งที่หมัก" onClick={() => setPick("batch")} />}
        {canWrite && picked && (
          <p className="border-t border-line-soft py-2.5 text-sm text-warn">
            น้ำหมักของ {picked.batch} = <b>{picked.fermVol.toFixed(2)}</b> ล. — บันทึกแล้วถูกหักออกจากยอดคงเหลือ<b>ทั้งก้อน</b>
          </p>
        )}
      </Group>

      {canWrite && (<>
        <Group label="ที่รินได้">
          <BigNum label="ปริมาณที่รินได้" unit="ล." name="vol" value={f.vol} onChange={(v) => f.recalc("v1", { v1: v })} />
          <BigNum label="ดีกรีตอนริน" unit="%" name="abv" value={f.abv} onChange={(v) => f.recalc("v1", { c1: v })} />
        </Group>
        <Group label="ปรุงก่อนบรรจุ">
          <label className="flex min-h-[48px] items-center gap-3 py-2 text-ink">
            <input type="checkbox" checked={f.adjust} onChange={(e) => f.setAdjust(e.target.checked)} />
            <span>ปรุง/ปรับดีกรี (เติมน้ำ/น้ำตาล)<span className="block text-sm text-muted">ยอดหลังปรุงคือยอดที่ลงฟอร์ม ภส.</span></span>
          </label>
          {f.adjust && (<>
            <div className="border-t border-line-soft"><BigNum label="ดีกรีหลังปรุง" unit="%" name="finalAbv" value={f.finalAbv} onChange={(v) => f.recalc("v1", { c2: v })} /></div>
            <BigNum label="ปริมาณหลังปรุง" unit="ล." name="finalVol" value={f.finalVol} onChange={(v) => f.recalc("v2", { v2: v })} note="แก้ช่องนี้ = คิดปริมาณที่รินย้อนให้" />
            <BigNum label="น้ำ/ส่วนผสมที่เติม" unit="ล." name="water" value={f.water} onChange={f.setWater} />
            <LineField label="วันที่ปรุงเสร็จ" note="ว่าง = วันเดียวกับวันที่ริน"><TextInput type="date" value={f.adjustDate} onChange={(e) => f.setAdjustDate(e.target.value)} className="min-h-[48px]!" /></LineField>
          </>)}
        </Group>
        <Group label="รายละเอียด">
          <LineField label="วันที่ริน"><TextInput type="date" value={f.date} onChange={(e) => f.setDate(e.target.value)} className="min-h-[48px]!" /></LineField>
          <LineField label="หมายเหตุ"><TextInput value={f.note} onChange={(e) => f.setNote(e.target.value)} className="min-h-[48px]!" /></LineField>
        </Group>
      </>)}

      <RecentBox<RecentDraw> title="รายการรินล่าสุด" what="รายการรินล่าสุด" empty="ยังไม่มีรายการ" list={f.recentList}
        hint={`ไม่มีบรรทัด "หลังปรุง" = ไม่ได้ปรุง (ฟอร์มใช้ยอดตอนริน)`}>
        {(r, i) => (
          <ListCard key={r.id as number} hint={i === 0}
            title={r.product_name as string}
            amount={`${(r.vol as number) ?? "—"} ล.`}
            meta={<span className="text-xs text-muted">{(r.abv as number) ?? "—"}°</span>}
            sub={<>
              <div>{[d.date(String(r.draw_date)), `หมักครั้งที่ ${r.batch}`].join(" · ")}</div>
              {(r.final_vol != null || r.final_abv != null) && (
                <div>หลังปรุง {(r.final_vol as number) ?? "—"} ล. {r.final_abv == null ? "" : `${r.final_abv as number}°`}{r.adjust_date ? ` · ${d.date(String(r.adjust_date))}` : ""}</div>
              )}
              {r.note ? <div>{r.note as string}</div> : null}
            </>}
            menuTitle={`${r.product_name} · หมักครั้งที่ ${r.batch}`}
            actions={f.actionsOf(r)}
          />
        )}
      </RecentBox>

      <Dock show={active && canWrite && !pick && f.editId === null}>
        <div className="flex items-center gap-3">
          <div className="min-w-0 flex-1 text-sm">
            <b className="tnum block truncate text-base text-ink">{picked ? `หมักครั้งที่ ${picked.batch}` : "ยังไม่ได้เลือกครั้งที่หมัก"}</b>
            <span className={missing ? "text-warn" : "text-muted"}>{missing ?? (f.adjust && f.finalVol ? `หลังปรุง ${f.finalVol} ล. ${f.finalAbv && `${f.finalAbv}°`}` : `ริน ${f.vol} ล. ${f.abv}°`)}</span>
          </div>
          <SaveButton pending={f.busy} onClick={f.submit} disabled={missing !== null}>บันทึกการริน</SaveButton>
        </div>
      </Dock>

      {pick === "product" && <PickSheet title="ชื่อสุรา (สุราแช่)" options={f.fermentedNames.map((n) => ({ value: n, label: n }))} value={product} onPick={f.pickProduct} onClose={() => setPick(null)} />}
      {pick === "batch" && <PickSheet title="ครั้งที่หมัก (ที่ยังไม่ริน)" options={options.map((b) => ({ value: b.batch, label: b.batch, sub: `${b.productName} · น้ำหมัก ${b.fermVol} ล.` }))} value={picked?.batch ?? ""} onPick={f.onBatchChange} onClose={() => setPick(null)} empty="ไม่มีครั้งที่หมักที่รอรินของสุรานี้" />}
      {canWrite && f.editId !== null && <EditDraw f={f} />}
    </PullRefresh>
  );
}

function EditDraw({ f }: { f: Draw }) {
  const [pick, setPick] = useState(false);
  const now = JSON.stringify(f.edit);
  const [start] = useState(now);
  const { edit, setE } = f;
  return (<>
    <FormSheet title="แก้รายการริน" busy={f.busy} dirty={now !== start} save="บันทึกการแก้ไข"
      missing={missingText([{ label: "ชื่อสุรา", ok: !!edit.productName }, { label: "ครั้งที่หมัก", ok: !!edit.batch }])} onSave={f.saveEdit} onClose={() => f.setEditId(null)}>
      <LineField label="วันที่ริน"><TextInput type="date" value={edit.date} onChange={(e) => setE("date")(e.target.value)} className="min-h-[48px]!" /></LineField>
      <PickRow label="ชื่อสุรา" value={edit.productName} empty="เลือกสุรา" onClick={() => setPick(true)} />
      <LineField label="ครั้งที่หมัก"><TextInput value={edit.batch} onChange={(e) => setE("batch")(e.target.value)} className="min-h-[48px]!" /></LineField>
      <BigNum label="ปริมาณที่รินได้" unit="ล." name="eVol" value={edit.vol} onChange={setE("vol")} />
      <BigNum label="ดีกรีตอนริน" unit="%" name="eAbv" value={edit.abv} onChange={setE("abv")} />
      <BigNum label="ปริมาณหลังปรุง" unit="ล." name="eFinalVol" value={edit.finalVol} onChange={setE("finalVol")} />
      <BigNum label="ดีกรีหลังปรุง" unit="%" name="eFinalAbv" value={edit.finalAbv} onChange={setE("finalAbv")} />
      <BigNum label="น้ำที่เติม" unit="ล." name="eWater" value={edit.water} onChange={setE("water")} />
      <LineField label="วันที่ปรุงเสร็จ"><TextInput type="date" value={edit.adjustDate} onChange={(e) => setE("adjustDate")(e.target.value)} className="min-h-[48px]!" /></LineField>
      <LineField label="หมายเหตุ"><TextInput value={edit.note} onChange={(e) => setE("note")(e.target.value)} className="min-h-[48px]!" /></LineField>
    </FormSheet>
    {pick && <PickSheet title="ชื่อสุรา (สุราแช่)" options={[...new Set([edit.productName, ...f.fermentedNames])].filter(Boolean).map((n) => ({ value: n, label: n }))} value={edit.productName} onPick={setE("productName")} onClose={() => setPick(false)} />}
  </>);
}
