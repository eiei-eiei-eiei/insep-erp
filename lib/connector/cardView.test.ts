/**
 * golden C5 — การ์ดตรวจบิล: ปุ่มหลัก + หมวดที่เสนอ (D141)
 * ★ ใช้ checkBill ตัวจริงประกอบ mismatch — ไม่ปั้น mismatch เอง (กันเทสผ่านด้วยข้อมูลที่ระบบไม่มีวันส่ง)
 */
import { describe, it, expect } from "vitest";
import { checkBill, type BillDraft, type BillContext } from "./bill";
import { primaryAction, categoryChips, suspectSet, savedContextText, savedContactText, NEW_CONTACT_SHARED_NOTE, totalStatus, billDiscountLine, priceBasisLabel, type CardData } from "./cardView";

const ctx: BillContext = {
  entities: [
    { entity_id: "EID01", name: "บริษัท", is_vat: true },
    { entity_id: "EID02", name: "ร้านไม่จด VAT", is_vat: false },
  ],
  accounts: ["กสิกร 123"],
  forwardCats: [],
  categories: { รายจ่าย: ["ค่าวัสดุ", "ค่าซ่อม", "ค่าขนส่ง", "ค่าน้ำมัน"], รายรับ: ["รายได้ขาย"] },
  today: "2026-10-28",
};

const draft = (p: Partial<BillDraft> = {}): BillDraft => ({
  entity_id: "EID01", type: "รายจ่าย", transaction_date: "2026-10-27", category: "ค่าวัสดุ",
  account_name: "กสิกร 123", price_mode: "in", has_vat: true, tax_invoice_no: "IV1",
  items: [{ name: "ขวดแก้ว", quantity: 16, unit_price: 75 }], total_on_bill: 1200, ...p,
});

/** ประกอบ CardData แบบเดียวกับ server */
function card(d: BillDraft & { confirm_not_duplicate?: boolean }, dup = false): CardData {
  const r = checkBill(d, ctx);
  const mmText = r.mismatch && !r.usedBillAmounts ? r.errors.find((e) => e.startsWith("ยอดที่คิดได้")) : undefined;
  const ent = ctx.entities.find((e) => e.entity_id === d.entity_id);
  return {
    v: 1, tenant_slug: "t", tenant_name: "T", draft: d, entities: ctx.entities, category_chips: [], categories_all: [], accounts: ctx.accounts, jobs: [], jobs_required: false, item_categories: [], contact: { kind: "none" }, new_names: [],
    vat_effective: Boolean(d.has_vat && ent?.is_vat),
    computed: r.computed, mismatch: r.mismatch, used_bill_amounts: r.usedBillAmounts,
    errors: r.errors.filter((e) => e !== mmText), warnings: r.warnings,
    possible_duplicates: dup ? [{ tx_id: "TR-1", transaction_date: "2026-10-27", net_amount: 1200, tax_invoice_no: "IV1" }] : [],
  };
}

