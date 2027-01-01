"use client";

/** ปรุง/ปรับดีกรีบนมือถือ (D251) — คำนวณ 2 ทางด้วยสูตรเดิม · เกินคงเหลือ = เตือน ไม่บล็อก */
import { useEffect, useState } from "react";
import type { Dilute, RecentDilute } from "./DiluteTab";
import { correctAbvTo20C } from "@/lib/abv";
import { overText } from "@/lib/production/pot";
import { missingText } from "@/lib/shared/forms";
import { useDateFmt } from "@/lib/shared/dateFormatContext";
import { ListCard } from "@/lib/shared/listCard";
import { Button } from "@/lib/shared/page";
import { BIG, Dock, Group, PickRow, PickSheet } from "@/lib/shared/phoneBits";
import { PullRefresh } from "@/lib/shared/pullRefresh";
import { LoadError, Modal, TextInput } from "@/lib/shared/ui";
import { BigNum, BigValue, FormSheet, LineField, RecentBox } from "./ProdBits";
import { SaveButton } from "./ui";
import { useReloadOnReturn } from "./useRecent";

export function DilutePhone({ active, canWrite, f }: { active: boolean; canWrite: boolean; f: Dilute }) {
  const d = useDateFmt();
  const [sheet, setSheet] = useState<"product" | "abv" | null>(null);
  const { setEditId } = f;
  useEffect(() => { if (!active) { setSheet(null); setEditId(null); } }, [active, setEditId]);
  useReloadOnReturn(active, f.recentList.load);
  const missing = missingText(f.checks);
  const over = overText(f.v1, f.remaining);
  const left = f.remaining === null ? undefined : `คงเหลือรอปรุง ${f.remaining.toFixed(2)} ล.`;

  return (
    <PullRefresh onRefresh={async () => { f.remain.reload(); await f.recentList.load(); }}>
      <Group label={canWrite ? "สุราที่จะปรุง" : "สุรากลั่นคงเหลือรอปรุง"}>
        <PickRow label="ชื่อสุรา" value={f.productName} empty="เลือกสุรา" note={canWrite ? undefined : left} onClick={() => setSheet("product")} />
        <LoadError err={f.remain.err} onRetry={f.remain.reload} what="ปริมาณคงเหลือรอปรุง" />
        <div className="border-t border-line-soft py-2"><Button className="min-h-[44px] w-full" onClick={() => setSheet("abv")}>แปลงดีกรีเป็น 20°C ตามอุณหภูมิ</Button></div>
      </Group>

      {canWrite && (<>
        <Group label="ปรุง (C1·V1 = C2·V2)">
          <BigNum label="ปริมาตรตั้งต้น V1" unit="ล." name="v1" value={f.v1} onChange={(v) => f.recalc("v1", { v1: v })} note={left} warn={over} />
          <BigNum label="ดีกรีตั้งต้น C1" unit="%" name="c1" value={f.c1} onChange={(v) => f.recalc("v1", { c1: v })} />
          <BigNum label="ดีกรีปลายทาง C2" unit="%" name="c2" value={f.c2} onChange={(v) => f.recalc("v1", { c2: v })} />
          <BigNum label="ปริมาตรปลายทาง V2" unit="ล." name="v2" value={f.v2} onChange={(v) => f.recalc("v2", { v2: v })} note={f.calcMode ? "แก้ช่องนี้ = คิด V1 ย้อนให้" : undefined} />
          {f.calcMode ? <BigValue label="น้ำที่เติม">{f.water === "" ? "—" : `${f.water} ล.`}</BigValue>
            : <BigNum label="น้ำที่เติม" unit="ล." name="water" value={f.water} onChange={f.setWater} />}
          <label className="flex min-h-[44px] items-center gap-3 border-t border-line-soft py-2 text-sm text-muted">
            <input type="checkbox" checked={f.calcMode} onChange={(e) => f.setCalcMode(e.target.checked)} />
            ให้ระบบคำนวณปริมาตรกับน้ำให้
          </label>
        </Group>
        <Group label="รายละเอียด">
          <LineField label="วันที่ปรุงแต่ง"><TextInput type="date" value={f.date} onChange={(e) => f.setDate(e.target.value)} className="min-h-[48px]!" /></LineField>
          <LineField label="ขนาดขวด"><TextInput value={f.bottleSize} onChange={(e) => f.setBottleSize(e.target.value)} className="min-h-[48px]!" /></LineField>
          <LineField label="หมายเหตุ"><TextInput value={f.note} onChange={(e) => f.setNote(e.target.value)} className="min-h-[48px]!" /></LineField>
        </Group>
      </>)}

      <RecentBox<RecentDilute> title="รายการปรุงล่าสุด" what="รายการปรุงล่าสุด" empty="ยังไม่มีรายการ" list={f.recentList}
        hint={canWrite && f.recent.some((r) => r.redistill_lot) && "แถวที่มีชื่อล็อตมาจากแท็บ กลั่นซ้ำ — แก้หรือลบได้ที่แท็บนั้นทางเดียว"}>
        {(r, i) => (
          <ListCard key={r.id as number} hint={i === 0}
            title={r.product_name as string}
            amount={<>{(r.start_vol as number) ?? "—"} → {(r.final_vol as number) ?? "—"} ล.</>}
            meta={<span className="text-xs text-muted">{(r.start_abv as number) ?? "—"}° → {(r.final_abv as number) ?? "—"}°</span>}
            sub={<>
              <div>{[d.date(String(r.dilute_date)), r.note].filter(Boolean).join(" · ")}</div>
              {r.redistill_lot ? <div className="text-brand">ล็อต {r.redistill_lot as string} · {r.redistill_leg as string}</div> : null}
            </>}
            menuTitle={`${r.product_name} · ${d.date(String(r.dilute_date))}`}
            actions={f.actionsOf(r)}
          />
        )}
      </RecentBox>

      <Dock show={active && canWrite && !sheet && f.editId === null}>
        <div className="flex items-center gap-3">
          <div className="min-w-0 flex-1 text-sm">
            <b className="tnum block truncate text-base text-ink">{f.v2 ? `ได้ ${f.v2} ล.${f.c2 && ` ${f.c2}°`}` : f.productName || "ยังไม่ได้เลือกสุรา"}</b>
            <span className={missing || over ? "text-warn" : "text-muted"}>{missing ?? over ?? (f.water ? `เติมน้ำ ${f.water} ล.` : "กรอกปริมาตรและดีกรี")}</span>
          </div>
          <SaveButton pending={f.pending} onClick={f.submit} disabled={missing !== null}>บันทึกปรุง</SaveButton>
        </div>
      </Dock>

      {sheet === "product" && <PickSheet title="สุราที่จะปรุง" options={f.productNames.map((n) => ({ value: n, label: n }))} value={f.productName} onPick={f.setProductName} onClose={() => setSheet(null)} empty="ยังไม่มีสุรากลั่นในทะเบียน — เพิ่มที่แท็บ จัดการข้อมูล" />}
      {sheet === "abv" && <AbvSheet onUse={canWrite ? (v) => f.recalc("v1", { c1: v }) : undefined} onClose={() => setSheet(null)} />}
      {canWrite && f.editId !== null && <EditDilute f={f} />}
    </PullRefresh>
  );
}

