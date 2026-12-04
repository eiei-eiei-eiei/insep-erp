"use client";

/**
 * ปุ่ม "โหลดเพิ่ม" ตัวเดียวทั้งแอป (D202) — ตรรกะใน `loadMore.ts`
 * ใช้คู่กับ `useLoadMore(step, key)`: key = ตัวกรองทั้งหมดของรายการนั้น (เปลี่ยนตัวกรอง = กลับไปเริ่มที่ step)
 */
import { useState } from "react";
import { Button } from "./page";
import { limitFor, loadMoreText, nextStep, splitMore } from "./loadMore";

export function useLoadMore(step: number, key = "") {
  const [s, setS] = useState({ key, limit: step });
  const limit = limitFor(s, key, step);
  return { limit, step, more: () => setS({ key, limit: limit + step }) };
}

export function LoadMore({
  shown, total = null, hasMore, step, onMore, pending = false, unit = "รายการ",
}: {
  shown: number;
  total?: number | null;
  hasMore: boolean;
  step: number;
  onMore: () => void;
  pending?: boolean;
  unit?: string;
}) {
  const more = total != null ? total > shown : hasMore;
  if (!more) return null;
  const n = nextStep(shown, total, step);
  return (
    <div className="mt-3 flex flex-wrap items-center justify-center gap-3 text-sm">
      <span className="text-faint">{loadMoreText(shown, total, hasMore, unit)}</span>
      <Button onClick={onMore} pending={pending} pendingText="กำลังโหลด…">
        โหลดเพิ่มอีก {n.toLocaleString("en-US")} {unit}
      </Button>
    </div>
  );
}

/**
 * รายการ "ล่าสุด N" ที่กดโหลดเพิ่มได้ (ลิสต์ใต้ฟอร์มบันทึก ฯลฯ) — ขอ limit+1 แถวเพื่อรู้ว่ายังมีต่อ (`splitMore`)
 * · `load()` = โหลดซ้ำด้วยจำนวนเดิม (หลังบันทึก/แก้/ลบ) · `more()` = เพิ่มอีก step
 */
export function useRecentList<T>(fetch: (limit: number) => Promise<T[]>, step: number) {
  const [rows, setRows] = useState<T[]>([]);
  const [limit, setLimit] = useState(step);
  const [hasMore, setHasMore] = useState(false);
  const [pending, setPending] = useState(false);
  async function load(lim = limit) {
    setPending(true);
    try {
      const s = splitMore(await fetch(lim + 1), lim);
      setRows(s.rows);
      setHasMore(s.hasMore);
      setLimit(lim);
    } finally {
      setPending(false);
    }
  }
  return { rows, hasMore, pending, step, load, more: () => load(limit + step) };
}
