"use client";

/**
 * D247 — ข้อมูลชุดเดียวของโมดูลบาร์ + การโหลดใหม่ (ย้ายออกจาก BarApp)
 *
 * · โหลดใหม่**ไม่โยน error** — บันทึกสำเร็จแล้วแต่โหลดหน้าจอใหม่ไม่ได้ ไม่ใช่ "บันทึกไม่สำเร็จ"
 *   ⇒ คงข้อมูลเดิมไว้ แล้วขึ้นแถบเหลืองว่าข้อมูลบนจออาจไม่ล่าสุด (`stale`) + แตะลองใหม่
 * · `rev` = เลขของ**คำขอ**ที่ให้ข้อมูลชุดนี้ · `asked()` = คำขอล่าสุดที่ออกไปแล้ว
 *   ⇒ ใครรู้ผลอะไรมาตอนนี้ ต้องรอข้อมูลที่ขอ**หลัง**จากนี้ (คำขอที่ออกไปก่อนอาจอ่าน DB ไปแล้วก่อนเรื่องนั้นเกิด)
 * · กลับเข้าแอป/เน็ตกลับมา = โหลดใหม่เอง (เฉพาะจอสัมผัส — คอมสลับหน้าต่างทั้งวัน) เพราะแอปที่ติดตั้งไว้ไม่มีปุ่มรีเฟรช
 *   และบิลที่อีกเครื่องเปิดไม่ขึ้นเอง
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { thrownText } from "@/lib/shared/dbError";
import { OLD_TAB_TEXT } from "@/lib/shared/oldTab";
import { wantsRefresh } from "@/lib/shared/pageSwipe";
import type { BarBoot } from "../data";

export type BarLoad = { ok: true; data: BarBoot } | { ok: false; error: string };

export function useBarData(boot: BarBoot, load: () => Promise<BarLoad>) {
  const [cur, setCur] = useState({ data: boot, rev: 0 });
  const [stale, setStale] = useState<string | null>(null);
  const seq = useRef(0);
  const got = useRef(0);
  const at = useRef(0);
  const loader = useRef(load);
  loader.current = load;

  const once = useCallback(async (): Promise<string | null> => {
    const my = ++seq.current;
    let r: BarLoad;
    try {
      r = await loader.current();
    } catch (e) {
      return thrownText(e, "ต่ออินเทอร์เน็ตไม่ได้");
    }
    if (!r.ok) return r.error;
    if (my > got.current) {
      got.current = my;
      at.current = Date.now();
      setCur({ data: r.data, rev: my });
    }
    setStale(null);
    return null;
  }, []);
  const reload = useCallback(async () => {
    const first = await once();
    // D250 — แท็บเก่า ลองซ้ำก็ไม่ผ่าน · ป้าย "มีเวอร์ชันใหม่" ขึ้นแล้วพร้อมปุ่มโหลดหน้าใหม่ ไม่ต้องมีแถบเหลืองซ้อน
    if (!first || first === OLD_TAB_TEXT) return;
    // สัญญาณสะดุดแวบเดียวเจอบ่อย (เพิ่งปลดล็อกจอ) — ลองอีกครั้งก่อนบอกผู้ใช้
    await new Promise((r) => setTimeout(r, 1200));
    const err = await once();
    if (err && err !== OLD_TAB_TEXT) setStale(err);
  }, [once]);

  useEffect(() => {
    at.current = Date.now();
    if (!window.matchMedia("(pointer: coarse)").matches) return;
    const back = () => {
      if (!wantsRefresh({ visible: document.visibilityState === "visible", now: Date.now(), loadedAt: at.current })) return;
      at.current = Date.now(); // กันยิงซ้ำจากหลาย event พร้อมกัน
      void reload();
    };
    const online = () => { at.current = 0; back(); };
    document.addEventListener("visibilitychange", back);
    window.addEventListener("online", online);
    return () => {
      document.removeEventListener("visibilitychange", back);
      window.removeEventListener("online", online);
    };
  }, [reload]);

  const asked = useCallback(() => seq.current, []);
  return { data: cur.data, rev: cur.rev, stale, reload, asked };
}
