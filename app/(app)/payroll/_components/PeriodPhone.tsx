"use client";

/**
 * งวดจ่าย บนมือถือ (D251 · รอบ 5)
 *
 * · แตะคน = แผ่นกรอกของคนนั้น (ยอดขยับทันที · ถัดไป/ก่อนหน้า) · ปัดขวา = สลิป · ปัดซ้าย/⋮ = ครบทุกอย่าง
 * · แถบล่าง = ปุ่มเดียวที่ควรกดต่อ: ตรวจไล่ → คำนวณและบันทึก → ลงบัญชี → สลิปทั้งงวด
 * · 🚨 ยอดทุกตัวมาจาก `PeriodTab` (`shown`: ลงบัญชีแล้ว = ค่าที่แช่ไว้ · ร่าง = คิดสด) — ไฟล์นี้แค่วาง ห้ามคิดยอดเอง
 */
import { useState } from "react";
import type { LineInput } from "../actions";
import type { ItemRow, PayInput, PeriodRow } from "../data";
import { deductionLabel } from "@/lib/payroll/calcReport";
import { lockedBannerText } from "@/lib/payroll/periodView";
import { overrideFromInput } from "@/lib/payroll/workDays";
import { taxWarnings } from "@/lib/payroll/taxYear";
import { PERIOD_STEPS, coverageNote, legsLeft, legsSum, netDiffText, periodDock, periodStep, prevNote, type PrevNets } from "@/lib/payroll/periodSteps";
import { PERIOD_LEAD, periodRowActions } from "@/lib/payroll/rowActions";
import type { PayComponent, PayrollLine, WageType } from "@/lib/payroll/types";
import { useDateFmt } from "@/lib/shared/dateFormatContext";
import { IconChevronDown } from "@/lib/shared/icons";
import { ListCard } from "@/lib/shared/listCard";
import { Button, SkeletonCard } from "@/lib/shared/page";
import { BIG, Dock, Group, InfoLine, PickRow, PickSheet, Row } from "@/lib/shared/phoneBits";
import { Badge, Empty, Field, LoadError, Modal, NumBox, TextBtn, TextInput, fmt, type useConfirm } from "@/lib/shared/ui";
import { useTopbar } from "@/lib/shared/useTopbar";
import { PhoneBar } from "./PhoneBar";

export type PersonRow = {
  it: ItemRow;
  empId: string;
  name: string;
  wage?: WageType;
  days: number;
  /** วันทำงานที่สูตรคิดได้ (ช่องว่าง = ใช้ค่านี้) */
  formula: number;
  draft: LineInput;
  line?: PayrollLine;
  /** ยอดที่บันทึกไว้ — มีเฉพาะเมื่อต่างจากยอดบนจอ */
  savedNet?: number;
  out: string | null;
  baseLabel: string;
  overStd: boolean;
};
export type LegRow = { code: string; name: string; split: boolean; amount: number; posted: boolean; date: string };

export type PeriodP = {
  active: boolean;
  pending: boolean;
  ask: ReturnType<typeof useConfirm>["ask"];
  periods: PeriodRow[];
  periodId: string;
  setPeriodId: (id: string) => void;
  period: PeriodRow | null;
  locked: boolean;
  /** มีช่องที่แก้แล้วยังไม่บันทึก */
  dirty: boolean;
  saved: boolean;
  loading: boolean;
  loadErr: boolean;
  noRates: boolean;
  prev: PrevNets;
  retry: () => void;
  rows: PersonRow[];
  totals: { gross: number; sso: number; wht: number; net: number };
  drifted: number;
  taxNotes: { text: string; names: string[] }[];
  overStdEdited: string[];
  inputs: PayInput[];
  manualComps: PayComponent[];
  setVal: (empId: string, key: string, v: number, bucket: "values" | "manual") => void;
  setRow: (empId: string, patch: Partial<LineInput>) => void;
  backToFormula: (ids: string[]) => void;
  openTax: (empId: string) => void;
  save: () => void;
  print: (only?: ItemRow) => void;
  removeLine: (it: ItemRow, extra?: string) => Promise<void>;
  legs: LegRow[];
  coverage: { legsTotal: number; shouldBe: number; diff: number; ok: boolean };
  postDate: string;
  setPostDate: (v: string) => void;
  postMany: (legs: LegRow[], then?: () => void) => void;
  unpost: (code: string, name: string) => Promise<void>;
  unpostMany: (legs: LegRow[]) => Promise<void>;
  form: {
    year: number; month: number; workDaysStd: number; payDate: string;
    setYear: (v: number) => void; setMonth: (v: number) => void; setWorkDaysStd: (v: number) => void; setPayDate: (v: string) => void;
    existing?: PeriodRow; stdChanging: boolean; save: (then?: () => void) => void;
  };
  onFiling?: () => void;
};

