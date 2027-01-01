"use client";

/** กลั่นบนมือถือ (D251) — เลือก batch → เริ่มหม้อ → จดค่า (ดีกรีที่ 20°C ขึ้นทันที) → ปิด batch */
import { useEffect, useState } from "react";
import type { Distill, Reopen } from "./DistillTab";
import { missingText } from "@/lib/shared/forms";
import { useDateFmt } from "@/lib/shared/dateFormatContext";
import { ListCard } from "@/lib/shared/listCard";
import { LoadMore } from "@/lib/shared/loadMoreButton";
import { LIST_STEP } from "@/lib/shared/loadMore";
import { Button, SkeletonCard, SkeletonText } from "@/lib/shared/page";
import { Dock, Group, PickRow, PickSheet } from "@/lib/shared/phoneBits";
import { PullRefresh } from "@/lib/shared/pullRefresh";
import { LoadError, Modal, TextInput } from "@/lib/shared/ui";
import { phaseFor, PotHead, PotLog, PotReadSheet, PotStartSheet } from "./PotParts";
import { BigNum, FormSheet, LineField } from "./ProdBits";

/** batch ที่วางให้แตะเลือกทันที — ที่เหลือค้นจากแผ่นเลือก */
const SHOW = 8;
const TALL = "min-h-[48px] shrink-0 px-5 text-base";

export function DistillPhone({ active, batch, canWrite, f, r }: { active: boolean; batch: string; canWrite: boolean; f: Distill; r: Reopen }) {
  const [sheet, setSheet] = useState<"batch" | "pot" | "read" | "close" | null>(null);
  const { setOpen } = r;
  useEffect(() => { if (!active) { setSheet(null); setOpen(false); } }, [active, setOpen]);
  // ถอนการปิดสำเร็จ = batch นั้นถูกเลือกให้ → ปิดแผ่นไปที่ batch เลย
  useEffect(() => setOpen(false), [batch, setOpen]);
  const { readings, activeRun, summary } = f;
  const last = activeRun ? [...readings].reverse().find((x) => x.pot_no === activeRun.potNo) : undefined;
  const openRead = () => { if (activeRun) { f.form.setPhase(phaseFor(readings, activeRun.potNo)); setSheet("read"); } };
  const openClose = () => { if (!f.closeVol && !f.closeAbv && summary.count > 0) f.prefillClose(); setSheet("close"); };
  const shut = () => setSheet(null);

  return (
    <PullRefresh onRefresh={() => f.loadReadings(batch)}>
      <Group label={batch ? undefined : canWrite ? "เลือก batch ที่จะกลั่น" : "เลือก batch ที่ยังไม่ปิด"}>
        {batch || f.batches.length === 0 ? (
          f.batches.length === 0 ? <p className="py-6 text-center text-sm text-warn">ไม่มี batch รอกลั่น (ลงหมักก่อน)</p>
            : <PickRow label="Batch" value={`${batch}${f.productName && ` · ${f.productName}`}`} onClick={() => setSheet("batch")} />
        ) : (<>
          {f.batches.slice(0, SHOW).map((b) => <PickRow key={b.batch} label={b.productName} value={b.batch} onClick={() => f.setBatch(b.batch)} />)}
          {f.batches.length > SHOW && <div className="border-t border-line-soft py-2"><Button className="min-h-[44px] w-full" onClick={() => setSheet("batch")}>ดูทั้งหมด {f.batches.length} batch</Button></div>}
        </>)}
      </Group>

      {batch && f.runsErr && (<>
        <LoadError err onRetry={() => void f.loadReadings(batch)} what="ค่าที่บันทึกไว้ของ batch นี้" />
        {canWrite && <p className="mb-3 text-sm text-crit">ปุ่มเริ่มหม้อใหม่ปิดไว้ก่อน — ยังไม่รู้ว่ามีหม้อที่กลั่นค้างอยู่หรือไม่ (กันเปิดหม้อซ้ำ)</p>}
      </>)}
      {batch && !f.runsErr && (!f.ready ? <SkeletonCard rows={5} cols={2} /> : (<>
        <PotHead title={`${f.productName} ${batch}`} rows={readings} activePot={activeRun?.potNo ?? null} summary={summary} />
        <PotLog rows={readings} actionsOf={f.actionsOf} />
        {canWrite && readings.length > 0 && activeRun && <Button className="mb-3 min-h-[48px] w-full" onClick={() => setSheet("pot")}>เริ่มหม้อใหม่</Button>}
      </>))}
      {canWrite && batch && <Button className="mb-3 min-h-[48px] w-full" onClick={openClose}>ปิด batch</Button>}

      {f.reopen && (
        <div className="mt-4 border-t border-line-soft pt-3">
          <Button className="min-h-[48px] w-full" disabled={!!f.reopen.reason} onClick={() => r.setOpen(true)}>กรอกค่ากลั่นผิด? — ถอนการปิด batch</Button>
          {f.reopen.reason && <p className="mt-2 text-sm text-warn">{f.reopen.reason}</p>}
        </div>
      )}

      <Dock show={active && canWrite && !!batch && (f.ready || f.runsErr) && !sheet && !r.open}>
        <div className="flex items-center gap-3">
          <div className="tnum min-w-0 flex-1">
            <b className="block text-ink">{activeRun ? `หม้อที่ ${activeRun.potNo} · ${last?.phase ?? "เริ่มกลั่น"}` : f.runsErr ? "ยังอ่านค่าหม้อไม่ได้" : readings.length > 0 ? "จบหม้อแล้ว" : "ยังไม่ได้เริ่มหม้อ"}</b>
            <span className="block text-sm text-muted">{activeRun
              ? [last?.minute != null && `นาทีที่ ${last.minute}`, last?.cum_vol != null && `สะสม ${last.cum_vol} ล.`].filter(Boolean).join(" · ") || "จดค่าแรกได้เลย"
              : f.runsErr ? "กดลองใหม่ด้านบนก่อน" : readings.length > 0 ? "กลั่นต่อ หรือปิด batch" : batch}</span>
          </div>
          {activeRun ? <Button tone="primary" className={TALL} onClick={openRead}>จดค่า</Button>
            : <Button tone="primary" className={TALL} disabled={f.runsErr} onClick={() => setSheet("pot")}>เริ่มหม้อใหม่</Button>}
        </div>
      </Dock>

      {sheet === "batch" && <PickSheet title="Batch ที่จะกลั่น" options={f.batches.map((b) => ({ value: b.batch, label: b.batch, sub: b.productName, find: b.productName }))} value={batch} onPick={f.setBatch} onClose={shut} />}
      {sheet === "pot" && <PotStartSheet label="น้ำหมักที่เข้าหม้อ" value={f.fermCharge} onChange={f.setFermCharge} openPot={activeRun?.potNo ?? null} busy={f.pending}
        note={<>กรอกแล้วหน้า <b>ประวัติ/เทียบ</b> จะคำนวณ Yield ให้ · ไม่กรอกก็กลั่นได้ตามปกติ</>}
        onSave={() => f.startPotThen(shut)} onClose={() => { f.setFermCharge(""); shut(); }} />}
      {sheet === "read" && activeRun && <PotReadSheet potNo={activeRun.potNo} rows={readings} form={f.form} busy={f.pending}
        onSave={() => f.saveReadingThen(shut)} onClose={() => { f.form.clear(); shut(); }} />}
      {sheet === "close" && <CloseSheet batch={batch} f={f} onClose={shut} />}
      {r.open && <ReopenSheet r={r} />}
    </PullRefresh>
  );
}

