"use client";

/**
 * นับสต็อกเต็มจอบนมือถือ (D248): ทีละตัว ↔ เป็นลิสต์ → ตรวจ → บันทึก
 *
 * · ตรงกับระบบ = แตะครั้งเดียว · ไม่ตรง = พิมพ์ที่แป้น หรือลากระดับในรูปขวด
 * · ข้าม = ไม่มีในสมุด ⇒ ระบบใช้ยอดเดิม ไม่กลายเป็นศูนย์
 * · ทุกครั้งที่กด บันทึกลงเครื่องทันที — ปิดกลางคัน/โทรเข้า ไม่หาย
 * · ปัดซ้าย/ขวา = ตัวถัดไป/ก่อนหน้า (มีปุ่มด้วย)
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { BarItem } from "@/lib/bar/types";
import {
  bigText, blankForm, bottleSize, diffText, dragLevel, entryDiff, entryOf, nextAfter, nextOpen, pressForm, qtyText,
  reviewCount, sameEntry, type CountForm, type CountResultRow,
} from "@/lib/bar/countDraft";
import { unitLabel } from "@/lib/bar/stockBatch";
import { NO_PLACE } from "@/lib/bar/places";
import { numText } from "@/lib/bar/units";
import { FullPage } from "@/lib/shared/modal";
import { SwipePages } from "@/lib/shared/swipePages";
import { SegmentedToggle, TextBtn } from "@/lib/shared/ui";
import { IconCheck, IconChevronLeft, IconClose } from "@/lib/shared/icons";
import { Button, SkeletonText } from "@/lib/shared/page";
import { showToast } from "@/lib/shared/toast";
import { Bottle, Keypad } from "./CountParts";
import type { Count } from "./useCount";

export type CountSet = {
  title: string;
  ids: string[];
  /** เหตุผลที่ระบบเลือกตัวนี้ (ชุด "ควรนับคืนนี้") */
  why?: ReadonlyMap<string, string>;
  start: "count" | "review";
};
type Stage = "one" | "list" | "review";
type Draft = { id: string; form: CountForm };

