"use client";

import { useEffect, useState } from "react";
import { useDataVersion } from "@/lib/shared/dataChanged";

/**
 * ยอดคงเหลือของสุราที่เลือก (รอปรุง · รอบรรจุ) — อ่านใหม่เองทุกครั้งที่แอปผลิตบันทึก
 * 🚨 D89 — อ่านไม่ได้ = null + `err` ห้ามเป็น 0 · คำตอบของสุราที่เลือกก่อนหน้าไม่ใช้
 */
export function useRemaining(name: string, read: (name: string) => Promise<number>) {
  const version = useDataVersion("production");
  const [got, setGot] = useState<{ name: string; value: number | null } | null>(null);
  const [turn, setTurn] = useState(0);
  useEffect(() => {
    if (!name) { setGot(null); return; }
    let on = true;
    read(name).then((value) => { if (on) setGot({ name, value }); }).catch(() => { if (on) setGot({ name, value: null }); });
    return () => { on = false; };
    // read = server action ตัวเดิมเสมอ
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [name, version, turn]);
  const mine = name && got?.name === name ? got : null;
  return { value: mine?.value ?? null, err: !!mine && mine.value === null, reload: () => setTurn((n) => n + 1) };
}
