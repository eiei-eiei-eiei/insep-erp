"use client";

/**
 * D246 — กดค้าง (แถบล่าง = จัดแถบ · วิดเจ็ตแอป = ยกขึ้นมาย้าย)
 *
 * 🪤 กดค้างแล้วของใหม่โผล่มาใต้นิ้ว (ป๊อปอัพ) — ตอน**ปล่อยนิ้ว** เบราว์เซอร์ยังยิง mousedown/click ตามมาที่จุดนั้น
 *    ⇒ ไปโดนพื้นหลังของป๊อปอัพที่เพิ่งเปิด = ปิดเองทันที (เจอในตัวอย่าง) ⇒ กลืนการแตะครั้งนั้นทิ้งที่ `window` (capture)
 * 🪤 กดค้างบนลิงก์/ปุ่มของ Android ได้เมนูของเบราว์เซอร์ (contextmenu) ⇒ ห้ามขึ้น และถือว่าเป็นการกดค้างของเรา
 */
import { useEffect, useMemo, useRef } from "react";

/**
 * กลืน mousedown/click ที่ตามมาจากนิ้วที่ยังแตะอยู่ — หยุดเองหลังปล่อยนิ้วไม่นาน
 * หรือทันทีที่แตะครั้งใหม่ (การแตะครั้งถัดไปต้องติดเสมอ)
 */
export function swallowTap(): () => void {
  const kill = (e: Event) => { e.stopPropagation(); e.preventDefault(); };
  let t: ReturnType<typeof setTimeout> | undefined;
  const stop = () => {
    clearTimeout(t);
    for (const k of ["mousedown", "mouseup", "click"]) window.removeEventListener(k, kill, true);
    window.removeEventListener("pointerup", up, true);
    window.removeEventListener("pointercancel", up, true);
    window.removeEventListener("pointerdown", next, true);
  };
  const next = (e: PointerEvent) => { if (e.isPrimary) stop(); };
  const up = () => { clearTimeout(t); t = setTimeout(stop, 350); };
  for (const k of ["mousedown", "mouseup", "click"]) window.addEventListener(k, kill, true);
  window.addEventListener("pointerup", up, true);
  window.addEventListener("pointercancel", up, true);
  window.addEventListener("pointerdown", next, true);
  t = setTimeout(stop, 15000); // นิ้วหลุดไปโดยไม่มี event (สลับแอปกลางคัน) — ห้ามกลืนการแตะไปตลอด
  return stop;
}

export type HoldPoint = { target: Element; x: number; y: number; pointerId: number };

/** ขยับเกินนี้ก่อนครบเวลา = ตั้งใจเลื่อน/ปัด ไม่ใช่กดค้าง */
const SLOP = 9;

/** คืนชุด handler ให้กล่องที่ครอบ — `onHold` ถูกเรียกครั้งเดียวต่อการกด */
export function useHold(ms: number, onHold: (p: HoldPoint) => void) {
  const cb = useRef(onHold);
  cb.current = onHold;
  const s = useRef<{ t?: ReturnType<typeof setTimeout>; p?: HoldPoint; touch: boolean }>({ touch: false });
  useEffect(() => () => clearTimeout(s.current.t), []);
  return useMemo(() => {
    const off = () => { clearTimeout(s.current.t); s.current.p = undefined; };
    const fire = () => {
      const p = s.current.p;
      off();
      if (!p) return;
      navigator.vibrate?.(15);
      cb.current(p);
    };
    return {
      onPointerDown(e: React.PointerEvent) {
        off();
        s.current.touch = e.pointerType !== "mouse";
        if (e.button !== 0 || !e.isPrimary) return;
        s.current.p = { target: e.target as Element, x: e.clientX, y: e.clientY, pointerId: e.pointerId };
        s.current.t = setTimeout(fire, ms);
      },
      onPointerMove(e: React.PointerEvent) {
        const p = s.current.p;
        if (p && Math.hypot(e.clientX - p.x, e.clientY - p.y) > SLOP) off();
      },
      onPointerUp: off,
      onPointerCancel: off,
      onContextMenu(e: React.MouseEvent) {
        if (!s.current.touch) return; // คลิกขวาบนคอม = เมนูปกติของเบราว์เซอร์
        e.preventDefault();
        fire();
      },
    };
  }, [ms]);
}