export function CountSheet({ c, set, onClose }: { c: Count; set: CountSet; onClose: () => void }) {
  const { byId, book, done } = c;
  const ids = useMemo(() => set.ids.filter((id) => byId.has(id)), [set.ids, byId]);
  const [stage, setStage] = useState<Stage>(set.start === "review" ? "review" : "one");
  // เปิดชุดที่ทำค้างไว้ = เริ่มที่ตัวแรกที่ยังไม่ได้นับ
  const [at, setAt] = useState(() => ids[Math.max(0, nextOpen(ids, done, -1))] ?? "");
  const [draft, setDraft] = useState<Draft | null>(null);
  const i = Math.max(0, ids.indexOf(at));
  const id = ids[i];

  const counted = ids.filter((x) => done.has(x)).length;
  const mine = ids.filter((x) => book[x]).length;
  const close = useCallback(() => {
    const n = Object.keys(c.book).length;
    if (n > 0) showToast({ ok: true, tag: "bar-count", text: `พักไว้ — นับแล้ว ${n} ตัว ยังไม่บันทึก` });
    onClose();
  }, [c.book, onClose]);

  const formOf = (x: string, item: BarItem): CountForm => (draft?.id === x ? draft.form : book[x]?.form ?? blankForm(item));
  const go = (n: number) => { setDraft(null); if (n < 0 || n >= ids.length) setStage("review"); else setAt(ids[n]); };
  const type = (item: BarItem, form: CountForm) => {
    setDraft({ id: item.itemId, form });
    c.setEntry(item.itemId, entryOf(item, form, Date.now()));
  };
  const markSame = (item: BarItem) => { navigator.vibrate?.(8); setDraft(null); c.setEntry(item.itemId, sameEntry(item, c.boot.readAt, Date.now())); };
  /** ตัวถัดไปที่ยังไม่ได้นับ · หมดแล้ว = หน้าตรวจ */
  const next = (extra?: string) => go(nextAfter(ids, extra ? new Set(done).add(extra) : done, i));

  const item = id ? byId.get(id) : undefined;
  const entry = id ? book[id] : undefined;
  if (ids.length === 0) return null;

  return (
    <FullPage
      label={`นับสต็อก — ${set.title}`}
      onClose={close}
      busy={c.busy}
      onKeyDown={(e) => {
        if (stage !== "one" || !item || e.ctrlKey || e.metaKey || e.altKey) return;
        const k = e.key === "Backspace" ? "⌫" : e.key;
        if (/^[\d.⌫]$/.test(k)) { e.preventDefault(); type(item, pressForm(formOf(item.itemId, item), k)); }
      }}
    >
      <div className="flex items-center gap-1 pl-4 pr-1">
        <h2 className="min-w-0 flex-1 truncate font-semibold">
          {stage === "review" ? "ตรวจก่อนบันทึก" : <>{set.title} <span className="tnum font-normal text-muted">{stage === "one" ? `${i + 1}/${ids.length}` : `${counted}/${ids.length}`}</span></>}
        </h2>
        {stage !== "review" && (
          <TextBtn tone="brand" onClick={() => { setDraft(null); setStage(stage === "one" ? "list" : "one"); }} className="px-2 text-sm font-semibold">
            {stage === "one" ? "ดูเป็นลิสต์" : "ทีละตัว"}
          </TextBtn>
        )}
        <TextBtn tone="muted" aria-label="ปิด (ที่นับไว้ไม่หาย)" disabled={c.busy} onClick={close} className="grid place-items-center"><IconClose size={20} /></TextBtn>
      </div>
      <div aria-hidden className="h-1 bg-line-soft"><div className="h-full bg-brand transition-[width]" style={{ width: `${(counted / ids.length) * 100}%` }} /></div>

      {stage === "one" && item && (
        <>
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4">
            <SwipePages
              keys={ids}
              active={id}
              onPick={(k) => { setDraft(null); setAt(k); }}
              edge={() => 0}
              className="h-full"
              page={(k) => {
                const it = byId.get(k)!;
                return <ItemFace item={it} entry={book[k] ?? null} form={formOf(k, it)} why={set.why?.get(k)} savedTonight={!book[k] && done.has(k)} onForm={(f) => type(it, f)} />;
              }}
            />
          </div>
          <Keypad onKey={(k) => type(item, pressForm(formOf(id, item), k))} />
          <div className="flex gap-2 border-t border-line bg-card p-2">
            <Button aria-label="ตัวก่อนหน้า" disabled={i === 0} onClick={() => go(i - 1)} className="min-h-[48px] w-12 shrink-0 px-0!"><IconChevronLeft size={22} /></Button>
            {entry ? (
              <Button onClick={() => { setDraft(null); c.setEntry(id, null); }} className="min-h-[48px] flex-1">ล้าง</Button>
            ) : (
              <Button onClick={() => next(id)} className="min-h-[48px] flex-1">ข้าม</Button>
            )}
            {entry ? (
              <Button tone="primary" onClick={() => next()} className="min-h-[48px] flex-[2] text-base">ถัดไป</Button>
            ) : item.qty < 0 ? (
              <p className="flex flex-[2] items-center justify-center text-center text-xs text-warn">ยอดในระบบติดลบ — กรอกจำนวนที่นับได้</p>
            ) : (
              <Button tone="primary" onClick={() => { markSame(item); next(id); }} className="min-h-[48px] flex-[2] text-base"><IconCheck size={18} /> ตรงกับระบบ</Button>
            )}
          </div>
        </>
      )}

      {stage === "list" && (
        <>
          <ul className="min-h-0 flex-1 overflow-y-auto overscroll-contain bg-card">
            {ids.map((x) => {
              const it = byId.get(x)!;
              const e = book[x];
              const ok = e && entryDiff(e) === 0;
              return (
                <li key={x} className="flex items-center gap-1 border-b border-line-soft py-1 pl-4 pr-2">
                  <div className="min-w-0 flex-1">
                    <div className="break-words text-[15px]">{it.name}</div>
                    <div className="text-xs text-muted">
                      ระบบ {qtyText(it, it.qty)}
                      {e && !ok && <b className={entryDiff(e) < 0 ? "text-crit" : "text-ok"}> · {diffText(it, e)}</b>}
                      {!e && done.has(x) && " · นับแล้วคืนนี้"}
                    </div>
                  </div>
                  <TextBtn tone="brand" aria-label={`กรอกยอด ${it.name}`} onClick={() => { setAt(x); setDraft(null); setStage("one"); }} className="tnum shrink-0 rounded-lg px-2 text-right text-sm">
                    {e ? qtyText(it, e.v) : "กรอก"}
                  </TextBtn>
                  <TextBtn
                    tone="inherit"
                    aria-label={`${it.name} ตรงกับระบบ`}
                    aria-pressed={Boolean(ok)}
                    disabled={it.qty < 0}
                    onClick={() => (ok ? c.setEntry(x, null) : markSame(it))}
                    className={`grid h-11 w-11 shrink-0 place-items-center rounded-full border disabled:opacity-30 ${ok ? "border-ok bg-ok-bg text-ok" : "border-line text-faint"}`}
                  >
                    <IconCheck size={20} />
                  </TextBtn>
                </li>
              );
            })}
          </ul>
          <div className="border-t border-line bg-card p-2">
            <Button tone="primary" disabled={mine === 0} onClick={() => { setDraft(null); setStage("review"); }} className="min-h-[48px] w-full text-base">
              ตรวจก่อนบันทึก {mine > 0 && `(${mine} ตัว)`}
            </Button>
            {mine === 0 && <p className="mt-1 text-center text-xs text-faint">ยังไม่ได้นับตัวไหนในชุดนี้</p>}
          </div>
        </>
      )}

      {stage === "review" && (
        <Review
          c={c}
          ids={ids}
          onBack={() => { const n = nextOpen(ids, done, -1); setAt(ids[Math.max(0, n)]); setDraft(null); setStage("one"); }}
          onEdit={(x) => { setAt(x); setDraft(null); setStage("one"); }}
          onPause={close}
          onSaved={onClose}
        />
      )}
    </FullPage>
  );
}

