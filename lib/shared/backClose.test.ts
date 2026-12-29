import { describe, expect, it } from "vitest";
import { createBackStack, topLayer, type Watcher } from "./backClose";

/** D244 — ปุ่มย้อนกลับของมือถือ: ปิดชั้นบนสุดทีละชั้น */
function fake() {
  const made: (Watcher & { dead: boolean })[] = [];
  const stack = createBackStack(() => {
    const w = { onclose: null as (() => void) | null, dead: false, destroy() { w.dead = true; } };
    made.push(w);
    return w;
  });
  const alive = () => made.filter((w) => !w.dead);
  /** กดปุ่มย้อนกลับ 1 ครั้ง — เบราว์เซอร์ใช้ watcher แล้วทิ้ง · คืน false = ไม่มีใครดัก (หน้าจะถอยจริง) */
  const back = () => {
    const w = alive().at(-1);
    if (!w) return false;
    w.dead = true;
    w.onclose?.();
    return true;
  };
  return { stack, alive, back };
}

describe("createBackStack", () => {
  it("ป๊อปอัพซ้อน 2 ชั้น → กดทีละครั้ง ปิดทีละชั้นจากบน แล้วครั้งถัดไปหน้าถอยจริง", () => {
    const f = fake();
    const log: string[] = [];
    const dropA = f.stack.add({ level: 1, onBack: () => { log.push("a"); dropA(); } });
    const dropB = f.stack.add({ level: 1, onBack: () => { log.push("b"); dropB(); } });
    expect(f.back()).toBe(true);
    expect(log).toEqual(["b"]);
    expect(f.back()).toBe(true);
    expect(log).toEqual(["b", "a"]);
    expect(f.back()).toBe(false);
  });

  it("🚨 ฟอร์มยังไม่บันทึก (ชั้นหน้า) ลงชื่อทีหลังป๊อปอัพ → ป๊อปอัพยังรับก่อน", () => {
    const f = fake();
    const log: string[] = [];
    const drop = f.stack.add({ level: 1, onBack: () => { log.push("popup"); drop(); } });
    f.stack.add({ level: 0, onBack: () => log.push("page") });
    f.back();
    f.back();
    expect(log).toEqual(["popup", "page"]);
  });

  it("ชั้นที่ไม่ยอมปิด (กำลังบันทึก) → ดักต่อ ไม่หลุดออกจากหน้า", () => {
    const f = fake();
    let n = 0;
    f.stack.add({ level: 1, onBack: () => { n++; } });
    expect(f.back() && f.back() && f.back()).toBe(true);
    expect(n).toBe(3);
  });

  it("มี watcher ได้ทีละตัว (เบราว์เซอร์รวมกลุ่มตัวที่สร้างติดกัน) · ปิดครบแล้วไม่เหลือค้าง", () => {
    const f = fake();
    const a = f.stack.add({ level: 1, onBack: () => {} });
    const b = f.stack.add({ level: 1, onBack: () => {} });
    expect(f.alive()).toHaveLength(1);
    a(); b(); b();
    expect(f.alive()).toHaveLength(0);
    expect(f.back()).toBe(false);
  });

  it("อุปกรณ์ที่ไม่รองรับ (make คืน null) → ไม่พัง", () => {
    const s = createBackStack(() => null);
    expect(() => s.add({ level: 1, onBack: () => {} })()).not.toThrow();
    expect(topLayer([])).toBeNull();
  });
});
