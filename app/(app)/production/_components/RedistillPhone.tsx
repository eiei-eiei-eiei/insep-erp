"use client";

/** กลั่นซ้ำบนมือถือ (D251) — ลิสต์ล็อต · แตะ = แผ่นล็อต (รอบ · หม้อ · ปิดล็อต) · กรอกทีละแผ่น */
import { useEffect, useState } from "react";
import type { Material } from "./types";
import type { Redistill } from "./RedistillTab";
import { lotBadge, lotSummary, materialDocRef } from "@/lib/production/redistill";
import { overText } from "@/lib/production/pot";
import { missingText } from "@/lib/shared/forms";
import { useDateFmt } from "@/lib/shared/dateFormatContext";
import { ListCard } from "@/lib/shared/listCard";
import { LoadMore } from "@/lib/shared/loadMoreButton";
import { LIST_STEP } from "@/lib/shared/loadMore";
import { Button, SkeletonCard, SkeletonText } from "@/lib/shared/page";
import { BIG, Dock, Group, InfoLine, PickRow, PickSheet, Stats } from "@/lib/shared/phoneBits";
import { PullRefresh } from "@/lib/shared/pullRefresh";
import { LoadError, Modal, NumInput, TextBtn, TextInput } from "@/lib/shared/ui";
import { phaseFor, PotHead, PotLog, PotReadSheet, PotStartSheet } from "./PotParts";
import { BigNum, FormSheet, LineField } from "./ProdBits";

type Sheet = "open" | "round" | "pot" | "read" | "close";
const f2 = (v: number) => v.toFixed(2);
const TONE = { ok: "text-ok", warn: "text-warn" } as const;
const toneOf = (t: string) => TONE[t as keyof typeof TONE] ?? "text-muted";

export function RedistillPhone({ active, materials, canWrite, f }: { active: boolean; materials: Material[]; canWrite: boolean; f: Redistill }) {
  const d = useDateFmt();
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const { setLotNo, activeRun } = f;
  useEffect(() => { if (!active) { setSheet(null); setLotNo(""); } }, [active, setLotNo]);
  const shut = () => setSheet(null);

  return (
    <PullRefresh onRefresh={() => f.load()}>
      <LoadError err={f.lotsErr} onRetry={() => void f.load()} what="ล็อตกลั่นซ้ำ" />
      {!f.lotsReady ? <SkeletonCard rows={5} cols={2} /> : (<>
        {f.lots.length === 0 && !f.lotsErr && <p className="py-10 text-center text-sm text-muted">ยังไม่มีล็อตกลั่นซ้ำ</p>}
        <div className="space-y-2">
          {f.lots.map((l, i) => {
            const rs = f.rounds.filter((x) => x.lot_no === l.lot_no);
            const s = lotSummary(l, rs), b = lotBadge(l, rs);
            return (
              <ListCard key={l.lot_no} hint={i === 0}
                title={l.lot_no}
                amount={`${f2(s.drawVol)} ล.`}
                meta={<span className="text-xs text-muted">{s.drawAbv}°</span>}
                sub={<>
                  <div>{[l.product_name, `ยกออก ${d.date(String(l.draw_date))}`].join(" · ")}</div>
                  <div>รอบ {s.roundsDone}/{s.roundsTotal}{s.lastVol ? ` · ล่าสุด ${f2(s.lastVol)} ล. ${s.lastAbv}°` : ""}</div>
                  <div className={toneOf(b.tone)}>{b.text}</div>
                </>}
                onOpen={() => f.pickLot(l.lot_no)}
                openLabel={`เปิดล็อต ${l.lot_no}`}
              />
            );
          })}
        </div>
        <LoadMore shown={f.lots.length} hasMore={f.lotsMore} step={LIST_STEP.redistillLots} onMore={() => void f.load(f.lotLimit + LIST_STEP.redistillLots)} unit="ล็อต" />
      </>)}

      <Dock show={active && canWrite && !sheet && !f.lot}>
        <Button tone="primary" className="min-h-[48px] w-full text-base" onClick={() => setSheet("open")}>เปิดล็อตใหม่ (ยกสุราออกจากถัง)</Button>
      </Dock>

      {f.lot && f.summary && <LotSheet canWrite={canWrite} f={f} onSheet={setSheet} />}
      {sheet === "open" && <OpenLotSheet f={f} onClose={shut} />}
      {sheet === "round" && f.lot && <RoundSheet materials={materials} f={f} onClose={shut} />}
      {sheet === "pot" && f.lot && <PotStartSheet label="ปริมาณที่เข้าหม้อ" note={`ล็อต ${f.lot.lot_no} · ${f.lot.product_name}`} value={f.potCharge} onChange={f.setPotCharge} openPot={activeRun?.potNo ?? null}
        busy={f.pending} onSave={() => f.startPotThen(shut)} onClose={() => { f.setPotCharge(""); shut(); }} />}
      {sheet === "read" && activeRun && <PotReadSheet potNo={activeRun.potNo} rows={f.readings} form={f.form} busy={f.pending}
        onSave={() => f.saveReadingThen(shut)} onClose={() => { f.form.clear(); shut(); }} />}
      {sheet === "close" && f.lot && <CloseLotSheet f={f} onClose={shut} />}
    </PullRefresh>
  );
}

