import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { priceCheckHeader, priceCheckItems, isPriceCheck, PRICE_CHECK_TYPE, PRICE_CHECK_LEGACY_SLUG } from "./priceCheck";
import { buildItemInputs, type BillItem } from "./itemInputs";
import { ACCOUNTING_TABS } from "../shared/tabs";

const item = (p: Partial<BillItem>): BillItem => ({
  itemName: "", itemCategory: "", itemJob: "", quantity: 1, exVat: 0, inVat: 0, discPct: 0, discBaht: 0, ...p,
});

const src = (rel: string) => readFileSync(join(__dirname, "..", "..", rel), "utf8");

describe("ใบเช็คราคา — หัวบิล (D218)", () => {
  const h = priceCheckHeader({ transaction_date: "2026-12-15", contact_name: "ร้านทดสอบ", contact_id: "C1", description: "หมายเหตุ", entity_id: "EID01" });

  it("ยอดเงินทุกช่องเป็น 0 เสมอ (ไม่ใช่เงินที่จ่ายจริง)", () => {
    expect(h.base_amount).toBe(0);
    expect(h.discount).toBe(0);
    expect(h.amount_after_discount).toBe(0);
    expect(h.vat_amount).toBe(0);
    expect(h.wht_rate).toBe(0);
    expect(h.wht_amount).toBe(0);
    expect(h.net_amount).toBe(0);
    // หน้าแก้บิลต้องส่ง key นี้เสมอ (D179 ไม่ส่ง = คงค่าเดิม)
    expect("wht_base" in h).toBe(true);
    expect(h.wht_base).toBeNull();
  });

  it("ไม่มีบัญชี ใบกำกับ ตั้งค้าง สำรองจ่าย หรือรับวัตถุดิบ", () => {
    expect(h.type).toBe("เช็คราคา");
    expect(h.category).toBe("เช็คราคา");
    expect(h.account_name).toBe("");
    expect(h.tax_invoice_no).toBe("");
    expect(h.tax_invoice_date).toBe("");
    expect(h.ap_ar_status).toBe("");
    expect(h.due_date).toBe("");
    expect(h.advance_for_entity).toBe("");
    expect(h.forward_material).toBe(false);
  });

  it("คงข้อมูลที่ผู้ใช้กรอก: วันที่ คู่ค้า/สาขา รายละเอียด กิจการ", () => {
    expect(h).toMatchObject({ transaction_date: "2026-12-15", contact_name: "ร้านทดสอบ", contact_id: "C1", description: "หมายเหตุ", entity_id: "EID01" });
  });

  it("isPriceCheck ตรงตัวเท่านั้น", () => {
    expect(isPriceCheck(PRICE_CHECK_TYPE)).toBe(true);
    expect(isPriceCheck("รายจ่าย")).toBe(false);
    expect(isPriceCheck(null)).toBe(false);
  });
});

describe("ใบเช็คราคา — รายการ (D218)", () => {
  it("ตัดแถวที่ไม่มีชื่อ + ล้างส่วนลด", () => {
    const out = priceCheckItems([
      item({ itemName: "ขวดแก้ว", quantity: 10, exVat: 12, discPct: 5, discBaht: 6 }),
      item({ itemName: "   ", exVat: 99 }),
      item({ exVat: 50 }),
    ]);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ itemName: "ขวดแก้ว", quantity: 10, exVat: 12, discPct: 0, discBaht: 0 });
  });

  it("ราคาไม่รวม VAT: เก็บแบบแท็บเช็คราคาเดิม — in_vat = ×1.07 · total = จำนวน × ราคา (ส่วนลดที่ค้างไม่หัก)", () => {
    const items = priceCheckItems([item({ itemName: "ขวดแก้ว", quantity: 10, exVat: 12, discBaht: 6 })]);
    const [row] = buildItemInputs(items, "ex", 120, true);
    expect(row.ex_vat).toBe(12);
    expect(row.in_vat).toBe(12.84);
    expect(row.total_price).toBe(120);
    expect(row.discount_baht).toBe(0);
  });
});

describe("ยุบแท็บเช็คราคาเข้าหน้าบันทึก (D218) — อ่านซอร์ส", () => {
  it("ไม่มีแท็บ เช็คราคา ในทะเบียนแท็บแล้ว", () => {
    expect(ACCOUNTING_TABS.some((t) => t.slug === PRICE_CHECK_LEGACY_SLUG || t.label === "เช็คราคา")).toBe(false);
  });

  it("หน้าบันทึกประกอบหัวบิลเช็คราคาด้วย priceCheckHeader และตัดส่วนลดด้วย priceCheckItems", () => {
    const s = src("app/(app)/accounting/_components/useEntry.tsx");
    expect(s).toMatch(/saveTransactionAction\(\s*priceCheckHeader\(/);
    expect(s).toMatch(/priceCheckItems\(items\)/);
    expect(src("app/(app)/accounting/_components/EntryTab.tsx")).toMatch(/<option value=\{PRICE_CHECK_TYPE\}>/);
  });

  it("หน้าแก้บิลแก้ใบเช็คราคาได้ และบันทึกด้วย priceCheckHeader", () => {
    const s = src("app/(app)/accounting/_components/BillsTab.tsx");
    expect(s).toContain("billRowActions(r as BillRow, !readOnly)"); // แก้ใบเช็คราคาได้ = rowActions.test.ts
    expect(s).toMatch(/updateTransactionAction\(txId,\s*priceCheckHeader\(/);
  });

  it("ลิงก์เก่า ?tab=price-check พามาหน้าบันทึก", () => {
    const s = src("app/(app)/accounting/_components/AccountingApp.tsx");
    expect(s).toMatch(/PRICE_CHECK_LEGACY_SLUG/);
    expect(s).not.toMatch(/PriceCheckTab/);
  });
});