const STATUS: Record<PeriodRow["status"], { label: string; tone: "ok" | "warn" | "neutral" }> = {
  draft: { label: "ร่าง", tone: "neutral" },
  partial: { label: "ลงบัญชีบางส่วน", tone: "warn" },
  posted: { label: "ลงบัญชีครบ", tone: "ok" },
};
const ymOf = (p: { year: number; month: number }) => `${p.year}-${String(p.month).padStart(2, "0")}`;

export function PeriodPhone({ p }: { p: PeriodP }) {
  useTopbar();
  const df = useDateFmt();
  const [sheet, setSheet] = useState<"pick" | "form" | "post" | null>(null);
  /** คนที่เปิดแผ่นอยู่ */
  const [who, setWho] = useState<string | null>(null);
  /** คนที่กด "ถูกต้อง" แล้ว — ตัวช่วยไล่ตรวจบนจอ ไม่ได้บันทึก (เปลี่ยนงวด = เริ่มใหม่) */
  const [checked, setChecked] = useState<{ of: string; ids: string[] }>({ of: "", ids: [] });
  const { period, rows, locked, periods } = p;

  const at = periods.findIndex((x) => x.periodId === p.periodId);
  // เปลี่ยนงวดแล้วข้อมูลงวดใหม่ยังไม่มา = โครงร่าง · โหลดซ้ำงวดเดิม (หลังบันทึก) คงรายการไว้ ไม่กะพริบ
  const waiting = p.loading && (period?.periodId !== p.periodId || rows.length === 0);
  const okIds = checked.of === p.periodId ? checked.ids.filter((id) => rows.some((r) => r.empId === id)) : [];
  const open = p.active && !waiting ? rows.findIndex((r) => r.empId === who) : -1;
  const step = period ? periodStep(period.status, p.saved, okIds.length === rows.length && rows.length > 0) : 0;
  const dock = period && !waiting && !p.noRates ? periodDock({ status: period.status, saved: p.saved, people: rows.length, checked: okIds.length, legs: p.legs }) : null;
  const postedLegs = p.legs.filter((l) => l.posted);
  const shownSheet = p.active ? sheet : null;

  /** ออกจากงวดนี้ทั้งที่มีช่องแก้ค้าง = ของที่กรอกหาย ต้องถามก่อน */
  async function leaving(then: () => void) {
    if (p.dirty && !(await p.ask({ title: "ยังไม่ได้บันทึก", detail: "ตัวเลขที่แก้ในงวดนี้จะหาย", confirmText: "ทิ้งที่แก้ไว้", cancelText: "กลับไปบันทึก", danger: true }))) return;
    then();
  }
  const goTo = (id: string) => void leaving(() => { setWho(null); p.setPeriodId(id); });

  async function slip(only?: ItemRow) {
    if (!locked && !p.saved && !(await p.ask({ title: "ตัวเลขยังไม่ได้บันทึก", detail: "สลิปจะเป็นตัวเลขที่เห็นบนจอตอนนี้ — กดคำนวณและบันทึกก่อนส่งให้พนักงาน", confirmText: "เปิดสลิป", cancelText: "กลับ" }))) return;
    p.print(only);
  }

  /** แก้งวดที่เปิดอยู่ (วันมาตรฐาน · วันจ่าย · เติมพนักงาน) หรือสร้างงวดถัดไป */
  function openForm(next: boolean) {
    const last = periods[0];
    const base = next
      ? last ? { year: last.month === 12 ? last.year + 1 : last.year, month: last.month === 12 ? 1 : last.month + 1, workDaysStd: last.workDaysStd } : null
      : period;
    if (base) {
      p.form.setYear(base.year);
      p.form.setMonth(base.month);
      p.form.setWorkDaysStd(base.workDaysStd);
      p.form.setPayDate(next ? "" : period?.payDate ?? "");
    }
    setSheet("form");
  }

  const dockAct: Record<NonNullable<typeof dock>["kind"], () => void> = {
    walk: () => setWho((rows.find((r) => !okIds.includes(r.empId)) ?? rows[0]).empId),
    save: p.save,
    post: () => setSheet("post"),
    rest: () => setSheet("post"),
    slips: () => void slip(),
  };

  return (
    <div>
      <PhoneBar
        label={at >= 0 ? `งวด ${df.month(ymOf(periods[at]))}` : "เลือกงวด"}
        onOlder={at >= 0 && at < periods.length - 1 ? () => goTo(periods[at + 1].periodId) : null}
        onNewer={at > 0 ? () => goTo(periods[at - 1].periodId) : null}
        onPick={() => setSheet("pick")}
      >
        {period && !waiting && (
          <ol aria-label="ขั้นของงวด" className="grid grid-cols-[repeat(4,minmax(0,1fr))] gap-1.5">
            {PERIOD_STEPS.map((s, i) => (
              <li key={s} aria-current={i === step ? "step" : undefined} className={`border-t-[3px] pt-1 text-center text-xs ${i < step ? "border-ok text-ok" : i === step ? "border-brand font-semibold text-ink" : "border-line text-faint"}`}>
                {i < step ? "✓ " : ""}{s}
              </li>
            ))}
          </ol>
        )}
      </PhoneBar>

      <LoadError err={p.loadErr} onRetry={p.retry} what="งวดเงินเดือน" />

      {periods.length === 0 && !period && (
        <>
          <Empty>— ยังไม่มีงวดของกิจการนี้ —</Empty>
          <Button tone="primary" onClick={() => setSheet("form")} className="w-full">สร้างงวดแรก</Button>
        </>
      )}
      {waiting && <SkeletonCard what="งวดเงินเดือน" />}

      {period && !waiting && (
        <>
          {period.status === "posted" && (
            <Notice tone="ok">
              {lockedBannerText(period.status)}
              <div className="mt-2 flex gap-2">
                <Button className="flex-1" disabled={p.pending || postedLegs.length === 0} onClick={() => void p.unpostMany(postedLegs)}>ถอนการลงบัญชี</Button>
                {p.onFiling && <Button className="flex-1" onClick={p.onFiling}>ไปเอกสารยื่น</Button>}
              </div>
            </Notice>
          )}
          {period.status === "partial" && <Notice>{lockedBannerText(period.status)}</Notice>}
          {p.noRates && <Notice tone="crit">ยังไม่มีชุดอัตราที่มีผลถึงงวดนี้ — ไปตั้งที่แท็บตั้งค่าการคำนวณก่อน</Notice>}
          {p.drifted > 0 && (
            <Notice>
              {locked
                ? <>⚠ มี <b>{p.drifted}</b> คนที่ยอดไม่ตรงกับที่บันทึกไว้ — ตัวเลขที่แสดงคือค่าที่บันทึกไว้ ถ้าต้องแก้ต้องถอนการลงบัญชีก่อน</>
                : <>⚠ มี <b>{p.drifted}</b> คนที่ยอดบนจอยังไม่ได้บันทึก — รายงานและบัญชียังเป็นยอดเดิม กด <b>คำนวณและบันทึก</b> เพื่อให้ตรงกัน</>}
            </Notice>
          )}
          {rows.some((r) => r.overStd) && !locked && (
            <Notice>
              ⚠ มี <b>{rows.filter((r) => r.overStd).length}</b> คนที่วันทำงานมากกว่าวันมาตรฐาน ({period.workDaysStd} วัน) — จะได้เงินเกินเงินเดือนเต็ม
              {p.overStdEdited.length > 0 && <TextBtn tone="inherit" disabled={p.pending} onClick={() => p.backToFormula(p.overStdEdited)} className="block font-semibold underline">กลับไปใช้สูตร</TextBtn>}
            </Notice>
          )}
          {p.taxNotes.length > 0 && !p.loading && <TaxNotes notes={p.taxNotes} />}

          <div className="flex items-baseline gap-2 px-1 pb-1 text-sm text-muted">
            <span>{rows.length} คน{!locked && rows.length > 0 && ` · ตรวจแล้ว ${okIds.length}`}</span>
            <span className="tnum ml-auto">สุทธิ <b className="text-base text-ink">{fmt(p.totals.net)}</b></span>
          </div>
          {rows.length === 0 ? (
            <>
              <Empty>— ยังไม่มีพนักงานในงวดนี้ —</Empty>
              {!locked && <Button tone="primary" className="mb-3 w-full" onClick={() => openForm(false)}>เติมพนักงาน</Button>}
            </>
          ) : (
            <Group>
              {rows.map((r, i) => {
                const net = r.line?.net ?? r.it.net;
                const acts: Record<string, () => void> = {
                  slip: () => void slip(r.it),
                  edit: () => setWho(r.empId),
                  remove: () => void p.removeLine(r.it, p.dirty ? " · ตัวเลขของคนอื่นที่แก้ไว้แต่ยังไม่บันทึกก็จะหาย" : ""),
                };
                return (
                  <ListCard
                    key={r.empId}
                    flat
                    hint={i === 0}
                    title={<>{r.name}{okIds.includes(r.empId) && !locked && <Badge tone="ok" className="ml-1.5 whitespace-nowrap align-middle">ตรวจแล้ว</Badge>}</>}
                    menuTitle={r.name}
                    amount={fmt(net)}
                    sub={<Entered r={r} p={p} />}
                    meta={
                      <span className="tnum block text-right text-xs">
                        {netDiffText(net, p.prev.nets[r.empId]) && <span className="block text-muted">{netDiffText(net, p.prev.nets[r.empId])}</span>}
                        {r.savedNet !== undefined && <span className="block text-warn">บันทึกไว้ {fmt(r.savedNet)}</span>}
                      </span>
                    }
                    onOpen={() => setWho(r.empId)}
                    openLabel={`${locked ? "ดู" : "กรอก"}ตัวเลขของ ${r.name}`}
                    actions={periodRowActions(locked).map((a) => ({ ...a, disabled: p.pending, onClick: acts[a.key] }))}
                    lead={PERIOD_LEAD}
                  >
                    {r.out && <p className="mt-1 text-xs text-warn">⚠ {r.out}</p>}
                  </ListCard>
                );
              })}
            </Group>
          )}
          {prevNote(p.prev) && rows.length > 0 && <p className="-mt-1 mb-3 px-1 text-xs text-muted">{prevNote(p.prev)}</p>}

          <Group label="งวดนี้">
            <Row title="รวมเงินได้" amount={fmt(p.totals.gross)} />
            <Row title="ประกันสังคม (ลูกจ้าง)" amount={fmt(p.totals.sso)} />
            <Row title="ภาษีหัก ณ ที่จ่าย" amount={fmt(p.totals.wht)} />
            <PickRow label="ลงบัญชี" value={p.legs.length === 0 ? "" : `ลงแล้ว ${postedLegs.length} จาก ${p.legs.length}`} empty="ยังไม่ได้ตั้งขาลงบัญชี" onClick={() => setSheet("post")} />
            <PickRow label="สลิปทั้งงวด" value="พิมพ์ / แชร์" reason={rows.length === 0 ? "งวดนี้ยังไม่มีพนักงาน" : null} onClick={() => void slip()} />
            <PickRow label="ตั้งงวด" value={`${period.workDaysStd} วัน · จ่าย ${period.payDate ? df.date(period.payDate) : "ไม่ระบุ"}`} note="แก้วันทำงานมาตรฐาน วันจ่าย หรือเติมพนักงานที่ยังไม่อยู่ในงวด" onClick={() => void leaving(() => openForm(false))} />
          </Group>
        </>
      )}
      {periods.length > 0 && !waiting && <Button className="mb-3 w-full" onClick={() => void leaving(() => openForm(true))}>＋ สร้างงวดถัดไป</Button>}

      <Dock show={p.active && dock !== null}>
        {dock && (dock.kind === "walk" ? (
          <div className="flex gap-2">
            <Button className="min-h-[48px]" pending={p.pending} disabled={p.loading} pendingText="กำลังบันทึก…" onClick={p.save}>คำนวณและบันทึก</Button>
            <Button tone="primary" className={BIG} onClick={dockAct.walk}>{dock.button}</Button>
          </div>
        ) : (
          <div className="flex items-center gap-3">
            <div className="min-w-0 flex-1 leading-tight">
              <div className="tnum text-lg font-bold text-ink">{dock.title === "net" ? fmt(p.totals.net) : dock.title === "people" ? `${rows.length} คน` : `ลงแล้ว ${postedLegs.length} จาก ${p.legs.length}`}</div>
              <div className="text-xs text-muted">{dock.note}</div>
            </div>
            <Button tone="primary" className="min-h-[48px] shrink-0 px-5 text-base" pending={p.pending} disabled={p.loading} onClick={dockAct[dock.kind]}>{dock.button}</Button>
          </div>
        ))}
      </Dock>

      {open >= 0 && (
        <PersonSheet
          key={rows[open].empId}
          p={p}
          r={rows[open]}
          at={open}
          total={rows.length}
          onClose={() => setWho(null)}
          onGo={(d) => setWho(rows[open + d]?.empId ?? null)}
          onOk={() => setChecked({ of: p.periodId, ids: [...new Set([...okIds, rows[open].empId])] })}
          onSlip={() => void slip(rows[open].it)}
        />
      )}
      {shownSheet === "pick" && (
        <PickSheet
          title="เลือกงวด"
          options={periods.map((x) => ({ value: x.periodId, label: `งวด ${df.month(ymOf(x))}`, sub: `${STATUS[x.status].label} · ${x.periodId}`, find: x.periodId }))}
          value={p.periodId}
          onPick={goTo}
          onClose={() => setSheet(null)}
          empty="ยังไม่มีงวด"
        />
      )}
      {shownSheet === "form" && <FormSheet p={p} onClose={() => setSheet(null)} />}
      {shownSheet === "post" && period && <PostSheet p={p} onClose={() => setSheet(null)} />}
    </div>
  );
}

