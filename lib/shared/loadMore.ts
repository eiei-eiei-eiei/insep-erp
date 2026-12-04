/**
 * lib/shared/loadMore — ปุ่ม "โหลดเพิ่ม" ของทุกรายการที่มีเพดานการแสดง (D202)
 *
 * ผู้ใช้สั่ง (2026-12-04): ทุกจุดที่แสดงแค่ N รายการ ต้องกดโหลดเพิ่มได้จนครบ
 * ★ ตรรกะอยู่ที่นี่ (มีเทส) · ตัวจอ = `LoadMore` ใน loadMoreButton.tsx · hook = `useLoadMore`
 */

/** ประโยคบอกจำนวนที่แสดง · total = null เมื่อไม่ได้นับทั้งหมด (รู้แค่ว่ายังมีต่อ) */
export function loadMoreText(shown: number, total: number | null, hasMore: boolean, unit = "รายการ"): string {
  const n = (x: number) => x.toLocaleString("en-US");
  if (total != null && total > shown) return `แสดง ${n(shown)} จาก ${n(total)} ${unit}`;
  if (hasMore) return `แสดง ${n(shown)} ${unit}ล่าสุด · ยังมีเก่ากว่านี้`;
  return "";
}

/** ปุ่มควรโหลดอีกกี่รายการ (ไม่เกินที่เหลือเมื่อรู้ยอดรวม) */
export function nextStep(shown: number, total: number | null, step: number): number {
  if (total == null) return step;
  return Math.max(0, Math.min(step, total - shown));
}

/** limit ของรอบถัดไป — กลับไปค่าเริ่มเมื่อตัวกรองเปลี่ยน (key ไม่ตรง) */
export function limitFor(state: { key: string; limit: number }, key: string, step: number): number {
  return state.key === key ? state.limit : step;
}

/**
 * จำนวนต่อครั้งของรายการที่มีปุ่มโหลดเพิ่ม (ใช้ทั้ง server และจอ — ค่าเดียวกันเสมอ)
 * ★ ค่าเดิมก่อน D202 ทุกตัว (ไม่เปลี่ยนว่าหน้าแรกโชว์กี่รายการ แค่กดดูต่อได้)
 */
export const LIST_STEP = {
  syncHistory: 200,
  barItemHistory: 100,
  barCustomerSales: 50,
  prodRecent: 30,
  prodFerments: 80,
  closedBatches: 20,
  batchBoardRows: 400,
  redistillLots: 50,
} as const;

/** จอขอ `limit + 1` แถว → ตัดเหลือ limit + รู้ว่ายังมีต่อไหม (รายการที่ไม่ได้นับยอดรวม) */
export function splitMore<T>(rows: readonly T[], limit: number): { rows: T[]; hasMore: boolean } {
  return { rows: rows.slice(0, limit), hasMore: rows.length > limit };
}