describe("C5 — ปุ่มหลักของการ์ด", () => {
  it("ยอดตรง ไม่ซ้ำ = บันทึก", () => {
    expect(primaryAction(card(draft()))).toMatchObject({ kind: "save", hint: "" });
  });

  it("ขั้น 1: โหมดราคาผิด = ปุ่มสลับโหมด (ไม่ใช่ยอดตามบิล)", () => {
    const a = primaryAction(card(draft({ price_mode: "ex" })));
    expect(a.kind).toBe("switch_mode");
    expect(a.label).toMatch(/รวม VAT/);
  });

  const three = (p: Partial<BillDraft> = {}) => draft({
    price_mode: "ex",
    items: [{ name: "a", quantity: 1, unit_price: 238.1 }, { name: "b", quantity: 1, unit_price: 238.1 }, { name: "c", quantity: 1, unit_price: 237.8 }],
    total_on_bill: 764.01, ...p,
  });

  it("ขั้น 2: ต่างนิดเดียว + มียอดก่อน VAT/VAT จากบิล = ใช้ยอดตามบิล", () => {
    expect(primaryAction(card(three({ bill_before_vat: 714, bill_vat: 50.01 }))).kind).toBe("use_bill_amounts");
  });

  it("ขั้น 2: ยังไม่มียอดก่อน VAT/VAT = ให้ Claude อ่านเพิ่ม (การ์ดไม่เดาตัวเลข)", () => {
    const a = primaryAction(card(three()));
    expect(a.kind).toBe("ask_claude");
    expect(a.message).toMatch(/bill_before_vat/);
  });

  it("ขั้น 2: กดใช้ยอดตามบิลแล้ว = บันทึกได้", () => {
    expect(primaryAction(card(three({ bill_before_vat: 714, bill_vat: 50.01, use_bill_amounts: true }))).kind).toBe("save");
  });

  it("ขั้น 3: ต่างมาก = ให้ Claude อ่านใหม่ + ไฮไลต์แถว", () => {
    const c = card(draft({ items: [{ name: "ขวด", quantity: 15, unit_price: 75 }, { name: "ฝา", quantity: 16, unit_price: 8.5 }], total_on_bill: 1336 }));
    const a = primaryAction(c);
    expect(a.kind).toBe("ask_claude");
    expect(a.hint).toMatch(/ไฮไลต์ \(1 แถว\)/);
    expect([...suspectSet(c)]).toEqual([0]);
  });

  it("ยังเลือกไม่ครบมาก่อนเรื่องยอด", () => {
    const a = primaryAction(card(draft({ account_name: "", price_mode: "ex" })));
    expect(a.kind).toBe("fix");
    expect(a.hint).toMatch(/บัญชีเงิน/);
  });

  it("บิลซ้ำ = ต้องกดยืนยันก่อน · ยืนยันแล้ว = บันทึก", () => {
    expect(primaryAction(card(draft(), true))).toMatchObject({ kind: "confirm_dup" });
    expect(primaryAction(card({ ...draft(), confirm_not_duplicate: true }, true)).kind).toBe("save");
  });

  it("ทุกปุ่มที่ไม่ใช่บันทึกต้องบอกเหตุผล (D83)", () => {
    for (const d of [draft({ price_mode: "ex" }), three(), draft({ account_name: "" })]) {
      const a = primaryAction(card(d));
      expect(a.kind).not.toBe("save");
      expect(a.hint.length).toBeGreaterThan(10);
    }
  });
});

describe("C5 — หมวดที่เสนอเป็นปุ่ม", () => {
  const all = ["ค่าวัสดุ", "ค่าซ่อม", "ค่าขนส่ง", "ค่าน้ำมัน"];
  it("ตัวที่เลือกอยู่ก่อน · ตามด้วยประวัติ · ไม่ซ้ำ · สูงสุด 3", () => {
    expect(categoryChips("ค่าซ่อม", ["ค่าวัสดุ", "ค่าซ่อม", "ค่าขนส่ง", "ค่าน้ำมัน"], all)).toEqual(["ค่าซ่อม", "ค่าวัสดุ", "ค่าขนส่ง"]);
  });
  it("🚨 หมวดนอกผังบัญชีไม่ขึ้น (กดไปก็บันทึกไม่ได้)", () => {
    expect(categoryChips("หมวดมั่ว", ["ค่าวัสดุ", "หมวดเก่าที่ลบแล้ว"], all)).toEqual(["ค่าวัสดุ"]);
  });
});

it("C5 — ข้อความบอก Claude หลังบันทึกจากการ์ด มีเลขบิลและห้ามเรียกซ้ำ", () => {
  expect(savedContextText("TR-9")).toMatch(/TR-9.*ไม่ต้องเรียก save_bill ซ้ำ/);
});

