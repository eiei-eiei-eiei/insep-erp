"use client";

/** หม้อกลั่นบนมือถือ (D251) — ใช้ร่วมกันระหว่างแท็บกลั่นกับกลั่นซ้ำ · วางอย่างเดียว ค่า/บันทึกอยู่ในไฟล์แท็บ */
import { useState } from "react";
import { closeBatchSummary } from "@/lib/production/calc";
import { endPotWarn, nextPhase, potGroups } from "@/lib/production/pot";
import { ListCard, type CardAction } from "@/lib/shared/listCard";
import { chipCls, Group } from "@/lib/shared/phoneBits";
import { SegmentedToggle, TextInput } from "@/lib/shared/ui";
import { BigNum, BigValue, FormSheet, LineField, TapChart } from "./ProdBits";
import { DISTILL_PHASES } from "./types";

export type RunRow = {
  id: number;
  run_id: string;
  pot_no: number;
  phase: string | null;
  minute: number | null;
  abv_obs: number | null;
  temp_spirit: number | null;
  abv20: number | null;
  cum_vol: number | null;
  vapor_temp: number | null;
  /** D80 — น้ำหมักที่เข้าหม้อ (มีเฉพาะแถว "เริ่มกลั่น") · ฐานของ Yield */
  ferm_charge: number | null;
  note: string | null;
};

/** ช่องกรอกค่าระหว่างกลั่นของแท็บ (ค่าอยู่ใน hook ของแท็บนั้น) */
export type PotForm = {
  phase: string; setPhase: (v: string) => void;
  minute: string; setMinute: (v: string) => void;
  abvObs: string; setAbvObs: (v: string) => void;
  tempSpirit: string; setTempSpirit: (v: string) => void;
  cumVol: string; setCumVol: (v: string) => void;
  vaporTemp: string; setVaporTemp: (v: string) => void;
  note: string; setNote: (v: string) => void;
  abv20: number | null;
  clear: () => void;
};

/** กล่องบน: หม้อที่กำลังกลั่น + ดีกรีล่าสุด + สรุปจากค่าจบหม้อ (ตัวเลขเดียวกับตอนปิด) */
export function PotHead({ title, rows, activePot, summary, children }: {
  title: React.ReactNode;
  rows: readonly RunRow[];
  activePot: number | null;
  summary: ReturnType<typeof closeBatchSummary>;
  children?: React.ReactNode;
}) {
  const last = [...rows].reverse().find((r) => r.abv20 != null);
  const lastPot = rows.at(-1)?.pot_no;
  return (
    <section className={`mb-3 rounded-xl border px-4 py-3 ${activePot !== null ? "border-warn-line bg-warn-bg" : "border-line bg-card"}`}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <b className="min-w-0 break-words text-base text-ink">{title}</b>
        <span className={`text-sm ${activePot !== null ? "text-warn" : "text-muted"}`}>{activePot !== null ? `กำลังกลั่นหม้อที่ ${activePot}` : lastPot ? `หม้อที่ ${lastPot} จบแล้ว` : "ยังไม่ได้เริ่มหม้อ"}</span>
      </div>
      {last && <div className="mt-1 text-sm text-muted"><b className="tnum text-3xl text-ink">{last.abv20}°</b> ที่ 20°C ล่าสุด</div>}
      {summary.count > 0 && <p className="tnum mt-1 text-sm text-muted">จบแล้ว {summary.count} หม้อ รวม <b className="text-ink">{summary.totalVol.toFixed(2)} ล.</b> · ดีกรี@20 เฉลี่ย <b className="text-ink">{summary.totalAbv.toFixed(2)}%</b></p>}
      {children}
    </section>
  );
}

/** กราฟดีกรี/ไอ (แตะดูค่า) + ค่าที่จดแยกตามหม้อ ใหม่ → เก่า */
export function PotLog({ rows, actionsOf }: { rows: readonly RunRow[]; actionsOf: (r: RunRow) => CardAction[] }) {
  const [on, setOn] = useState<"abv" | "vapor">("abv");
  if (rows.length === 0) return <p className="py-8 text-center text-sm text-muted">ยังไม่มีค่าที่จดไว้</p>;
  const label = (r: RunRow, i: number) => `หม้อ ${r.pot_no} · ${r.minute != null ? `นาทีที่ ${r.minute}` : `ครั้งที่ ${i + 1}`}`;
  const hasVapor = rows.some((r) => r.vapor_temp != null);
  return (<>
    {rows.some((r) => r.abv20 != null || r.vapor_temp != null) && (
      <section className="mb-3 rounded-xl border border-line bg-card p-3">
        {hasVapor && <div className="mb-2"><SegmentedToggle label="ค่าที่ดูในกราฟ" options={[{ value: "abv", label: "ดีกรี@20" }, { value: "vapor", label: "อุณหภูมิไอ" }]} value={on} onChange={setOn} /></div>}
        {on === "vapor" && hasVapor
          ? <TapChart name="ไอ" unit="°C" color={2} points={rows.map((r, i) => ({ label: label(r, i), value: r.vapor_temp }))} />
          : <TapChart name="ดีกรี@20" unit="°" color={3} points={rows.map((r, i) => ({ label: label(r, i), value: r.abv20 }))} />}
      </section>
    )}
    {potGroups(rows).map((g, k) => (
      <Group key={g.pot} label={`หม้อที่ ${g.pot}${g.ended ? " จบแล้ว" : ""} · ล่าสุดอยู่บน`}>
        {g.rows.map((r, i) => (
          <ListCard key={r.id} flat hint={k === 0 && i === 0}
            title={[r.phase, r.minute != null && `นาทีที่ ${r.minute}`].filter(Boolean).join(" · ") || "—"}
            amount={r.abv20 == null ? undefined : `${r.abv20}°`}
            meta={r.abv20 == null ? undefined : <span className="text-xs text-faint">@20°C</span>}
            sub={<>
              <div>{[
                r.abv_obs != null && `อ่าน ${r.abv_obs}°`, r.temp_spirit != null && `สุรา ${r.temp_spirit}°C`, r.vapor_temp != null && `ไอ ${r.vapor_temp}°C`,
                r.cum_vol != null && `สะสม ${r.cum_vol} ล.`, r.ferm_charge != null && `เข้าหม้อ ${r.ferm_charge} ล.`,
              ].filter(Boolean).join(" · ") || "ไม่ได้ใส่ตัวเลข"}</div>
              {r.note && <div>{r.note}</div>}
            </>}
            menuTitle={`หม้อ ${r.pot_no} · ${r.phase ?? ""}`}
            actions={actionsOf(r)}
          />
        ))}
      </Group>
    ))}
  </>);
}

