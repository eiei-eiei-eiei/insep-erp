import { describe, it, expect } from "vitest";
import { limitFor, loadMoreText, nextStep } from "./loadMore";
import { fetchUpTo } from "./paginate";
import type { FetchPage } from "./paginate";

function fakeTable(n: number, maxRows = 1000): FetchPage<number> {
  const rows = Array.from({ length: n }, (_, i) => i);
  return async (from, to) => ({ data: rows.slice(from, Math.min(to + 1, from + maxRows)) });
}

describe("D202 — โหลดเพิ่ม", () => {
  it("fetchUpTo: ได้ไม่เกิน n แถว + รู้ว่ายังมีต่อ", async () => {
    expect(await fetchUpTo(fakeTable(590), 500)).toMatchObject({ hasMore: true });
    expect((await fetchUpTo(fakeTable(590), 500)).rows).toHaveLength(500);
    expect(await fetchUpTo(fakeTable(590), 1000)).toMatchObject({ hasMore: false });
    expect((await fetchUpTo(fakeTable(590), 1000)).rows).toHaveLength(590);
    // พอดี n = ไม่มีต่อ
    expect(await fetchUpTo(fakeTable(500), 500)).toMatchObject({ hasMore: false });
  });
  it("fetchUpTo: เกิน 1,000 แถว (PostgREST ตัดต่อคำขอ) ยังได้ครบตามที่ขอ + ลำดับถูก", async () => {
    const r = await fetchUpTo(fakeTable(2500), 1500);
    expect(r.rows).toHaveLength(1500);
    expect(r.rows[1499]).toBe(1499);
    expect(r.hasMore).toBe(true);
    const all = await fetchUpTo(fakeTable(2500), 3000);
    expect(all.rows).toHaveLength(2500);
    expect(all.hasMore).toBe(false);
  });
  it("fetchUpTo: อ่านพลาด = throw (ไม่ใช่คืนรายการสั้น)", async () => {
    await expect(fetchUpTo(async () => ({ data: null, error: { message: "boom" } }), 10)).rejects.toThrow("boom");
  });
  it("ข้อความ + จำนวนของปุ่ม", () => {
    expect(loadMoreText(500, 590, true)).toBe("แสดง 500 จาก 590 รายการ");
    expect(loadMoreText(30, null, true)).toBe("แสดง 30 รายการล่าสุด · ยังมีเก่ากว่านี้");
    expect(loadMoreText(30, null, false)).toBe("");
    expect(loadMoreText(590, 590, false)).toBe("");
    expect(nextStep(500, 590, 500)).toBe(90);
    expect(nextStep(500, null, 500)).toBe(500);
  });
  it("เปลี่ยนตัวกรอง = กลับไปเริ่มใหม่", () => {
    expect(limitFor({ key: "a", limit: 1000 }, "a", 500)).toBe(1000);
    expect(limitFor({ key: "a", limit: 1000 }, "b", 500)).toBe(500);
  });
});

describe("D202 — splitMore (+1 แถว)", () => {
  it("ได้เกิน limit = ยังมีต่อ · ไม่เกิน = หมด", async () => {
    const { splitMore } = await import("./loadMore");
    expect(splitMore([1, 2, 3, 4], 3)).toEqual({ rows: [1, 2, 3], hasMore: true });
    expect(splitMore([1, 2, 3], 3)).toEqual({ rows: [1, 2, 3], hasMore: false });
    expect(splitMore([], 3)).toEqual({ rows: [], hasMore: false });
  });
});
