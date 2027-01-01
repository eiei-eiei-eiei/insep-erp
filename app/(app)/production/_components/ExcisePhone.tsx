"use client";

/**
 * รายงานสรรพสามิตบนมือถือ (D251) — งานของเดือนเรียงเป็นขั้น: 1) เปิดแบบ ภส. ทีละใบหรือทุกใบ  2) ปิดเดือนหลังยื่น
 * 🚨 "สร้างล่าสุด" = กดเปิดแบบแล้ว ไม่ใช่ยื่นแล้ว · ยื่น/ล็อกตัวเลขดูที่ปิดเดือนเท่านั้น (D91)
 * ตัวสร้าง PDF · คำเตือน · ปิดเดือน เป็นตัวเดียวกับจอคอม (useExcise)
 */
import { useEffect, useState } from "react";
import { closeWarnText } from "@/lib/production/monthClose";
import { capHolderText } from "@/lib/shared/roles";
import type { ExciseKind } from "@/lib/pdf/keys";
import { Button, SkeletonCard } from "@/lib/shared/page";
import { MonthStepper } from "@/lib/shared/periodPicker";
import { BIG } from "@/lib/shared/phoneBits";
import { PullRefresh } from "@/lib/shared/pullRefresh";
import { LoadError } from "@/lib/shared/ui";
import { Drift, MasterWarnings, RUN_KEY, StuckLots, type Excise } from "./ExciseTab";
import { PickMany } from "./PickMany";
import { LineField } from "./ProdBits";
import { TextInput, todayISO } from "./ui";

const NONE: Record<ExciseKind, boolean> = { "0701": false, "0702_1": false, "0702_1_chae": false, "0702_2": false, "0704": false };
const ALL: Record<ExciseKind, boolean> = { "0701": true, "0702_1": true, "0702_1_chae": true, "0702_2": true, "0704": true };

