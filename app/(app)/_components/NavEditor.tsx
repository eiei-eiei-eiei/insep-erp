"use client";

/**
 * D246 — จัดแถบล่างของแอปหนึ่ง: เลือกขนาด + ลากสลับที่ (หรือแตะทีละอัน)
 *
 * ★ เห็นผลบนแถบจริงทันที บันทึกเองทุกครั้งที่ขยับ — ไม่มีปุ่มบันทึกให้ลืมกด
 * ★ ใช้ได้ทั้งนิ้ว เมาส์ และคีย์บอร์ด (แตะ/Enter อันแรก แล้วอันที่จะสลับ)
 */
import { useRef, useState } from "react";
import { flushSync } from "react-dom";
import { BAR_SIZES, NAV_LABEL, barSizeLabel, sizeTooBig, swapIds, type BarSize, type NavKey, type NavPage } from "@/lib/shared/navBar";
import { flip } from "@/lib/shared/flip";
import { useNoFling } from "@/lib/shared/noFling";
import { PageIcon } from "@/lib/shared/pageIcons";
import { Modal } from "@/lib/shared/modal";
import { Button } from "@/lib/shared/page";
import { useBar, useShell } from "./shell";

type Drag = { id: string; el: HTMLElement; pid: number; x: number; y: number; on: boolean; over: HTMLElement | null };

