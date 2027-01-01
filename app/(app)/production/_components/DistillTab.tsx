"use client";

import { LoadMore } from "@/lib/shared/loadMoreButton";
import { LIST_STEP, splitMore } from "@/lib/shared/loadMore";
import { Combobox, LoadError, useConfirm } from "@/lib/shared/ui";
import { useCallback, useEffect, useRef, useState } from "react";
import { correctAbvTo20C } from "@/lib/abv";
import { closeBatchSummary } from "@/lib/production/calc";
import {
  closeBatchAction,
  getDistillRunsAction,
  saveDistillReadingAction,
  startDistillRunAction,
  deleteDistillRunAction,
  getClosedBatchesAction,
  reopenDistillBatchAction,
} from "../actions";
import { Card, Field, NumInput, SaveButton, Select, TextInput, todayISO, useSaver } from "./ui";
import { LineChart } from "./LineChart";
import { chartColor } from "@/lib/shared/chart";
import { DISTILL_PHASES, type PendingBatch } from "./types";
import { DistillPhone } from "./DistillPhone";
import type { PotForm, RunRow } from "./PotParts";
import { Faces } from "./ProdBits";
import { IconTrash } from "@/lib/shared/icons";
import { useDateFmt } from "@/lib/shared/dateFormatContext";
import { useScreenEntity } from "@/lib/shared/screenEntityContext";
import { usePhone } from "@/lib/shared/usePhone";
import { deleteOnlyActions, reopenBatchState } from "@/lib/production/rowActions";
import { LogBtns } from "./RowKit";

import { Button } from "@/lib/shared/page";
export type ClosedBatch = {
  batch: string;
  productName: string;
  distillDate: string;
  vol: number;
  abv: number;
};

type Props = {
  active: boolean;
  pending: PendingBatch[];
  batch: string;              // batch ร่วมของ workspace (เลือกครั้งเดียวใช้ทุกแท็บ)
  onBatchChange: (b: string) => void;
  canWrite: boolean;
  /** ถอนการปิด batch (เลขที่ใช้ยื่นสรรพสามิต) */
  canConfig: boolean;
};

export function DistillTab(p: Props) {
  const f = useDistill(p);
  const r = useReopen(p.onBatchChange);
  return <>{f.confirmNode}<Faces phone={<DistillPhone {...p} f={f} r={r} />} desk={<DistillDesk {...p} f={f} r={r} />} />{r.confirmNode}</>;
}