function LotSheet({ canWrite, f, onSheet }: { canWrite: boolean; f: Redistill; onSheet: (s: Sheet) => void }) {
  const d = useDateFmt();
  const lot = f.lot!, s = f.summary!;
  const { activeRun, closed, lotRounds } = f;
  const write = canWrite && !closed;
  const newRound = () => { f.resetRoundForm(); onSheet("round"); };
  const main = activeRun
    ? { text: `จดค่าหม้อที่ ${activeRun.potNo}`, go: () => { f.form.setPhase(phaseFor(f.readings, activeRun.potNo)); onSheet("read"); }, off: false }
    : lotRounds.length === 0 ? { text: "กรอกรอบที่ 1", go: newRound, off: false }
      : { text: "เริ่มหม้อใหม่", go: () => onSheet("pot"), off: !f.ready };
  return (
    <Modal title={`ล็อต ${lot.lot_no}`} busy={f.pending} onClose={() => f.setLotNo("")} footer={write ? (
      <div className="flex w-full gap-2">
        <Button className={BIG} onClick={() => onSheet("close")}>ปิดล็อต</Button>
        <Button tone="primary" className={BIG} disabled={main.off} onClick={main.go}>{main.text}</Button>
      </div>
    ) : undefined}>
      <div className="mb-2 text-sm text-muted">{lot.product_name} · ยกออก {d.date(String(lot.draw_date))}</div>
      <Stats items={[
        { label: "ยกออก", value: `${f2(s.drawVol)} ล.`, note: <span className="text-xs text-muted">{s.drawAbv}°</span> },
        { label: "ผลรอบล่าสุด", value: s.lastVol ? `${f2(s.lastVol)} ล.` : "—", note: s.lastVol ? <span className="text-xs text-muted">{s.lastAbv}°</span> : undefined },
        // 🚨 ยังไม่มีรอบไหนบันทึกผล = ยังไม่มีอะไรให้เทียบ — ห้ามโชว์ 100% (ของยังอยู่ในถังครบ)
        { label: "หายระหว่างทาง", value: s.lpaLossPct == null ? "—" : `${f2(s.lpaLossPct)}%` },
      ]} />
      <div className="mt-2"><InfoLine label="LPA">{f2(s.lpaIn)} → {f2(s.lpaOut)}</InfoLine></div>
      {f.issues.length > 0 && <div className="mt-2 rounded-lg border border-warn-line bg-warn-bg px-3 py-2 text-sm text-warn">{f.issues.map((m, i) => <div key={i}>{m}</div>)}</div>}
      {closed && (
        <div className="mt-2 rounded-lg border border-ok-line bg-ok-bg px-3 py-2 text-sm text-ok">
          ปิดแล้วเมื่อ {d.date(String(lot.dilute_date))} — ได้ {f2(s.finalVol)} ล. {s.finalAbv}° · แถวปรุงทั้ง 2 ท่อนลงฟอร์ม ภส. แล้ว
        </div>
      )}

      <div className="mt-3"><Group label={`รอบกลั่นซ้ำ ${lotRounds.length} รอบ`}>
        {lotRounds.length === 0 && <p className="py-4 text-center text-sm text-muted">ยังไม่มีรอบ</p>}
        {lotRounds.map((r, i) => {
          const m = f.mats[materialDocRef(r.lot_no, r.round_no)] ?? [];
          return (
            <ListCard key={r.round_no} flat hint={i === 0}
              title={`รอบที่ ${r.round_no}`}
              amount={r.end_vol == null ? "—" : `${r.end_vol} ล.`}
              meta={r.end_abv == null ? undefined : <span className="text-xs text-muted">{r.end_abv}°</span>}
              sub={<>
                <div>{[r.soak_date && `แช่ ${d.date(String(r.soak_date))}`, r.distill_date && `กลั่น ${d.date(String(r.distill_date))}`].filter(Boolean).join(" · ")}</div>
                <div>{[r.start_vol != null && `เข้า ${r.start_vol} ล. ${r.start_abv ?? ""}°`, m.length > 0 && `สมุนไพร ${m.length} รายการ`].filter(Boolean).join(" · ")}</div>
                {r.note && <div>{r.note}</div>}
              </>}
              menuTitle={`รอบที่ ${r.round_no}`}
              actions={f.roundActs(r, () => onSheet("round"))}
            />
          );
        })}
        {write && lotRounds.length > 0 && <div className="border-t border-line-soft py-2"><Button className="min-h-[44px] w-full" onClick={newRound}>+ เพิ่มรอบที่ {f.editRound ? lotRounds.length + 1 : f.roundNo}</Button></div>}
      </Group></div>

      {!closed && (<>
        {f.runsErr ? (<>
          <LoadError err onRetry={() => void f.loadReadings(f.lotNo)} what="ค่าที่บันทึกไว้ของล็อตนี้" />
          {canWrite && <p className="mb-3 text-sm text-crit">ปุ่มเริ่มหม้อใหม่ปิดไว้ก่อน — ยังไม่รู้ว่ามีหม้อที่กลั่นค้างอยู่หรือไม่ (กันเปิดหม้อซ้ำ)</p>}
        </>) : !f.ready ? <SkeletonText lines={4} what="ค่าระหว่างกลั่นซ้ำ" /> : (<>
          <PotHead title="ค่าระหว่างกลั่นซ้ำ" rows={f.readings} activePot={activeRun?.potNo ?? null} summary={f.potSummary} />
          <PotLog rows={f.readings} actionsOf={f.readingActs} />
          {canWrite && (activeRun || lotRounds.length === 0) && <Button className="min-h-[48px] w-full" onClick={() => onSheet("pot")}>เริ่มหม้อใหม่</Button>}
        </>)}
      </>)}

      {canWrite && (
        <div className="mt-4 space-y-2 border-t border-line-soft pt-3">
          {closed && <Button className="min-h-[48px] w-full" disabled={f.pending} onClick={() => void f.reopenLot()}>ถอนการปิดล็อต</Button>}
          {closed && <p className="text-sm text-muted">ล็อตปิดแล้ว — ถอนการปิดก่อนถึงจะแก้รอบได้</p>}
          <Button tone="danger" className="min-h-[48px] w-full" disabled={f.pending} onClick={() => void f.delLot()}>ลบล็อตทั้งก้อน</Button>
        </div>
      )}
    </Modal>
  );
}

