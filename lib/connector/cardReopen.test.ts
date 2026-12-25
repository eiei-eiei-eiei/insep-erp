/**
 * D239 — เปิดแชทเก่าซ้ำ: การ์ดที่บันทึกแล้วเหลือบรรทัดเดียว · การ์ดที่ยังไม่บันทึกใช้ได้เหมือนเดิม
 * ★ รันสคริปต์การ์ดตัวจริงกับ Claude จำลอง (cardHarness.testkit) ไม่ใช่อ่านซอร์ส
 */
import { describe, it, expect } from "vitest";
import { BILL_CARD_HTML } from "./card/billCard.generated";
import { runCard, type ToolCall } from "./cardHarness.testkit";
import { cardAsk, cardMemoryKey, readMemory, readStatus, statusLine, CARD_KINDS } from "./cardStatus";

const KEY = "11111111-2222-3333-4444-555555555555";
const full = {
  v: 1, tenant_slug: "t", tenant_name: "ทดสอบ",
  draft: { entity_id: "EID99", type: "รายจ่าย", transaction_date: "2026-12-25", category: "ค่าน้ำ", account_name: "เงินสด", has_vat: false, items: [{ name: "น้ำแข็งก้อนใหญ่", quantity: 1, unit_price: 100, category: "", job: "" }] },
  entities: [{ entity_id: "EID99", name: "ทดสอบ", is_vat: false }],
  category_chips: ["ค่าน้ำ"], categories_all: ["ค่าน้ำ", "ค่าไฟพิเศษ"], accounts: ["เงินสด", "ธนาคารทดสอบ"], jobs: ["งานเอ"], jobs_required: false, item_categories: [],
  contact: { kind: "none" }, vat_effective: false,
  computed: { base_amount: 100, discount: 0, amount_after_discount: 100, vat_amount: 0, wht_amount: 0, net_amount: 100, before_vat: 100 },
  mismatch: null, used_bill_amounts: false, errors: [], warnings: [], possible_duplicates: [], new_names: [],
};
const light = { ...full, key: KEY, categories_all: [], accounts: [], jobs: [], item_categories: [] };
const count = {
  card: "bar_count", tenant_slug: "t", tenant_name: "ทดสอบ", entity_id: "EID99", entity_name: "บาร์", key: KEY, args: { lines: [] },
  rows: [], changed: 1, same: 0, errors: [], warnings: [], options: [],
};
const pos = {
  card: "pos", tenant_slug: "t", entity_id: "EID99", entity_name: "ทดสอบ", previewed_at: "2026-12-25T01:00:00.000Z", sale_date: "2026-12-25", customer: { id: "C-1", name: "ขาจร" },
  items: [{ menu: "A", quantity: 1 }], lines: [{ name: "A", qty: 1, price: 100, total: 100, stock_left: 5 }], discount: 0, totals: { grand_incl: 100, before_vat: 100, vat: 0, grand_total: 100 },
  is_vat: false, doc_title: "ใบเสร็จ", method: "เงินสด", methods: ["เงินสด"], errors: [], warnings: [],
};
const status = (state: string, ref: string | null, card?: unknown) => ({ structuredContent: { state, ref, ...(card ? { card } : {}) } });
const only = (r: ReturnType<typeof status> | "offline" | { isError: true }) => (c: ToolCall) => { if (c.name !== "card_open") throw new Error("ไม่ควรเรียก " + c.name); return r; };
/** ไม่มีฟอร์ม ไม่มีปุ่มบันทึก ไม่มีรายการสินค้า */
const expectOneLine = (h: string, has: string) => {
  expect(h).toContain(has);
  expect(h).not.toMatch(/class="pri"|<input|<select|class="chip|น้ำแข็ง|data-act="(save|primary|p-sell|edit)"/);
  expect(h.match(/<div/g)?.length).toBe(1);
};

describe("บันทึกแล้ว", () => {
  it("เปิดซ้ำ = บรรทัดเดียวพร้อมเลขที่ · ถาม 1 ครั้ง · เปิดรอบถัดไปไม่ถามเลย", async () => {
    const mem = new Map<string, string>();
    const a = await runCard(BILL_CARD_HTML, light, only(status("saved", "TR-1")), mem);
    expectOneLine(a.html(), "บันทึกแล้ว · TR-1");
    expect(a.calls).toHaveLength(1);
    expect(a.bytes()).toBeLessThan(300);
    const b = await runCard(BILL_CARD_HTML, light, () => { throw new Error("ไม่ควรถาม server"); }, mem);
    expectOneLine(b.html(), "บันทึกแล้ว · TR-1");
    expect(b.calls).toHaveLength(0);
  });
  it("Claude ไม่ให้จำในเครื่อง = ถาม 1 ครั้งทุกรอบ ไม่พัง", async () => {
    for (let i = 0; i < 2; i++) {
      const r = await runCard(BILL_CARD_HTML, light, only(status("saved", "TR-1")), "blocked");
      expectOneLine(r.html(), "บันทึกแล้ว · TR-1");
      expect(r.calls).toHaveLength(1);
    }
  });
  it("การ์ดบาร์และการ์ดขายหน้าร้านใช้กติกาเดียวกัน", async () => {
    expectOneLine((await runCard(BILL_CARD_HTML, count, only(status("saved", null)), new Map())).html(), "บันทึกแล้ว");
    expectOneLine((await runCard(BILL_CARD_HTML, pos, only(status("saved", "ORD-1")), new Map())).html(), "บันทึกแล้ว · ORD-1");
  });
  it("กดบันทึกในการ์ดนี้ → ปิดแล้วเปิดใหม่ = บรรทัดเดียว ไม่ถาม server", async () => {
    const mem = new Map<string, string>();
    const r = await runCard(BILL_CARD_HTML, light, (c) => (c.name === "card_open" ? status("none", null, full) : { structuredContent: { ok: true, tx_id: "TR-9" } }), mem);
    await r.click("primary");
    expect(r.calls.map((c) => c.name)).toEqual(["card_open", "save_bill"]);
    expect(r.calls[1].arguments).toMatchObject({ key: KEY, tenant_slug: "t" });
    const again = await runCard(BILL_CARD_HTML, light, () => { throw new Error("ไม่ควรถาม"); }, mem);
    expectOneLine(again.html(), "TR-9");
  });
});

describe("ยังไม่บันทึก", () => {
  it("ได้ฟอร์มเต็ม + ลิสต์ตัวเลือก ในคำขอเดียว · ไม่จำว่า 'ยังไม่บันทึก'", async () => {
    const mem = new Map<string, string>();
    const r = await runCard(BILL_CARD_HTML, light, only(status("none", null, full)), mem);
    expect(r.calls).toHaveLength(1);
    for (const t of ["น้ำแข็งก้อนใหญ่", "ธนาคารทดสอบ", "งานเอ", 'data-act="primary"']) expect(r.html()).toContain(t);
    expect(mem.size).toBe(0);
  });
  it("การ์ดบาร์ / ขายหน้าร้าน วาดจากข้อมูลเดิม", async () => {
    expect((await runCard(BILL_CARD_HTML, pos, only(status("none", null)), new Map())).html()).toContain('data-act="p-sell"');
    expect((await runCard(BILL_CARD_HTML, count, only(status("none", null)), new Map())).html()).toContain('data-act="save"');
  });
  it("🚨 server ตอบว่ายังไม่บันทึกแต่ไม่ส่งตัวเลือกมา = ยังเปิดไม่ได้", async () => {
    expectOneLine((await runCard(BILL_CARD_HTML, light, only(status("none", null)), new Map())).html(), "ยังเช็กสถานะไม่ได้");
  });
});

describe("ถูกยกเลิกทีหลัง", () => {
  it("บอกตรง ๆ + ไม่มีปุ่มบันทึก", async () => {
    const r = await runCard(BILL_CARD_HTML, light, only(status("void", "TR-1")), new Map());
    expectOneLine(r.html(), "ถูกยกเลิกภายหลัง · TR-1");
  });
  it("จำไว้ว่าบันทึกแล้ว แต่บิลถูกยกเลิกทีหลัง — กดเช็กล่าสุดแล้วบอกตามจริง และจำค่าใหม่", async () => {
    const mem = new Map([[cardMemoryKey(cardAsk(light) as never), JSON.stringify({ state: "saved", ref: "TR-1" })]]);
    const r = await runCard(BILL_CARD_HTML, light, only(status("void", "TR-1")), mem);
    expect(r.html()).toContain("เช็กล่าสุด");
    await r.click("recheck");
    expectOneLine(r.html(), "ถูกยกเลิกภายหลัง");
    expect([...mem.values()][0]).toContain("void");
  });
});

describe("เช็กไม่ได้", () => {
  it.each([["เน็ตหลุด", "offline" as const], ["server ตอบ error", { isError: true as const }], ["คำตอบไม่รู้จัก", status("?", null)]])(
    "🚨 %s = ไม่ขึ้นว่าบันทึกแล้ว ไม่มีปุ่มบันทึก", async (_n, rep) => {
      const mem = new Map<string, string>();
      const r = await runCard(BILL_CARD_HTML, light, only(rep), mem);
      expectOneLine(r.html(), "ยังเช็กสถานะไม่ได้");
      expect(r.html()).not.toContain("บันทึกแล้ว");
      await r.click("primary");
      expect(r.calls).toHaveLength(1);
      expect(mem.size).toBe(0);
    });
  it("กดลองใหม่หลังเน็ตกลับมา = ใช้งานต่อได้", async () => {
    let up = false;
    const r = await runCard(BILL_CARD_HTML, light, () => (up ? status("none", null, full) : "offline"), new Map());
    up = true;
    await r.click("recheck");
    expect(r.html()).toContain('data-act="primary"');
  });
});

describe("cardStatus", () => {
  it("การ์ดบิลรุ่นก่อนไม่มีรหัส = บรรทัดเดียว ไม่ถาม server", async () => {
    const r = await runCard(BILL_CARD_HTML, full, () => { throw new Error("ไม่ควรถาม"); }, new Map());
    expectOneLine(r.html(), "การ์ดเก่า · เช็กในแอป");
  });
  it("ที่จำในเครื่องแยกตามลูกค้าและการ์ด · รับเฉพาะ saved/void", () => {
    const k = (o: object) => cardMemoryKey(cardAsk({ ...light, ...o }) as never);
    expect(new Set([k({}), k({ tenant_slug: "x" }), k({ key: KEY + "9" })]).size).toBe(3);
    // เปลี่ยนกิจการในการ์ดแล้วบันทึก — เปิดซ้ำต้องหาเจอด้วยคีย์เดิม
    expect(k({ draft: { ...full.draft, entity_id: "EID01" } })).toBe(k({}));
    for (const bad of [null, "", "{", '{"state":"none"}', '{"state":"x"}', "null"]) expect(readMemory(bad)).toBeNull();
    expect(readStatus(undefined)).toBeNull();
  });
  it("ทุกชนิดมีข้อความตอนถูกยกเลิก และไม่เคยขึ้นเหมือนบันทึกปกติ", () => {
    for (const k of CARD_KINDS) expect(statusLine(k, { state: "void", ref: null }, false)).toMatchObject({ tone: "warn" });
  });
});