function ItemFace({ item, entry, form, why, savedTonight, onForm }: {
  item: BarItem;
  entry: Count["book"][string] | null;
  form: CountForm;
  why?: string;
  savedTonight: boolean;
  onForm: (f: CountForm) => void;
}) {
  const size = bottleSize(item);
  const pack = (item.packSize ?? 0) > 0;
  // แตะ "ตรงกับระบบ" ไว้ = โชว์ยอดที่ยืนยัน ไม่ใช่ยอดล่าสุดที่อาจขยับไปแล้ว
  const shown = entry?.same ? { ...item, qty: entry.v } : item;
  const typing = form.text !== "" || (form.mode === "bottle" && form.level > 0);
  const d = entry ? entryDiff(entry) : null;
  const units = size !== null && size !== 1
    ? [{ value: "a", label: unitLabel(item, "pack") }, { value: "b", label: item.unit }]
    : pack && size === null ? [{ value: "a", label: unitLabel(item, "pack") }, { value: "b", label: item.unit }] : null;
  const inBase = form.mode === "num" && form.unit === "base";
  const frac = size === null ? 0 : Math.round((((Math.max(0, shown.qty) / size) % 1) + 1e-9) * 10);
  return (
    <div className="flex min-h-full flex-col items-center justify-center py-2 text-center">
      <h3 className="line-clamp-2 break-words text-xl font-semibold leading-tight">{item.name}</h3>
      <p className="mt-1 text-sm text-muted">{item.place ?? NO_PLACE} · ระบบเก็บอยู่ {qtyText(item, item.qty)}</p>
      {(savedTonight || why) && <p className="text-xs text-faint">{savedTonight ? "นับและบันทึกแล้วคืนนี้ — นับซ้ำได้" : why}</p>}
      <div className="mt-2 flex items-center justify-center gap-2">
        <div className="min-w-[8rem]">
          <div aria-live="polite" className={`tnum text-5xl font-bold leading-tight ${entry || typing ? "text-ink" : "text-faint opacity-50"}`}>{bigText(form, shown)}</div>
          {units ? (
            <SegmentedToggle
              label="หน่วยที่กรอก"
              options={units}
              value={inBase ? "b" : "a"}
              onChange={(v) => onForm(v === "b" ? { mode: "num", unit: "base", text: "" } : blankForm(item))}
              className="mt-1"
            />
          ) : <div className="text-sm text-muted">{item.unit}</div>}
        </div>
        {form.mode === "bottle" && (
          <div className="h-[clamp(96px,24dvh,160px)]">
            <Bottle level={typing ? form.level : frac} ghost={!typing} onLevel={(lv) => onForm(dragLevel(form, item, lv))} />
          </div>
        )}
      </div>
      <p className={`mt-1 min-h-6 font-medium ${d === null ? "text-muted" : d < 0 ? "text-crit" : "text-ok"}`}>
        {diffText(item, entry)}
        {entry && !entry.same && !inBase && pack && size !== 1 && <span className="font-normal text-faint"> · = {numText(entry.v)} {item.unit}</span>}
      </p>
      {form.mode === "bottle" && <p className="text-xs text-faint">พิมพ์ขวดเต็ม แล้วลากระดับขวดที่เปิดอยู่</p>}
    </div>
  );
}