function OpenLotSheet({ f, onClose }: { f: Redistill; onClose: () => void }) {
  const [pick, setPick] = useState(false);
  const over = overText(f.drawVol, f.productName ? f.remaining : null);
  return (<>
    <FormSheet title={`เปิดล็อตใหม่ ${f.newLot}`} busy={f.pending} save="เปิดล็อต" dirty={!!f.drawVol || !!f.drawAbv}
      missing={missingText([{ label: "เลขล็อต (อ่านเลขล่าสุดไม่ได้ ลองเปิดใหม่)", ok: !!f.newLot }, ...f.openChecks])}
      onSave={() => f.openLotThen(onClose)} onClose={() => { f.setDrawVol(""); f.setDrawAbv(""); onClose(); }}>
      <Group><PickRow label="ชื่อสุรา" value={f.productName} empty="เลือกสุรา" onClick={() => setPick(true)} /></Group>
      <BigNum label="ปริมาณที่ยกออก" unit="ล." value={f.drawVol} onChange={f.setDrawVol} name="drawVol" warn={over}
        note={f.productName ? `คงเหลือ ${f.remaining == null ? "—" : f2(f.remaining)} ล.` : undefined} />
      <BigNum label="ดีกรีตอนยกออก" value={f.drawAbv} onChange={f.setDrawAbv} name="drawAbv" />
      <LineField label="วันที่ยกออก" note="วันเริ่มแช่"><TextInput type="date" value={f.drawDate} onChange={(e) => f.setDrawDate(e.target.value)} className="min-h-[48px]!" /></LineField>
      <p className="mt-2 text-sm text-muted">ยอดนี้ลงช่อง <b>&quot;ปริมาณที่นำไปปรุง&quot;</b> ของฟอร์ม ภส.๐๗-๐๒/๑(๑) ในวันที่ยกออก — ไม่ใช่ยอดที่ได้หลังกลั่นซ้ำ</p>
    </FormSheet>
    {pick && <PickSheet title="สุราที่ยกไปกลั่นซ้ำ" options={f.productNames.map((n) => ({ value: n, label: n }))} value={f.productName} onPick={f.setProductName} onClose={() => setPick(false)} empty="ยังไม่มีสุรากลั่นในทะเบียน" />}
  </>);
}

