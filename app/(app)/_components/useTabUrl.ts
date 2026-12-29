"use client";

import { useEffect, useLayoutEffect } from "react";
import { tabUrlToWrite } from "@/lib/shared/tabUrlSync";
import { usePathname, useSearchParams } from "next/navigation";
import { labelFromSlug } from "@/lib/shared/tabs";
import { WORKSPACES } from "@/lib/shared/workspaces";
import { usePageTitle } from "@/lib/shared/pageGuardHost";
import { arrive } from "@/lib/shared/scrollMemory";

/**
 * ผูกแท็บของ workspace เข้ากับ `?tab=<slug>` บน URL
 *
 * ทำไมต้องมี: แท็บเคยเป็น `useState` ล้วน → แถบเมนูด้านบนลิงก์เข้าแท็บตรง ๆ ไม่ได้
 * กด refresh แล้วเด้งกลับแท็บแรก และส่งลิงก์ "หน้านี้" ให้กันไม่ได้
 *
 * ทำ 2 ทาง:
 *  1. URL เปลี่ยน (ผู้ใช้กดจากดร็อปดาวน์) → setTab ตาม
 *  2. ผู้ใช้กดแท็บในหน้า → เขียน URL ตาม
 *
 * 🪤 ข้อ 2 ใช้ `history.replaceState` **ไม่ใช่ router.replace** โดยตั้งใจ —
 *    router.replace ยิง RSC request ใหม่ทุกครั้งที่สลับแท็บ ทั้งที่ข้อมูลของหน้าไม่ได้เปลี่ยนเลย
 *    (แท็บทุกตัว mount ค้างไว้อยู่แล้ว การรีเฟรชฝั่ง server จึงเสียเปล่า 100%)
 * 🪤 และไม่ push เข้า history — ไม่งั้นกดปุ่ม back ของเบราว์เซอร์จะต้องย้อนทีละแท็บ
 *    กว่าจะออกจากหน้าได้
 */
export { SUB_PARAMS } from "@/lib/shared/tabUrlSync";

export function useTabUrl(
  workspaceKey: string,
  tab: string,
  /**
   * 🚨 ได้ **ชื่อแท็บ** (label เช่น "ประวัติบิล") ไม่ใช่ slug — แอปที่เก็บแท็บเป็น slug ต้องแปลงเอง
   *    ด้วย `slugFromLabel()` (บาร์เคยเช็คชื่อกับรายการ slug ตรง ๆ → ไม่เคยผ่านเลยตั้งแต่ D96 · D166)
   */
  setTabByLabel: (label: string) => void,
  /** ค่า state ของแอป (ชื่อหรือ slug แล้วแต่แอป) → slug ที่จะเขียนลง URL · ไม่รู้จัก = "" */
  toSlug: (tabState: string) => string,
) {
  const setTab = setTabByLabel;
  const pathname = usePathname();
  const sp = useSearchParams();
  const urlSlug = sp.get("tab");

  // ชื่อแท็บเบราว์เซอร์ = แท็บ · โมดูล (D173 เฟส 5 — เปิดหลายแท็บแล้วแยกออก)
  usePageTitle([labelFromSlug(workspaceKey, toSlug(tab)), WORKSPACES.find((w) => w.key === workspaceKey)?.label]);

  // 1) URL → state
  useEffect(() => {
    const label = labelFromSlug(workspaceKey, urlSlug);
    if (label) setTab(label);
    // setTab เป็น setState ที่ identity คงที่ · ตั้งใจไม่ใส่ใน deps เพื่อไม่ให้ยิงรอบเกิน
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [urlSlug, workspaceKey]);

  // D246 — มาจากแถบล่างของมือถือ: แท็บใหม่โผล่พร้อมตำแหน่งเลื่อนเดิมของมัน (มาทางอื่น = ไม่ทำอะไร)
  useLayoutEffect(() => { arrive(); }, [tab]);

  // 2) state → URL
  // 🐞 D211 — เทียบกับ URL จริงตอนนี้ (`window.location.search`) เท่านั้น · เดิมจำ slug ที่เขียนเองไว้ใน ref
  //   แล้วข้ามถ้าตรง ⇒ หลังไปแท็บอื่นผ่านดร็อปดาวน์ กดกลับแท็บเดิมแล้ว URL ไม่ตาม → ดร็อปดาวน์ไปแท็บนั้น
  //   กลายเป็นลิงก์ URL เดิม = ไม่สลับแท็บ ไม่โหลดใหม่ (ตัดสินใน lib/shared/tabUrlSync · มีเทส)
  //   ไม่ไล่ตีกันกับข้อ 1: เขียน S → urlSlug เป็น S → setTab(S) = ค่าเดิม ไม่ render ซ้ำ
  // D195: หัวข้อย่อย (?sec= ?view=) เป็นของแท็บเดิม — tabUrlToWrite ลบให้
  useEffect(() => {
    const next = tabUrlToWrite(toSlug(tab), window.location.search, pathname);
    if (next) window.history.replaceState(null, "", next);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, pathname]);
}