export function NavEditor({ navKey, onClose }: { navKey: NavKey; onClose: () => void }) {
  const { savePref, prefsFailed, prefs } = useShell();
  const { pages, layout } = useBar(navKey);
  const [pick, setPick] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const dragged = useRef(false);
  useNoFling(box, () => drag.current !== null, true);

  const order = [...layout.onBar, ...layout.inMore].map((p) => p.id);
  const tooBig = BAR_SIZES.filter((s) => sizeTooBig(s, pages.length));

  /** เปลี่ยนแล้วเลื่อนไอคอนจากที่เดิมให้เห็น */
  const change = (fn: () => void) => flip(box.current, () => flushSync(fn));
  const setSize = (size: BarSize) => change(() => { setPick(null); savePref(`nav.${navKey}`, { size, order }); });
  const swap = (a: string, b: string) => change(() => {
    setPick(null);
    savePref(`nav.${navKey}`, { size: layout.size, order: swapIds(order, a, b) });
  });
  const tap = (id: string) => {
    if (pick === null || pick === id) return setPick(pick === id ? null : id);
    swap(pick, id);
  };

  function down(e: React.PointerEvent) {
    const el = (e.target as Element).closest<HTMLElement>("[data-flip]");
    dragged.current = false;
    if (!el || e.button !== 0 || !e.isPrimary) return;
    drag.current = { id: el.dataset.flip!, el, pid: e.pointerId, x: e.clientX, y: e.clientY, on: false, over: null };
  }
  function move(e: React.PointerEvent) {
    const g = drag.current;
    if (!g || g.pid !== e.pointerId) return;
    const dx = e.clientX - g.x;
    const dy = e.clientY - g.y;
    if (!g.on) {
      if (Math.hypot(dx, dy) < 8) return;
      g.on = true;
      dragged.current = true;
      g.el.dataset.fly = "";
      navigator.vibrate?.(8);
      try { box.current?.setPointerCapture(e.pointerId); } catch { /* นิ้วหลุดไปแล้ว */ }
    }
    g.el.style.transform = `translate(${dx}px, ${dy}px)`;
    const hit = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>("[data-flip]") ?? null;
    const over = hit && hit !== g.el && box.current?.contains(hit) ? hit : null;
    if (over === g.over) return;
    delete g.over?.dataset.over;
    g.over = over;
    if (over) over.dataset.over = "";
  }
  function up(e: React.PointerEvent) {
    const g = drag.current;
    drag.current = null;
    if (!g?.on) return;
    const to = e.type === "pointerup" ? g.over?.dataset.flip : undefined;
    delete g.over?.dataset.over;
    const land = () => { g.el.style.transform = ""; delete g.el.dataset.fly; };
    // วัดตำแหน่งตอนยังลอยอยู่ก่อน แล้วค่อยวางลง — ไอคอนจึงร่อนจากใต้นิ้วไปที่ใหม่
    if (to) flip(box.current, () => { land(); flushSync(() => { setPick(null); savePref(`nav.${navKey}`, { size: layout.size, order: swapIds(order, g.id, to) }); }); });
    else flip(box.current, land);
  }

  const tile = (p: NavPage, bar: boolean) => (
    <button
      key={p.id}
      type="button"
      data-flip={p.id}
      aria-label={`${p.label} — ${bar ? "อยู่บนแถบ" : "อยู่ในเพิ่มเติม"}`}
      aria-pressed={pick === p.id}
      onClick={() => tap(p.id)}
      className={`nav-tile ${TILE} ${pick === p.id ? "bg-card ring-2 ring-brand" : ""}`}
    >
      <span className={`nav-sq ${SQ} ${bar ? "bg-brand text-on-brand" : "bg-brand-soft text-brand"}`}><PageIcon name={p.icon} size={21} /></span>
      <span className="nav-name whitespace-nowrap">{p.short}</span>
    </button>
  );

  return (
    <Modal
      title={`จัดแถบล่าง · ${NAV_LABEL[navKey]}`}
      onClose={onClose}
      footer={<>
        <Button disabled={!prefs.nav[navKey]} onClick={() => change(() => { setPick(null); savePref(`nav.${navKey}`, null); })}>คืนค่าเริ่มต้น</Button>
        <Button tone="primary" onClick={onClose}>เสร็จ</Button>
      </>}
    >
      {prefsFailed && (
        <p className="mb-3 rounded-lg bg-warn-bg px-3 py-2 text-sm text-warn">
          อ่านแถบที่เคยจัดไว้ไม่ได้ — ที่เห็นคือค่าเริ่มต้น · จัดใหม่ตรงนี้จะทับของเดิม
        </p>
      )}
      <div role="group" aria-label="ขนาดแถบ" className="grid grid-cols-[repeat(4,minmax(0,1fr))] gap-1 rounded-lg bg-raised p-1">
        {BAR_SIZES.map((s) => (
          <button
            key={s}
            type="button"
            aria-pressed={s === layout.size}
            disabled={tooBig.includes(s)}
            onClick={() => setSize(s)}
            className={`min-h-[44px] rounded text-sm font-medium transition disabled:opacity-40 ${
              s === layout.size ? "bg-card text-ink shadow-sm" : "text-muted"
            }`}
          >
            {barSizeLabel(s)}
          </button>
        ))}
      </div>
      {tooBig.length > 0 && (
        <p className="mt-1.5 text-xs text-muted">{NAV_LABEL[navKey]}มี {pages.length} หน้า ไม่ต้องใช้แถบใหญ่กว่านี้</p>
      )}

      {/* onClickCapture: ลากเสร็จแล้วเบราว์เซอร์อาจยิง click ตามมา — ไม่ใช่การแตะเลือก */}
      <div
        ref={box}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
        onClickCapture={(e) => { if (dragged.current) { dragged.current = false; e.stopPropagation(); } }}
        className="no-callout select-none"
      >
        <p className="mb-1.5 mt-4 text-sm font-medium text-muted">บนแถบ</p>
        <div className="grid gap-1 rounded-2xl bg-raised p-1.5" style={{ gridTemplateColumns: `repeat(${layout.cols}, minmax(0, 1fr))` }}>
          {layout.onBar.map((p) => tile(p, true))}
          <span style={{ gridColumn: "-2 / -1" }} className={`${TILE} text-faint`}>
            <span className={`${SQ} bg-card text-muted`}><PageIcon name="more" size={21} /></span>
            <span className="whitespace-nowrap">เพิ่มเติม</span>
          </span>
        </div>
        {layout.inMore.length > 0 && (
          <>
            <p className="mb-1.5 mt-4 text-sm font-medium text-muted">อยู่ในเพิ่มเติม</p>
            <div className="grid grid-cols-[repeat(5,minmax(0,1fr))] gap-1 px-1.5">{layout.inMore.map((p) => tile(p, false))}</div>
          </>
        )}
      </div>
      <p aria-live="polite" className="mt-3 text-sm text-muted">
        {pick ? "แตะอีกอันที่จะสลับกัน" : "ลากไปวางทับอีกอันเพื่อสลับกัน หรือแตะทีละอัน"}
      </p>
    </Modal>
  );
}

/** touch-none: เริ่มลากจากไอคอนแล้วป๊อปอัพต้องไม่เลื่อนแทน (พื้นที่ว่างรอบ ๆ ยังเลื่อนได้) */
const TILE = "flex min-h-[64px] touch-none min-w-0 flex-col items-center justify-center gap-1 rounded-xl py-1 text-[12px] leading-tight text-ink";
const SQ = "grid h-10 w-10 place-items-center rounded-xl";
