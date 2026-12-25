/** D239 — card_open: อ่านไม่ได้ต้องเป็น error ห้ามตอบว่า "ยังไม่บันทึก" (การ์ดจะเปิดปุ่มบันทึก) */
import { describe, it, expect, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { registerCardOpen, type CardOpeners } from "./cardOpen";
import type { Ctx } from "./entityDb";

type Res = { data: unknown; error: { message: string } | null };
/** ตารางจำลอง: ทุกคำสั่งต่อท้ายได้ แล้ว await ได้ผลที่กำหนด */
function db(table: Record<string, Res>, rpc: Record<string, Res> = {}) {
  const from = (t: string) => {
    const r = table[t] ?? { data: null, error: { message: "ไม่ควรอ่าน " + t } };
    const q: unknown = new Proxy({}, { get: (_o, k) => (k === "then" ? (ok: (x: Res) => void) => ok(r) : () => q) });
    return q;
  };
  return { from, rpc: async (n: string) => rpc[n] ?? { data: null, error: { message: "ไม่ควรเรียก " + n } } };
}
const ok = (data: unknown): Res => ({ data, error: null });
const bad: Res = { data: null, error: { message: "fetch failed" } };
const KEY = "12345678-abcd";

async function ask(d: ReturnType<typeof db>, args: Record<string, unknown>, access: Record<string, boolean> = {}, open: Partial<CardOpeners> = {}) {
  const server = new McpServer({ name: "t", version: "1" });
  const me = { tenantSlug: "t", currentEntity: "EID99", entities: [{ entity_id: "EID99", name: "x", is_vat: false }], access: { accounting: true, salesWrite: true, barWrite: true, ...access } };
  registerCardOpen(server, { db: d, me, entityDb: () => d } as unknown as Ctx, "ui://x", { bill: async () => ({ v: 1 }), contact: async () => ({ state: "none", ref: null }), ...open });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(b);
  const c = new Client({ name: "t", version: "1" });
  await c.connect(a);
  return (await c.callTool({ name: "card_open", arguments: { tenant_slug: "t", entity_id: "EID99", key: KEY, args: {}, ...args } })) as { isError?: boolean; structuredContent?: Record<string, unknown> };
}
const ent = { my_current_entity: ok("EID99") };

describe("card_open", () => {
  it("บิลบันทึกแล้ว/ยกเลิกแล้ว = คืนแค่สถานะกับเลขที่ ไม่โหลดตัวเลือก", async () => {
    const bill = vi.fn(async () => ({ v: 1 }));
    const r = await ask(db({ transactions: ok({ tx_id: "TR-1", status: "ปกติ" }) }), { kind: "bill" }, {}, { bill });
    expect(r.structuredContent).toEqual({ state: "saved", ref: "TR-1" });
    expect((await ask(db({ transactions: ok({ tx_id: "TR-1", status: "ยกเลิก" }) }), { kind: "bill" }, {}, { bill })).structuredContent).toEqual({ state: "void", ref: "TR-1" });
    expect(bill).not.toHaveBeenCalled();
  });
  it("บิลยังไม่บันทึก = ได้ข้อมูลการ์ดเต็มมาด้วย · โหลดไม่ได้ = error", async () => {
    expect((await ask(db({ transactions: ok(null) }), { kind: "bill" })).structuredContent).toEqual({ state: "none", ref: null, card: { v: 1 } });
    expect((await ask(db({ transactions: ok(null) }), { kind: "bill" }, {}, { bill: async () => "อ่านหมวดไม่สำเร็จ" })).isError).toBe(true);
  });
  it.each([
    ["bill", { kind: "bill" }, db({ transactions: bad })],
    ["pos", { kind: "pos", key: "2026-12-25T01:00:00Z", args: { customer_id: "C", total: 1 } }, db({ sales_orders: bad }, ent)],
    ["bar_receive", { kind: "bar_receive" }, db({}, { ...ent, fn_bar_card_status: bad })],
    ["bar_bill", { kind: "bar_bill", key: "BS-1" }, db({ bar_sale: bad }, ent)],
    ["bar_bill หาไม่เจอ", { kind: "bar_bill", key: "BS-1" }, db({ bar_sale: ok(null) }, ent)],
    ["กรองล็อตหาไม่เจอ", { kind: "bar_prep", args: { batch_id: "P-1" } }, db({ bar_prep_batch: ok(null) }, ent)],
    ["อ่านกิจการไม่ได้", { kind: "bar_count" }, db({}, { my_current_entity: bad })],
    ["รหัสสั้น", { kind: "bill", key: "x" }, db({ transactions: ok(null) })],
    ["คนละลูกค้า", { kind: "bill", tenant_slug: "y" }, db({ transactions: ok(null) })],
  ])("🚨 %s: อ่านไม่ได้ = error ไม่ใช่ 'ยังไม่บันทึก'", async (_n, args, d) => {
    const r = await ask(d, args);
    expect(r.isError).toBe(true);
    expect(r.structuredContent).toBeUndefined();
  });
  it("ไม่มีสิทธิ์โมดูลของการ์ด = error", async () => {
    expect((await ask(db({ transactions: ok(null) }), { kind: "bill" }, { accounting: false })).isError).toBe(true);
    expect((await ask(db({}, ent), { kind: "bar_count" }, { barWrite: false })).isError).toBe(true);
  });
  it("บิลบาร์/ล็อต: เปิดอยู่ = ใช้การ์ดต่อได้ · ปิดแล้ว = เลขที่ · ยกเลิก = void", async () => {
    for (const [status, want] of [["เปิดอยู่", { state: "none", ref: null }], ["ปกติ", { state: "saved", ref: "BS-1" }], ["ยกเลิก", { state: "void", ref: "BS-1" }]] as const)
      expect((await ask(db({ bar_sale: ok({ status }) }, ent), { kind: "bar_bill", key: "BS-1" })).structuredContent).toEqual(want);
  });
  it("ขายหน้าร้าน: ออเดอร์ที่ถูกยกเลิก = void (การ์ดเดิมขายซ้ำไม่ได้)", async () => {
    const a = { kind: "pos", key: "2026-12-25T01:00:00Z", args: { customer_id: "C", total: 1 } };
    expect((await ask(db({ sales_orders: ok([{ order_no: "ORD-1", qu_no: "QU-1", status: "ยกเลิก" }]) }, ent), a)).structuredContent).toEqual({ state: "void", ref: "ORD-1" });
    expect((await ask(db({ sales_orders: ok([]) }, ent), a)).structuredContent).toEqual({ state: "none", ref: null });
  });
});