export function ExcisePhone({ active, f }: { active: boolean; f: Excise }) {
  const { df, options: o } = f;
  const [pick, setPick] = useState<ExciseKind | null>(null);
  useEffect(() => { if (!active) setPick(null); }, [active]);
  if (!f.loaded) return f.optErr ? <LoadError err onRetry={f.retryOptions} what="รายการสำหรับฟอร์ม" /> : <SkeletonCard rows={6} cols={2} />;

  type Form = { kind: ExciseKind; name: string; code: string; per?: string; options?: { value: string; label: string; sub?: string }[]; sel?: string[]; setSel?: (v: string[]) => void };
  const names = (l: string[]) => l.map((n) => ({ value: n, label: n }));
  const forms: Form[] = [
    { kind: "0701", name: "วัตถุดิบ", code: "ภส.๐๗-๐๑/๑", per: "วัตถุดิบ", sel: f.sel0701, setSel: f.setSel0701, options: o.materials.map((m) => ({ value: m.material_id, label: m.name, sub: m.unit ?? undefined })) },
    { kind: "0702_1", name: "ผลิตสุรากลั่น", code: "ภส.๐๗-๐๒/๑(๑)", per: "ชื่อสุรา", sel: f.sel0702_1, setSel: f.setSel0702_1, options: names(o.productNamesDistilled) },
    { kind: "0702_1_chae", name: "ผลิตสุราแช่", code: "ภส.๐๗-๐๒/๑(๑) ฉบับสุราแช่", per: "ชื่อสุรา", sel: f.sel0702_1_chae, setSel: f.setSel0702_1Chae, options: names(o.productNamesFermented) },
    { kind: "0702_2", name: "สุราบรรจุขวด", code: "ภส.๐๗-๐๒/๑(๒)", per: "สินค้า", sel: f.sel0702_2, setSel: f.setSel0702_2, options: o.products.map((p) => ({ value: p.product_id, label: p.name, sub: [p.degree ? `${p.degree}%` : "", p.bottle_size_l ? `${p.bottle_size_l} ล.` : ""].filter(Boolean).join(" · ") || undefined })) },
    { kind: "0704", name: "งบเดือน", code: "ภส.๐๗-๐๔/๑" },
  ];
  // ใบที่โรงนี้ออกได้จริง = เช็กลิสต์ตัวเดียวกับจอคอม
  const shown = forms.filter((x) => f.checklist.some((c) => c.key === RUN_KEY[x.kind]));
  const chosen = forms.find((x) => x.kind === pick);
  const said = (k: ExciseKind) => {
    if (!f.runs) return f.runsRead.err ? "ไม่รู้ว่าเดือนนี้สร้างแล้วหรือยัง" : "กำลังอ่านสถานะ…";
    const at = f.runs[RUN_KEY[k]];
    return at ? `สร้างล่าสุด ${df.date(at)}` : "ยังไม่ได้สร้าง";
  };
  const unfinished = f.doneRuns !== null && closeWarnText(f.doneRuns, f.checklist.length);

  return (
    <PullRefresh onRefresh={async () => { f.runsRead.reload(); f.reloadClose(); }}>
      <MonthStepper label="" value={f.month} onChange={f.setMonth} today={todayISO()} />
      <p className={`mb-3 mt-1 text-sm ${f.selectedExcise ? "text-muted" : "text-crit"}`}>
        {f.selectedExcise ? `เลขสรรพสามิต ${f.selectedExcise}` : "กิจการนี้ยังไม่มีเลขสรรพสามิต — หัวฟอร์มจะว่าง (กรอกที่ ตั้งค่า → กิจการ)"}
      </p>
      <MasterWarnings f={f} />

      <Step n={1} title="เปิดแบบ ภส." tag={f.doneRuns === null ? null : `${f.doneRuns}/${f.checklist.length}`} ok={f.doneRuns !== null && f.doneRuns === f.checklist.length}>
        <LoadError err={f.runsRead.err} onRetry={f.runsRead.reload} what="เช็กลิสต์ฟอร์มของเดือนนี้" />
        {shown.map((x) => {
          const at = f.runs?.[RUN_KEY[x.kind]];
          const total = x.options?.length ?? 0, n = x.sel?.filter((v) => x.options!.some((p) => p.value === v)).length ?? 0;
          return (
            <div key={x.kind} className="border-t border-line-soft py-3 first:border-t-0">
              <div className="flex items-start gap-3">
                <div className="min-w-0 flex-1">
                  <b className="block text-ink">{x.name}</b>
                  <span className="block text-sm text-muted">{x.code}</span>
                  <span className={`block text-sm ${at ? "text-ok" : f.runs ? "text-warn" : "text-muted"}`}>{said(x.kind)}</span>
                </div>
                <Button className="min-h-[44px] shrink-0" disabled={f.busy} aria-label={`เปิดแบบ ${x.name}`} onClick={() => void f.openForms({ ...NONE, [x.kind]: true })}>เปิดแบบ</Button>
              </div>
              {total > 0 && <button type="button" onClick={() => setPick(x.kind)} className="-mb-2 min-h-[44px] text-left text-sm font-medium text-brand">{n === total ? `ออกครบทุก${x.per} ${total} รายการ` : `ออก ${n} จาก ${total} ${x.per}`} — เลือก ›</button>}
              {x.options && total === 0 && <p className="mt-1 text-sm text-muted">ยังไม่มี{x.per}ในทะเบียน</p>}
            </div>
          );
        })}
        <Button tone="primary" className={`mt-2 w-full ${BIG}`} disabled={f.busy} onClick={() => void f.openForms(ALL)}>{f.busy ? "กำลังสร้าง…" : `เปิดทุกแบบ (${shown.length} ใบ)`}</Button>
        <p className="mt-2 text-sm text-muted">เปิดแบบ = ดู พิมพ์ หรือดาวน์โหลด ยังไม่ได้ล็อกตัวเลข</p>
      </Step>

      <Step n={2} title="ปิดเดือนหลังยื่น" tag={f.badge.text} ok={f.badge.tone === "ok"}>
        {f.mcErr && <div className="mb-2 rounded-lg border border-crit-line bg-crit-bg px-3 py-2 text-sm text-crit">{f.mcErr}</div>}
        <p className="mb-3 text-sm text-muted">กดเมื่อ<b>ยื่นงบเดือนไปแล้ว</b> หลังจากนั้นการยกเลิกบิลจะไม่เปลี่ยนตัวเลขบนฟอร์มของ {df.month(f.month)}</p>
        <StuckLots f={f} />
        {f.st.closed && f.st.active ? (<>
          <p className="mb-2 text-sm text-ink">ปิดเมื่อ {df.date(f.st.active.closedAt)}{f.st.active.closedBy ? ` โดย ${f.st.active.closedBy}` : ""}{f.st.active.note ? ` — ${f.st.active.note}` : ""}</p>
          <Drift f={f} />
        </>) : (<>
          {unfinished && <p className="mb-2 text-sm text-warn">{unfinished}</p>}
          {f.pending && <p className="mb-2 text-sm text-warn">{f.pending}</p>}
        </>)}
        {f.hint && <p className={`mb-2 text-sm ${f.hint.warn ? "text-warn" : "text-muted"}`}>{f.hint.text}</p>}
        {f.st.reopenedTimes > 0 && <p className="mb-2 text-sm text-muted">เดือนนี้เคยถูกถอนปิดมาแล้ว {f.st.reopenedTimes} ครั้ง</p>}
        {!f.mayClose ? <p className="text-sm text-warn">ปิด/ถอนปิดเดือนได้เฉพาะ {capHolderText("prod.config")} — บทบาทนี้ดูสถานะได้อย่างเดียว</p> : (<>
          <LineField label="หมายเหตุ"><TextInput value={f.mcNote} onChange={(e) => f.setMcNote(e.target.value)} disabled={f.mcBusy} aria-label="หมายเหตุปิดเดือน" /></LineField>
          <div className="mt-2 flex flex-col gap-2">
            {f.st.closed ? <Button className={`w-full ${BIG}`} disabled={f.mcBusy} onClick={f.reopen}>ถอนปิดเดือน</Button> : (<>
              <Button tone="primary" className={`w-full ${BIG}`} disabled={f.mcBusy} onClick={f.close}>ปิดเดือน {df.month(f.month)}</Button>
              {f.pendingN > 0 && <Button className={`w-full ${BIG}`} disabled={f.mcBusy} onClick={f.recompute}>คำนวณใหม่ตามจริง</Button>}
            </>)}
          </div>
        </>)}
      </Step>

      {chosen?.options && chosen.sel && chosen.setSel && (
        <PickMany key={chosen.kind} all title={`${chosen.name} — ออกให้${chosen.per}ไหน`} what={chosen.per!} options={chosen.options} sel={chosen.sel} done={(n) => (n ? `ใช้ ${n} รายการ` : "ไม่เลือกเลย")} onDone={chosen.setSel} onClose={() => setPick(null)} />
      )}
    </PullRefresh>
  );
}

function Step({ n, title, tag, ok, children }: { n: number; title: string; tag: string | null; ok: boolean; children: React.ReactNode }) {
  return (
    <section className="mb-4 rounded-xl border border-line bg-card p-4">
      <div className="mb-2 flex items-center gap-2">
        <span aria-hidden className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-raised text-sm font-semibold text-ink">{n}</span>
        <h3 className="min-w-0 flex-1 font-semibold text-ink">{title}</h3>
        {tag && <span className={`shrink-0 rounded-full px-2 py-0.5 text-sm font-medium ${ok ? "bg-ok-bg text-ok" : "bg-warn-bg text-warn"}`}>{tag}</span>}
      </div>
      {children}
    </section>
  );
}
