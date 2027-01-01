"use client";

/**
 * จดค่าหมักบนมือถือ (D251) — ทีละ batch: Brix · pH · °C ช่องใหญ่ · บันทึกแล้วไป batch ถัดไปเอง · ข้ามได้
 * · ข้าม/สลับไปมา ค่าที่พิมพ์ค้างของแต่ละ batch ยังอยู่ · ปิดทั้งที่มีค่าค้าง = ถามก่อน (EditSheet)
 * · ค่ากระโดดจากครั้งก่อน = เตือน ไม่กันบันทึก · บันทึกผ่าน `onSave` ของแท็บ (ตัวเดียวกับจอคอม)
 */
import { useEffect, useRef, useState } from "react";
import type { BatchCard } from "../data";
import { READING_LABEL, READING_UNIT, lastValue, readingWarn, type ReadingKey } from "@/lib/production/readingDue";
import { useDateFmt } from "@/lib/shared/dateFormatContext";
import { Button } from "@/lib/shared/page";
import { BIG, EditSheet } from "@/lib/shared/phoneBits";
import { BigNum } from "./ProdBits";
import { Field, TextInput, todayISO } from "./ui";
import type { ReadingDraft } from "./useMonitor";

const KEYS: readonly ReadingKey[] = ["brix", "ph", "temp"];
const blank = (): ReadingDraft => ({ date: todayISO(), time: "", ph: "", brix: "", temp: "", note: "" });
/** มีอะไรให้บันทึก/มีอะไรจะหาย — วันที่กับเวลาอย่างเดียวไม่นับ */
const typed = (d?: ReadingDraft) => !!d && (KEYS.some((k) => d[k] !== "") || d.note.trim() !== "");

export type MeasureTarget = Pick<BatchCard, "batch" | "productName" | "reads">;