describe("C8 — การ์ดคู่ค้าใหม่ (รอบ 4)", () => {
  const base = (p: Partial<import("./cardView").ContactCardData> = {}): import("./cardView").ContactCardData => ({
    v: 1, kind: "contact", tenant_slug: "t", tenant_name: "T",
    input: { name: "x", tax_id: "0105551103594", branch: "สำนักงานใหญ่", type: "รายจ่าย" },
    row: { name: "x", tax_id: "0105551103594", branch: "สำนักงานใหญ่", address: null, contact_type: "ผู้ขาย" },
    existing: null, error: null, link: null, ...p,
  });
  it("ผ่าน = เพิ่มคู่ค้า · มีบิลให้ผูก = เพิ่มและผูกกับบิล", async () => {
    const { contactPrimary } = await import("./cardView");
    expect(contactPrimary(base())).toMatchObject({ kind: "create", label: "เพิ่มคู่ค้า" });
    expect(contactPrimary(base({ link: { tx_id: "TR-1", summary: "", error: null } })).label).toBe("เพิ่มและผูกกับบิล");
  });
  it("มีในทะเบียนแล้ว = ใช้ตัวเดิม ไม่เพิ่มซ้ำ", async () => {
    const { contactPrimary } = await import("./cardView");
    const a = contactPrimary(base({ existing: { contact_id: "C-0066", name: "มหาจักร", tax_id: "0105551103594", branch: "สำนักงานใหญ่" } }));
    expect(a.kind).toBe("use_existing");
    expect(a.hint).toMatch(/C-0066.*ไม่เพิ่มซ้ำ/);
  });
  it("ข้อมูลไม่ผ่าน / บิลผูกไม่ได้ = ปุ่มเทา พร้อมเหตุผล", async () => {
    const { contactPrimary } = await import("./cardView");
    expect(contactPrimary(base({ row: null, error: "เลขผู้เสียภาษีผิด" }))).toMatchObject({ kind: "fix", hint: "เลขผู้เสียภาษีผิด" });
    expect(contactPrimary(base({ link: { tx_id: "TR-1", summary: "", error: "บิลนี้ไม่ได้บันทึกผ่าน Claude" } })).kind).toBe("fix");
  });
  it("แยกการ์ดคู่ค้าออกจากการ์ดบิล", async () => {
    const { isContactCard } = await import("./cardView");
    expect(isContactCard(base())).toBe(true);
    expect(isContactCard({ v: 1, draft: {} })).toBe(false);
  });
});

describe("C6 — รอบ 7: ข้อความคู่ค้าหลังบันทึก", () => {
  it("เพิ่มใหม่ / ใช้ตัวเดิม บอกต่างกัน", () => {
    expect(savedContactText({ contact_id: "C-0067", name: "Shopee", status: "added" })).toBe("เพิ่มคู่ค้าใหม่ C-0067 Shopee");
    expect(savedContactText({ contact_id: "C-0067", name: "Shopee", status: "linked" })).toMatch(/ใช้คู่ค้าเดิม C-0067.*ไม่เพิ่มซ้ำ/);
  });
  it("บอก Claude ด้วยว่าคู่ค้าตัวไหน · ไม่มีคู่ค้า = ข้อความเดิม", () => {
    expect(savedContextText("TR-1", { contact_id: "C-0067", name: "Shopee", status: "linked" })).toMatch(/TR-1 · ใช้คู่ค้าเดิม C-0067/);
    expect(savedContextText("TR-1")).toBe("ผู้ใช้กดบันทึกบิลในการ์ดแล้ว เลขที่ TR-1 — ไม่ต้องเรียก save_bill ซ้ำ");
    expect(NEW_CONTACT_SHARED_NOTE).toMatch(/ไม่เพิ่มซ้ำ/);
  });
});