function Notice({ tone = "warn", children }: { tone?: "ok" | "warn" | "crit"; children: React.ReactNode }) {
  const cls = { ok: "bg-ok-bg text-ok", warn: "bg-warn-bg text-warn", crit: "bg-crit-bg text-crit" }[tone];
  return <div className={`mb-3 rounded-lg px-3 py-2 text-sm ${cls}`}>{children}</div>;
}

/** เรื่องภาษีที่ต้องตรวจ — หลายเรื่องกางเต็มแล้วดันรายชื่อตกจอ จึงกางเมื่อแตะ (จำนวนเห็นเสมอ) */
function TaxNotes({ notes }: { notes: PeriodP["taxNotes"] }) {
  const [on, setOn] = useState(notes.length === 1);
  return (
    <Notice>
      <TextBtn tone="inherit" aria-expanded={on} onClick={() => setOn(!on)} className="flex w-full items-center gap-2 text-left">
        <span className="min-w-0 flex-1">⚠ ภาษีที่ต้องตรวจก่อนบันทึก {notes.length} เรื่อง</span>
        <IconChevronDown size={18} className={on ? "rotate-180" : ""} />
      </TextBtn>
      {on && <ul className="list-disc space-y-1 pb-1 pl-5">{notes.map((g) => <li key={g.text}><b>{g.names.join(", ")}</b> — {g.text}</li>)}</ul>}
    </Notice>
  );
}

