import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import { taxDateOnNoChange, taxDateOnTxDateChange, shouldRefreshDraftDate, sellerHasNoTaxId, addDaysISO, entryDockText, entryLacks, fillFromLastBill, fillText, pastItems, type FillField } from "./entryForm";

describe("D114 — วันที่ใบกำกับตามเลขที่ใบกำกับ", () => {
  it("กรอกเลข ขณะวันที่ว่าง → ใช้วันที่รายการ", () => {
    expect(taxDateOnNoChange("IV001", "", "2026-10-18")).toBe("2026-10-18");
  });
  it("พิมพ์ต่อ/แก้เลข ไม่เขียนทับวันที่ที่มีอยู่", () => {
    expect(taxDateOnNoChange("IV0012", "2026-10-01", "2026-10-18")).toBe("2026-10-01");
  });
  it("🚨 ลบเลขจนว่าง (รวมช่องว่างล้วน) → วันที่ว่าง", () => {
    expect(taxDateOnNoChange("", "2026-10-01", "2026-10-18")).toBe("");
    expect(taxDateOnNoChange("   ", "2026-10-01", "2026-10-18")).toBe("");
  });
  it("แก้วันที่รายการ — เดินตามเฉพาะตอนยังเป็นค่าที่ระบบเติม", () => {
    expect(taxDateOnTxDateChange("IV001", "2026-10-18", "2026-10-18", "2026-10-15")).toBe("2026-10-15");
    expect(taxDateOnTxDateChange("IV001", "2026-10-01", "2026-10-18", "2026-10-15")).toBe("2026-10-01");
    expect(taxDateOnTxDateChange("", "", "2026-10-18", "2026-10-15")).toBe("");
  });
});

describe("D114 — วันที่รายการที่ค้างในร่างข้ามวัน", () => {
  it("ร่างจากเมื่อวาน ไม่มีบิลค้าง → เปลี่ยนเป็นวันนี้", () => {
    expect(shouldRefreshDraftDate("2026-10-17", "2026-10-18", false)).toBe(true);
    expect(shouldRefreshDraftDate(undefined, "2026-10-18", false)).toBe(true);
  });
  it("มีบิลค้างกรอก หรือร่างวันนี้ → คงไว้", () => {
    expect(shouldRefreshDraftDate("2026-10-17", "2026-10-18", true)).toBe(false);
    expect(shouldRefreshDraftDate("2026-10-18", "2026-10-18", false)).toBe(false);
  });
});

describe("D117 — Enter เพิ่มรายการ", () => {
  it("Enter ในแถวรายการ = เพิ่ม · Ctrl/⌘/Shift/IME/นอกแถว = ไม่เพิ่ม", async () => {
    const { isAddRowKey } = await import("./entryForm");
    const base = { key: "Enter", ctrlKey: false, metaKey: false, shiftKey: false, isComposing: false, inItemRow: true };
    expect(isAddRowKey(base)).toBe(true);
    expect(isAddRowKey({ ...base, ctrlKey: true })).toBe(false);
    expect(isAddRowKey({ ...base, metaKey: true })).toBe(false);
    expect(isAddRowKey({ ...base, shiftKey: true })).toBe(false);
    expect(isAddRowKey({ ...base, isComposing: true })).toBe(false);
    expect(isAddRowKey({ ...base, inItemRow: false })).toBe(false);
    expect(isAddRowKey({ ...base, key: "Tab" })).toBe(false);
  });
  it("🚨 คำกำกับในตารางรายการ (ใช้ร่วมกับฟอร์มแก้บิล) ต้องไม่อ้างคีย์ลัด", async () => {
    const { itemsHintText } = await import("./calc");
    expect(itemsHintText("ex")).not.toContain("Enter");
    expect(itemsHintText("in")).not.toContain("Enter");
  });
});

