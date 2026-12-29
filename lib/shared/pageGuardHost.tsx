"use client";

/**
 * ตัวกันพลาดระดับหน้า (D173 เฟส 5) — mount ครั้งเดียวใน `app/(app)/layout.tsx`
 *
 *  1. `useUnsaved(dirty, label)` + `<PageGuards />` — เตือนก่อนออกจากหน้าตอนยังไม่ได้บันทึก
 *     · ปิดแท็บ / รีเฟรช → กล่องของเบราว์เซอร์ (`beforeunload` — ข้อความกำหนดเองไม่ได้)
 *     · กดลิงก์ในแอปไปหน้าอื่น → กล่องถามของเราเอง (Next เปลี่ยนหน้าโดยไม่ยิง beforeunload)
 *     · ปุ่มย้อนกลับของมือถือ (Android) → กล่องถามของเรา (D244 · `backClose.ts` — ป๊อปอัพที่เปิดอยู่ปิดก่อน)
 *     🪤 ปุ่มย้อนกลับบนคอม / iPhone ยังไม่ครอบ (เบราว์เซอร์ไม่มีทางดักที่เชื่อถือได้)
 *     🚨 `dirty` ต้องคิดจาก state ที่ฟอร์มมีอยู่แล้ว (ตะกร้ามีของ · แถวที่กรอกแล้ว) —
 *        ห้ามตั้ง true ค้าง: เตือนทั้งที่ไม่มีอะไรหาย = ผู้ใช้เลิกอ่านคำเตือน
 *  2. กันล้อเมาส์เปลี่ยนค่าช่องตัวเลข — เลื่อนหน้าขณะเคอร์เซอร์อยู่ในช่อง `type=number`
 *     เบราว์เซอร์จะบวก/ลบค่าให้เงียบ ๆ ⇒ ปล่อยโฟกัสช่องนั้นก่อน (หน้าเลื่อนตามปกติ ค่าไม่ขยับ)
 *  3. เข้าช่องตัวเลข = เลือกเลขเดิมทั้งช่อง พิมพ์ทับได้เลย (D238 · ครอบทุกช่องในแอปที่จุดเดียว)
 *  4. `usePageTitle(parts)` — ชื่อแท็บเบราว์เซอร์
 */

import { useEffect, useId, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import type { Route } from "next";
import { useConfirm } from "./ui";
import { addBackLayer } from "./backClose";
import { isAmountField, leaveGuard, pageTitle, unsavedDetail } from "./pageGuards";

// ── ทะเบียนของที่ยังไม่บันทึก (ระดับโมดูล — ทุกฟอร์มในหน้าลงชื่อที่นี่) ──
const dirtyMap = new Map<string, string>();
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());
const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };
const snapshot = () => dirtyMap.size;

/** ฟอร์มบอกว่า "ตอนนี้มีของที่ยังไม่ได้บันทึก" — `label` = ชื่อที่ผู้ใช้รู้จัก (เช่น "บิลที่กำลังกรอก") */
export function useUnsaved(dirty: boolean, label: string) {
  const id = useId();
  useEffect(() => {
    if (!dirty) return;
    dirtyMap.set(id, label);
    emit();
    return () => { dirtyMap.delete(id); emit(); };
  }, [dirty, id, label]);
}

export function usePageTitle(parts: (string | null | undefined)[]) {
  const title = pageTitle(parts);
  useEffect(() => {
    document.title = title;
    // 🪤 Next ใส่ <title> จาก metadata ("PROOF") ตามมาทีหลังได้ (สตรีมหลัง effect รอบแรก)
    //    ⇒ เฝ้า <head> ไว้ ถ้าถูกเขียนทับให้ตั้งกลับ (ตั้งค่าเดิมซ้ำไม่ทำให้ observer วนเพราะเช็คก่อน)
    const obs = new MutationObserver(() => { if (document.title !== title) document.title = title; });
    obs.observe(document.head, { childList: true, subtree: true, characterData: true });
    return () => obs.disconnect();
  }, [title]);
}