/** บรรทัดรองของการ์ด — วันทำงาน + ช่องที่กรอกไว้ (ไม่กรอก = ไม่ขึ้น) */
function Entered({ r, p }: { r: PersonRow; p: PeriodP }) {
  const bits = [
    r.wage === "monthly" ? "เต็มเดือน" : `${num(r.days)} วัน`,
    ...p.inputs.filter((i) => r.draft.values[i.code]).map((i) => `${i.label} ${num(r.draft.values[i.code])}`),
    ...p.manualComps.filter((c) => r.draft.manual[c.code]).map((c) => `${c.name} ${num(r.draft.manual[c.code])}`),
    ...(r.draft.whtOverride != null ? [`ภาษีพิมพ์ทับ ${num(r.draft.whtOverride)}`] : []),
  ];
  return <>{bits.join(" · ")}</>;
}
const num = (x: number) => x.toLocaleString("en-US", { maximumFractionDigits: 2 });

// ── แผ่นรายคน ────────────────────────────────────────────────────────

function PersonSheet({ p, r, at, total, onClose, onGo, onOk, onSlip }: {
  p: PeriodP;
  r: PersonRow;
  at: number;
  total: number;
  onClose: () => void;
  /** ไปคนถัดไป (+1) / ก่อนหน้า (−1) · พ้นรายการ = ปิด */
  onGo: (d: number) => void;
  onOk: () => void;
  onSlip: () => void;
}) {
  const { locked } = p;
  const d = r.draft;
  const l = r.line;
  const net = l?.net ?? r.it.net;
  const last = at === total - 1;
  const diff = netDiffText(net, p.prev.nets[r.empId]);
  const warns = !locked && l?.tax ? taxWarnings(l.tax) : [];
  return (
    <Modal
      title={r.name}
      onClose={onClose}
      footer={
        <>
          <Button className="min-h-[48px]" disabled={at === 0} onClick={() => onGo(-1)}>ก่อนหน้า</Button>
          {locked
            ? <Button tone="primary" className={BIG} onClick={onSlip}>ดูสลิป</Button>
            : <Button tone="primary" className={BIG} onClick={() => { onOk(); onGo(1); }}>{last ? "ถูกต้อง เสร็จแล้ว" : "ถูกต้อง คนถัดไป"}</Button>}
          {locked && <Button className="min-h-[48px]" disabled={last} onClick={() => onGo(1)}>ถัดไป</Button>}
        </>
      }
    >
      {/* ยอดสุทธิค้างบนสุดของแผ่น — แก้ช่องไหนก็เห็นยอดขยับโดยไม่ต้องเลื่อนลงไปดู */}
      <div className="sticky top-0 z-10 -mt-1 mb-3 flex items-baseline gap-3 border-b border-line-soft bg-card pb-2 pt-1">
        <span className="min-w-0 flex-1 text-sm text-muted">{r.it.groupCode || "ไม่ระบุกลุ่ม"} · คนที่ {at + 1} จาก {total}</span>
        <span className="text-sm text-muted">สุทธิ <b data-net className="tnum text-lg text-ink">{fmt(net)}</b></span>
      </div>
      {r.out && <Notice>⚠ {r.out}</Notice>}
      {locked ? <Notice>งวดนี้ลงบัญชีแล้ว ดูได้อย่างเดียว</Notice> : (
        <div className="space-y-3">
          {r.wage === "monthly" ? <p className="text-sm text-muted">วันทำงาน: เต็มเดือน</p> : (
            <div>
              <Count
                label="วันทำงาน" unit={`มาตรฐาน ${p.period?.workDaysStd ?? 0}`} value={d.workDaysOverride ?? ""} from={r.formula}
                onChange={(v) => p.setRow(r.empId, { workDaysOverride: overrideFromInput(v, r.formula) })}
              />
              {d.workDaysOverride != null
                ? <TextBtn onClick={() => p.backToFormula([r.empId])} className="text-sm">ใช้สูตร ({r.formula})</TextBtn>
                : <p className="mt-1 text-xs text-faint">คิดจากสูตรให้ · พิมพ์ทับได้</p>}
              {r.overStd && <p className="text-sm text-warn">⚠ มากกว่าวันมาตรฐาน จะได้เงินเกินเงินเดือนเต็ม</p>}
            </div>
          )}
          {p.inputs.map((i) => (
            <Count key={i.code} label={i.label} unit={i.unit} value={d.values[i.code] || ""} money={/บาท|฿/.test(i.unit ?? "")}
              onChange={(v) => p.setVal(r.empId, i.code, v === "" ? 0 : v, "values")} />
          ))}
          {p.manualComps.map((c) => (
            <Count key={c.code} label={c.name} unit={c.kind === "deduction" ? "บาท · หัก" : "บาท"} money value={d.manual[c.code] || ""}
              onChange={(v) => p.setVal(r.empId, c.code, v === "" ? 0 : v, "manual")} />
          ))}
          <Count label="ภาษี" unit="พิมพ์ทับ · เว้นว่าง = ระบบคิดให้" money value={d.whtOverride ?? ""} onChange={(v) => p.setRow(r.empId, { whtOverride: v === "" ? null : v })} />
        </div>
      )}

      <div className="mt-4 rounded-xl border border-line px-3">
        <Row title={r.baseLabel} amount={fmt(l?.baseAmount ?? r.it.baseAmount)} />
        {(l?.items ?? []).filter((i) => i.amount !== 0).map((i) => (
          <Row key={i.code} title={i.kind === "deduction" ? deductionLabel(i.name) : i.name} amount={`${i.kind === "deduction" ? "−" : ""}${fmt(i.amount)}`} />
        ))}
        <Row title="รวมเงินได้" amount={fmt(l?.gross ?? r.it.gross)} />
        <Row title="ประกันสังคม" amount={`−${fmt(l?.sso ?? r.it.sso)}`} />
        <Row
          title={<>ภาษี{l?.tax && <TextBtn onClick={() => p.openTax(r.empId)} className="ml-2 text-sm">ที่มา</TextBtn>}</>}
          amount={`−${fmt(l?.wht ?? r.it.wht)}`}
          sub={l?.tax && l.tax.wht !== l.wht ? `ระบบคิดได้ ${fmt(l.tax.wht)}` : undefined}
        />
        <div className="border-t border-line py-2.5">
          <div className="flex items-baseline gap-3 font-bold text-ink"><span className="flex-1">สุทธิ</span><span className="tnum text-xl">{fmt(net)}</span></div>
          <div className="tnum mt-0.5 text-right text-sm text-muted">
            {diff ?? prevNote(p.prev) ?? (p.prev.nets[r.empId] !== undefined ? "เท่าเดือนก่อน" : p.prev.state === "ok" ? "เดือนก่อนไม่มียอดของคนนี้" : "")}
          </div>
          {r.savedNet !== undefined && <div className="tnum text-right text-sm text-warn">บันทึกไว้ {fmt(r.savedNet)}</div>}
        </div>
      </div>
      {warns.length > 0 && <ul className="mt-3 list-disc space-y-1 rounded-lg bg-warn-bg py-2 pl-7 pr-3 text-sm text-warn">{warns.map((w) => <li key={w}>{w}</li>)}</ul>}
      {!locked && <Button className="mt-3 w-full" onClick={onSlip}>ดูสลิป</Button>}
    </Modal>
  );
}

