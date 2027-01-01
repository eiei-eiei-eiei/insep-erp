"use client";

/** แผ่นเลือกหลายรายการของแอปผลิตบนมือถือ (D251) — แตะเลือกในแผ่น แล้วส่งกลับทีเดียวตอนกดปุ่ม */
import { useState } from "react";
import { Button } from "@/lib/shared/page";
import { BIG } from "@/lib/shared/phoneBits";
import { Modal, SearchInput } from "@/lib/shared/ui";

export function PickMany({ title, what, options, sel, done, all, onDone, onClose }: {
  title: string;
  what: string;
  options: { value: string; label: string; sub?: string }[];
  sel: string[];
  done: (n: number) => string;
  /** มีปุ่ม "เลือกทั้งหมด" (ฟอร์มที่ปกติออกครบทุกรายการ) */
  all?: boolean;
  onDone: (s: string[]) => void;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState(sel);
  const [q, setQ] = useState("");
  const key = q.trim().toLowerCase();
  const shown = options.filter((o) => `${o.label} ${o.sub ?? ""}`.toLowerCase().includes(key));
  const full = !!all && draft.length < options.length;
  return (
    <Modal title={title} onClose={onClose} footer={
      <div className="flex w-full gap-2">
        <Button className={BIG} disabled={!full && draft.length === 0} onClick={() => setDraft(full ? options.map((o) => o.value) : [])}>{full ? "เลือกทั้งหมด" : "ล้าง"}</Button>
        <Button tone="primary" className={BIG} onClick={() => { onDone(draft); onClose(); }}>{done(draft.length)}</Button>
      </div>
    }>
      {options.length > 8 && <SearchInput value={q} onChange={setQ} placeholder={`ค้น${what}`} aria-label={`ค้น${what}`} className="mb-2" />}
      {shown.length === 0 && <p className="py-6 text-center text-sm text-muted">ไม่พบ{what}ที่ค้น</p>}
      {shown.map((o) => {
        const on = draft.includes(o.value);
        return (
          <button key={o.value} type="button" aria-pressed={on} onClick={() => setDraft(on ? draft.filter((x) => x !== o.value) : [...draft, o.value])}
            className="flex min-h-[52px] w-full items-center gap-3 border-t border-line-soft py-2 text-left first:border-t-0">
            <span className="min-w-0 flex-1"><b className="block text-ink">{o.label}</b>{o.sub && <span className="block text-sm text-muted">{o.sub}</span>}</span>
            <span aria-hidden className={`flex h-6 w-6 shrink-0 items-center justify-center rounded border text-sm ${on ? "border-brand bg-brand text-on-brand" : "border-line text-transparent"}`}>✓</span>
          </button>
        );
      })}
    </Modal>
  );
}
