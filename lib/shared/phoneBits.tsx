"use client";

/**
 * ชิ้นส่วนร่วมของหน้าจอมือถือทุกแอป (D248/D249 · ย้ายมาจากบาร์ตอน D251)
 *   ดูของ:   `FilterStrip` แถบชิปกรองที่ค้างใต้แถบบน · `Group` กล่องรายการ · `Stats` · `InfoLine` · `Row`
 *   กรอกของ: `PickRow` แถว "หัวข้อ → ค่า" ที่แตะแล้วเปิดแผ่น · `PickSheet` แผ่นเลือก 1 อย่าง (ค้นได้) · `Stepper` − จำนวน +
 *            `EditSheet` แผ่นที่มีของแก้ค้างได้ (ปิดแล้วถามก่อนทิ้ง)
 *            `Chips` เลือก 1 อย่างแบบชิป · `Lab` หัวข้อเหนือช่อง · `DateChips` วันนี้/เมื่อวาน/วันอื่น
 *   สรุป:    `Dock` แถบยอด + ปุ่มหลัก ลอยเหนือแถบล่าง
 *
 * ★ ใช้เฉพาะจอมือถือ (`usePhone()`) · ไม่มีการอ่าน/เขียนข้อมูลในไฟล์นี้ — รับค่าเข้ามาแล้ววางอย่างเดียว
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { IconChevronRight, IconSearch } from "@/lib/shared/icons";
import { Button } from "@/lib/shared/page";
import { Modal, NumBox, SearchInput, TextBtn, TextInput, useConfirm } from "@/lib/shared/ui";
import { shiftDay } from "@/lib/shared/periodRange";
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

// ── กรอกของ (D251) ──────────────────────────────────────────────────

/**
 * แถว "หัวข้อ → ค่า" ในกล่อง `Group` — แตะแล้วเปิดแผ่นเลือก/แผ่นกรอก
 * · `miss` = ช่องบังคับที่ยังไม่ได้กรอก (ตัวหนังสือสีเตือน) · `reason` = แตะไม่ได้ + เหตุผลบนจอ (D83)
 */
export function PickRow({ label, value, empty = "เลือก", note, miss, reason, onClick }: {
  label: string;
  /** ว่าง = ขึ้น `empty` */
  value?: React.ReactNode;
  empty?: string;
  note?: React.ReactNode;
  miss?: boolean;
  reason?: string | null;
  onClick: () => void;
}) {
  const has = value !== undefined && value !== null && value !== "" && value !== false;
  return (
    <div className="border-t border-line-soft first:border-t-0">
      <button type="button" disabled={Boolean(reason)} onClick={onClick} className="flex min-h-[52px] w-full items-center gap-3 py-2 text-left disabled:opacity-60">
        <span className="shrink-0 text-sm text-muted">{label}</span>
        <span className={`min-w-0 flex-1 break-words text-right ${has ? "text-ink" : miss ? "text-warn" : "text-faint"}`}>{has ? value : empty}</span>
        <IconChevronRight size={18} className="shrink-0 text-faint" />
      </button>
      {(reason || note) && <p className={`pb-2 text-sm ${reason ? "text-faint" : "text-muted"}`}>{reason || note}</p>}
    </div>
  );
}

export type PickOption = { value: string; label: string; sub?: React.ReactNode; /** คำค้นเพิ่ม (ไม่แสดง) เช่นเลขผู้เสียภาษี */ find?: string; reason?: string | null };

