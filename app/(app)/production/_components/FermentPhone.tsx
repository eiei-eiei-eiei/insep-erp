"use client";

/** ลงหมักบนมือถือ (D251) — เลือกสุราแล้วเติมสูตรจาก batch ล่าสุดให้ · วัตถุดิบไม่พอ = เตือน ไม่บล็อก */
import { useEffect, useState } from "react";
import type { Container, Material } from "./types";
import type { Ferment, RecentFerment } from "./FermentTab";
import { shortText } from "@/lib/production/recipe";
import { useDateFmt } from "@/lib/shared/dateFormatContext";
import { ListCard } from "@/lib/shared/listCard";
import { Button } from "@/lib/shared/page";
import { Dock, Group, PickRow, PickSheet, Stepper } from "@/lib/shared/phoneBits";
import { PullRefresh } from "@/lib/shared/pullRefresh";
import { missingText } from "@/lib/shared/forms";
import { LoadError, NumInput, TextBtn, TextInput } from "@/lib/shared/ui";
import { BigNum, LineField, RecentBox } from "./ProdBits";
import { SaveButton } from "./ui";
import { useReloadOnReturn } from "./useRecent";

/** แผ่นเลือกที่เปิดอยู่ · ตัวเลข = แถววัตถุดิบ */
type Pick = "product" | "container" | number;