/** เครื่องคิดเลขดีกรี@20°C — ใช้ตารางเดียวกับแท็บกลั่น · คำนวณอย่างเดียว ไม่บันทึก */
function AbvSheet({ onUse, onClose }: { onUse?: (abv20: string) => void; onClose: () => void }) {
  const [obs, setObs] = useState("");
  const [temp, setTemp] = useState("");
  const abv20 = obs !== "" && temp !== "" ? correctAbvTo20C(obs, temp) : undefined;
  return (
    <Modal title="แปลงดีกรีเป็น 20°C" onClose={onClose} footer={onUse && (
      <div className="flex w-full gap-2">
        <Button className={BIG} onClick={onClose}>ยกเลิก</Button>
        <Button tone="primary" className={BIG} disabled={abv20 == null} onClick={() => { if (abv20 != null) { onUse(abv20.toFixed(2)); onClose(); } }}>ใช้เป็นดีกรีตั้งต้น C1</Button>
      </div>
    )}>
      <BigNum label="ดีกรีที่อ่าน" unit="%" name="abvObs" value={obs} onChange={setObs} />
      <BigNum label="อุณหภูมิสุรา" unit="°C" name="tempSpirit" value={temp} onChange={setTemp} />
      <BigValue label="ดีกรีที่ 20°C" tone={abv20 === null ? "warn" : undefined}>{abv20 === undefined ? "—" : abv20 === null ? "นอกช่วงตาราง" : `${abv20.toFixed(2)}°`}</BigValue>
      <p className="mt-2 text-sm text-muted">ใช้ได้ที่อุณหภูมิ 0–40°C · คำนวณอย่างเดียว ไม่บันทึก</p>
    </Modal>
  );
}

function EditDilute({ f }: { f: Dilute }) {
  const [pick, setPick] = useState(false);
  const now = JSON.stringify(f.edit);
  const [start] = useState(now);
  const { edit, setE } = f;
  return (<>
    <FormSheet title="แก้รายการปรุง" busy={f.pending} dirty={now !== start} save="บันทึกการแก้ไข" missing={missingText([{ label: "ชื่อสุรา", ok: !!edit.productName }])} onSave={f.saveEdit} onClose={() => f.setEditId(null)}>
      <LineField label="วันที่ปรุงแต่ง"><TextInput type="date" value={edit.date} onChange={(e) => setE("date")(e.target.value)} className="min-h-[48px]!" /></LineField>
      <PickRow label="ชื่อสุรา" value={edit.productName} empty="เลือกสุรา" onClick={() => setPick(true)} />
      <BigNum label="ปริมาตรตั้งต้น V1" unit="ล." name="startVol" value={edit.startVol} onChange={setE("startVol")} />
      <BigNum label="ดีกรีตั้งต้น C1" unit="%" name="startAbv" value={edit.startAbv} onChange={setE("startAbv")} />
      <BigNum label="ปริมาตรปลายทาง V2" unit="ล." name="finalVol" value={edit.finalVol} onChange={setE("finalVol")} />
      <BigNum label="ดีกรีปลายทาง C2" unit="%" name="finalAbv" value={edit.finalAbv} onChange={setE("finalAbv")} />
      <BigNum label="น้ำที่เติม" unit="ล." name="editWater" value={edit.water} onChange={setE("water")} />
      <LineField label="ขนาดขวด"><TextInput value={edit.bottleSize} onChange={(e) => setE("bottleSize")(e.target.value)} className="min-h-[48px]!" /></LineField>
      <LineField label="หมายเหตุ"><TextInput value={edit.note} onChange={(e) => setE("note")(e.target.value)} className="min-h-[48px]!" /></LineField>
    </FormSheet>
    {pick && <PickSheet title="ชื่อสุรา" options={[...new Set([edit.productName, ...f.productNames])].filter(Boolean).map((n) => ({ value: n, label: n }))} value={edit.productName} onPick={setE("productName")} onClose={() => setPick(false)} />}
  </>);
}
