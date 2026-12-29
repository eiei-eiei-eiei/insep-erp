"use client";

/**
 * D247 — ดึงลงเพื่อโหลดใหม่ (มือถือ) — แอปที่ติดตั้งไว้ไม่มีปุ่มรีเฟรชของเบราว์เซอร์
 *
 * · ทำงานเฉพาะตอนหน้าอยู่บนสุดจริง ๆ และนิ้วลากลงชัดเจน (ซ้ายขวา = ของคนอื่น เช่น ปัดเปลี่ยนหมวด/การ์ด)
 * · ในป๊อปอัพไม่ทำงาน (ลากหัวแผ่นลง = ปิดแผ่น)
 * · ปิดการดึงลงของเบราว์เซอร์เอง (`overscroll-behavior-y`) — ของเบราว์เซอร์โหลดทั้งหน้า = ฟอร์มที่กรอกค้างหาย
 * · เมาส์ไม่เกี่ยว (ฟังแค่ touch) จอคอมจึงเหมือนเดิม
 */
import { useEffect, useRef, useState } from "react";
import { pullFires, pullHeight } from "./pageSwipe";
import { swipeIntent } from "./swipe";
import { IconRefresh } from "./icons";

type Phase = "idle" | "pull" | "ready" | "busy";
const TEXT: Record<Phase, string> = { idle: "", pull: "ดึงลงเพื่อโหลดใหม่", ready: "ปล่อยเพื่อโหลดใหม่", busy: "กำลังโหลด…" };
const BUSY_H = 40;

export function PullRefresh({ onRefresh, children }: { onRefresh: () => Promise<void>; children: React.ReactNode }) {
  const root = useRef<HTMLDivElement>(null);
  const gap = useRef<HTMLDivElement>(null);
  const [phase, setPhase] = useState<Phase>("idle");
  const live = useRef({ onRefresh, phase });
  live.current = { onRefresh, phase };

  useEffect(() => {
    const el = root.current;
    if (!el || !window.matchMedia("(pointer: coarse)").matches) return;
    const html = document.documentElement;
    const was = html.style.overscrollBehaviorY;
    html.style.overscrollBehaviorY = "contain";
    let from: { x: number; y: number; ours: boolean } | null = null;
    let h = 0;
    const size = (v: number, animate: boolean) => {
      h = v;
      const g = gap.current;
      if (!g) return;
      g.style.transition = animate ? "height .2s ease-out" : "none";
      g.style.height = `${v}px`;
    };
    const start = (e: TouchEvent) => {
      from = null;
      if (e.touches.length !== 1 || window.scrollY > 0 || live.current.phase === "busy") return;
      if ((e.target as Element).closest?.("[role=dialog],input,textarea,select")) return;
      from = { x: e.touches[0].clientX, y: e.touches[0].clientY, ours: false };
    };
    const move = (e: TouchEvent) => {
      if (!from) return;
      const dx = e.touches[0].clientX - from.x;
      const dy = e.touches[0].clientY - from.y;
      if (!from.ours) {
        const it = swipeIntent(dx, dy);
        if (it === "swipe" || (it === "scroll" && (dy < 0 || window.scrollY > 0))) { from = null; return; }
        // 🪤 ต้องจองนิ้วตั้งแต่จังหวะแรกที่ขยับลง — ปล่อยให้เบราว์เซอร์เริ่มเลื่อนไปแล้วเอาคืนไม่ได้
        if (dy > 3 && dy > Math.abs(dx) && e.cancelable) e.preventDefault();
        if (it !== "scroll") return;
        from.ours = true;
      }
      if (e.cancelable) e.preventDefault();
      size(pullHeight(dy - 10), false);
      const next = pullFires(h) ? "ready" : "pull";
      if (live.current.phase !== next) {
        if (next === "ready") navigator.vibrate?.(8);
        setPhase(next);
      }
    };
    const end = (e: TouchEvent) => {
      const mine = from?.ours;
      from = null;
      if (!mine) return;
      if (e.type === "touchend" && pullFires(h)) {
        setPhase("busy");
        size(BUSY_H, true);
        void live.current.onRefresh().finally(() => { size(0, true); setPhase("idle"); });
      } else {
        size(0, true);
        setPhase("idle");
      }
    };
    el.addEventListener("touchstart", start, { passive: true });
    el.addEventListener("touchmove", move, { passive: false });
    el.addEventListener("touchend", end);
    el.addEventListener("touchcancel", end);
    return () => {
      html.style.overscrollBehaviorY = was;
      el.removeEventListener("touchstart", start);
      el.removeEventListener("touchmove", move);
      el.removeEventListener("touchend", end);
      el.removeEventListener("touchcancel", end);
    };
  }, []);

  return (
    <div ref={root}>
      <div ref={gap} role="status" className="flex h-0 items-center justify-center gap-2 overflow-hidden text-sm text-muted">
        {phase !== "idle" && <><IconRefresh size={16} className={phase === "busy" ? "animate-spin motion-reduce:animate-none" : ""} /> {TEXT[phase]}</>}
      </div>
      {children}
    </div>
  );
}
