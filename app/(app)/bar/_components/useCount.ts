"use client";

/**
 * D248 — สมองของหน้านับสต็อกบนมือถือ: สมุดที่นับไว้ (เก็บในเครื่องจนกว่าจะบันทึก) · รายการที่ควรนับคืนนี้ · ตรวจ · บันทึก
 * กติกาอยู่ `lib/bar/countDraft` + `countPlan` · หน้าตาอยู่ `CountPhone` / `CountSheet`
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { BarBoot } from "../data";
import { countAction, countPlanAction } from "../actions";
import {
  countRpcRows, parseBook, reviewCount, savedText,
  type CountBook, type CountEntry, type CountResultRow,
} from "@/lib/bar/countDraft";
import type { TonightPick } from "@/lib/bar/countPlan";
import { countItems } from "@/lib/bar/stockBatch";
import { useRead } from "@/lib/shared/ui";
import { isOldTabError, OLD_TAB_TEXT } from "@/lib/shared/oldTab";
import { showToast } from "@/lib/shared/toast";
import { useScreenEntity } from "@/lib/shared/screenEntityContext";

export type CountPlan = { picks: TonightPick[]; counted: string[] };
const TAG = "bar-count";

export function useCount({ boot, active, onReload }: { boot: BarBoot; active: boolean; onReload: () => Promise<void> }) {
  const { entityId } = useScreenEntity();
  const store = `bar:count:${entityId}`;
  const [book, setBook] = useState<CountBook>({});
  const now = useRef<CountBook>(book);
  const [busy, setBusy] = useState(false);
  /** เก็บลงเครื่องไม่ได้ (พื้นที่เต็ม/โหมดส่วนตัว) — ต้องบอก เพราะปิดหน้าแล้วหาย */
  const [noStore, setNoStore] = useState(false);

  const put = useCallback((next: CountBook) => {
    now.current = next;
    setBook(next);
    try {
      localStorage.setItem(store, JSON.stringify(next));
      setNoStore(false);
    } catch {
      setNoStore(true);
    }
  }, [store]);
  useEffect(() => {
    let raw: string | null = null;
    try { raw = localStorage.getItem(store); } catch { setNoStore(true); }
    const got = parseBook(raw, Date.now());
    now.current = got.book;
    setBook(got.book);
    if (got.expired) showToast({ ok: true, warn: true, tag: TAG, text: `ที่นับค้างไว้เกิน 7 วัน ${got.expired} ตัว ถูกเอาออก — นับใหม่` });
  }, [store]);

  const plan = useRead<CountPlan>(async () => {
    const r = await countPlanAction(entityId, boot.settings.window);
    if (!r.ok) throw new Error(r.error);
    return r.data as CountPlan;
  }, [entityId, active && boot], { skip: !active });

  const items = useMemo(() => countItems(boot.items), [boot.items]);
  const byId = useMemo(() => new Map(items.map((i) => [i.itemId, i])), [items]);
  /** ตัวที่ผ่านแล้ว = อยู่ในสมุด หรือบันทึกการนับไปแล้วในวันขายนี้ (รวมที่เครื่องอื่นนับ) */
  const done = useMemo(() => new Set([...Object.keys(book), ...(plan.data?.counted ?? [])]), [book, plan.data]);

  const setEntry = useCallback((id: string, e: CountEntry | null) => {
    const next = { ...now.current };
    if (e) next[id] = e;
    else delete next[id];
    put(next);
  }, [put]);
  const part = (ids: readonly string[]): CountBook =>
    Object.fromEntries(ids.flatMap((id) => (now.current[id] ? [[id, now.current[id]]] : [])));

  /** ลองคิดกับยอดจริงตอนนี้ (ไม่บันทึก) · โยน error เมื่อถามไม่ได้ */
  async function check(ids: readonly string[]): Promise<CountResultRow[]> {
    const rows = countRpcRows(part(ids), Date.now());
    if (rows.length === 0) return [];
    const r = await countAction(entityId, rows, true);
    if (!r.ok) throw new Error(r.error);
    return (r.data as { rows: CountResultRow[] }).rows;
  }

  const lost = useRef(false);
  async function save(ids: readonly string[]): Promise<boolean> {
    const mine = part(ids);
    const rows = countRpcRows(mine, Date.now());
    if (busy || rows.length === 0) return false;
    setBusy(true);
    try {
      let r: Awaited<ReturnType<typeof countAction>>;
      try {
        r = await countAction(entityId, rows);
      } catch (e) {
        // D250 — แท็บเก่า: รอบนี้ไม่ถูกทำแน่ และกดอีกกี่ครั้งก็ไม่ผ่าน (สมุดที่นับไว้อยู่ในเครื่อง โหลดหน้าใหม่ไม่หาย)
        if (isOldTabError(e)) { showToast({ ok: false, text: OLD_TAB_TEXT }); return false; }
        lost.current = true;
        showToast({ ok: false, tag: TAG, text: "ไม่ได้คำตอบจากระบบ (สัญญาณหลุด) — ที่นับไว้ยังอยู่ครบ กดบันทึกอีกครั้งได้ ยอดไม่เพี้ยน" });
        return false;
      }
      if (!r.ok) {
        showToast({ ok: false, tag: TAG, text: r.error ?? "บันทึกไม่สำเร็จ" });
        return false;
      }
      // รอบก่อนสัญญาณหลุด = อาจเข้าไปแล้วตั้งแต่ตอนนั้น ⇒ รอบนี้ระบบตอบว่า "ตรง" ทุกตัว อย่าเอามาบอกเป็นผลการนับ
      const res = lost.current
        ? { partial: false, text: `บันทึกการนับ ${rows.length} ตัวแล้ว` }
        : savedText(reviewCount(mine, boot.items, (r.data as { rows: CountResultRow[] }).rows));
      lost.current = false;
      // เอาออกเฉพาะที่ส่งไป — ตัวที่แก้ระหว่างรอคำตอบยังต้องอยู่
      put(Object.fromEntries(Object.entries(now.current).filter(([id, e]) => mine[id] !== e)));
      showToast({ ok: true, warn: res.partial, tag: TAG, text: res.text });
      await onReload();
      return true;
    } finally {
      setBusy(false);
    }
  }

  return { boot, items, byId, book, done, plan, busy, noStore, setEntry, check, save };
}
export type Count = ReturnType<typeof useCount>;