function RoundSheet({ materials, f, onClose }: { materials: Material[]; f: Redistill; onClose: () => void }) {
  const [pick, setPick] = useState<number | null>(null);
  const now = JSON.stringify([f.rSoak, f.rDistill, f.rStartVol, f.rStartAbv, f.rEndVol, f.rEndAbv, f.rNote, f.rMats.filter((m) => m.material_id || m.amount)]);
  const [start] = useState(now);
  const { rMats, setRMats, potSummary } = f;
  return (<>
    <FormSheet title={f.editRound ? `แก้รอบที่ ${f.editRound}` : `รอบที่ ${f.roundNo}`} busy={f.pending} dirty={now !== start} missing={missingText(f.roundChecks)}
      save={f.editRound ? "บันทึกการแก้ไข" : `บันทึกรอบที่ ${f.roundNo}`} onSave={() => f.saveRoundThen(onClose)} onClose={() => { f.resetRoundForm(); onClose(); }}>
      <Group label="แช่">
        <LineField label="วันเริ่มแช่"><TextInput type="date" value={f.rSoak} onChange={(e) => f.setRSoak(e.target.value)} className="min-h-[48px]!" /></LineField>
        <BigNum label="ปริมาณเข้ารอบ" unit="ล." value={f.rStartVol} onChange={f.setRStartVol} name="rStartVol" />
        <BigNum label="ดีกรีเข้ารอบ" value={f.rStartAbv} onChange={f.setRStartAbv} name="rStartAbv" />
      </Group>
      <Group label="สมุนไพร/วัตถุดิบที่ใส่รอบนี้ (ไม่ใส่ก็ได้)">
        {rMats.map((m, i) => {
          const mm = materials.find((x) => x.material_id === m.material_id);
          return (
            <div key={i} className="border-t border-line-soft py-2 first:border-t-0">
              <div className="flex items-center gap-2">
                <button type="button" onClick={() => setPick(i)} className={`min-h-[44px] min-w-0 flex-1 text-left font-semibold ${mm ? "text-ink" : "text-brand"}`}>{mm ? mm.name : "เลือกวัตถุดิบ"}</button>
                <span className="w-28 shrink-0"><NumInput aria-label={`จำนวน ${mm?.name ?? `แถวที่ ${i + 1}`}`} value={m.amount} onChange={(e) => setRMats(rMats.map((x, k) => (k === i ? { ...x, amount: e.target.value } : x)))} className="min-h-[48px]! text-lg! font-semibold" /></span>
                <TextBtn tone="crit" aria-label={`ลบแถววัตถุดิบที่ ${i + 1}`} onClick={() => setRMats(rMats.filter((_, k) => k !== i))}>ลบ</TextBtn>
              </div>
              {mm?.unit && <div className="text-sm text-muted">หน่วย {mm.unit}</div>}
            </div>
          );
        })}
        <div className="border-t border-line-soft py-2 first:border-t-0"><Button className="min-h-[44px] w-full" onClick={() => { setRMats([...rMats, { material_id: "", amount: "" }]); setPick(rMats.length); }}>+ เพิ่มวัตถุดิบ</Button></div>
      </Group>
      <p className="mb-3 text-sm text-muted">ตัดออกจากบัญชีวัตถุดิบ <b>วันเดียวกับวันเริ่มแช่</b> แล้วขึ้นฟอร์ม ภส.๐๗-๐๑/๑ เอง (เลขอ้างอิง {materialDocRef(f.lot!.lot_no, f.roundNo)})</p>
      <Group label="ผลที่กลั่นได้">
        {potSummary.count > 0 && (
          <div className="py-2 text-sm text-ink">
            จากค่าจบหม้อ {potSummary.count} หม้อ: <b className="tnum">{potSummary.totalVol.toFixed(3)} ล.</b> · ดีกรีเฉลี่ย <b className="tnum">{potSummary.totalAbv.toFixed(2)}</b>
            <Button className="mt-2 min-h-[44px] w-full" onClick={f.fillFromPots}>ใช้ค่านี้</Button>
          </div>
        )}
        <LineField label="วันที่กลั่น"><TextInput type="date" value={f.rDistill} onChange={(e) => f.setRDistill(e.target.value)} className="min-h-[48px]!" /></LineField>
        <BigNum label="ปริมาณที่กลั่นได้" unit="ล." value={f.rEndVol} onChange={f.setREndVol} name="rEndVol" />
        <BigNum label="ดีกรีที่ได้" value={f.rEndAbv} onChange={f.setREndAbv} name="rEndAbv" />
      </Group>
      <LineField label="หมายเหตุ" note="ในระบบเท่านั้น"><TextInput value={f.rNote} onChange={(e) => f.setRNote(e.target.value)} className="min-h-[48px]!" /></LineField>
    </FormSheet>
    {pick !== null && <PickSheet title="วัตถุดิบ" options={materials.map((m) => ({ value: m.material_id, label: m.name, sub: [m.material_id, m.unit].filter(Boolean).join(" · "), find: m.material_id }))} value={rMats[pick]?.material_id}
      onPick={(id) => setRMats(rMats.map((x, k) => (k === pick ? { ...x, material_id: id } : x)))} onClose={() => setPick(null)}
      empty="ยังไม่มีวัตถุดิบในทะเบียน — เพิ่มที่แท็บ จัดการข้อมูล ก่อน (สมุนไพรต้องขึ้นทะเบียนถึงจะตัดเข้าบัญชี ภส.๐๗-๐๑/๑ ได้)" />}
  </>);
}

