import { describe, it, expect } from "vitest";
import {
  reviveBlock, reviveBlockText, reviveReasonError, reviveNegativeStock, reviveEffects, reviveResultText,
  REVIVE_NO_CAP, REVIVE_NO_SNAPSHOT, REVIVE_CHANGED, REVIVE_TRAIL, REVIVE_NO_CN, REVIVE_REFUNDED, REVIVE_REASON,
  type ReviveFacts,
} from "./reviveOrder";

/** ออเดอร์ยกเลิกแบบเดิม (ทาง A) ที่ฟื้นได้ */
const base = (p: Partial<ReviveFacts> = {}): ReviveFacts => ({
  qu_no: "QU-T-1", status: "ยกเลิก", cancel_id: 7, source: "cancel", cancelled_at: "2026-12-24T03:00:00Z",
  changed: false, trail_ok: true, before_status: "ปิดการขาย", before_outstanding: 0,
  cancel_cn_no: null, cn: null, cn_filed: false, tx_filed_months: [], excise_locked_months: [],
  bills: [{ tx_id: "TX-1", date: "2026-12-20", net: 1070, doc_no: "INV-1" }],
  stock: [{ item_code: "A", item_name: "เหล้า A", qty: 2, qty_now: 5 }],
  liquor: [{ product_id: "P1", amount: 2 }],
  ...p,
});
const cnB = (p: Partial<NonNullable<ReviveFacts["cn"]>> = {}): NonNullable<ReviveFacts["cn"]> => ({
  cn_no: "CN-1", kind: "cancel", cn_date: "2026-12-24", total: 1070,
  refunded: false, refund_account: null, refund_amount: 1070, refund_date: null, ...p,
});

describe("D234 reviveBlock — ด่าน 2 ทิศ (กดได้เมื่อควรได้ · เทาเมื่อไม่ควร)", () => {
  it("ทาง A ครบทุกอย่าง = กดได้ · ทาง B ใบปกติ = กดได้ · ยังไม่มีบิล = กดได้", () => {
    expect(reviveBlock(true, base())).toBeNull();
    expect(reviveBlock(true, base({ cancel_cn_no: "CN-1", cn: cnB(), bills: [] }))).toBeNull();
    expect(reviveBlock(true, base({ bills: [], stock: [], liquor: [] }))).toBeNull();
  });

  it("แต่ละด่าน: ผ่าน ↔ ไม่ผ่าน", () => {
    expect(reviveBlock(false, base())).toBe("no_cap");
    expect(reviveBlock(true, base({ status: "ปิดการขาย" }))).toBe("not_cancelled");
    expect(reviveBlock(true, base({ cancel_id: null }))).toBe("no_snapshot");
    expect(reviveBlock(true, base({ changed: true }))).toBe("changed");
    expect(reviveBlock(true, base({ trail_ok: false }))).toBe("trail");
    expect(reviveBlock(true, base({ cancel_cn_no: "CN-1", cn: null }))).toBe("no_cn");
    expect(reviveBlock(true, base({ cancel_cn_no: "CN-1", cn: cnB({ kind: "return" }) }))).toBe("no_cn");
    expect(reviveBlock(true, base({ cancel_cn_no: "CN-1", cn: cnB(), cn_filed: true }))).toBe("cn_filed");
    expect(reviveBlock(true, base({ cancel_cn_no: "CN-1", cn: cnB({ refunded: true }) }))).toBe("refunded");
    expect(reviveBlock(true, base({ tx_filed_months: ["2026-11"] }))).toBe("tx_filed");
    expect(reviveBlock(true, base({ excise_locked_months: ["2026-12"] }))).toBe("excise");
  });

  it("ลำดับ = SQL: ด่านก่อนชนะเสมอ", () => {
    const all = base({
      status: "ยกเลิก", changed: true, trail_ok: false, cancel_cn_no: "CN-1", cn: cnB({ refunded: true }), cn_filed: true,
      tx_filed_months: ["2026-11"], excise_locked_months: ["2026-12"],
    });
    expect(reviveBlock(false, all)).toBe("no_cap");
    expect(reviveBlock(true, { ...all, cancel_id: null })).toBe("no_snapshot");
    expect(reviveBlock(true, all)).toBe("changed");
    expect(reviveBlock(true, { ...all, changed: false })).toBe("trail");
    expect(reviveBlock(true, { ...all, changed: false, trail_ok: true })).toBe("cn_filed");
    expect(reviveBlock(true, { ...all, changed: false, trail_ok: true, cn_filed: false })).toBe("refunded");
    expect(reviveBlock(true, { ...all, changed: false, trail_ok: true, cn_filed: false, cn: cnB() })).toBe("tx_filed");
    expect(reviveBlock(true, { ...all, changed: false, trail_ok: true, cn_filed: false, cn: cnB(), tx_filed_months: [] })).toBe("excise");
  });

  it("ทาง A ไม่ดูช่องใบลดหนี้ (ไม่มีใบ = ไม่ใช่ด่าน)", () => {
    expect(reviveBlock(true, base({ cancel_cn_no: null, cn: cnB({ refunded: true }), cn_filed: true }))).toBeNull();
  });
});

