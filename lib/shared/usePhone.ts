"use client";

import { useSyncExternalStore } from "react";

/** จุดแบ่ง การ์ดบนมือถือ ↔ ตารางบนจอคอม — ค่าเดียวกับ `md` ของ Tailwind และ `.tbl-cards` ใน globals.css */
export const PHONE_QUERY = "(max-width: 767px)";

const subscribe = (f: () => void) => {
  const m = window.matchMedia(PHONE_QUERY);
  m.addEventListener("change", f);
  return () => m.removeEventListener("change", f);
};

/**
 * D244 — จอมือถืออยู่ไหม (วาดการ์ด **หรือ** ตาราง อย่างเดียว ไม่วาดคู่แล้วซ่อนด้วย CSS)
 * · รายการยาวหลายร้อยแถว = ครึ่งเดียวของเดิม · ป๊อปอัพในการ์ดไม่ค้างล็อกหน้าเมื่อย่อขยายข้าม md (ตระกูล D226 B3)
 * · ฝั่ง server ตอบ false เสมอ แล้วเบราว์เซอร์แก้เองหลังโหลด ⇒ ใช้กับรายการที่โหลดฝั่งเบราว์เซอร์ (ไม่กระพริบ)
 */
export function usePhone(): boolean {
  return useSyncExternalStore(subscribe, () => window.matchMedia(PHONE_QUERY).matches, () => false);
}