describe("C6 — รอบ 8: การ์ด VAT แยกไม่ตรง + ส่วนลดท้ายบิล", () => {

  const base = (over: Partial<CardData>): CardData => ({
    v: 1, tenant_slug: "t", tenant_name: "T", entities: [], category_chips: [], categories_all: [], accounts: [], jobs: [],
    jobs_required: false, item_categories: [], contact: { kind: "none" }, vat_effective: true, new_names: [],
    computed: { base_amount: 1121.5, amount_after_discount: 1121.5, vat_amount: 78.5, wht_rate: 0, wht_amount: 0, wht_base: 0, net_amount: 1200, gross_total: 1200 },
    mismatch: null, used_bill_amounts: false, errors: [], warnings: [], possible_duplicates: [],
    draft: { entity_id: "EID01", type: "รายจ่าย", transaction_date: "2026-10-27", category: "x", price_mode: "in", has_vat: true, items: [], total_on_bill: 1200 },
    ...over,
  });
  const split = { computed: 1200, onBill: 1200, diff: 0, altPriceMode: null, canUseBillAmounts: true, suspectLines: [], split: { computedVat: 78.5, billVat: 78.51, computedBefore: 1121.5, billBefore: 1121.49 } };

  it("ปุ่มหลัก = ใช้ VAT ตามบิล พร้อมบอกตัวเลขทั้งสอง", () => {
    const a = primaryAction(base({ mismatch: split }));
    expect(a).toMatchObject({ kind: "use_bill_amounts", label: "ใช้ VAT ตามบิล" });
    expect(a.hint).toMatch(/78.51.*78.50/);
  });
  it("ต่างเกินเพดาน → ให้ Claude อ่านใหม่", () => {
    expect(primaryAction(base({ mismatch: { ...split, canUseBillAmounts: false } })).kind).toBe("ask_claude");
  });
  it("สถานะใต้ยอดรวม: ยังไม่กด = แดง · กดแล้ว = เขียว · ไม่มีเรื่อง = ตรงบิล", () => {
    expect(totalStatus(base({ mismatch: split }))).toMatchObject({ ok: false });
    expect(totalStatus(base({ mismatch: split, used_bill_amounts: true }))?.text).toMatch(/ใช้ VAT ตามบิล 78.51/);
    expect(totalStatus(base({}))).toMatchObject({ ok: true, text: "ตรงกับยอดบนบิล 1,200.00" });
  });
  it("ส่วนลดท้ายบิล: ไม่มี = ไม่มีบรรทัด · บอกฐาน VAT ตามโหมดราคา", () => {
    expect(billDiscountLine(base({}))).toBeNull();
    expect(billDiscountLine(base({ draft: { ...base({}).draft, bill_discount: 100 } }))).toEqual({ label: "ส่วนลดท้ายบิล (รวม VAT)", amount: 100 });
    expect(billDiscountLine(base({ draft: { ...base({}).draft, bill_discount: 50, price_mode: "ex" } }))?.label).toBe("ส่วนลดท้ายบิล (ก่อน VAT)");
    expect(billDiscountLine(base({ vat_effective: false, draft: { ...base({}).draft, bill_discount: 50 } }))?.label).toBe("ส่วนลดท้ายบิล");
  });
});

describe("D207 — การ์ดบอกฐานราคา: บิลไม่มี VAT ต้องขึ้น ไม่มี VAT", () => {
  const noVat = (p: Partial<BillDraft> = {}) =>
    card(draft({ has_vat: false, price_mode: undefined, tax_invoice_no: "", items: [{ name: "Claude", quantity: 1, unit_price: 739.65 }], total_on_bill: 739.65, ...p }));

  it("ไม่มี VAT (ไม่ส่งโหมด / ส่ง in / ส่ง ex / ส่ง none) → ไม่มี VAT · บันทึกได้", () => {
    for (const m of [undefined, "in", "ex", "none"] as const) {
      const c = noVat({ price_mode: m });
      expect(priceBasisLabel(c)).toBe("ไม่มี VAT");
      expect(primaryAction(c).kind).toBe("save");
    }
  });

  it("กิจการไม่จด VAT (บิลมี VAT) → ไม่มี VAT", () => {
    expect(priceBasisLabel(card(draft({ entity_id: "EID02", items: [{ name: "x", quantity: 1, unit_price: 107 }], total_on_bill: 107 })))).toBe("ไม่มี VAT");
  });

  it("บิลมี VAT → บอกรวม / ไม่รวม", () => {
    expect(priceBasisLabel(card(draft()))).toBe("ราคารวม VAT");
    expect(priceBasisLabel(card(draft({ price_mode: "ex", items: [{ name: "x", quantity: 10, unit_price: 100 }], total_on_bill: 1070 })))).toBe("ราคาไม่รวม VAT (VAT บวกเพิ่ม)");
  });

  it("🚨 การ์ดวาดป้ายจาก priceBasisLabel (อ่านซอร์ส — ห้ามตัดสินรวม/ไม่รวมจาก price_mode เองอีก)", async () => {
    const { readFileSync } = await import("node:fs");
    const src = readFileSync("lib/connector/card/billCard.ts", "utf8");
    expect(src).toContain("esc(priceBasisLabel(d))");
    expect(src).not.toContain('ราคา${d.draft.price_mode');
  });
});
