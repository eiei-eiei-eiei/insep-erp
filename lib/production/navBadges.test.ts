import { describe, expect, it } from "vitest";
import type { BadgeDb } from "@/lib/shared/navBadges";
import { shiftDay } from "@/lib/shared/periodRange";
import { productionBadges } from "./navBadges";

type Row = Record<string, unknown>;
/** ฐานจำลองเท่าที่ตัวอ่านใช้: eq/in กรองจริง */
function fake(tables: Record<string, Row[]>, fail: string[] = []) {
  const from = (t: string) => {
    let rows = tables[t] ?? [];
    const q: Record<string, unknown> = {};
    const keep = (f: (r: Row) => boolean) => { rows = rows.filter(f); return q; };
    Object.assign(q, {
      select: () => q, order: () => q, eq: (k: string, v: unknown) => keep((r) => r[k] === v), in: (k: string, v: unknown[]) => keep((r) => v.includes(r[k])), gte: (k: string, v: string) => keep((r) => String(r[k]) >= v),
      range: (a: number, b: number) => ({ then: (ok: (r: unknown) => unknown) => Promise.resolve(fail.includes(t) ? { data: null, count: null, error: { message: "boom" } } : { data: rows.slice(a, b + 1), count: rows.length, error: null }).then(ok) }),
    });
    return q;
  };
  return { from } as unknown as BadgeDb;
}
const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Bangkok" }).format(new Date());
const ago = (n: number) => shiftDay(today, -n);
const r = (batch: string, x: Row = {}): Row => ({ entity_id: "E1", batch, ...x });
const read = (t: Record<string, Row[]>, fail?: string[], role: "main" | "viewer" = "main") => productionBadges(fake(t, fail), "E1", role);

describe("เลขแดงแอปผลิต (D251)", () => {
  it("ยังหมัก + วันนี้ไม่ได้จด = นับ · หลายถังนับครั้งเดียว · กิจการอื่นไม่นับ", async () => {
    expect(await read({ log_ferment: [r("1/69"), r("1/69"), r("2/69"), { entity_id: "E2", batch: "3/69" }], log_ferment_monitor: [r("1/69", { measure_date: "2026-01-01" })] })).toEqual({ monitor: 2 });
  });
  it("จดวันนี้แล้ว / ปิดแล้ว / รินแล้ว / เริ่มกลั่นแล้ว = ไม่นับ", async () => {
    expect(await read({
      log_ferment: ["read", "closed", "drawn", "pot", "due"].map((b) => r(b)),
      log_ferment_monitor: [r("read", { measure_date: today })], log_distill: [r("closed")], log_ferment_draw: [r("drawn")], log_distill_run: [r("pot", { is_redistill: false })],
    })).toEqual({ monitor: 1 });
  });
  it("เงียบเกิน 60 วัน = ไม่นับ · หลายถังใช้วันแรกสุด · หมักนานแต่ยังจดอยู่ = นับ", async () => {
    expect(await read({
      log_ferment: [r("old", { ferment_date: ago(61) }), r("edge", { ferment_date: ago(60) }), r("two", { ferment_date: ago(5) }), r("two", { ferment_date: ago(90) }), r("long", { ferment_date: ago(200) })],
      log_ferment_monitor: [r("old", { measure_date: ago(61) }), r("long", { measure_date: ago(3) })],
    })).toEqual({ monitor: 2 });
  });
  it("แถวของกลั่นซ้ำชื่อเดียวกันไม่ทำให้ batch หายจากการนับ", async () => {
    expect(await read({ log_ferment: [r("a")], log_distill_run: [r("a", { is_redistill: true })] })).toEqual({ monitor: 1 });
  });
  it("ไม่มีงาน = 0 · batch เกิน 1,000 แถว และเกิน 1 ชุดชื่อ นับครบ", async () => {
    expect(await read({})).toEqual({ monitor: 0 });
    expect(await read({ log_ferment: Array.from({ length: 1250 }, (_, i) => r(`${i}/69`)) })).toEqual({ monitor: 1250 });
  });
  it("🚨 อ่านตารางไหนไม่ได้ = null ไม่ใช่ 0/ตัวเลขเกินจริง", async () => {
    for (const t of ["log_ferment", "log_distill", "log_ferment_draw", "log_distill_run", "log_ferment_monitor"]) expect(await read({ log_ferment: [r("a")] }, [t]), t).toEqual({ monitor: null });
  });
  it("จดค่าไม่ได้ (viewer) = ไม่ขึ้นเลข", async () => {
    expect(await read({ log_ferment: [r("a")] }, [], "viewer")).toEqual({});
  });
});
