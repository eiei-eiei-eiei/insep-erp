"use client";

/**
 * D247 — ปัดซ้าย/ขวาเปลี่ยนหน้า (หมวดเมนูบาร์) เนื้อหาตามนิ้ว เห็นหน้าข้างเคียงโผล่มา
 *
 * · วาดหน้าข้างเคียงเฉพาะตอนลาก — ปกติมีหน้าเดียวใน DOM
 * · หน้าข้างเคียงเริ่มที่ขอบบนที่มองเห็น (ใต้แถบที่ค้างอยู่ `edge()`) ไม่ใช่บนสุดของหน้า — เลื่อนลงมาไกลแล้วปัดต้องไม่เห็นที่ว่าง
 * · ทุกอย่างที่ปัดได้ต้องมีปุ่มด้วย (ผู้เรียกมีแถบหมวดให้แตะ)
 * · ตัวการ์ดข้างในต้องไม่ใช้ `position: fixed` (ระหว่างลากมี transform)
 */
import { useRef, useState } from "react";
import { flushSync } from "react-dom";
import { swipeIntent } from "./swipe";
import { pageOffset, pageSettle } from "./pageSwipe";
import { useNoFling } from "./noFling";

const GAP = 16;
type Drag = { id: number; x: number; y: number; on: boolean; dx: number; lx: number; lt: number; v: number };

export function SwipePages({ keys, active, onPick, page, edge, on = true, className = "min-h-[50dvh]" }: {
  keys: readonly string[];
  active: string;
  onPick: (key: string) => void;
  page: (key: string) => React.ReactNode;
  /** ขอบล่างของแถบที่ค้างบนจอ (px จากบนจอ) */
  edge: () => number;
  on?: boolean;
  /** ความสูงของพื้นที่ปัด */
  className?: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const track = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  /** ระยะที่หน้าข้างเคียงต้องเลื่อนลง · null = ไม่ได้ลากอยู่ */
  const [top, setTop] = useState<number | null>(null);
  const at = keys.indexOf(active);
  const prev = keys[at - 1];
  const next = keys[at + 1];
  const has = { prev: prev !== undefined, next: next !== undefined };
  useNoFling(box, () => Boolean(drag.current?.on), on);

  const put = (x: number, ms = 0) => {
    const t = track.current;
    if (!t) return;
    t.style.transition = ms ? `transform ${ms}ms cubic-bezier(.2,.8,.2,1)` : "none";
    t.style.transform = x ? `translateX(${x}px)` : "";
  };
  function down(e: React.PointerEvent) {
    if (!on || e.pointerType === "mouse" || !e.isPrimary || drag.current || top !== null) return;
    drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY, on: false, dx: 0, lx: e.clientX, lt: e.timeStamp, v: 0 };
  }
  function move(e: React.PointerEvent) {
    const d = drag.current;
    const b = box.current;
    if (!d || d.id !== e.pointerId || !b) return;
    d.dx = e.clientX - d.x;
    if (!d.on) {
      const it = swipeIntent(d.dx, e.clientY - d.y);
      if (it === "scroll") { drag.current = null; return; }
      if (it === "wait") return;
      d.on = true;
      try { b.setPointerCapture(e.pointerId); } catch { /* นิ้วหลุดไปแล้ว */ }
      const down = Math.max(0, edge() - b.getBoundingClientRect().top);
      flushSync(() => setTop(down));
    }
    const dt = e.timeStamp - d.lt;
    if (dt > 0) { d.v = 0.6 * ((e.clientX - d.lx) / dt) + 0.4 * d.v; d.lx = e.clientX; d.lt = e.timeStamp; }
    put(pageOffset(d.dx, has));
  }
  function up(e: React.PointerEvent) {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    drag.current = null;
    const w = track.current?.offsetWidth ?? 0;
    if (!d.on || !w) return;
    const v = e.timeStamp - d.lt > 80 ? 0 : d.v; // หยุดนิ้วค้างก่อนปล่อย = ไม่ใช่การสะบัด
    const go = e.type === "pointerup" ? pageSettle({ dx: d.dx, v, width: w, ...has }) : 0;
    const ms = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 200;
    put(go ? -go * (w + GAP) : 0, ms);
    setTimeout(() => {
      flushSync(() => { setTop(null); if (go) onPick(go > 0 ? next : prev); });
      put(0);
    }, ms);
  }
  const side = (k: string, x: string) => (
    <div aria-hidden inert className="absolute inset-x-0" style={{ top: top ?? 0, transform: `translateX(${x})` }}>{page(k)}</div>
  );

  return (
    <div
      ref={box}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={up}
      className={`-mx-4 touch-pan-y overflow-x-clip px-4 ${className}`}
    >
      <div ref={track} className="relative">
        {top !== null && has.prev && side(prev, `calc(-100% - ${GAP}px)`)}
        {page(active)}
        {top !== null && has.next && side(next, `calc(100% + ${GAP}px)`)}
      </div>
    </div>
  );
}
