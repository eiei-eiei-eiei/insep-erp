"use client";

import { useEffect } from "react";

/**
 * D247 — ความสูงแถบบน → `--topbar` (ของที่ค้างใต้แถบบนใช้ `top-(--topbar)`)
 * วัดจริงแทนเขียนตัวเลข: แถบบนรวมขอบกล้องของ iPhone และสูงไม่เท่ากันตามขนาดตัวหนังสือของเครื่อง
 */
let users = 0; // หลายหน้าใช้พร้อมกันได้ (แท็บของบาร์ mount ค้าง) — คนสุดท้ายออกค่อยเก็บ
export function useTopbar() {
  useEffect(() => {
    const head = document.querySelector("header");
    if (!head) return;
    users++;
    const root = document.documentElement;
    const put = () => root.style.setProperty("--topbar", `${Math.floor(head.getBoundingClientRect().height)}px`);
    put();
    const ro = new ResizeObserver(put);
    ro.observe(head);
    return () => { ro.disconnect(); if (--users === 0) root.style.removeProperty("--topbar"); };
  }, []);
}