/** batch · หม้อ · ค่าที่จด · สรุปปิด batch (จอคอมกับมือถือใช้ตัวเดียวกัน · D251) */
function useDistill({ pending: allBatches, batch, onBatchChange, canWrite, canConfig }: Props) {
  // ทาง Y (D189) — กิจการของจอ: ส่งไปกับทุกปุ่มบันทึก (แท็บค้างจอกิจการเก่า = DB บล็อกให้รีเฟรช)
  const { entityId } = useScreenEntity();
  /**
   * D80 — batch ของ **สุราแช่** ต้องไม่โผล่ที่นี่
   *
   * 🚨 ของเดิมเสนอให้เลือกได้ทั้งหมด และปิด batch ได้จริง → ได้แถวใน `log_distill`
   *    ของสินค้าสุราแช่ = ยอดไปโผล่ในฟอร์ม **บัญชีผลิตสุรากลั่น** ผิดใบ โดยไม่มีอะไรเตือน
   *    (ฝั่งแท็บ "รินน้ำสุราแช่" กรองถูกอยู่แล้วตั้งแต่ D78 — ขาดแค่ด้านนี้)
   * ★ กรองที่นี่ ไม่ใช่ที่ getPendingBatches — ฟังก์ชันนั้นใช้ร่วมกับแท็บติดตามหมักด้วย
   */
  const batches = allBatches.filter((b) => !b.fermented);
  const { pending, run, setMsg } = useSaver();
  const { confirmNode, ask } = useConfirm();
  const reopen = reopenBatchState(canWrite, canConfig);
  const setBatch = onBatchChange;
  const [readings, setReadings] = useState<RunRow[]>([]);
  const [activeRun, setActiveRun] = useState<{ runId: string; potNo: number } | null>(null);

  // reading form
  const [phase, setPhase] = useState<string>("กลาง");
  const [minute, setMinute] = useState("");
  const [abvObs, setAbvObs] = useState("");
  const [tempSpirit, setTempSpirit] = useState("");
  const [cumVol, setCumVol] = useState("");
  const [vaporTemp, setVaporTemp] = useState("");
  const [note, setNote] = useState("");
  // D80 — น้ำหมักที่เข้าหม้อ (ferm_charge) · ฐานของ Yield ในหน้าประวัติ/เทียบ
  const [fermCharge, setFermCharge] = useState("");

  // close batch
  const [closeDate, setCloseDate] = useState(todayISO());
  const [closeVol, setCloseVol] = useState("");
  const [closeAbv, setCloseAbv] = useState("");

  const productName = batches.find((b) => b.batch === batch)?.productName ?? "";

  const abv20 = (() => {
    if (!abvObs || !tempSpirit) return null;
    return correctAbvTo20C(abvObs, tempSpirit);
  })();

  const [runsErr, setRunsErr] = useState(false);
  /** batch ที่อ่านค่าหม้อเสร็จแล้ว — มือถือยังไม่เปิดปุ่มเริ่มหม้อจนกว่าจะตรงกับ batch ที่เลือก (D251) */
  const [readFor, setReadFor] = useState("");
  const latest = useRef("");
  const loadReadings = useCallback(async (b: string) => {
    latest.current = b;
    if (!b) {
      setRunsErr(false);
      setReadings([]);
      setActiveRun(null);
      return;
    }
    // 🚨 D212 — อ่านไม่ได้เดิม = [] ⇒ จอนึกว่ายังไม่เริ่มหม้อ แล้วผู้ใช้กดเริ่มหม้อซ้ำ
    //    ตอนนี้ฟ้องแถบแดง + ปิดปุ่มเริ่มหม้อจนกว่าจะอ่านได้
    let rows: RunRow[];
    try {
      rows = (await getDistillRunsAction(b)) as RunRow[];
      // สลับ batch เร็ว ๆ: คำตอบของ batch ก่อนหน้ามาถึงทีหลัง ห้ามทับ
      if (latest.current !== b) return;
      setRunsErr(false);
      setReadFor(b);
    } catch {
      if (latest.current !== b) return;
      setRunsErr(true);
      setReadings([]);
      setActiveRun(null);
      return;
    }
    setReadings(rows);
    // resume: หม้อล่าสุดที่ยังไม่มีแถว "จบหม้อ" = กำลังกลั่นอยู่ → ตั้ง activeRun อัตโนมัติ
    // (กันหม้อ phantom เมื่อรีเฟรช/สลับ browser ระหว่างกลั่น — ใช้ข้อมูลที่มีอยู่ ไม่แตะสูตร P8)
    const maxPot = rows.reduce((m, r) => Math.max(m, Number(r.pot_no) || 0), 0);
    if (maxPot > 0) {
      const potRows = rows.filter((r) => r.pot_no === maxPot);
      const finished = potRows.some((r) => r.phase === "จบหม้อ");
      setActiveRun(finished ? null : { runId: potRows[0].run_id, potNo: maxPot });
    } else {
      setActiveRun(null);
    }
  }, []);

  useEffect(() => {
    loadReadings(batch);
  }, [batch, loadReadings]);

  async function delReading(r: RunRow) {
    if (!(await ask({ title: `ลบค่าที่บันทึก (หม้อ ${r.pot_no} · ${r.phase ?? ""})?`, confirmText: "ลบ", danger: true }))) return;
    run(() => deleteDistillRunAction(entityId, r.id), "ลบค่าเรียบร้อย", () => loadReadings(batch));
  }

  const actionsOf = (r: RunRow) => deleteOnlyActions(canWrite, "ลบค่านี้").map((a) => ({ ...a, disabled: pending, icon: <IconTrash size={16} />, onClick: () => void delReading(r) }));

  // สรุปปิด batch จากแถว 'จบหม้อ'
  const finishRows = readings
    .filter((r) => r.phase === "จบหม้อ")
    .map((r) => ({ cumVol: r.cum_vol ?? 0, abv20: r.abv20 ?? 0 }));
  const summary = closeBatchSummary(finishRows);

  function startPotThen(done?: () => void) {
    if (!batch) return;
    run(
      async () => {
        const res = await startDistillRunAction({ entityId,
          batch,
          productName,
          fermCharge: fermCharge ? parseFloat(fermCharge) : null,
        });
        if (res.ok) {
          const d = res.data as { runId: string; potNo: number };
          setActiveRun(d);
          setFermCharge("");
          await loadReadings(batch);
        }
        return res;
      },
      "เริ่มหม้อใหม่แล้ว",
      done,
    );
  }
  const startPot = () => startPotThen();
  const clearReading = () => { setMinute(""); setAbvObs(""); setTempSpirit(""); setCumVol(""); setVaporTemp(""); setNote(""); };

  function saveReadingThen(done?: () => void) {
    if (!activeRun) return;
    run(
      async () => {
        const res = await saveDistillReadingAction({ entityId,
          runId: activeRun.runId,
          potNo: activeRun.potNo,
          batch,
          productName,
          phase,
          minute: minute ? parseFloat(minute) : null,
          abvObs: abvObs ? parseFloat(abvObs) : null,
          tempSpirit: tempSpirit ? parseFloat(tempSpirit) : null,
          abv20: abv20,
          cumVol: cumVol ? parseFloat(cumVol) : null,
          vaporTemp: vaporTemp ? parseFloat(vaporTemp) : null,
          note,
        });
        if (res.ok) {
          clearReading();
          await loadReadings(batch);
        }
        return res;
      },
      `บันทึก reading (${phase}) แล้ว`,
      done,
    );
  }
  const saveReading = () => saveReadingThen();

  function prefillClose() {
    setCloseVol(summary.totalVol.toFixed(3));
    setCloseAbv(summary.totalAbv.toFixed(2));
  }

  function doClose(done?: () => void) {
    if (!batch || !closeVol || !closeAbv) return;
    run(
      async () => {
        const res = await closeBatchAction({ entityId,
          date: closeDate,
          productName,
          batch,
          vol: parseFloat(closeVol),
          abv: parseFloat(closeAbv),
        });
        if (res.ok) {
          setBatch("");
          setReadings([]);
        }
        return res;
      },
      `ปิด batch ${batch} แล้ว`,
      done,
    );
  }

  const form: PotForm = { phase, setPhase, minute, setMinute, abvObs, setAbvObs, tempSpirit, setTempSpirit, cumVol, setCumVol, vaporTemp, setVaporTemp, note, setNote, abv20, clear: clearReading };
  return {
    batches, setBatch, productName, pending, setMsg, confirmNode, reopen, readings, activeRun, form, fermCharge, setFermCharge,
    closeDate, setCloseDate, closeVol, setCloseVol, closeAbv, setCloseAbv, runsErr, ready: readFor === batch && !runsErr, loadReadings, actionsOf, summary,
    startPot, startPotThen, saveReading, saveReadingThen, prefillClose, doClose,
  };
}
export type Distill = ReturnType<typeof useDistill>;