function CloseSheet({ batch, f, onClose }: { batch: string; f: Distill; onClose: () => void }) {
  const { summary } = f;
  const [start] = useState(`${f.closeDate}|${f.closeVol}|${f.closeAbv}`);
  const clear = () => { f.setCloseVol(""); f.setCloseAbv(""); };
  return (
    <FormSheet title={`ปิด batch ${batch}`} busy={f.pending} save="ปิด batch" dirty={`${f.closeDate}|${f.closeVol}|${f.closeAbv}` !== start}
      missing={missingText([{ label: "ปริมาณน้ำสุรา", ok: !!f.closeVol }, { label: "ดีกรี@20°C", ok: !!f.closeAbv }])}
      onSave={() => f.doClose(() => { clear(); onClose(); })} onClose={() => { clear(); onClose(); }}>
      <p className="mb-2 text-sm text-muted">ปิดได้ครั้งเดียวต่อ batch (กฎ ภส.) · ตัวเลขนี้ลงฟอร์ม ภส.๐๗-๐๒/๑(๑)</p>
      <div className="rounded-xl bg-raised px-3 py-2.5 text-sm text-ink">
        {summary.count > 0 ? <>จากค่าจบหม้อ {summary.count} หม้อ: <b className="tnum">{summary.totalVol.toFixed(2)} ล.</b> · ดีกรี@20 เฉลี่ย <b className="tnum">{summary.totalAbv.toFixed(2)}%</b></> : "ยังไม่มีค่าจบหม้อ — กรอกยอดเอง"}
        {summary.count > 0 && <Button className="mt-2 min-h-[44px] w-full" onClick={f.prefillClose}>ใช้ค่าสรุป</Button>}
      </div>
      <BigNum label="ปริมาณน้ำสุรา" unit="ล." value={f.closeVol} onChange={f.setCloseVol} name="closeVol" />
      <BigNum label="ดีกรี@20°C" value={f.closeAbv} onChange={f.setCloseAbv} name="closeAbv" />
      <LineField label="วันที่กลั่นเสร็จ"><TextInput type="date" value={f.closeDate} onChange={(e) => f.setCloseDate(e.target.value)} className="min-h-[48px]!" /></LineField>
    </FormSheet>
  );
}

function ReopenSheet({ r }: { r: Reopen }) {
  const d = useDateFmt();
  return (
    <Modal title="ถอนการปิด batch" busy={r.pending} onClose={() => r.setOpen(false)}>
      <p className="mb-3 text-sm text-muted">ถอนแล้ว batch กลับเข้าคิวกลั่น แก้ค่าแล้วปิดใหม่ได้ · ค่าเดิมเก็บไว้ที่ <b>ตั้งค่า → ประวัติการแก้ไข</b></p>
      <LoadError err={r.loadErr} onRetry={() => r.load()} what="batch ที่ปิดแล้ว" />
      {!r.ready ? <SkeletonText lines={5} what="batch ที่ปิดแล้ว" /> : !r.loadErr && (<>
        {r.rows.length === 0 && <p className="py-6 text-center text-sm text-muted">ยังไม่มี batch ที่ปิดแล้ว</p>}
        <div className="space-y-2">
          {r.rows.map((x) => (
            <ListCard key={x.batch} title={x.batch} amount={`${x.vol.toLocaleString()} ล.`} meta={<span className="text-xs text-muted">{x.abv}°</span>}
              sub={[x.productName, d.date(x.distillDate)].filter(Boolean).join(" · ")}>
              <Button className="min-h-[44px] w-full" disabled={r.pending} onClick={() => void r.doReopen(x)}>ถอนการปิด</Button>
            </ListCard>
          ))}
        </div>
        <LoadMore shown={r.rows.length} hasMore={r.hasMore} step={LIST_STEP.closedBatches} onMore={r.more} unit="batch" />
      </>)}
    </Modal>
  );
}
