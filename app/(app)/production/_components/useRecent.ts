"use client";

import { useEffect, useRef, useState } from "react";
import { useDataVersion } from "@/lib/shared/dataChanged";
import { LIST_STEP } from "@/lib/shared/loadMore";
import { useRecentList } from "@/lib/shared/loadMoreButton";

/** รายการล่าสุดใต้ฟอร์ม + รู้ว่าอ่านไม่ได้/ยังโหลดอยู่ (มือถือฟ้อง ไม่ขึ้นว่า "ยังไม่มี" · D251) */
export function useRecent<T>(fetch: (limit: number) => Promise<T[]>) {
  const l = useRecentList<T>(fetch, LIST_STEP.prodRecent);
  const [err, setErr] = useState(false);
  const [ready, setReady] = useState(false);
  async function guard(read: Promise<void>) {
    setErr(false);
    try { await read; } catch { setErr(true); }
    setReady(true);
  }
  return { ...l, err, ready, load: () => guard(l.load()), more: () => guard(l.more()) };
}
export type Recent<T> = ReturnType<typeof useRecent<T>>;

/** แท็บไม่ถูกปิดตอนสลับ ⇒ กลับมาหลังแท็บอื่นบันทึก = อ่านรายการล่าสุดใหม่ (บันทึกเองในแท็บ อ่านใหม่อยู่แล้ว ไม่ซ้ำ) */
export function useReloadOnReturn(active: boolean, load: () => unknown) {
  const version = useDataVersion("production");
  const seen = useRef(version), away = useRef(false);
  useEffect(() => {
    if (!active) { away.current = true; return; }
    if (away.current && seen.current !== version) void load();
    seen.current = version;
    away.current = false;
    // load สร้างใหม่ทุกรอบวาด — ตัดสินจากการสลับแท็บเท่านั้น
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, version]);
}