describe("sellerHasNoTaxId — ผู้ขายไม่มีเลขภาษี ติ๊ก VAT ไม่ได้ (D173)", () => {
  const cs = [
    { name: "ป้าศรี", tax_id: "" },
    { name: "บจก. เอ", tax_id: "0105558123456" },
    { name: "ร้านสองสาขา", tax_id: null },
    { name: "ร้านสองสาขา", tax_id: "0105558123456" },
  ];
  it("รายจ่าย + คู่ค้าในทะเบียนไม่มีเลข → บล็อก", () => {
    expect(sellerHasNoTaxId("รายจ่าย", "ป้าศรี", cs)).toBe(true);
    expect(sellerHasNoTaxId("รายจ่าย", " ป้าศรี ", cs)).toBe(true);
  });
  it("มีเลข / มีสักสาขาที่มีเลข → ไม่บล็อก", () => {
    expect(sellerHasNoTaxId("รายจ่าย", "บจก. เอ", cs)).toBe(false);
    expect(sellerHasNoTaxId("รายจ่าย", "ร้านสองสาขา", cs)).toBe(false);
  });
  it("🪤 ชื่อที่ไม่อยู่ในทะเบียน / ยังไม่เลือก = ไม่รู้ → ไม่บล็อก", () => {
    expect(sellerHasNoTaxId("รายจ่าย", "ร้านใหม่", cs)).toBe(false);
    expect(sellerHasNoTaxId("รายจ่าย", "", cs)).toBe(false);
  });
  it("🚨 รายรับ ห้ามบล็อก — ขายให้คนไม่มีเลขภาษีก็ยังต้องเก็บ VAT", () => {
    expect(sellerHasNoTaxId("รายรับ", "ป้าศรี", cs)).toBe(false);
    expect(sellerHasNoTaxId("สำรองจ่าย", "ป้าศรี", cs)).toBe(false);
  });
});