/**
 * ช่องตัวเลขขนาดนิ้ว 1 แถว — จำนวน (วัน/ชั่วโมง/ครั้ง) มีปุ่ม − + · เงินพิมพ์อย่างเดียว
 * · `from` = ค่าที่สูตรคิดให้เมื่อช่องว่าง (โชว์จาง ๆ · กด − + แล้วนับต่อจากค่านี้)
 */
function Count({ label, unit, value, from, money, onChange }: {
  label: string;
  unit?: string | null;
  value: number | "";
  from?: number;
  money?: boolean;
  onChange: (v: number | "") => void;
}) {
  const now = value === "" ? from ?? 0 : value;
  const by = (n: number) => onChange(Math.max(0, Math.round((now + n) * 100) / 100));
  return (
    <div role="group" aria-label={label} className="flex items-center gap-2">
      <div className="min-w-0 flex-1 text-sm text-ink">{label}{unit && <span className="block text-xs text-muted">{unit}</span>}</div>
      {!money && <Button aria-label={`ลด${label}`} disabled={now <= 0} onClick={() => by(-1)} className="h-11 w-11 shrink-0 text-lg">−</Button>}
      <NumBox value={value} placeholder={from === undefined ? "0" : String(from)} onChange={onChange} className={`${money ? "max-w-[8.5rem] text-right" : "max-w-[4.5rem] text-center"} min-h-[44px] shrink-0 font-semibold`} />
      {!money && <Button aria-label={`เพิ่ม${label}`} onClick={() => by(1)} className="h-11 w-11 shrink-0 text-lg">+</Button>}
    </div>
  );
}