function CloseLotSheet({ f, onClose }: { f: Redistill; onClose: () => void }) {
  return (
    <FormSheet title={`ปิดล็อต ${f.lot!.lot_no}`} busy={f.pending} save="ปิดล็อต" dirty={!!f.cVol || !!f.cAbv || !!f.cWater} missing={missingText([{ label: "วันที่ปรับดีกรี", ok: !!f.cDate }, ...f.closeChecks])}
      onSave={() => f.closeLotThen(onClose)} onClose={() => { f.setCWater(""); f.setCVol(""); f.setCAbv(""); onClose(); }}>
      <p className="mb-2 text-sm text-muted">ปรับดีกรีให้พร้อมบรรจุ · ยอดนี้ไปเพิ่มใน <b>&quot;คงเหลือสุราปรุง&quot;</b> ของฟอร์ม ณ วันที่ปรับดีกรี</p>
      <BigNum label="น้ำที่เติม" unit="ล." note="ไม่เติมน้ำใส่ 0 ได้" value={f.cWater} onChange={f.setCWater} name="cWater" />
      <BigNum label="ปริมาณที่ได้" unit="ล." value={f.cVol} onChange={f.setCVol} name="cVol" />
      <BigNum label="ดีกรีสุดท้าย" value={f.cAbv} onChange={f.setCAbv} name="cAbv" />
      <LineField label="วันที่ปรับดีกรี"><TextInput type="date" value={f.cDate} onChange={(e) => f.setCDate(e.target.value)} className="min-h-[48px]!" /></LineField>
    </FormSheet>
  );
}
