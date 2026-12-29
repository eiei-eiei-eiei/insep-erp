import { describe, expect, it } from "vitest";
import { countGrades, picksPerNight, tonightPicks, type CountPlanRow } from "./countPlan";

/** golden B34 (D248) — คืนนี้ควรนับตัวไหน */
const DAY = 86_400_000;
const T0 = Date.parse("2026-12-30T00:00:00Z");
const iso = (ms: number) => new Date(ms).toISOString();
const row = (itemId: string, o: Partial<CountPlanRow> = {}): CountPlanRow => ({ itemId, used: 10, lastBefore: null, counted: null, qtyStart: 100, ...o });

describe("ชั้นของวัตถุดิบ", () => {
  it("A = 70% แรกของมูลค่าที่หมุน · B ถึง 90% · C ที่เหลือ", () => {
    const g = countGrades([
      { itemId: "a", cost: 10, used: 50, qty: 20 }, // 700
      { itemId: "b", cost: 1, used: 100, qty: 100 }, // 200
      { itemId: "c", cost: 1, used: 50, qty: 50 }, // 100
    ]);
    expect([g.get("a"), g.get("b"), g.get("c")]).toEqual(["A", "B", "C"]);
  });
  it("ใช้อยู่แต่ยังไม่รู้ทุน = B (ไม่รู้ราคา ≠ ของถูก) · ไม่รู้ทุนและไม่ได้ใช้ = C", () => {
    const g = countGrades([{ itemId: "x", cost: 0, used: 5, qty: 5 }, { itemId: "y", cost: 0, used: 0, qty: 5 }, { itemId: "z", cost: 9, used: 9, qty: 9 }]);
    expect([g.get("x"), g.get("y"), g.get("z")]).toEqual(["B", "C", "A"]);
  });
});

describe("รายชื่อคืนนี้", () => {
  it("คืนละ 1 ใน 7 · อย่างน้อย 5 · ไม่เกิน 15 · ของน้อยกว่า 5 = ทั้งหมด", () => {
    expect([3, 5, 20, 42, 100, 105, 400].map(picksPerNight)).toEqual([3, 5, 5, 6, 15, 15, 15]);
  });
  it("ไม่เอาตัวที่เลิกใช้ และตัวที่ยอด 0 ไม่เคยใช้ · ยอดติดลบ/ใช้อยู่แต่หมด ต้องอยู่", () => {
    const items = ["a", "b", "c", "d"].map((itemId) => ({ itemId, costPerUnit: 1, active: itemId !== "a" }));
    const got = tonightPicks(items, [row("a"), row("b", { qtyStart: 0, used: 0 }), row("c", { qtyStart: 0, used: 3 }), row("d", { qtyStart: -5, used: 0 })], T0);
    expect(got.map((p) => p.itemId).sort()).toEqual(["c", "d"]);
  });
  it("เหตุผลอ่านรู้เรื่อง และไม่มีตัวเลขเงิน", () => {
    const items = [{ itemId: "gin", costPerUnit: 99.5 }, { itemId: "salt", costPerUnit: 0.01 }];
    const got = tonightPicks(items, [row("gin", { lastBefore: iso(T0 - 9 * DAY) }), row("salt")], T0);
    expect(new Map(got.map((p) => [p.itemId, p.why]))).toEqual(new Map([["gin", "ตัวหลักของร้าน · ไม่ได้นับ 9 วัน"], ["salt", "ยังไม่เคยนับ"]]));
    expect(JSON.stringify(got)).not.toContain("99.5");
  });
  it("นับไปแล้วระหว่างคืน = รายชื่อเดิม (ดูแค่ก่อนเริ่มวันขาย)", () => {
    const items = Array.from({ length: 30 }, (_, i) => ({ itemId: `i${i}`, costPerUnit: i }));
    const before = items.map((i) => row(i.itemId));
    const after = before.map((r, i) => ({ ...r, counted: i % 2 ? iso(T0 + 3_600_000) : null }));
    expect(tonightPicks(items, after, T0)).toEqual(tonightPicks(items, before, T0));
  });

  it("🚩 จำลอง 120 ตัว 60 คืน: ทุกตัวถูกนับครบ และตัวหลักถูกนับถี่กว่า", () => {
    const n = 120;
    const items = Array.from({ length: n }, (_, i) => ({ itemId: `i${String(i).padStart(3, "0")}`, costPerUnit: 1000 / (i + 1) }));
    const last = new Map<string, number>();
    const times = new Map<string, number[]>();
    for (let night = 0; night < 60; night++) {
      const t = T0 + night * DAY;
      const plan = items.map((i) => row(i.itemId, { lastBefore: last.has(i.itemId) ? iso(last.get(i.itemId)!) : null }));
      for (const p of tonightPicks(items, plan, t)) {
        last.set(p.itemId, t + 3_600_000);
        times.set(p.itemId, [...(times.get(p.itemId) ?? []), night]);
      }
    }
    expect(times.size).toBe(n);
    // นับครบทุกตัวภายใน 2 สัปดาห์แรก
    expect(Math.max(...[...times.values()].map((t) => t[0]))).toBeLessThan(14);
    // ไม่มีตัวไหนถูกทิ้งเกิน 40 คืนหลังจากนั้น
    for (const [id, t] of times) for (let k = 1; k <= t.length; k++) expect((t[k] ?? 60) - t[k - 1], id).toBeLessThan(40);
    expect(times.get("i000")!.length).toBeGreaterThan(times.get("i119")!.length);
  });
});
