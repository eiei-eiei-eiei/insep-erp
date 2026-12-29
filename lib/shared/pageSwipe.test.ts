/** D247 — กติกาปัดเปลี่ยนหมวด · ดึงลงโหลดใหม่ */
import { describe, expect, it } from "vitest";
import { pageOffset, pageSettle, pullFires, pullHeight, REFRESH_AFTER_MS, wantsRefresh } from "./pageSwipe";

describe("ปัดเปลี่ยนหน้า", () => {
  const p = (x: Partial<Parameters<typeof pageSettle>[0]>) => pageSettle({ dx: 0, v: 0, width: 300, prev: true, next: true, ...x });
  it("ลากไกลพอ หรือสะบัด = ไป · นิดเดียว = กลับ", () => {
    expect(p({ dx: -120 })).toBe(1);
    expect(p({ dx: 120 })).toBe(-1);
    expect(p({ dx: -40 })).toBe(0);
    expect(p({ dx: -40, v: -0.8 })).toBe(1);
    expect(p({ dx: -10, v: -0.8 })).toBe(0);
  });
  it("ลากไปแล้วสะบัดกลับ = เปลี่ยนใจ · สุดทางแล้วไม่ไป", () => {
    expect(p({ dx: -150, v: 0.6 })).toBe(0);
    expect(p({ dx: -200, next: false })).toBe(0);
    expect(p({ dx: 200, prev: false })).toBe(0);
  });
  it("สุดทาง = หนืด", () => {
    expect(pageOffset(-80, { prev: true, next: false })).toBe(-20);
    expect(pageOffset(-80, { prev: false, next: true })).toBe(-80);
  });
});
describe("ดึงลง / กลับเข้าแอป", () => {
  it("ดึงขึ้นไม่นับ · มีเพดาน · ต้องดึงเกินระยะ", () => {
    expect(pullHeight(-50)).toBe(0);
    expect(pullHeight(1000)).toBe(96);
    expect(pullFires(pullHeight(60))).toBe(false);
    expect(pullFires(pullHeight(140))).toBe(true);
  });
  it("เพิ่งโหลดไป = ไม่โหลดซ้ำ · จอไม่ได้เปิดอยู่ = ไม่โหลด", () => {
    expect(wantsRefresh({ visible: true, now: REFRESH_AFTER_MS, loadedAt: 0 })).toBe(true);
    expect(wantsRefresh({ visible: true, now: 5000, loadedAt: 0 })).toBe(false);
    expect(wantsRefresh({ visible: false, now: 1e9, loadedAt: 0 })).toBe(false);
  });
});