// ── ตั้งงวด / สร้างงวด ────────────────────────────────────────────────

function FormSheet({ p, onClose }: { p: PeriodP; onClose: () => void }) {
  const f = p.form;
  const df = useDateFmt();
  const save = () => f.save(onClose);
  return (
    <Modal
      title={f.existing ? `ตั้งงวด ${df.month(ymOf(f))}` : "สร้างงวดใหม่"}
      busy={p.pending}
      onClose={onClose}
      onSubmit={save}
      footer={<Button tone="primary" className={BIG} pending={p.pending} pendingText="กำลังบันทึก…" onClick={save}>{f.existing ? "บันทึกงวด / เติมพนักงาน" : "สร้างงวดใหม่"}</Button>}
    >
      <div className="grid grid-cols-[repeat(2,minmax(0,1fr))] gap-3">
        <Field label="เดือน"><NumBox value={f.month} onChange={(v) => f.setMonth(v === "" ? 1 : v)} /></Field>
        <Field label="ปี (ค.ศ.)"><NumBox value={f.year} onChange={(v) => f.setYear(v === "" ? new Date().getFullYear() : v)} /></Field>
        <Field label="วันทำงานมาตรฐาน" help={<>ตัวหารของพนักงานแบบลดตามวันมาทำงาน — ตกลงกันภายในว่าจะใช้ 30 วัน หรือจำนวนวันจริงของเดือนนั้น</>}>
          <NumBox value={f.workDaysStd} onChange={(v) => f.setWorkDaysStd(v === "" ? 0 : v)} />
        </Field>
        <Field label="วันจ่ายเงินเดือน"><TextInput type="date" value={f.payDate} onChange={(e) => f.setPayDate(e.target.value)} /></Field>
      </div>
      {f.existing && f.stdChanging && (
        <p className="mt-3 text-sm text-warn">
          วันทำงานมาตรฐานของงวดนี้จะเปลี่ยนจาก {f.existing.workDaysStd} เป็น {f.workDaysStd} วัน · คนที่ใช้สูตรจะคิดใหม่ ส่วนคนที่แก้รายคนไว้คงค่าเดิม
        </p>
      )}
      <p className="mt-3 text-sm text-muted">{f.existing ? "พนักงานที่ยังทำงานอยู่แต่ไม่อยู่ในงวดนี้จะถูกเติมให้" : "ระบบใส่พนักงานที่ยังทำงานอยู่ในเดือนนั้นให้ทุกคน"}</p>
    </Modal>
  );
}

