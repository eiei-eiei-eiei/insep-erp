"use client";

/**
 * D244 — ปัด/ลากด้วยนิ้วแล้วกดปุ่มต่อได้ทันที
 *
 * 🪤 ปล่อยนิ้วจากการปัดเร็ว ๆ เบราว์เซอร์ถือว่าหน้ายัง "ไถลต่อ" (fling) อยู่ 0.2-0.5 วินาที แม้ไม่มีอะไรเลื่อนจริง
 *    ⇒ การแตะครั้งถัดไปถูกนับเป็น "แตะเพื่อหยุดไถล": pointerdown/up ยิงครบ แต่ **ไม่มี click** — ปุ่มที่เพิ่งเผยออกมากดครั้งแรกไม่ติด
 *    `touch-action` (touch-pan-y / touch-none) กันไม่ได้ · จำลองด้วยเมาส์ก็ไม่เจอ (เมาส์ไม่มี fling)
 *
 * ทางแก้: พอตัดสินแล้วว่านิ้วนี้ "เราใช้" ให้ `preventDefault()` ที่ touchmove — เบราว์เซอร์ไม่เริ่มเลื่อน จึงไม่มีการไถลให้หยุด
 * ต้องผูกเองแบบ `passive: false` (onTouchMove ของ React เป็น passive เรียก preventDefault ไม่ได้)
 *
 * ของใหม่ที่ลากด้วยนิ้วต้องเรียกตัวนี้เสมอ (เทส `swipe.test.ts` สแกนทุกไฟล์ที่ใช้ `setPointerCapture`)
 */
import { useEffect, useRef, type RefObject } from "react";

/** `dragging()` = ตอนนี้นิ้วนี้เป็นของเราแล้วไหม (อ่านจาก ref ของผู้เรียก) — false = ปล่อยให้เลื่อนหน้าตามปกติ */
export function useNoFling(el: RefObject<HTMLElement | null>, dragging: () => boolean, on: boolean) {
  const isOurs = useRef(dragging);
  isOurs.current = dragging;
  useEffect(() => {
    const node = el.current;
    if (!on || !node) return;
    const stop = (e: TouchEvent) => { if (e.cancelable && isOurs.current()) e.preventDefault(); };
    node.addEventListener("touchmove", stop, { passive: false });
    return () => node.removeEventListener("touchmove", stop);
  }, [el, on]);
}