describe("ประโยค (ฝาแฝด SQL — reviveOrderSql.test.ts เทียบตัวอักษร)", () => {
  it("ประโยคคงที่", () => {
    expect(reviveBlockText(false, base())).toBe(REVIVE_NO_CAP);
    expect(reviveBlockText(true, base({ cancel_id: null }))).toBe(REVIVE_NO_SNAPSHOT);
    expect(reviveBlockText(true, base({ changed: true }))).toBe(REVIVE_CHANGED);
    expect(reviveBlockText(true, base({ trail_ok: false }))).toBe(REVIVE_TRAIL);
    expect(reviveBlockText(true, base({ cancel_cn_no: "X", cn: null }))).toBe(REVIVE_NO_CN);
    expect(reviveBlockText(true, base({ cancel_cn_no: "X", cn: cnB({ refunded: true }) }))).toBe(REVIVE_REFUNDED);
  });
  it("เดือน = MM/YYYY ตามค่าปริยาย (to_char ฝั่ง SQL) · หลายเดือนคั่น ', '", () => {
    expect(reviveBlockText(true, base({ cancel_cn_no: "X", cn: cnB({ cn_date: "2026-11-30" }), cn_filed: true })))
      .toBe("ภพ.30 เดือน 11/2026 ยื่นแล้ว — ฟื้นไม่ได้ (ใบลดหนี้ของการยกเลิกอยู่ในงวดที่ยื่นแล้ว ภาษีของงวดนั้นจะเปลี่ยน)");
    expect(reviveBlockText(true, base({ tx_filed_months: ["2026-10", "2026-11"] })))
      .toBe("ภพ.30 เดือน 10/2026, 11/2026 ยื่นแล้ว — ฟื้นไม่ได้ (บิลรายรับที่ยกเลิกอยู่ในงวดที่ยื่นแล้ว ภาษีขายจะเพิ่มย้อนหลัง)");
    expect(reviveBlockText(true, base({ excise_locked_months: ["2026-12"] })))
      .toBe("เดือนสรรพสามิต 12/2026 ปิดบัญชีสรรพสามิตแล้ว — ฟื้นไม่ได้ (ถอนการปิดเดือนก่อน)");
    expect(reviveBlockText(true, base())).toBeNull();
  });
  it("เหตุผล ≥ 3 ตัว", () => {
    expect(reviveReasonError("  ab ")).toBe(REVIVE_REASON);
    expect(reviveReasonError("กดผิด")).toBeNull();
  });
});

describe("Q5 คลังติดลบ — บอกก่อนกด + หลังกด (เหลือง)", () => {
  it("ติดลบเฉพาะรายการที่ยอดตอนนี้ไม่พอ · ไม่รู้ยอด (null) ไม่เดา", () => {
    const f = base({ stock: [
      { item_code: "A", item_name: "เหล้า A", qty: 2, qty_now: 5 },
      { item_code: "B", item_name: null, qty: 3, qty_now: 1 },
      { item_code: "C", item_name: "C", qty: 3, qty_now: null },
    ] });
    expect(reviveNegativeStock(f)).toEqual([{ item: "B", after: -2 }]);
  });
  it("ผลหลังกด: ไม่ติดลบ = เขียว · ติดลบ = เหลือง + รายการ", () => {
    expect(reviveResultText("QU-1", { negative_stock: [] })).toEqual({ text: "ฟื้นออเดอร์ QU-1 แล้ว", warn: false });
    const r = reviveResultText("QU-1", { negative_stock: [{ item: "B", qty_after: -2 }] });
    expect(r.warn).toBe(true);
    expect(r.text).toContain("คลังติดลบ: B (-2)");
  });
});

describe("รายการผลที่จะเกิด (ป๊อปอัพ)", () => {
  const money = (n: number) => n.toFixed(2);
  const date = (d: string) => d;
  it("ทาง A: สถานะ + ยอดค้าง + บิล + คลัง + สุรา", () => {
    const e = reviveEffects(base({ before_outstanding: 500 }), money, date);
    expect(e[0]).toBe('สถานะกลับเป็น "ปิดการขาย" · ยอดค้าง ฿500.00');
    expect(e.some((x) => x.includes("INV-1") && x.includes("กลับเป็นปกติ"))).toBe(true);
    expect(e.some((x) => x.startsWith("คลัง: ตัด เหล้า A 2"))).toBe(true);
    expect(e.some((x) => x.startsWith("สุรา: ลบแถวคืนสต็อก"))).toBe(true);
  });
  it("ทาง B: บอกใบลดหนี้ที่จะถูกยกเลิก · ไม่มีบิลกลับมา", () => {
    const e = reviveEffects(base({ cancel_cn_no: "CN-1", cn: cnB({ cn_no: "CN-2" }), bills: [], stock: [], liquor: [] }), money, date);
    expect(e).toHaveLength(2);
    expect(e[1]).toContain("ใบลดหนี้ CN-2 ถูกยกเลิก");
  });
  it("ยอดค้างไม่รู้ (null) ไม่แสดงตัวเลขปลอม", () => {
    expect(reviveEffects(base({ before_outstanding: null }), money, date)[0]).toBe('สถานะกลับเป็น "ปิดการขาย"');
  });
});
