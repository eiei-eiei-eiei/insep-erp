import { describe, expect, it } from "vitest";
import { LOGO_SIZE_ADVICE, LOGO_TARGET, fitWithin, hasTransparency, logoShapeHints, trimBox } from "./logoImage";

/** ภาพ w×h พื้น bg + สี่เหลี่ยมทึบสีดำที่ (x,y,w,h) */
function img(w: number, h: number, bg: [number, number, number, number], r: { x: number; y: number; w: number; h: number }) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4;
    const inside = x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h;
    const c = inside ? [0, 0, 0, 255] : bg;
    d.set(c, i);
  }
  return d;
}

describe("D208 ตัดขอบว่าง", () => {
  it("พื้นโปร่ง: ตัดเหลือตัวโลโก้ + เผื่อ 2 px", () => {
    const d = img(100, 60, [0, 0, 0, 0], { x: 20, y: 10, w: 50, h: 30 });
    expect(hasTransparency(d)).toBe(true);
    expect(trimBox(d, 100, 60, true)).toEqual({ x: 18, y: 8, w: 54, h: 34 });
  });
  it("พื้นขาวทึบ: ตัดขอบขาว", () => {
    const d = img(100, 60, [255, 255, 255, 255], { x: 30, y: 5, w: 10, h: 10 });
    expect(hasTransparency(d)).toBe(false);
    expect(trimBox(d, 100, 60, false)).toEqual({ x: 28, y: 3, w: 14, h: 14 });
  });
  it("🚨 พื้นโปร่ง + ตัวโลโก้สีขาว: ห้ามตัดสีขาวทิ้ง (ตัวหนังสือขาวบนพื้นโปร่ง)", () => {
    const d = img(100, 60, [0, 0, 0, 0], { x: 20, y: 10, w: 50, h: 30 });
    for (let i = 0; i < d.length; i += 4) if (d[i + 3] === 255) d.set([255, 255, 255, 255], i);
    expect(trimBox(d, 100, 60, true)).toEqual({ x: 18, y: 8, w: 54, h: 34 });
  });
  it("ไม่มีอะไรเลย (โปร่งทั้งภาพ) = ทั้งภาพ · เต็มขอบ = ทั้งภาพ", () => {
    expect(trimBox(img(10, 10, [0, 0, 0, 0], { x: 0, y: 0, w: 0, h: 0 }), 10, 10, true)).toEqual({ x: 0, y: 0, w: 10, h: 10 });
    expect(trimBox(img(10, 10, [0, 0, 0, 0], { x: 0, y: 0, w: 10, h: 10 }), 10, 10, true)).toEqual({ x: 0, y: 0, w: 10, h: 10 });
  });
});

describe("D208 ย่อ", () => {
  it("ใหญ่ = ย่อตามสัดส่วนให้อยู่ใน 1200×600", () => {
    expect(fitWithin(4000, 3000)).toEqual({ w: 800, h: 600 });
    expect(fitWithin(4800, 1200)).toEqual({ w: 1200, h: 300 });
  });
  it("เล็ก = ไม่ขยาย (ขยายแล้วแตกเหมือนเดิม)", () => {
    expect(fitWithin(300, 100)).toEqual({ w: 300, h: 100 });
  });
});

describe("D208 คำเตือน", () => {
  it("รูปพอดี + พื้นโปร่ง = ไม่มีคำเตือน", () => {
    expect(logoShapeHints(900, 300, true)).toEqual([]);
    expect(logoShapeHints(400, 400, true)).toEqual([]);
  });
  it("เล็ก · ยาวเกิน 4:1 · แนวตั้ง · พื้นทึบ", () => {
    expect(logoShapeHints(300, 150, true).join()).toMatch(/สูงแค่ 150 px/);
    expect(logoShapeHints(1200, 200, true).join()).toMatch(/ยาว 6\.0:1/);
    expect(logoShapeHints(300, 600, true).join()).toMatch(/แนวตั้ง/);
    expect(logoShapeHints(600, 300, false).join()).toMatch(/พื้นรูปไม่โปร่ง/);
  });
  it("ข้อความแนะนำตรงกับเพดานในโค้ด", () => {
    expect(LOGO_SIZE_ADVICE).toContain(`${LOGO_TARGET.maxW.toLocaleString("en-US")} px`);
    expect(LOGO_SIZE_ADVICE).toContain(`${LOGO_TARGET.maxRatio}:1`);
  });
});