/** แผ่นจดค่าระหว่างกลั่น — ดีกรีที่ 20°C ขึ้นทันที (ตาราง calal เดิม) */
export function PotReadSheet({ potNo, rows, form: f, busy, onSave, onClose }: {
  potNo: number;
  rows: readonly RunRow[];
  form: PotForm;
  busy: boolean;
  onSave: () => void;
  onClose: () => void;
}) {
  const mine = rows.filter((r) => r.pot_no === potNo);
  const prev = (k: "minute" | "abv_obs" | "temp_spirit" | "cum_vol" | "vapor_temp") => {
    const v = [...mine].reverse().find((r) => r[k] != null)?.[k];
    return v == null ? undefined : `ครั้งก่อน ${v}`;
  };
  return (
    <FormSheet title={`จดค่าหม้อที่ ${potNo}`} busy={busy} save="บันทึกค่า" onSave={onSave} onClose={onClose}
      warn={endPotWarn(f.phase, f.cumVol, f.abv20)}
      dirty={[f.minute, f.abvObs, f.tempSpirit, f.cumVol, f.vaporTemp, f.note].some((v) => v !== "")}>
      <div role="group" aria-label="ช่วง" className="mb-2 flex flex-wrap gap-2">
        {DISTILL_PHASES.map((p) => <button key={p} type="button" aria-pressed={f.phase === p} onClick={() => f.setPhase(p)} className={`${chipCls(f.phase === p)} min-h-[44px] min-w-[44px]`}>{p}</button>)}
      </div>
      <BigNum label="ดีกรีที่อ่าน" unit="%" note={prev("abv_obs")} value={f.abvObs} onChange={f.setAbvObs} name="abvObs" />
      <BigNum label="อุณหภูมิสุรา" unit="°C" note={prev("temp_spirit")} value={f.tempSpirit} onChange={f.setTempSpirit} name="tempSpirit" />
      <div aria-live="polite">
        <BigValue label="ดีกรีที่ 20°C" tone={f.abvObs && f.tempSpirit && f.abv20 === null ? "warn" : undefined}>
          {f.abvObs && f.tempSpirit ? (f.abv20 === null ? "นอกช่วงตาราง" : `${f.abv20.toFixed(2)}°`) : "—"}
        </BigValue>
      </div>
      <BigNum label="นาทีที่" note={prev("minute")} value={f.minute} onChange={f.setMinute} name="minute" />
      <BigNum label="ปริมาณสะสม" unit="ล." note={prev("cum_vol")} value={f.cumVol} onChange={f.setCumVol} name="cumVol" />
      <BigNum label="อุณหภูมิไอ" unit="°C" note={prev("vapor_temp")} value={f.vaporTemp} onChange={f.setVaporTemp} name="vaporTemp" />
      <LineField label="หมายเหตุ"><TextInput value={f.note} onChange={(e) => f.setNote(e.target.value)} className="min-h-[48px]!" /></LineField>
    </FormSheet>
  );
}
/** ตั้งช่วงให้ตามหม้อที่กลั่นอยู่ ตอนเปิดแผ่น (แตะเปลี่ยนได้) */
export const phaseFor = (rows: readonly RunRow[], potNo: number) => nextPhase([...rows].reverse().find((r) => r.pot_no === potNo)?.phase);

/** แผ่นเริ่มหม้อใหม่ */
export function PotStartSheet({ label, note, value, onChange, openPot, busy, onSave, onClose }: {
  label: string;
  note: React.ReactNode;
  value: string;
  onChange: (v: string) => void;
  /** หม้อที่ยังไม่จบ (ถ้ามี) */
  openPot: number | null;
  busy: boolean;
  onSave: () => void;
  onClose: () => void;
}) {
  return (
    <FormSheet title="เริ่มหม้อใหม่" dirty={value !== ""} busy={busy} save="เริ่มหม้อใหม่" onSave={onSave} onClose={onClose}
      warn={openPot === null ? null : `หม้อที่ ${openPot} ยังไม่มีค่า "จบหม้อ" — เริ่มหม้อใหม่แล้วจะจดค่าต่อในหม้อเดิมไม่ได้`}>
      <BigNum label={label} unit="ล." note="ไม่บังคับ" value={value} onChange={onChange} name="potCharge" />
      <p className="mt-2 text-sm text-muted">{note}</p>
    </FormSheet>
  );
}
