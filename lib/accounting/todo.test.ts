import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { bangkokDateISO } from "@/lib/shared/datetime";
import type { BadgeDb } from "@/lib/shared/navBadges";
import { accountingBadges } from "./navBadges";
import { readTodo } from "./todo";
import { todoRows } from "./todoRows";

type Row = Record<string, unknown>;
/** ฐานจำลองเท่าที่ตัวนับใช้ — กรองจริง (รวม or แบบ >= เฉพาะที่ใช้) */
function fake(tables: Record<string, Row[]>, fail: string[] = []) {
  const from = (t: string) => {
    let rows = tables[t] ?? [];
    const keep = (f: (r: Row) => boolean) => { rows = rows.filter(f); return q; };
    const q: Record<string, unknown> = {
      select: () => q, order: () => q, eq: (k: string, v: unknown) => keep((r) => r[k] === v),
      not: (k: string) => keep((r) => r[k] != null), lt: (k: string, v: string) => keep((r) => r[k] != null && String(r[k]) < v), gt: (k: string, v: number) => keep((r) => Number(r[k]) > v),
      or: (s: string) => { const c = s.split(",").map((x) => x.split(".gte.")); return keep((r) => c.some(([k, v]) => r[k] != null && String(r[k]) >= v)); },
      range: (a: number, b: number) => ({ then: (ok: (r: unknown) => unknown) => Promise.resolve(fail.includes(t) ? { data: null, count: null, error: { message: "boom" } } : { data: rows.slice(a, b + 1), count: rows.length, error: null }).then(ok) }),
    };
    return q;
  };
  return { from } as unknown as BadgeDb;
}
const T = "2026-12-30";
const tx = (id: string, o: Row = {}): Row => ({ tx_id: id, entity_id: "E1", status: "ปกติ", type: "รายจ่าย", ap_ar_status: null, transaction_date: "2026-12-10", settled_on: null, tax_invoice_date: null, due_date: null, wht_amount: 0, net_amount: 100, ...o });
const read = (transactions: Row[], certs: Row[] = [], e = "E1") => readTodo(fake({ transactions, wht_certificates: certs }), e, T);

describe("งานที่รออยู่ของบัญชี (D251)", () => {
  it("เกินกำหนด: เลยวันเท่านั้น — วันนี้/ยังไม่ถึง/ไม่ได้ตั้ง/ชำระแล้ว/ยกเลิก/กิจการอื่น ไม่นับ", async () => {
    const r = await read([
      tx("late", { ap_ar_status: "AP", due_date: "2026-12-29" }), tx("late-ar", { type: "รายรับ", ap_ar_status: "AR", due_date: "2026-01-05" }),
      tx("today", { ap_ar_status: "AP", due_date: T }), tx("later", { ap_ar_status: "AP", due_date: "2027-01-05" }), tx("nodate", { ap_ar_status: "AP" }),
      tx("paid", { due_date: "2026-12-01" }), tx("void", { status: "ยกเลิก", ap_ar_status: "AP", due_date: "2026-12-01" }), tx("other", { entity_id: "E2", ap_ar_status: "AP", due_date: "2026-12-01" }),
    ]);
    expect([r.pay, r.receive]).toEqual([1, 1]);
  });
  it("50ทวิ: เดือนที่จ่ายจริง (D175) — ใบกำกับเดือนก่อนจ่ายเดือนนี้ = นับ · จ่ายเดือนก่อน/ยังไม่จ่าย/ไม่หัก/ออกแล้ว = ไม่นับ", async () => {
    const w = { wht_amount: 3 };
    const list = [
      tx("now", w), tx("settled", { ...w, transaction_date: "2026-11-20", settled_on: "2026-12-02", tax_invoice_date: "2026-11-20" }),
      tx("prev", { ...w, transaction_date: "2026-11-20", tax_invoice_date: "2026-12-03" }), tx("unpaid", { ...w, ap_ar_status: "AP" }), tx("none"), tx("done", w), tx("again", w),
    ];
    // ใบที่ยกเลิกแล้ว = บิลกลับเข้าคิว (D180)
    expect((await read(list, [{ tx_ids: ["done"], status: "ปกติ" }, { tx_ids: ["again"], status: "ยกเลิก" }])).wht).toBe(3);
  });
  it("สำรองจ่ายที่ยังไม่เคลีย: นับทั้งฝั่งจ่ายแทนและฝั่งที่ต้องคืน · ทุกกิจการ = ใบละครั้ง", async () => {
    const adv = (id: string, a: string, b: string, s = "รอเบิกคืน") => tx(id, { type: "สำรองจ่าย", entity_id: a, advance_for_entity: b, advance_status: s });
    const list = [adv("a", "E1", "E2"), adv("b", "E2", "E1"), adv("c", "E2", "E3"), adv("d", "E1", "E2", "เคลียแล้ว")];
    expect((await read(list)).advance).toBe(2);
    expect((await read(list, [], "ALL")).advance).toBe(3);
  });
  it("🚨 อ่านไม่ได้ = throw ไม่ใช่ 0", async () => {
    await expect(readTodo(fake({}, ["transactions"]), "E1", T)).rejects.toThrow("boom");
    await expect(readTodo(fake({}, ["wht_certificates"]), "E1", T)).rejects.toThrow("boom");
  });
  it("เลขแดง: apar = เกินกำหนดสองฝั่ง · tax-docs = รอออกเดือนนี้ · อ่านใบไม่ได้ = เฉพาะ tax-docs เป็น null", async () => {
    const today = bangkokDateISO();
    const list = [tx("p", { ap_ar_status: "AP", due_date: "2020-01-01" }), tx("r", { type: "รายรับ", ap_ar_status: "AR", due_date: "2020-01-01" }), tx("w", { wht_amount: 3, transaction_date: today })];
    expect(await accountingBadges(fake({ transactions: list }), "E1", "main")).toEqual({ apar: 2, "tax-docs": 1 });
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await accountingBadges(fake({ transactions: list }, ["wht_certificates"]), "E1", "main")).toEqual({ apar: 2, "tax-docs": null });
    expect(spy).toHaveBeenCalled(); spy.mockRestore();
  });
  it("แถวบนแดชบอร์ด: เฉพาะงานที่มี · ไม่มีงาน = ว่าง", () => {
    expect(todoRows({ wht: 0, pay: 0, receive: 0, advance: 0 })).toEqual([]);
    expect(todoRows({ wht: 2, pay: 1, receive: 0, advance: 0 })).toEqual([{ go: "ap", text: "จ่ายบิลที่เกินกำหนด 1 ใบ" }, { go: "wht", text: "ออก 50ทวิ ของเดือนนี้ 2 ใบ" }]);
  });
});