/** ผลค้นในแผ่นเลือก — ทุกคำที่พิมพ์ต้องเจอ (ในชื่อหรือคำค้นเพิ่ม) */
export function findOptions<T extends PickOption>(options: readonly T[], q: string): T[] {
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [...options];
  return options.filter((o) => {
    const hay = `${o.label} ${o.find ?? ""}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}
/** วาดทีละเท่านี้ — รายชื่อเป็นพันวาดหมดแล้วเครื่องอืด · ที่เหลือบอกจำนวนและให้พิมพ์ค้น (ห้ามตัดเงียบ ๆ) */
const PICK_MAX = 60;

/**
 * แผ่นเลือก 1 อย่างจากรายการ — แตะ = เลือกแล้วปิดเลย
 * · รายการเกิน 8 หรือ `onNew` = มีช่องค้น · `onNew(คำที่พิมพ์)` = พิมพ์ชื่อใหม่ได้ (ช่องที่เดิมเป็น SuggestInput)
 * · `onClear` = มีปุ่ม "ไม่ระบุ" (ช่องที่ว่างได้)
 */
export function PickSheet({ title, options, value, onPick, onClose, placeholder = "พิมพ์ค้น…", onNew, newLabel = "ใช้ชื่อ", onClear, clearLabel = "ไม่ระบุ", footer, empty = "ไม่มีรายการ" }: {
  title: React.ReactNode;
  options: readonly PickOption[];
  value?: string;
  onPick: (value: string) => void;
  onClose: () => void;
  placeholder?: string;
  onNew?: (text: string) => void;
  newLabel?: string;
  onClear?: () => void;
  clearLabel?: string;
  footer?: React.ReactNode;
  empty?: string;
}) {
  const [q, setQ] = useState("");
  const typed = q.trim();
  const hits = findOptions(options, q);
  const isNew = Boolean(onNew) && typed !== "" && !options.some((o) => o.label.trim() === typed);
  const li = "flex min-h-[52px] w-full items-center gap-3 border-t border-line-soft py-2 text-left first:border-t-0 active:bg-raised disabled:opacity-60";
  return (
    <Modal title={title} onClose={onClose} footer={footer}>
      {(options.length > 8 || onNew) && (
        <div className="sticky top-0 z-10 -mt-1 bg-card pb-2 pt-1">
          <SearchInput value={q} onChange={setQ} placeholder={placeholder} aria-label={placeholder.replace("…", "")} />
        </div>
      )}
      <div>
        {isNew && (
          <button type="button" className={li} onClick={() => { onNew!(typed); onClose(); }}>
            <span className="min-w-0 flex-1 break-words font-semibold text-brand">＋ {newLabel} “{typed}”</span>
          </button>
        )}
        {onClear && !typed && (
          <button type="button" className={li} onClick={() => { onClear(); onClose(); }}>
            <span className="min-w-0 flex-1 text-muted">{clearLabel}</span>
          </button>
        )}
        {hits.slice(0, PICK_MAX).map((o) => (
          <button key={o.value} type="button" disabled={Boolean(o.reason)} aria-pressed={o.value === value} className={li} onClick={() => { onPick(o.value); onClose(); }}>
            <span className="min-w-0 flex-1">
              <span className={`block break-words ${o.value === value ? "font-semibold text-brand" : "text-ink"}`}>{o.label}</span>
              {(o.reason || o.sub) && <span className="mt-0.5 block text-sm text-muted">{o.reason || o.sub}</span>}
            </span>
            {o.value === value && <span aria-hidden="true" className="shrink-0 text-brand">✓</span>}
          </button>
        ))}
        {hits.length > PICK_MAX && <p className="py-3 text-center text-sm text-muted">ยังมีอีก {hits.length - PICK_MAX} รายการ — พิมพ์ค้นเพื่อหา</p>}
        {hits.length === 0 && !isNew && <p className="py-6 text-center text-sm text-muted">{typed ? `ไม่พบ “${typed}”` : empty}</p>}
      </div>
    </Modal>
  );
}

/** จำนวน + ปุ่ม − / + ขนาดนิ้ว (พิมพ์เองได้) · `min` = ค่าต่ำสุดที่ปุ่ม − ลงได้ */
export function Stepper({ label, value, onChange, step = 1, min = 0, unit }: {
  label: string;
  value: number | "";
  onChange: (v: number | "") => void;
  step?: number;
  min?: number;
  unit?: React.ReactNode;
}) {
  const by = (d: number) => onChange(Math.max(min, Math.round(((value === "" ? 0 : value) + d) * 1e6) / 1e6));
  return (
    <div role="group" aria-label={label}>
      <div className="mb-1 text-xs font-medium text-muted">{label}{unit && <> ({unit})</>}</div>
      <div className="flex items-center gap-2">
        <Button aria-label={`ลด${label}`} disabled={value === "" || value <= min} onClick={() => by(-step)} className="h-12 w-12 shrink-0 text-xl">−</Button>
        <NumBox value={value} onChange={onChange} className="min-h-[48px] min-w-0 flex-1 text-center text-xl font-semibold" />
        <Button aria-label={`เพิ่ม${label}`} onClick={() => by(step)} className="h-12 w-12 shrink-0 text-xl">+</Button>
      </div>
    </div>
  );
}

/**
 * แถบสรุป + ปุ่มหลัก ลอยเหนือแถบล่าง — เผื่อที่ท้ายหน้าให้เอง (เนื้อหาบรรทัดสุดท้ายไม่จมใต้แถบ)
 * 🚨 แท็บที่ซ่อนอยู่ (mount ค้าง) ต้องไม่ส่ง `show` — ไม่งั้นแถบของแท็บก่อนลอยค้างบนแท็บใหม่
 * ★ portal ไป body: แถบต้องไม่ติด transform/overflow ของกล่องที่ครอบ
 */
export function Dock({ show, children }: { show: boolean; children: React.ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [h, setH] = useState(0);
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);
  useEffect(() => {
    const el = box.current;
    if (!show || !el) return;
    const ro = new ResizeObserver(() => setH(el.offsetHeight));
    ro.observe(el);
    return () => ro.disconnect();
  }, [show, ready]);
  if (!show || !ready) return null;
  return (
    <>
      <div aria-hidden="true" style={{ height: h }} />
      {createPortal(
        <div ref={box} data-dock className="fixed inset-x-0 bottom-(--tabbar) z-30 border-t border-line bg-card px-3 py-2 shadow-lg md:hidden">{children}</div>,
        document.body,
      )}
    </>
  );
}

/** เลือก 1 อย่างแบบชิป ขึ้นบรรทัดใหม่เองเมื่อไม่พอจอ */
export function Chips<T extends string | number>({ label, options, value, onChange }: {
  label: string;
  options: readonly { value: T; label: React.ReactNode; disabled?: boolean }[];
  value: T | null;
  onChange: (v: T) => void;
}) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-2">
      {options.map((o) => (
        <TextBtn key={o.value} tone="inherit" aria-pressed={o.value === value} disabled={o.disabled} onClick={() => onChange(o.value)} className={`${chipCls(o.value === value)} disabled:opacity-50`}>{o.label}</TextBtn>
      ))}
    </div>
  );
}

/** หัวข้อเหนือช่อง/ชิปในแผ่น */
export const Lab = ({ children }: { children: React.ReactNode }) => <div className="mb-1.5 text-sm font-medium text-muted">{children}</div>;

/** วันที่: วันนี้ · เมื่อวาน กดครั้งเดียว · วันอื่นใช้ช่องวันที่ (ช่องเดียวกับจอคอม) */
export function DateChips({ label, value, today, max, onChange }: { label: string; value: string; today: string; max?: string; onChange: (iso: string) => void }) {
  return (
    <div>
      <Lab>{label}</Lab>
      <div className="flex flex-wrap items-center gap-2">
        <Chips label={label} options={[{ value: today, label: "วันนี้" }, { value: shiftDay(today, -1), label: "เมื่อวาน" }]} value={value} onChange={onChange} />
        <div className="min-w-[9.5rem] flex-1"><TextInput type="date" aria-label={label} value={value} max={max} onChange={(e) => onChange(e.target.value)} /></div>
      </div>
    </div>
  );
}
