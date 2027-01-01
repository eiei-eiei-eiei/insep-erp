import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { salesBadges } from "./navBadges";
import type { BadgeDb } from "@/lib/shared/navBadges";

type Row = Record<string, unknown>;
/** ฐานจำลองเท่าที่ตัวอ่านใช้: eq/neq/gt/in/not กรองจริง */
function fake(tables: Record<string, Row[]>, fail: string[] = []) {
  const from = (t: string) => {
    let rows = tables[t] ?? [];
    let head = false;
    const q: Record<string, unknown> = {};
    const keep = (f: (r: Row) => boolean) => { rows = rows.filter(f); return q; };
    Object.assign(q, {
      select: (_c: string, o?: { head?: boolean }) => { head = o?.head === true; return q; },
      eq: (k: string, v: unknown) => keep((r) => r[k] === v), neq: (k: string, v: unknown) => keep((r) => r[k] !== v),
      gt: (k: string, v: number) => keep((r) => Number(r[k]) > v), in: (k: string, v: unknown[]) => keep((r) => v.includes(r[k])),
      not: (k: string) => keep((r) => r[k] != null), order: () => q, range: () => q,
      then: (ok: (r: unknown) => unknown) => Promise.resolve(fail.includes(t) ? { data: null, count: null, error: { message: "boom" } } : { data: head ? null : rows, count: rows.length, error: null }).then(ok),
    });
    return q;
  };
  return { from } as unknown as BadgeDb;
}
const day = (n: number) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
const o = (qu_no: string, status: string, outstanding_balance: number, due_date: string | null, x: Row = {}): Row => ({ entity_id: "E1", qu_no, status, outstanding_balance, due_date, dep_due_date: null, ...x });
const read = (t: Record<string, Row[]>, fail?: string[]) => salesBadges(fake(t, fail), "E1", "main");

describe("เลขแดงแอปขาย (D251)", () => {
  it("คลัง = รอคลังจัดส่ง ของกิจการนี้เท่านั้น", async () => {
    const r = await read({ sales_orders: [o("1", "รอคลังจัดส่ง", 0, null), o("2", "รอคลังจัดส่ง", 5, day(9)), o("3", "ปิดการขาย", 0, null), o("4", "รอคลังจัดส่ง", 0, null, { entity_id: "E2" })] });
    expect(r).toEqual({ warehouse: 2, orders: 0 });
  });
  it("ออเดอร์ = ค้างรับเงินเกินกำหนด · ยังไม่ถึงกำหนด/รอตกลง/จ่ายครบ/ปิด/ยกเลิก ไม่นับ", async () => {
    const r = await read({ sales_orders: [
      o("late", "ส่งของแล้วรอชำระเงิน", 100, day(-3)), o("soon", "ส่งของแล้วรอชำระเงิน", 100, day(3)), o("quote", "รอคอนเฟิร์ม", 100, null),
      o("paid", "ส่งของแล้วรอชำระเงิน", 0, day(-3)), o("closed", "ปิดการขาย", 100, day(-3)), o("void", "ยกเลิก", 100, day(-3)),
    ] });
    expect(r.orders).toBe(1);
  });
  it("แบ่งงวด = ดูกำหนดของงวดถัดไปที่ยังไม่จ่าย ไม่ใช่ของออเดอร์", async () => {
    const inst = (qu_no: string, seq: number, due: string) => ({ qu_no, seq, label: "", percent: 50, amount: 50, due_date: due, inv_no: "I", inv_date: day(-20), ship_point: false });
    const r = await read({
      sales_orders: [o("a", "รอรับชำระงวดถัดไป", 50, day(-30)), o("b", "รอรับชำระงวดถัดไป", 50, null)],
      sales_installments: [inst("a", 1, day(-10)), inst("a", 2, day(5)), inst("b", 1, day(-10)), inst("b", 2, day(5))],
      sales_payments: [{ qu_no: "a", seq: 1, installment_seq: 1, tx_id: null }],
    });
    expect(r.orders).toBe(1); // a จ่ายงวด 1 แล้ว งวด 2 ยังไม่ถึง · b งวด 1 เลยกำหนด
  });
  it("🚨 อ่านไม่ได้ = null ไม่ใช่ 0", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await read({}, ["sales_orders"])).toEqual({ warehouse: null, orders: null });
    expect(await read({ sales_orders: [o("a", "ส่งของแล้วรอชำระเงิน", 5, day(-3))] }, ["sales_installments"])).toEqual({ warehouse: 0, orders: null });
    log.mockRestore();
  });
});