export function MeasureSheet({ queue, busy: saving, onSave, onClose }: {
  /** batch ที่จะจด ตามลำดับ — คงที่ตั้งแต่เปิดแผ่น (บันทึกแล้วรายการบนจอหดได้ แต่คิวไม่เลื่อน) */
  queue: readonly MeasureTarget[];
  busy: boolean;
  onSave: (batch: string, productName: string, draft: ReadingDraft, onOk: () => void) => void;
  onClose: () => void;
}) {
  const df = useDateFmt();
  const [list] = useState(queue);
  const [i, setI] = useState(0);
  const [saved, setSaved] = useState<ReadonlySet<string>>(new Set());
  const [sending, setSending] = useState("");
  const [drafts, setDrafts] = useState<Record<string, ReadingDraft>>({});
  const body = useRef<HTMLDivElement>(null);
  const b = list[i];
  const d = drafts[b.batch] ?? blank();
  // 🪤 บันทึกเสร็จและไป batch ถัดไปแล้ว `saving` ยังค้างอีกครู่ (จอหลักโหลดใหม่) — ต้องไม่ล็อก batch ที่กำลังพิมพ์
  const busy = saving && sending === b.batch;
  const many = list.length > 1;
  // batch ที่กำลังส่งอยู่ไม่รับตัวเลขเพิ่ม (บันทึกเสร็จแล้วแผ่นเลื่อนไป = เลขหายเงียบ ๆ) · ไม่ปิดช่อง คีย์บอร์ดจะได้ไม่หุบ
  const set = (k: keyof ReadingDraft, v: string) => { if (!busy) setDrafts((x) => ({ ...x, [b.batch]: { ...(x[b.batch] ?? blank()), [k]: v } })); };
  const last = b.reads.at(-1);

  /** batch ถัดไปที่ยังไม่บันทึก · หมดแล้วแต่ยังมีค่าค้างของตัวที่ข้ามไป = กลับไปตัวนั้น (ห้ามทิ้งเงียบ ๆ) */
  function nextOf(done: ReadonlySet<string>): number {
    const on = list.findIndex((x, n) => n > i && !done.has(x.batch));
    return on >= 0 ? on : list.findIndex((x, n) => n !== i && !done.has(x.batch) && typed(drafts[x.batch]));
  }
  const nx = nextOf(saved);
  function save(keepTyping: boolean) {
    if (busy || !typed(d)) return;
    setSending(b.batch);
    onSave(b.batch, b.productName, d, () => {
      const done = new Set(saved).add(b.batch);
      setSaved(done);
      const to = nextOf(done);
      if (to < 0) return onClose();
      setI(to);
      if (keepTyping) setTimeout(() => body.current?.querySelector<HTMLInputElement>("input[name=brix]")?.focus(), 0);
    });
  }
  /** ปุ่ม "ถัดไป" ของคีย์บอร์ด: Brix → pH → °C → บันทึก */
  const onKey = (k: ReadingKey) => (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
    e.preventDefault();
    const to = KEYS[KEYS.indexOf(k) + 1];
    if (to) body.current?.querySelector<HTMLInputElement>(`input[name=${to}]`)?.focus();
    else save(true);
  };

  return (
    <EditSheet
      title={many ? `จดค่าหมัก — ${i + 1} จาก ${list.length}` : "จดค่าหมัก"}
      busy={busy} onClose={onClose}
      footer={(leave) => (
        <div className="flex w-full gap-2">
          <Button disabled={busy} className={BIG} onClick={() => (nx >= 0 ? setI(nx) : void leave())}>{nx >= 0 ? "ข้าม batch นี้" : saved.size > 0 ? "จบแค่นี้" : "ยกเลิก"}</Button>
          <Button tone="primary" disabled={busy || !typed(d)} className={BIG} onClick={() => save(false)}>{busy ? "กำลังบันทึก…" : nx >= 0 ? "บันทึก · ถัดไป" : "บันทึก"}</Button>
        </div>
      )}
    >
      {(onDirty) => (
        <div ref={body} data-enter="own">
          <Held dirty={list.some((x) => !saved.has(x.batch) && typed(drafts[x.batch]))} onDirty={onDirty} />
          {many && (
            <div className="mb-3 flex gap-1" aria-hidden="true">
              {list.map((x, n) => <span key={x.batch} className={`h-1.5 flex-1 rounded-full ${saved.has(x.batch) ? "bg-ok" : n === i ? "bg-brand" : "bg-raised"}`} />)}
            </div>
          )}
          <div className="mb-2">
            <div className="text-xl font-bold text-ink">Batch {b.batch}</div>
            <div className="text-sm text-muted">{b.productName}{last ? ` · จดล่าสุด ${df.date(last.date)}${last.time ? ` ${last.time}` : ""}` : " · ยังไม่เคยจดค่า"}</div>
          </div>
          {KEYS.map((k) => {
            const prev = lastValue(b.reads, k);
            return (
              <BigNum key={k} name={k} label={READING_LABEL[k]} unit={READING_UNIT[k]} value={d[k]} onChange={(v) => set(k, v)}
                note={prev == null ? "ยังไม่มีค่าก่อนหน้า" : `ครั้งก่อน ${prev}`} warn={readingWarn(k, d[k], prev)}
                enterKeyHint={k === "temp" ? "done" : "next"} onKeyDown={onKey(k)} />
            );
          })}
          <div className="mt-2 grid grid-cols-2 gap-3">
            <Field label="วันที่"><TextInput type="date" value={d.date} onChange={(e) => set("date", e.target.value)} /></Field>
            <Field label="เวลา"><TextInput type="time" value={d.time} onChange={(e) => set("time", e.target.value)} /></Field>
          </div>
          <div className="mt-3"><Field label="หมายเหตุ"><TextInput value={d.note} onChange={(e) => set("note", e.target.value)} /></Field></div>
          {!typed(d) && <p className="mt-3 text-sm text-muted">ใส่อย่างน้อยหนึ่งค่าหรือหมายเหตุ ถึงจะบันทึกได้</p>}
        </div>
      )}
    </EditSheet>
  );
}

function Held({ dirty, onDirty }: { dirty: boolean; onDirty: (key: string, dirty: boolean) => void }) {
  useEffect(() => onDirty("reading", dirty), [dirty, onDirty]);
  return null;
}