// ── ลงบัญชี ──────────────────────────────────────────────────────────

function PostSheet({ p, onClose }: { p: PeriodP; onClose: () => void }) {
  const df = useDateFmt();
  const left = legsLeft(p.legs);
  /** ขาที่เอาติ๊กออก — ค่าเริ่มต้น = ลงทุกขาที่เหลือ */
  const [off, setOff] = useState<string[]>([]);
  const picked = left.filter((l) => !off.includes(l.code));
  return (
    <Modal
      title={`ลงบัญชีงวด ${p.period ? df.month(ymOf(p.period)) : ""}`}
      busy={p.pending}
      onClose={onClose}
      footer={left.length > 0 && (
        <Button tone="primary" className={BIG} pending={p.pending} disabled={p.loading || picked.length === 0} onClick={() => p.postMany(picked, onClose)}>
          {picked.length > 0 ? `ลงบัญชี ${picked.length} รายการ` : "เลือกอย่างน้อย 1 รายการ"}
        </Button>
      )}
    >
      {p.legs.length === 0 ? <Empty>— ยังไม่ได้ตั้งขาลงบัญชี (ไปที่แท็บตั้งค่าการคำนวณ) —</Empty> : (
        <>
          {!p.locked && !p.saved && <Notice>⚠ ตัวเลขบนจอยังไม่ได้บันทึก — ลงบัญชีใช้ยอดที่บันทึกไว้ล่าสุด ปิดแผ่นนี้แล้วกดคำนวณและบันทึกก่อน</Notice>}
          <Notice tone={p.coverage.ok ? "ok" : "warn"}>
            ยอดรวมของขาที่ตั้งไว้ <b className="tnum">{fmt(p.coverage.legsTotal)}</b> · ยอดที่ควรลงทั้งหมด (รวมเงินได้ + สมทบนายจ้าง) <b className="tnum">{fmt(p.coverage.shouldBe)}</b>{coverageNote(p.coverage, fmt)}
          </Notice>
          {left.length > 1 && <p className="mb-1 text-sm text-muted">เลือกได้ว่าจะลงรายการไหนก่อน ที่เหลือลงภายหลังได้</p>}
          {p.legs.map((l) => {
            const zero = !l.posted && !left.includes(l);
            const text = (
              <span className="min-w-0 flex-1">
                <span className="block break-words text-ink">{l.name}{l.split && <span className="text-xs text-muted"> (แยกรายคน)</span>}</span>
                <span className={`block text-sm ${l.posted ? "text-ok" : "text-muted"}`}>{zero ? "ยอดเป็นศูนย์ ไม่ต้องลงบัญชี" : `${l.posted ? "ลงแล้ว" : "ลงวันที่"} ${df.date(l.date)}`}</span>
              </span>
            );
            return (
              <div key={l.code} className="flex min-h-[56px] items-center gap-3 border-t border-line-soft py-2 first:border-t-0">
                {l.posted || zero ? text : (
                  <label className="flex min-w-0 flex-1 items-center gap-3">
                    <input type="checkbox" checked={!off.includes(l.code)} onChange={() => setOff(off.includes(l.code) ? off.filter((c) => c !== l.code) : [...off, l.code])} />
                    {text}
                  </label>
                )}
                <span className="tnum shrink-0 font-semibold text-ink">{fmt(l.amount)}</span>
                {l.posted && <TextBtn tone="crit" disabled={p.pending} aria-label={`ถอน ${l.name}`} onClick={() => void p.unpost(l.code, l.name)} className="shrink-0 text-sm">ถอน</TextBtn>}
              </div>
            );
          })}
          {left.length > 0 && (
            <>
              <InfoLine label="รวมที่จะลง"><b className="tnum block text-right text-base">{fmt(legsSum(picked))}</b></InfoLine>
              <Field label="วันที่ลงบัญชี (เว้นไว้ = ใช้วันที่แนะนำของแต่ละขา)">
                <TextInput type="date" value={p.postDate} onChange={(e) => p.setPostDate(e.target.value)} />
              </Field>
            </>
          )}
        </>
      )}
    </Modal>
  );
}
