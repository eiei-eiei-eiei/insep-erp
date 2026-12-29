"use client";

/**
 * ชิ้นส่วนร่วมของหน้าบาร์บนมือถือ (D248/D249): แถบชิปกรองที่ค้างใต้แถบบน · กล่องรายการ · แผ่นที่มีของแก้ค้างได้
 */
import { useCallback, useRef, useState } from "react";
import { IconSearch } from "@/lib/shared/icons";
import { Modal, SearchInput, TextBtn, useConfirm } from "@/lib/shared/ui";
import { useTopbar } from "@/lib/shared/useTopbar";

export const chipCls = (on: boolean) =>
  `shrink-0 whitespace-nowrap rounded-xl px-3 text-sm ${on ? "bg-brand text-on-brand" : "border border-line bg-card text-ink"}`;
export const BIG = "min-h-[48px] flex-1 text-base";

/**
 * แถบค้นหา + ชิปกรอง ค้างใต้แถบบน — แตะแว่นแล้วกลายเป็นช่องค้น (ค้นทั้งหมด ไม่ติดชิปที่เลือกไว้)
 * เปลี่ยนชุดแล้วเลื่อนไปต้นรายการ (`list` = กล่องรายการ) ไม่ค้างกลางชุดใหม่
 */
export function FilterStrip<T extends string>({ what, placeholder, chips, on, onPick, finding, onFinding, q, onQuery, list }: {
  /** ของที่กรอง เช่น "เมนู" */
  what: string;
  placeholder: string;
  chips: readonly { value: T; label: string; n: number }[];
  on: T;
  onPick: (v: T) => void;
  finding: boolean;
  onFinding: (on: boolean) => void;
  q: string;
  onQuery: (q: string) => void;
  list: React.RefObject<HTMLDivElement | null>;
}) {
  useTopbar();
  const strip = useRef<HTMLDivElement>(null);
  function pick(v: T) {
    onPick(v);
    const up = (list.current?.getBoundingClientRect().top ?? 0) - (strip.current?.getBoundingClientRect().bottom ?? 0);
    if (up < 0) window.scrollBy({ top: up, behavior: "instant" });
  }
  return (
    <div ref={strip} className="sticky top-(--topbar) z-30 -mx-4 mb-1 border-b border-line-soft bg-page px-4 py-2">
      {finding ? (
        <div className="flex items-center gap-1">
          <SearchInput autoFocus value={q} onChange={onQuery} placeholder={placeholder} aria-label={placeholder.replace("…", "")} className="min-w-0 flex-1" />
          <TextBtn onClick={() => { onQuery(""); onFinding(false); }} className="shrink-0 px-2 text-sm">ยกเลิก</TextBtn>
        </div>
      ) : (
        <div className="flex gap-1">
          <TextBtn tone="muted" aria-label={`ค้น${what}`} onClick={() => onFinding(true)} className="grid shrink-0 place-items-center"><IconSearch size={20} /></TextBtn>
          <div role="group" aria-label={`กรอง${what}`} className="tabbar relative flex min-w-0 flex-1 gap-1.5 overflow-x-auto overscroll-x-contain">
            {chips.map((c) => (
              <TextBtn key={c.value} tone="inherit" aria-pressed={on === c.value} onClick={() => pick(c.value)} className={chipCls(on === c.value)}>
                {c.label} <span className="tnum opacity-70">{c.n}</span>
              </TextBtn>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

/** กล่องรายการ + หัวกลุ่ม (ข้างในเป็น `ListCard flat`) */
export function Group({ label, children }: { label?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="mb-3">
      {label && <h3 className="px-1 pb-1 pt-2 text-sm font-semibold text-muted">{label}</h3>}
      <div className="rounded-xl border border-line bg-card px-3">{children}</div>
    </section>
  );
}

/** ตัวเลขย่อยเรียงกัน (ราคา/ทุน/กำไร · จำนวนครั้ง/ยอดสะสม) */
export function Stats({ items }: { items: readonly { label: string; value: React.ReactNode; tone?: "ok" | "crit"; note?: React.ReactNode }[] }) {
  return (
    // ตัวเลขเงินห้ามตัดกลาง ("4,637.0/0" บนจอ 320) — ช่องกว้างตามตัวเลข ไม่พอค่อยขึ้นแถวใหม่
    <dl className="flex flex-wrap gap-2">
      {items.map((s) => (
        <div key={s.label} className="flex-[1_1_28%] rounded-xl bg-raised px-2 py-2 text-center">
          <dt className="text-xs text-muted">{s.label}</dt>
          <dd className={`tnum mt-0.5 whitespace-nowrap text-base font-bold ${s.tone === "ok" ? "text-ok" : s.tone === "crit" ? "text-crit" : "text-ink"}`}>{s.value}</dd>
          {s.note}
        </div>
      ))}
    </dl>
  );
}

/** บรรทัด หัวข้อ–ค่า ในแผ่นดูรายละเอียด (ไม่มีค่า = ไม่ขึ้น) */
export function InfoLine({ label, children }: { label: string; children: React.ReactNode }) {
  if (!children) return null;
  return (
    <div className="flex gap-3 border-t border-line-soft py-2 text-sm">
      <span className="w-20 shrink-0 text-muted">{label}</span>
      <span className="min-w-0 flex-1 break-words text-ink">{children}</span>
    </div>
  );
}

/** แถวดูอย่างเดียวในกล่อง (ไม่มีปุ่ม) — ชื่อ · ตัวเลขชิดขวา · บรรทัดรอง */
export function Row({ title, amount, sub }: { title: React.ReactNode; amount?: React.ReactNode; sub?: React.ReactNode }) {
  return (
    <div className="border-t border-line-soft py-2.5 first:border-t-0">
      <div className="flex items-baseline gap-3">
        <span className="min-w-0 flex-1 break-words text-ink">{title}</span>
        {amount !== undefined && <span className="tnum shrink-0 font-semibold text-ink">{amount}</span>}
      </div>
      {sub && <div className="tnum mt-0.5 text-sm text-muted">{sub}</div>}
    </div>
  );
}

type Leave = (then?: () => void) => Promise<void>;
/**
 * แผ่นที่มีของแก้ค้างได้ (จัดหมวด · เรียงเมนู · โน้ตของรอบ) — ลากลง/ปุ่มย้อนกลับ/✕ ตอนยังไม่บันทึก ต้องถามก่อนทิ้ง
 * ข้างในบอกสถานะผ่าน `onDirty(ชื่อช่อง, ค้างไหม)`
 */
export function EditSheet({ title, busy, onClose, footer, children }: {
  title: React.ReactNode;
  busy?: boolean;
  onClose: () => void;
  /** `leave(ทำต่อ)` = ปิดแผ่นแล้วไปงานอื่น (มีของแก้ค้าง = ถามก่อน) */
  footer?: (leave: Leave) => React.ReactNode;
  children: (onDirty: (key: string, dirty: boolean) => void, leave: Leave) => React.ReactNode;
}) {
  const { ask, confirmNode } = useConfirm();
  const [held, setHeld] = useState<ReadonlySet<string>>(new Set());
  const onDirty = useCallback((key: string, dirty: boolean) => setHeld((h) => {
    if (h.has(key) === dirty) return h;
    const n = new Set(h);
    if (dirty) n.add(key); else n.delete(key);
    return n;
  }), []);
  async function leave(then?: () => void) {
    if (held.size > 0 && !(await ask({ title: "ยังไม่ได้บันทึก", detail: "ปิดตอนนี้แล้วสิ่งที่แก้ไว้จะหาย", confirmText: "ทิ้งที่แก้ไว้", cancelText: "กลับไปบันทึก", danger: true }))) return;
    onClose();
    then?.();
  }
  return (
    <Modal title={title} busy={busy} onClose={() => void leave()} footer={footer?.(leave)}>
      {children(onDirty, leave)}
      {confirmNode}
    </Modal>
  );
}