export function PageGuards() {
  const router = useRouter();
  const { ask, confirmNode } = useConfirm();
  const count = useSyncExternalStore(subscribe, snapshot, () => 0);

  // ปิดแท็บ / รีเฟรช
  useEffect(() => {
    if (count === 0) return;
    const onBefore = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ""; };
    window.addEventListener("beforeunload", onBefore);
    return () => window.removeEventListener("beforeunload", onBefore);
  }, [count]);

  // ปุ่มย้อนกลับของมือถือ
  const dirty = count > 0;
  useEffect(() => {
    if (!dirty) return;
    return addBackLayer({
      level: 0,
      onBack: () => {
        void ask({
          title: "ออกจากหน้านี้โดยยังไม่บันทึก?",
          detail: unsavedDetail([...dirtyMap.values()]),
          confirmText: "ออกจากหน้านี้",
          cancelText: "อยู่ต่อ",
        }).then((ok) => {
          if (!ok) return;
          dirtyMap.clear();
          emit();
          window.history.back();
        });
      },
    });
  }, [dirty, ask]);

  // กดลิงก์ในแอปไปหน้าอื่น
  useEffect(() => {
    if (count === 0) return;
    const onClick = (e: MouseEvent) => {
      const a = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!a) return;
      const to = leaveGuard(
        {
          href: a.getAttribute("href"),
          target: a.getAttribute("target"),
          download: a.hasAttribute("download"),
          modified: e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey,
          origin: window.location.origin,
          pathname: window.location.pathname,
        },
        dirtyMap.size > 0,
      );
      if (!to) return;
      e.preventDefault();
      e.stopPropagation();
      void ask({
        title: "ออกจากหน้านี้โดยยังไม่บันทึก?",
        detail: unsavedDetail([...dirtyMap.values()]),
        confirmText: "ออกจากหน้านี้",
        cancelText: "อยู่ต่อ",
      }).then((ok) => {
        if (!ok) return;
        dirtyMap.clear();
        emit();
        router.push(to as Route);
      });
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, [count, ask, router]);

  // ล้อเมาส์บนช่องตัวเลขที่โฟกัสอยู่
  useEffect(() => {
    const onWheel = () => {
      const el = document.activeElement;
      if (el instanceof HTMLInputElement && el.type === "number") el.blur();
    };
    document.addEventListener("wheel", onWheel, { passive: true });
    return () => document.removeEventListener("wheel", onWheel);
  }, []);

  // D238 — เข้าช่องตัวเลข = เลือกเลขเดิมทั้งช่อง
  useEffect(() => {
    /** ช่องที่โฟกัสค้างอยู่ตอนสลับไปหน้าต่างอื่น — กลับมาต้องพิมพ์ต่อได้ ไม่ใช่ทับของที่พิมพ์ค้าง */
    let away: EventTarget | null = null;
    /** ช่องที่เพิ่งถูกคลิกเข้าครั้งแรก — คลิกซ้ำในช่องเดิม = วางเคอร์เซอร์แก้ทีละหลักได้ตามปกติ */
    let fresh: EventTarget | null = null;
    const amount = (t: EventTarget | null) => (t instanceof HTMLInputElement && isAmountField(t) ? t : null);
    const onFocusIn = (e: FocusEvent) => {
      const el = amount(e.target);
      const back = away === e.target;
      away = null;
      if (el && !back) el.select();
    };
    const onFocusOut = (e: FocusEvent) => {
      // ช่องยังเป็น activeElement ทั้งที่หลุดโฟกัส = ผู้ใช้สลับหน้าต่าง ไม่ได้ออกจากช่อง
      away = document.activeElement === e.target ? e.target : null;
    };
    const onDown = (e: PointerEvent) => { fresh = document.activeElement === e.target ? null : e.target; };
    // เบราว์เซอร์วางเคอร์เซอร์หลัง focusin (การเลือกหาย) ⇒ เลือกอีกครั้งตอน click · ลากคลุมเองไว้แล้วไม่ยุ่ง
    const onClick = (e: MouseEvent) => {
      const el = fresh === e.target ? amount(e.target) : null;
      fresh = null;
      if (el && !window.getSelection()?.toString()) el.select();
    };
    document.addEventListener("focusin", onFocusIn);
    document.addEventListener("focusout", onFocusOut);
    document.addEventListener("pointerdown", onDown, true);
    document.addEventListener("click", onClick);
    return () => {
      document.removeEventListener("focusin", onFocusIn);
      document.removeEventListener("focusout", onFocusOut);
      document.removeEventListener("pointerdown", onDown, true);
      document.removeEventListener("click", onClick);
    };
  }, []);

  return <>{confirmNode}</>;
}