describe("D251 — หน้าบันทึกบนมือถือ", () => {
  const ok = { entity: true, type: "รายจ่าย", advanceFor: false, category: true, account: true, unpaid: false, hasItems: true };
  it("สิ่งที่ยังขาด = เงื่อนไขเดียวกับตอนกดบันทึก", () => {
    expect(entryLacks(ok)).toEqual([]);
    expect(entryLacks({ ...ok, category: false, account: false, hasItems: false })).toEqual(["หมวดหมู่", "บัญชี", "รายการ"]);
    expect(entryLacks({ ...ok, account: false, unpaid: true })).toEqual([]); // ตั้งค้าง = เติมบัญชีตอนชำระ
    expect(entryLacks({ ...ok, type: "รายรับ", account: false })).toEqual([]);
    expect(entryLacks({ ...ok, type: "สำรองจ่าย" })).toEqual(["กิจการที่จ่ายแทน"]);
    expect(entryLacks({ ...ok, type: "เช็คราคา", category: false, account: false })).toEqual([]);
    expect(entryLacks({ ...ok, type: "เช็คราคา", hasItems: false })).toEqual(["ชื่อรายการ"]);
    expect(entryLacks({ ...ok, entity: false, category: false })).toEqual(["กิจการ"]);
  });
  it("🚨 เงื่อนไขใน validate() ของ useEntry ยังเป็นชุดนี้ — แก้ข้างเดียว = ปุ่มกดได้แต่บันทึกไม่ผ่าน", () => {
    const s = readFileSync("app/(app)/accounting/_components/useEntry.tsx", "utf8");
    for (const c of ["if (!effEntity)", "if (isAdvance && !effAdvanceFor)", "if (!category)", 'if (!isApAr && !isInst && !accountName && type !== "รายรับ")', "items.every((it) => !hasContent(it, effVatMode))"]) expect(s).toContain(c);
  });
  it("แถบล่าง: ขาดอะไรก่อน → ที่มาของยอด", () => {
    const p = { lacks: [], type: "รายจ่าย", count: 2, vat: "7.00", wht: "3.00", hasVat: true, hasWht: true };
    expect(entryDockText({ ...p, lacks: ["หมวดหมู่", "รายการ"] })).toBe("ยังขาด หมวดหมู่ · รายการ");
    expect(entryDockText(p)).toBe("VAT 7.00 · หัก 3.00 · แตะดูที่มา");
    expect(entryDockText({ ...p, hasVat: false, hasWht: false })).toBe("2 รายการ · แตะดูที่มา");
    expect(entryDockText({ ...p, type: "เช็คราคา" })).toBe("2 รายการ");
  });
  it("บวก/ลบวัน ข้ามเดือนข้ามปี · วันที่ว่างไม่พัง", () => {
    expect(addDaysISO("2026-12-30", 7)).toBe("2027-01-06");
    expect(addDaysISO("2026-03-01", -1)).toBe("2026-02-28");
    expect(addDaysISO("", 7)).toBe("");
  });

  const it1 = (itemName: string, exVat: number) => ({ itemName, itemCategory: "", itemJob: "", exVat, inVat: exVat });
  const bill = (type: string, over: object = {}) => ({ type, date: "2026-12-20", category: "ค่าขนส่ง", accountName: "บัญชี ก", vatAmount: 7, whtRate: 1, items: [] as ReturnType<typeof it1>[], ...over });
  it("ของที่เคยซื้อ: ชื่อละตัว ราคาครั้งล่าสุด · ตัดที่อยู่ในบิล · ไม่ปนราคาที่แค่ถามหรือฝั่งขาย", () => {
    const bills = [bill("เช็คราคา", { items: [it1("ขวด", 1)] }), bill("รายรับ", { items: [it1("สุรา", 300)] }), bill("รายจ่าย", { items: [it1("ขวด", 12), it1("ฝา", 2)] }), bill("สำรองจ่าย", { items: [it1("ขวด", 10), it1("กล่อง", 5), it1(" ", 9)] })];
    expect(pastItems(bills, "รายจ่าย", ["ฝา "]).map((x) => [x.itemName, x.exVat])).toEqual([["ขวด", 12], ["กล่อง", 5]]);
    expect(pastItems(bills, "รายรับ", []).map((x) => x.itemName)).toEqual(["สุรา"]);
    expect(pastItems(bills, "เช็คราคา", [])[0]).toMatchObject({ itemName: "ขวด", exVat: 1 });
  });
  const o = { type: "รายจ่าย", accounts: ["บัญชี ก", "บัญชี ข"], vatAllowed: true, skip: [] as FillField[] };
  it("เติมจากบิลล่าสุด: หมวด บัญชี VAT หัก ณ ที่จ่าย — ไม่มีรายการ/ยอดติดมา", () => {
    const f = fillFromLastBill([bill("รายจ่าย")], o);
    expect(f).toEqual({ date: "2026-12-20", category: "ค่าขนส่ง", accountName: "บัญชี ก", hasVat: true, whtRate: 1 });
    expect(fillText(f!, "20/12/2569")).toBe("เติม หมวดหมู่ · บัญชี · VAT 7% · หัก ณ ที่จ่าย 1% จากบิลล่าสุด 20/12/2569 แล้ว");
  });
  it("🚨 ไม่ทับช่องที่ผู้ใช้เลือกเองแล้ว · เลือกครบทุกช่อง = ไม่เติมเลย", () => {
    expect(fillFromLastBill([bill("รายจ่าย")], { ...o, skip: ["category", "vat"] })).toEqual({ date: "2026-12-20", accountName: "บัญชี ก", whtRate: 1 });
    expect(fillFromLastBill([bill("รายจ่าย")], { ...o, skip: ["category", "account", "vat", "wht"] })).toBeNull();
  });
  it("บิลค้างไม่มีบัญชี → ใช้บัญชีของบิลก่อนหน้า · บัญชีที่ปิดใช้/คนละประเภทไม่เอา", () => {
    expect(fillFromLastBill([bill("รายจ่าย", { accountName: "" }), bill("รายจ่าย", { accountName: "ปิดแล้ว" }), bill("สำรองจ่าย", { accountName: "บัญชี ข" })], o)?.accountName).toBeUndefined();
    expect(fillFromLastBill([bill("รายจ่าย", { accountName: "" }), bill("รายจ่าย", { accountName: "บัญชี ข" })], o)?.accountName).toBe("บัญชี ข");
  });
  it("คนละฝั่ง (รับ/จ่าย) · เช็คราคา · ไม่มีบิล = ไม่เติม", () => {
    expect(fillFromLastBill([bill("รายรับ")], o)).toBeNull();
    expect(fillFromLastBill([bill("รายจ่าย")], { ...o, type: "เช็คราคา" })).toBeNull();
    expect(fillFromLastBill([], o)).toBeNull();
  });
  it("กิจการไม่จด VAT ไม่เติม VAT · บิลก่อนไม่มีภาษี = ล้างค่าที่ค้างจากคู่ค้าคนก่อน แต่ไม่ต้องบอก", () => {
    expect(fillFromLastBill([bill("รายจ่าย")], { ...o, vatAllowed: false })?.hasVat).toBe(false);
    const f = fillFromLastBill([bill("รายจ่าย", { vatAmount: 0, whtRate: 0 })], { ...o, skip: ["category", "account"] })!;
    expect(f).toEqual({ date: "2026-12-20", hasVat: false, whtRate: 0 });
    expect(fillText(f, "x")).toBeNull();
  });
});