function Review({ c, ids, onBack, onEdit, onPause, onSaved }: {
  c: Count;
  ids: string[];
  onBack: () => void;
  onEdit: (id: string) => void;
  onPause: () => void;
  onSaved: () => void;
}) {
  const [checked, setChecked] = useState<CountResultRow[] | null>(null);
  const [state, setState] = useState<"loading" | "ok" | "failed">("loading");
  const check = useRef(c.check);
  check.current = c.check;
  const key = ids.join("|");
  const load = useCallback(() => {
    let alive = true;
    setState("loading");
    check.current(key.split("|")).then(
      (r) => { if (alive) { setChecked(r); setState("ok"); } },
      () => { if (alive) { setChecked(null); setState("failed"); } },
    );
    return () => { alive = false; };
  }, [key]);
  useEffect(() => load(), [load]);

  const book = Object.fromEntries(ids.flatMap((x) => (c.book[x] ? [[x, c.book[x]]] : [])));
  const mine = Object.keys(book).length;
  const r = reviewCount(book, c.boot.items, checked);
  const skipped = ids.filter((x) => !c.done.has(x)).length;
  return (
    <>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-4">
        <div className="my-3 grid grid-cols-[repeat(3,minmax(0,1fr))] gap-2 text-center">
          {([["ต่างจากระบบ", r.diffs.length], ["ตรง", r.same], ["ข้าม", skipped]] as const).map(([label, n]) => (
            <div key={label} className="rounded-xl border border-line bg-card py-3">
              <div className="tnum text-2xl font-bold">{state === "loading" && label !== "ข้าม" ? "…" : n}</div>
              <div className="text-xs text-muted">{label}</div>
            </div>
          ))}
        </div>
        {state === "loading" ? <SkeletonText lines={4} what="ยอดล่าสุดจากระบบ" /> : (
          <>
            {state === "failed" && (
              <div className="mb-3 rounded-lg bg-warn-bg px-3 py-2 text-sm text-warn">
                ถามยอดล่าสุดจากระบบไม่ได้ — ตัวเลขข้างล่างเทียบกับยอดตอนที่นับ (ตอนบันทึกระบบหักของที่ขายไปให้เอง)
                <TextBtn tone="inherit" onClick={load} className="block font-semibold underline">ลองใหม่</TextBtn>
              </div>
            )}
            {r.diffs.length > 0 && (
              <ul className="rounded-xl border border-line bg-card px-3">
                {r.diffs.map((x) => {
                  const by = x.after - x.before;
                  return (
                    <li key={x.item.itemId} className="border-b border-line-soft last:border-b-0">
                      <TextBtn tone="inherit" onClick={() => onEdit(x.item.itemId)} aria-label={`แก้ ${x.item.name}`} className="flex w-full items-center gap-3 py-2 text-left">
                        <span className="min-w-0 flex-1">
                          <span className="block break-words text-[15px]">{x.item.name}</span>
                          <span className="tnum block text-xs text-muted">{qtyText(x.item, x.before)} → {qtyText(x.item, x.after)}</span>
                          {x.moved !== 0 && <span className="block text-xs text-faint">รวมของที่{x.moved < 0 ? "ออก" : "เข้า"}หลังนับ {qtyText(x.item, Math.abs(x.moved))}</span>}
                        </span>
                        <b className={`tnum shrink-0 ${by < 0 ? "text-crit" : "text-ok"}`}>{by < 0 ? "−" : "+"}{qtyText(x.item, Math.abs(by))}</b>
                      </TextBtn>
                    </li>
                  );
                })}
              </ul>
            )}
            {mine === 0 ? <p className="py-6 text-center text-sm text-muted">ยังไม่ได้นับตัวไหนในชุดนี้</p>
              : r.diffs.length === 0 && <p className="py-6 text-center text-sm text-muted">ทุกตัวที่นับตรงกับระบบ</p>}
            {r.newer.length > 0 && (
              <p className="mt-3 text-sm text-warn">มีคนนับทีหลังจากคุณแล้ว: {r.newer.map((x) => x.name).join(" · ")} — ระบบใช้ยอดของคนที่นับทีหลัง</p>
            )}
            {r.gone > 0 && <p className="mt-3 text-sm text-warn">ไม่พบวัตถุดิบ {r.gone} ตัว (ถูกลบไปแล้ว) — ข้ามให้</p>}
            {skipped > 0 && <p className="mt-3 text-sm text-muted">ตัวที่ข้าม ระบบใช้ยอดเดิม ไม่ถูกแก้</p>}
          </>
        )}
      </div>
      <div className="flex gap-2 border-t border-line bg-card p-2">
        <Button disabled={c.busy} onClick={skipped > 0 ? onBack : onPause} className="min-h-[48px] flex-1">{skipped > 0 ? "กลับไปตัวที่ข้าม" : "พักไว้ก่อน"}</Button>
        {mine > 0 && (
          <Button tone="primary" pending={c.busy} pendingText="กำลังบันทึก…" disabled={state === "loading"} onClick={async () => { if (await c.save(ids)) onSaved(); }} className="min-h-[48px] flex-[1.4] text-base">
            บันทึก {mine} ตัว
          </Button>
        )}
      </div>
    </>
  );
}