export function FermentPhone({ active, materials, containers, canWrite, f }: { active: boolean; materials: Material[]; containers: Container[]; canWrite: boolean; f: Ferment }) {
  const d = useDateFmt();
  const [pick, setPick] = useState<Pick | null>(null);
  useEffect(() => { if (!active) setPick(null); }, [active]);
  useReloadOnReturn(active, f.recentList.load);
  const { rows, setRows, recipe } = f;
  const matOf = (id: string) => materials.find((m) => m.material_id === id);
  const boxOf = (c: Container) => `${c.container_type ?? ""} ${c.capacity_l ? `(${c.capacity_l}ล.)` : ""}`.trim();
  const setRow = (i: number, o: Partial<(typeof rows)[number]>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...o } : r)));
  const chosen = containers.find((c) => c.container_id === f.containerId);
  const missing = missingText(f.checks);
  const short = rows.filter((_, i) => shortText(rows, i, f.onHand)).length;

  return (
    <PullRefresh onRefresh={() => f.recentList.load()}>
      {canWrite && (<>
        <Group label="สุราที่จะหมัก">
          <PickRow label="ชื่อสุรา" value={f.productName} empty="เลือกสุรา" onClick={() => setPick("product")} />
          {f.productName && (
            <div className="border-t border-line-soft py-2.5 text-sm" aria-live="polite">
              <LoadError err={f.last.err} onRetry={f.last.reload} what="สูตรล่าสุดของสุรานี้" />
              {f.last.err ? null : f.last.loading || f.last.data?.productName !== f.productName ? <p className="text-muted">กำลังอ่านสูตรล่าสุด…</p>
                : !recipe ? <p className="text-muted">ยังไม่มีสูตรเดิมของสุรานี้ — กรอกวัตถุดิบเอง</p> : (<>
                  <p className={f.fill === "no" ? "text-muted" : "text-ink"}>
                    {f.fill === "no" ? "วัตถุดิบด้านล่างเป็นที่กรอกไว้เดิม · สูตรล่าสุดคือ" : "วัตถุดิบตั้งต้นจาก"} <b>batch {recipe.batch}</b> ({d.date(recipe.date)}{recipe.tanks > 0 && ` · ${recipe.tanks} ถัง`}){f.fill !== "no" && " แก้ได้ทุกช่อง"}
                  </p>
                  {recipe.gone > 0 && <p className="mt-1 text-warn">วัตถุดิบ {recipe.gone} รายการในสูตรนี้ถูกลบจากทะเบียนแล้ว — ไม่ได้เติมให้</p>}
                  {f.fill !== "full" && <Button className="mt-2 min-h-[44px] w-full" onClick={f.fillRecipe}>{f.fill === "no" ? "ใช้สูตรนี้แทน" : "กลับไปใช้ตามสูตร"}</Button>}
                </>)}
            </div>
          )}
        </Group>

        <Group label="ภาชนะและจำนวน">
          <PickRow label="ภาชนะ" value={chosen && boxOf(chosen)} empty="เลือกภาชนะ" onClick={() => setPick("container")} />
          <BigNum label="ต่อถัง" unit="ล." note="× จำนวนถัง = วัตถุดิบหลัก" name="volPerTank" value={f.volPerTank}
            onChange={(v) => { f.setVolPerTank(v); f.recalcMain(v, f.containerQty); }} />
          <div className="border-t border-line-soft py-3">
            <Stepper label="จำนวนภาชนะ" unit="ถัง" value={f.containerQty === "" ? "" : parseFloat(f.containerQty) || 0}
              onChange={(n) => { const v = String(n); f.setContainerQty(v); f.recalcMain(f.volPerTank, v); }} />
          </div>
        </Group>

        <Group label="วัตถุดิบ — ตัวแรก = วัตถุดิบหลัก (ฐานคิดส่า)">
          {rows.map((r, i) => {
            const m = matOf(r.material_id);
            const warn = shortText(rows, i, f.onHand, m?.unit);
            const have = m && f.onHand ? f.onHand[m.material_id] ?? 0 : null;
            return (
              <div key={i} className="border-t border-line-soft py-2 first:border-t-0">
                <div className="flex items-center gap-2">
                  <button type="button" onClick={() => setPick(i)} className={`min-h-[44px] min-w-0 flex-1 text-left font-semibold ${m ? "text-ink" : "text-brand"}`}>
                    {m ? m.name : i === 0 ? "เลือกวัตถุดิบหลัก" : "เลือกวัตถุดิบ"}
                  </button>
                  {rows.length > 1 && <TextBtn tone="crit" aria-label={`ลบแถววัตถุดิบที่ ${i + 1}`} onClick={() => setRows(rows.filter((_, j) => j !== i))}>ลบ</TextBtn>}
                </div>
                <label className="flex items-center gap-3">
                  <span className="tnum min-w-0 flex-1 text-sm text-muted">{have === null ? "จำนวน" : `คงเหลือ ${have.toLocaleString("th-TH")}`} {m?.unit}</span>
                  <span className="w-36 shrink-0"><NumInput aria-label={`จำนวน ${m?.name ?? `แถวที่ ${i + 1}`}`} value={r.amount} onChange={(e) => setRow(i, { amount: e.target.value })} className="min-h-[56px]! text-2xl! font-semibold" /></span>
                </label>
                {warn && <p className="mt-1 text-sm text-warn">{warn}</p>}
              </div>
            );
          })}
          <div className="border-t border-line-soft py-2">
            <Button className="min-h-[44px] w-full" onClick={() => { setRows([...rows, { material_id: "", amount: "" }]); setPick(rows.length); }}>+ เพิ่มวัตถุดิบ</Button>
          </div>
        </Group>

        <Group label="วันที่และเลข batch">
          <LineField label="วันที่ลงหมัก"><TextInput type="date" value={f.date} onChange={(e) => f.setDate(e.target.value)} className="min-h-[48px]!" /></LineField>
          <LineField label="รหัส Batch" note={f.batchErr
            ? <span className="text-crit">อ่านเลข batch เดิมไม่สำเร็จ — ระบบไม่เดาเลขให้ <b>ตรวจเลขล่าสุดแล้วกรอกเอง</b> (เลขซ้ำจะทำให้ฟอร์ม ภส. หักส่าซ้ำ)</span>
            : undefined}>
            <TextInput value={f.batch} onChange={(e) => f.setBatch(e.target.value)} className="min-h-[48px]!" />
          </LineField>
        </Group>
      </>)}

      <RecentBox<RecentFerment> title="batch หมักล่าสุด" what="batch หมักล่าสุด" empty="ยังไม่มี batch" list={f.recentList}
        hint={canWrite && "ลบ batch = คืนวัตถุดิบที่เบิก + ลบค่าติดตามหมัก · batch ที่กลั่นแล้วหรือรินสุราแช่แล้วลบไม่ได้ (กันข้อมูล ภส. หาย)"}>
        {(r, i) => (
          <ListCard key={r.batch} hint={i === 0}
            title={r.batch}
            amount={r.tanks ? `${r.tanks} ถัง` : undefined}
            meta={r.volPerTank ? <span className="text-xs text-muted">ถังละ {r.volPerTank} ล.</span> : undefined}
            sub={[r.productName, d.date(String(r.fermentDate))].filter(Boolean).join(" · ")}
            menuTitle={`batch ${r.batch} · ${r.productName}`}
            actions={f.actionsOf(r)}
          />
        )}
      </RecentBox>

      <Dock show={active && canWrite && pick === null}>
        <div className="flex items-center gap-3">
          <div className="min-w-0 flex-1 text-sm">
            <b className="block truncate text-base text-ink">{f.batch || "ยังไม่มีเลข batch"}{f.productName && ` · ${f.productName}`}</b>
            <span className={missing || short ? "text-warn" : "text-muted"}>{missing ?? (short ? `วัตถุดิบไม่พอ ${short} รายการ ยอดจะติดลบ` : "เบิกวัตถุดิบให้อัตโนมัติ")}</span>
          </div>
          <SaveButton pending={f.pending} onClick={f.submit} disabled={missing !== null}>ลงหมัก</SaveButton>
        </div>
      </Dock>

      {pick === "product" && <PickSheet title="สุราที่จะหมัก" options={f.productNames.map((n) => ({ value: n, label: n }))} value={f.productName} onPick={f.setProductName} onClose={() => setPick(null)} empty="ยังไม่มีสุราในทะเบียน — เพิ่มที่แท็บ จัดการข้อมูล" />}
      {pick === "container" && <PickSheet title="ภาชนะ" options={containers.map((c) => ({ value: c.container_id, label: boxOf(c) || c.container_id, sub: `รหัส ${c.container_id}` }))} value={f.containerId}
        onPick={(id) => {
          f.setContainerId(id);
          const c = containers.find((x) => x.container_id === id);
          if (c?.capacity_l) { const v = String(c.capacity_l); f.setVolPerTank(v); f.recalcMain(v, f.containerQty); }
        }}
        onClear={() => f.setContainerId("")} onClose={() => setPick(null)} empty="ยังไม่มีภาชนะในทะเบียน — เพิ่มที่แท็บ จัดการข้อมูล" />}
      {typeof pick === "number" && <PickSheet title={pick === 0 ? "วัตถุดิบหลัก" : "วัตถุดิบ"} value={rows[pick]?.material_id}
        options={materials.map((m) => ({ value: m.material_id, label: m.name, sub: f.onHand ? `คงเหลือ ${(f.onHand[m.material_id] ?? 0).toLocaleString("th-TH")} ${m.unit ?? ""}` : m.unit ?? undefined }))}
        onPick={(id) => setRow(pick, { material_id: id })} onClose={() => setPick(null)} empty="ยังไม่มีวัตถุดิบในทะเบียน — เพิ่มที่แท็บ จัดการข้อมูล" />}
    </PullRefresh>
  );
}