function DistillDesk({ batch, canWrite, f, r }: Props & { f: Distill; r: Reopen }) {
  const phone = usePhone();
  const {
    batches, setBatch, pending, setMsg, reopen, readings, activeRun, fermCharge, setFermCharge, closeDate, setCloseDate, closeVol, setCloseVol,
    closeAbv, setCloseAbv, runsErr, loadReadings, actionsOf, summary, startPot, saveReading, prefillClose, doClose,
  } = f;
  const { phase, setPhase, minute, setMinute, abvObs, setAbvObs, tempSpirit, setTempSpirit, cumVol, setCumVol, vaporTemp, setVaporTemp, note, setNote, abv20 } = f.form;
  return (
    <div className="space-y-5">
      <Card title={canWrite ? "กลั่น — เลือก batch" : "ดูค่าระหว่างกลั่น — เลือก batch"}>
        {batches.length === 0 && (
          <p className="text-sm text-warn">ไม่มี batch รอกลั่น (ลงหมักก่อน)</p>
        )}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label={canWrite ? "Batch ที่จะกลั่น" : "Batch ที่ยังไม่ปิด"}>
            <Combobox
              options={batches.map((b) => ({ value: b.batch, label: `${b.batch} (${b.productName})` }))}
              value={batch}
              onChange={setBatch}
              placeholder="-- เลือก batch --"
            />
          </Field>
          {/*
            D80 — ช่องนี้เคย "ไม่มีอยู่จริง" สำหรับผู้ใช้: คอลัมน์ `log_distill_run.ferm_charge` มี ·
            `startDistillRunAction` รับพารามิเตอร์ `fermCharge` และเขียนลงแถว "เริ่มกลั่น" อยู่แล้ว ·
            สูตร Yield อ่านค่านี้ · golden test มี — **แต่หน้าจอไม่เคยส่งค่านี้เลยสักครั้ง**
            → คอลัมน์ Yield ในหน้า ประวัติ/เทียบ ขึ้น "—" ตลอดกาลสำหรับทุกคน (ตระกูล D74/D77)
            ★ อยู่คู่ปุ่มเริ่มหม้อ เพราะแถว "เริ่มกลั่น" ถูกสร้างตอนกดปุ่มนี้ (ไม่ใช่จากฟอร์มบันทึกค่า)
              และเป็นจังหวะที่ผู้ใช้รู้ปริมาณน้ำหมักที่เทเข้าหม้อพอดี
          */}
          {canWrite && batch && (
            <Field label="น้ำหมักที่เข้าหม้อ (ล.) — ไม่บังคับ">
              <NumInput value={fermCharge} onChange={(e) => setFermCharge(e.target.value)} />
            </Field>
          )}
          {canWrite && batch && (
            <div className="flex items-end">
              <SaveButton pending={pending} onClick={startPot} disabled={runsErr}>
                + เริ่มหม้อใหม่
              </SaveButton>
              {activeRun && (
                <span className="ml-3 self-center text-sm text-ok">
                  ● กำลังกลั่นหม้อที่ {activeRun.potNo} — บันทึกค่าต่อได้เลย
                </span>
              )}
            </div>
          )}
        </div>
        {batch && runsErr && (
          <div className="mt-3">
            {/* D83 — ปุ่มเริ่มหม้อเทาเพราะข้อนี้ (บอกบนจอ ไม่ใช่ใน title=) */}
            <LoadError err onRetry={() => loadReadings(batch)} what="ค่าที่บันทึกไว้ของ batch นี้" />
            {canWrite && <p className="text-xs text-crit">ปุ่มเริ่มหม้อใหม่ปิดไว้ก่อน — ยังไม่รู้ว่ามีหม้อที่กลั่นค้างอยู่หรือไม่ (กันเปิดหม้อซ้ำ)</p>}
          </div>
        )}
        {canWrite && batch && (
          <p className="mt-2 text-xs text-faint">
            กรอก <b>น้ำหมักที่เข้าหม้อ</b> ก่อนกดเริ่มหม้อ เพื่อให้หน้า <b>ประวัติ/เทียบ</b> คำนวณ Yield ให้ได้
            (ไม่กรอกก็กลั่นได้ตามปกติ — แค่ช่อง Yield จะว่าง)
          </p>
        )}
      </Card>

      {canWrite && batch && activeRun && (
        <Card title={`บันทึกค่าระหว่างกลั่น — หม้อ ${activeRun.potNo}`}>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Field label="ช่วง">
              <Select value={phase} onChange={(e) => setPhase(e.target.value)}>
                {DISTILL_PHASES.map((p) => (
                  <option key={p} value={p}>{p}</option>
                ))}
              </Select>
            </Field>
            <Field label="นาทีที่">
              <NumInput value={minute} onChange={(e) => setMinute(e.target.value)} />
            </Field>
            <Field label="ดีกรีที่อ่าน (%)">
              <NumInput value={abvObs} onChange={(e) => setAbvObs(e.target.value)} />
            </Field>
            <Field label="อุณหภูมิสุรา (°C)">
              <NumInput value={tempSpirit} onChange={(e) => setTempSpirit(e.target.value)} />
            </Field>
            <Field label="อุณหภูมิไอ (°C)">
              <NumInput value={vaporTemp} onChange={(e) => setVaporTemp(e.target.value)} />
            </Field>
            <Field label="ดีกรี@20°C (คำนวณ)">
              <div className="rounded-lg border border-line bg-raised px-3 py-2 text-muted">
                {abvObs && tempSpirit
                  ? abv20 === null
                    ? "นอกช่วงตาราง"
                    : abv20.toFixed(2)
                  : "—"}
              </div>
            </Field>
            <Field label="ปริมาณสะสม (ล.)">
              <NumInput value={cumVol} onChange={(e) => setCumVol(e.target.value)} />
            </Field>
            <Field label="หมายเหตุ">
              <TextInput value={note} onChange={(e) => setNote(e.target.value)} />
            </Field>
          </div>
          <p className="mt-2 text-xs text-faint">
            บันทึกช่วง &quot;จบหม้อ&quot; พร้อมปริมาณสะสม+ดีกรี เพื่อใช้สรุปปิด batch
          </p>
          <div className="mt-3">
            <SaveButton pending={pending} onClick={saveReading}>
              บันทึกค่า
            </SaveButton>
          </div>
        </Card>
      )}

      {batch && !runsErr && (
        <Card title="ค่าที่บันทึกไว้ของ batch นี้">
          {readings.length === 0 ? (
            <p className="text-sm text-faint">ยังไม่มีค่า</p>
          ) : !phone && (
            <div className="overflow-x-auto">
              <table className="tbl">
                <thead>
                  <tr>
                    <th>หม้อ</th>
                    <th>ช่วง</th>
                    <th>ดีกรีอ่าน</th>
                    <th>อุณหภูมิ</th>
                    <th>ดีกรี@20</th>
                    <th>สะสม</th>
                    <th>น้ำหมักเข้าหม้อ</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {readings.map((r) => (
                    <tr key={r.id}>
                      <td>{r.pot_no}</td>
                      <td>{r.phase}</td>
                      <td>{r.abv_obs ?? "—"}</td>
                      <td>{r.temp_spirit ?? "—"}</td>
                      <td>{r.abv20 ?? "—"}</td>
                      <td>{r.cum_vol ?? "—"}</td>
                      <td>{r.ferm_charge ?? "—"}</td>
                      <td><LogBtns actions={actionsOf(r)} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      {batch && readings.length > 0 && (
        <Card title="กราฟการกลั่น — ดีกรี@20 + อุณหภูมิไอ">
          <LineChart
            labels={readings.map((r, i) => (r.minute != null ? `${r.minute}′` : `#${i + 1}`))}
            xLabel="นาทีที่ / ลำดับที่บันทึก"
            series={[
              { name: "ดีกรี@20", color: chartColor(3), axis: "L", values: readings.map((r) => r.abv20) },
              { name: "อุณหภูมิไอ °C", color: chartColor(2), axis: "R", values: readings.map((r) => r.vapor_temp) },
            ]}
          />
        </Card>
      )}

      {canWrite && batch && (
        <Card title="ปิด Batch (ปิดได้ครั้งเดียวต่อ batch — กฎ ภส.)">
          <p className="mb-3 text-sm text-muted">
            สรุปจากค่าจบหม้อ {summary.count} หม้อ — ปริมาณหัวใจ{" "}
            <b>{summary.totalVol.toFixed(2)}</b> ล. · ดีกรี@20 เฉลี่ยถ่วงน้ำหนัก{" "}
            <b>{summary.totalAbv.toFixed(2)}</b>%
          </p>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Field label="วันที่กลั่นเสร็จ">
              <TextInput type="date" value={closeDate} onChange={(e) => setCloseDate(e.target.value)} />
            </Field>
            <Field label="ปริมาณน้ำสุรา (ล.)">
              <NumInput value={closeVol} onChange={(e) => setCloseVol(e.target.value)} />
            </Field>
            <Field label="ดีกรี@20°C">
              <NumInput value={closeAbv} onChange={(e) => setCloseAbv(e.target.value)} />
            </Field>
            <div className="flex items-end">
              <Button tone="secondary"
                type="button"
                onClick={prefillClose}>
                ใช้ค่าสรุป
              </Button>
            </div>
          </div>
          <div className="mt-4">
            <SaveButton
              pending={pending}
              onClick={() => {
                if (!closeVol || !closeAbv) {
                  setMsg({ ok: false, text: "กรอกปริมาณและดีกรีก่อนปิด batch (กด 'ใช้ค่าสรุป' ได้)" });
                  return;
                }
                doClose();
              }}
            >
              ปิด Batch
            </SaveButton>
          </div>
        </Card>
      )}

      {reopen && <ReopenCard r={r} blocked={reopen.reason} />}
    </div>
  );
}

/**
 * ถอนการปิด batch — ทางแก้เมื่อกรอกปริมาณ/ดีกรีผิดแล้วกดปิดไปแล้ว
 *
 * 🚨 ทำไมต้องมี: `log_distill` เคยไม่มีทาง แก้/ลบ จากแอปเลย ทั้งที่ตัวเลขในนั้น
 *    พิมพ์ลงฟอร์ม ภส.๐๗-๐๒/๑(๑) ที่ยื่นสรรพสามิต — ผิดแล้วต้องยิง SQL อย่างเดียว
 * 🪤 และพอปิด batch แล้ว batch หายจากดร็อปดาวน์ด้านบน → ตารางค่าที่บันทึก
 *    (ซึ่งมีปุ่มลบรายแถวอยู่แล้ว) ก็หายตามไปด้วย = แก้อะไรไม่ได้เลยสักทาง
 */
function useReopen(onDone: (batch: string) => void) {
  // ทาง Y (D189) — กิจการของจอ: ส่งไปกับทุกปุ่มบันทึก (แท็บค้างจอกิจการเก่า = DB บล็อกให้รีเฟรช)
  const { entityId } = useScreenEntity();
  const { pending, run } = useSaver();
  const { confirmNode, ask } = useConfirm();
  const [rows, setRows] = useState<ClosedBatch[]>([]);
  const [ready, setReady] = useState(false);
  const [open, setOpen] = useState(false);
  // D202 — ปุ่ม "โหลดเพิ่ม" ทีละ 20 batch (ขอ +1 เพื่อรู้ว่ายังมีต่อ) · ถอนแล้วโหลดซ้ำ = คงจำนวนเดิม
  const [limit, setLimit] = useState<number>(LIST_STEP.closedBatches);
  const [hasMore, setHasMore] = useState(false);
  const [loadErr, setLoadErr] = useState(false);

  const load = useCallback((lim: number = LIST_STEP.closedBatches) => {
    getClosedBatchesAction(lim + 1)
      .then((r) => {
        const s = splitMore(r as ClosedBatch[], lim);
        setRows(s.rows);
        setHasMore(s.hasMore);
        setLimit(lim);
        setLoadErr(false);
      })
      // 🚨 D89 — เดิมกลืน error เป็นลิสต์ว่าง ("ยังไม่มี batch ที่ปิดแล้ว") · ตอนนี้บอกว่าโหลดไม่สำเร็จ
      .catch(() => { setRows([]); setLoadErr(true); })
      .finally(() => setReady(true));
  }, []);
  useEffect(() => {
    if (open) load();
  }, [open, load]);

  async function doReopen(r: ClosedBatch) {
    // 🪤 ปรุง/บรรจุ ไม่มีคอลัมน์อ้าง batch เลย → เช็คให้ไม่ได้จริง ต้องให้คนตัดสิน
    if (
      !(await ask({
        title: `ถอนการปิด batch ${r.batch}?`,
        confirmText: "ถอนการปิด batch",
        danger: true,
        detail: [
          `ค่าที่บันทึกไว้ตอนนี้: ${r.vol.toLocaleString()} ล. · ${r.abv}%`,
          "",
          "batch จะกลับเข้าคิวกลั่นให้แก้ค่าแล้วปิดใหม่",
          "ถ้าปรุง/บรรจุจาก batch นี้ไปแล้ว ตัวเลขพวกนั้นไม่ถูกแตะ — ต้องไล่แก้เอง",
        ].join(String.fromCharCode(10)),
      }))
    ) {
      return;
    }
    run(() => reopenDistillBatchAction(entityId, r.batch), `ถอนการปิด ${r.batch} แล้ว`, () => {
      load();
      onDone(r.batch);
    });
  }
  return { rows, open, setOpen, hasMore, loadErr, ready, load, more: () => load(limit + LIST_STEP.closedBatches), doReopen, pending, confirmNode };
}
export type Reopen = ReturnType<typeof useReopen>;

function ReopenCard({ r: { rows, open, setOpen, hasMore, loadErr, more, doReopen, pending }, blocked }: {
  r: Reopen;
  /** เหตุผลที่คนนี้ถอนไม่ได้ (`reopenBatchState`) — ปุ่มเทาตั้งแต่ประตูแรก ไม่ต้องเปิดลิสต์แล้วค่อยเจอ error */
  blocked: string | null;
}) {
  const d = useDateFmt();
  const phone = usePhone();
  return (
    <Card title="แก้ batch ที่ปิดไปแล้ว">
      {!open ? (
        <>
          <Button tone="secondary"
            type="button"
            disabled={!!blocked}
            onClick={() => setOpen(true)}>
            กรอกค่ากลั่นผิด? — ถอนการปิด batch
          </Button>
          {blocked && <p className="mt-2 text-sm text-warn">{blocked}</p>}
        </>
      ) : (
        <>
          <p className="mb-2 text-xs text-muted">
            ถอนแล้ว batch จะกลับเข้าคิวกลั่นด้านบน แก้ค่าแล้วปิดใหม่ได้ ·
            ค่าเดิมถูกเก็บไว้ที่ <b>ตั้งค่า → ประวัติการแก้ไข</b> เสมอ
          </p>
          {loadErr ? (
            <p className="text-sm text-crit">โหลดรายการ batch ที่ปิดแล้วไม่สำเร็จ — ลองรีเฟรชหน้า</p>
          ) : rows.length === 0 ? (
            <p className="text-sm text-faint">— ยังไม่มี batch ที่ปิดแล้ว —</p>
          ) : (<>
            {!phone && <div className="overflow-x-auto">
              <table className="tbl">
                <thead>
                  <tr>
                    <th>วันที่</th>
                    <th>Batch</th>
                    <th>ชื่อสุรา</th>
                    <th>ปริมาณ (ล.)</th>
                    <th>ดีกรี@20</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.batch}>
                      <td>{d.date(r.distillDate)}</td>
                      <td className="font-medium text-ink">{r.batch}</td>
                      <td>{r.productName}</td>
                      <td className="num">{r.vol.toLocaleString()}</td>
                      <td className="num">{r.abv}</td>
                      <td>
                        <Button tone="secondary" size="sm"
                          type="button"
                          disabled={pending}
                          onClick={() => doReopen(r)}>
                          ถอนการปิด
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>}
            <LoadMore shown={rows.length} hasMore={hasMore} step={LIST_STEP.closedBatches} onMore={more} unit="batch" />
          </>)}
        </>
      )}
    </Card>
  );
}
