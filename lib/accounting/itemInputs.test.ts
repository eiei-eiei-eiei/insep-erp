/**
 * D207 — in_vat ที่เก็บต่อบรรทัด (ราคา/หน่วยรวม VAT)
 * 🪤 เดิมคูณ 1.07 เสมอแม้บิลไม่มี VAT (TR-20261029-0007: ex 739.65 แต่ in_vat 791.43)
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { buildItemInputs, inVatForSave, type BillItem } from "./itemInputs";
import { priceFromInput } from "./calc";

const row = (p: Partial<BillItem>): BillItem => ({
  itemName: "ของทดสอบ", itemCategory: "", itemJob: "", quantity: 1, exVat: 0, inVat: 0, discPct: 0, discBaht: 0, ...p,
});

describe("D207 — inVatForSave", () => {
  it("🚨 ไม่มี VAT = in_vat เท่าราคาที่พิมพ์ (ไม่คูณ 1.07) · เคส TR-20261029-0007/0008", () => {
    expect(inVatForSave(priceFromInput("ex", 739.65), "ex", false)).toBe(739.65);
    expect(inVatForSave(priceFromInput("ex", 1500), "ex", false)).toBe(1500);
  });

  it("มี VAT + ราคาไม่รวม VAT = ex × 1.07", () => {
    expect(inVatForSave(priceFromInput("ex", 100), "ex", true)).toBe(107);
  });

  it("มี VAT + ราคาไม่รวม VAT: คิดใหม่จาก ex เสมอ (บิลเก่าไม่มี VAT มาติ๊ก VAT ทีหลัง in_vat ต้องขยับตาม)", () => {
    expect(inVatForSave({ exVat: 100, inVat: 100 }, "ex", true)).toBe(107);
  });

  it("มี VAT + ราคารวม VAT = เลขที่พิมพ์ (ตามเดิม)", () => {
    expect(inVatForSave(priceFromInput("in", 75), "in", true)).toBe(75);
  });
});

describe("D207 — buildItemInputs", () => {
  it("บิลไม่มี VAT: in_vat = ex_vat ทุกบรรทัด · total_price เท่าเดิม", () => {
    const items = [row({ ...priceFromInput("ex", 739.65) }), row({ quantity: 2, ...priceFromInput("ex", 50) })];
    const out = buildItemInputs(items, "ex", 839.65, false);
    expect(out.map((x) => [x.ex_vat, x.in_vat, x.total_price])).toEqual([[739.65, 739.65, 739.65], [50, 50, 100]]);
  });

  it("บิลมี VAT: in_vat = ex × 1.07 · total_price ไม่ขยับ", () => {
    const out = buildItemInputs([row({ quantity: 10, ...priceFromInput("ex", 100) })], "ex", 1000, true);
    expect(out[0]).toMatchObject({ ex_vat: 100, in_vat: 107, total_price: 1000 });
  });

  it("🚨 ทุกที่ที่เรียกต้องส่ง hasVat (อ่านซอร์ส — ไม่มีค่าปริยาย)", () => {
    const code = (f: string) => readFileSync(f, "utf8").split(/\r?\n/).filter((l) => !l.trim().startsWith("//")).join("\n");
    for (const f of ["app/(app)/accounting/_components/EntryTab.tsx", "app/(app)/accounting/_components/BillsTab.tsx"]) {
      expect(code(f)).toContain("buildItemInputs(amt.calcItems, effVatMode, calc.baseAmount, hasVat && effVat > 0)");
    }
    expect(code("lib/connector/bill.ts")).toMatch(/buildItemInputs\(billItems, mode, c\.baseAmount, hasVat && computed\.vat_amount > 0\)/);
    expect(code("lib/accounting/itemInputs.ts")).toMatch(/export function buildItemInputs\(items: BillItem\[\], mode: VatMode, baseAmount: number, hasVat: boolean\)/);
  });
});
