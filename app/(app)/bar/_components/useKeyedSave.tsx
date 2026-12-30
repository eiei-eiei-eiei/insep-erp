"use client";

/**
 * D248 — บันทึกแบบมีรหัสประจำฟอร์ม (รับของเข้า · ของเสีย): สัญญาณหลุดก่อนได้คำตอบแล้วกดซ้ำ ระบบต้องไม่บันทึกซ้ำ
 *
 * · ได้คำตอบว่าสำเร็จ = ฟอร์มถัดไปได้รหัสใหม่
 * · ได้คำตอบว่าไม่สำเร็จ = ไม่มีอะไรเข้า แก้แล้วกดใหม่ได้
 * · 🚨 **ไม่ได้คำตอบ = ไม่รู้ว่าเข้าหรือยัง** (`unsure`) ⇒ ฟอร์มต้องล็อกไว้แล้วส่งชุดเดิมซ้ำเท่านั้น
 *   แก้ตัวเลขแล้วส่งด้วยรหัสเดิม = ระบบตอบว่าเคยรับแล้วแต่ของที่แก้ไม่เข้า · ใช้รหัสใหม่ = อาจเข้าสองรอบ
 */
import { useCallback, useRef, useState } from "react";
import { isOldTabError, OLD_TAB_TEXT } from "@/lib/shared/oldTab";

type Res = { ok: boolean; error?: string; data?: unknown };

export const UNSURE_TEXT = "ไม่ได้คำตอบจากระบบ (สัญญาณหลุด) — กดส่งอีกครั้งได้ ระบบไม่บันทึกซ้ำ";

// crypto.randomUUID ใช้ไม่ได้บน http (เปิดจากมือถือในวง LAN ตอนพัฒนา)
const newKey = () => [Date.now(), ...crypto.getRandomValues(new Uint32Array(3))].map((n) => n.toString(36)).join("-");

export function useKeyedSave() {
  const key = useRef("");
  const waiting = useRef(false);
  const [unsure, setUnsureState] = useState(false);
  const setUnsure = (v: boolean) => { waiting.current = v; setUnsureState(v); };

  const send = useCallback(async (fn: (key: string) => Promise<Res>): Promise<Res> => {
    key.current ||= newKey();
    let r: Res;
    try {
      r = await fn(key.current);
    } catch (e) {
      // D250 — แท็บเก่า: คำสั่งรอบนี้ไม่ถูกทำ จึงไม่ต้องล็อกฟอร์ม (แต่ถ้าล็อกอยู่แล้วจากรอบที่เน็ตหลุด ให้ล็อกต่อ)
      if (isOldTabError(e)) return { ok: false, error: OLD_TAB_TEXT };
      setUnsure(true);
      return { ok: false, error: UNSURE_TEXT };
    }
    if (r.ok) {
      key.current = "";
      setUnsure(false);
    }
    // ส่งซ้ำแล้วได้ error (เช่น หมดเวลาเข้าสู่ระบบ) ยังไม่ได้บอกว่ารอบแรกเข้าไหม — ล็อกต่อ
    return r;
  }, []);
  /** ทิ้งฟอร์มที่ยังไม่รู้ผล เริ่มใหม่ (ผู้เรียกต้องถามยืนยันก่อน) */
  const reset = useCallback(() => { key.current = ""; setUnsure(false); }, []);
  return { send, unsure, reset };
}

/** ป้ายใต้ฟอร์มที่ล็อกอยู่เพราะยังไม่รู้ผล */
export function UnsureNote() {
  return <p role="status" className="mt-3 rounded-lg bg-warn-bg px-3 py-2 text-sm text-warn">{UNSURE_TEXT}</p>;
}
