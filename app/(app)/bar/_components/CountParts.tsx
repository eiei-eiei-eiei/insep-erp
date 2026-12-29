"use client";

/** ชิ้นส่วนของหน้านับสต็อกบนมือถือ (D248): รายชื่อย่อ · ขวดลากระดับ · แป้นตัวเลข */
import { useRef } from "react";
import type { BarItem } from "@/lib/bar/types";
import { useNoFling } from "@/lib/shared/noFling";
import { TextBtn } from "@/lib/shared/ui";

export function ItemNames({ items }: { items: readonly Pick<BarItem, "name">[] }) {
  return <span className="mt-0.5 line-clamp-2 block text-sm text-muted">{items.map((i) => i.name).join(" · ")}</span>;
}

const GLASS = "M29 4h16v26c0 8 15 12 15 26v80a8 8 0 0 1-8 8H22a8 8 0 0 1-8-8V56c0-14 15-18 15-26z";
/** ก้นขวด/ปากขวดในรูป (สัดส่วนของความสูง) — ลากสุดปลายได้ 0 และ 10 พอดี */
const BOTTOM = 140 / 148;
const FULL = 102 / 148;

/**
 * รูปขวดที่เปิดแล้ว ลากขึ้นลงบอกระดับ (0-10 ส่วนสิบ)
 * · จับที่ไหนของขวดก็ได้ ระดับไปอยู่ใต้นิ้ว · คนที่ลากไม่ถนัดกด "." แล้วตามด้วยเลขที่แป้น หรือลูกศรขึ้น/ลงบนคีย์บอร์ด
 */
export function Bottle({ level, ghost, onLevel }: { level: number; ghost: boolean; onLevel: (level: number) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const held = useRef<number | null>(null);
  const last = useRef(level);
  last.current = level;
  useNoFling(box, () => held.current !== null, true);
  const at = (y: number) => {
    const r = box.current!.getBoundingClientRect();
    const next = Math.max(0, Math.min(10, Math.round(((BOTTOM - (y - r.top) / r.height) / FULL) * 10)));
    if (next !== last.current || ghost) {
      if (next !== last.current) navigator.vibrate?.(4);
      last.current = next;
      onLevel(next);
    }
  };
  const top = 140 - level * 10.2;
  return (
    <div
      ref={box}
      role="slider"
      tabIndex={0}
      aria-label="ระดับขวดที่เปิดแล้ว"
      aria-valuemin={0}
      aria-valuemax={10}
      aria-valuenow={level}
      aria-valuetext={`${level} ใน 10 ส่วน`}
      onPointerDown={(e) => {
        if (e.button !== 0 || !e.isPrimary) return;
        e.stopPropagation(); // ลากขวดต้องไม่กลายเป็นปัดไปตัวถัดไป
        held.current = e.pointerId;
        try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* นิ้วหลุดไปแล้ว */ }
        at(e.clientY);
      }}
      onPointerMove={(e) => { if (held.current === e.pointerId) at(e.clientY); }}
      onPointerUp={() => { held.current = null; }}
      onPointerCancel={() => { held.current = null; }}
      onKeyDown={(e) => {
        const by = e.key === "ArrowUp" ? 1 : e.key === "ArrowDown" ? -1 : 0;
        if (!by) return;
        e.preventDefault();
        onLevel(Math.max(0, Math.min(10, level + by)));
      }}
      className="h-full touch-none select-none px-3 outline-offset-2"
    >
      <svg viewBox="0 0 74 148" aria-hidden className="h-full w-auto">
        <clipPath id="bar-bottle"><path d={GLASS} /></clipPath>
        <g clipPath="url(#bar-bottle)">
          <rect width="74" height="148" className="fill-raised" />
          <rect y={top} width="74" height="148" className={`fill-warn ${ghost ? "opacity-30" : "opacity-70"}`} />
        </g>
        <path d={GLASS} strokeWidth="2" className="fill-none stroke-muted" />
        {!ghost && <path d={`M4 ${top}h66`} strokeWidth="2" className="stroke-ink" />}
      </svg>
    </div>
  );
}

const KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", ".", "0", "⌫"] as const;
/** แป้นตัวเลขของหน้านับ — ไม่ใช้คีย์บอร์ดเครื่อง (เด้งขึ้นลงทุกตัว และบังตัวเลข) */
export function Keypad({ onKey }: { onKey: (key: string) => void }) {
  return (
    <div className="grid grid-cols-[repeat(3,minmax(0,1fr))] gap-px border-t border-line bg-line">
      {KEYS.map((k) => (
        <TextBtn
          key={k}
          tone="inherit"
          aria-label={k === "⌫" ? "ลบ" : k === "." ? "จุด" : k}
          onClick={() => { navigator.vibrate?.(4); onKey(k); }}
          className="tnum h-[clamp(44px,7.4dvh,58px)] select-none bg-card text-2xl text-ink active:bg-raised"
        >
          {k}
        </TextBtn>
      ))}
    </div>
  );
}
