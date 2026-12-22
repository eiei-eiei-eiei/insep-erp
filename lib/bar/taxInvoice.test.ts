/**
 * golden **B31** — ใบกำกับภาษีเต็มรูปของบาร์ (D224)
 * กติกาที่เจ้าของสั่ง (Q1/Q3/Q4/Q6 · 2026-12-22) — เทสนี้ล็อกไว้ จนกว่าผู้ทำบัญชีจะยืนยัน/สั่งเปลี่ยน
 */
import { describe, expect, it } from "vitest";
import {
  buyerChecks,
  buyerError,
  buyerFromForm,
  buyerMissingText,
  filedMonthWarn,
  isValidBranch,
  issueBlockReason,
  issuedText,
  issueDateOf,
  normalizeTaxId,
  postedDayText,
  replacedStampText,
  replacesAbbrText,
  replacesFullText,
  sellerMissingFields,
  taxInvoiceAmounts,
  voidBlockReason,
  type IssueState,
  type TaxBuyerForm,
} from "./taxInvoice";

const FULL: TaxBuyerForm = {
  name: "บริษัท ทดสอบ D224 จำกัด",
  address: "1 ถนนทดสอบ กรุงเทพฯ 10110",
  taxId: "0105558123456",
  branchMode: "hq",
  branchNumber: "",
};

describe("B31 — Q1 ผู้ซื้อครบ 4 ช่องเสมอ", () => {
  it("ครบ = ไม่มีข้อความ", () => {
    expect(buyerMissingText(FULL)).toBeNull();
    expect(buyerError(buyerFromForm(FULL))).toBeNull();
  });

  it("ขาดทีละช่อง → บอกชื่อช่องนั้น (ลำดับตามจอ)", () => {
    expect(buyerMissingText({ ...FULL, name: "  " })).toBe("ข้อมูลผู้ซื้อยังไม่ครบ: ชื่อผู้ซื้อ");
    expect(buyerMissingText({ ...FULL, address: "" })).toBe("ข้อมูลผู้ซื้อยังไม่ครบ: ที่อยู่");
    expect(buyerMissingText({ ...FULL, taxId: "" })).toBe("ข้อมูลผู้ซื้อยังไม่ครบ: เลขผู้เสียภาษี 13 หลัก");
    expect(buyerMissingText({ ...FULL, branchMode: "branch", branchNumber: "" })).toBe(
      "ข้อมูลผู้ซื้อยังไม่ครบ: เลขสาขา",
    );
    expect(buyerMissingText({ ...FULL, name: "", address: "", taxId: "" })).toBe(
      "ข้อมูลผู้ซื้อยังไม่ครบ: ชื่อผู้ซื้อ · ที่อยู่ · เลขผู้เสียภาษี 13 หลัก",
    );
  });

  it("ฝั่ง server ปฏิเสธทีละข้อ", () => {
    const b = buyerFromForm(FULL);
    expect(buyerError({ ...b, name: "" })).toBe("ต้องกรอกชื่อผู้ซื้อ");
    expect(buyerError({ ...b, address: " " })).toBe("ต้องกรอกที่อยู่ผู้ซื้อ");
    expect(buyerError({ ...b, taxId: "123" })).toMatch(/13 หลัก/);
    expect(buyerError({ ...b, branch: "สาขา 1" })).toMatch(/สาขา/);
  });

  it("สาขา 3 ทาง (D223) → ค่าที่เก็บ", () => {
    expect(buyerFromForm(FULL).branch).toBe("สำนักงานใหญ่");
    expect(buyerFromForm({ ...FULL, branchMode: "branch", branchNumber: "12" }).branch).toBe("00012");
    expect(buyerFromForm({ ...FULL, branchMode: "none" }).branch).toBe("");
    expect(isValidBranch("")).toBe(true);
    expect(isValidBranch("สำนักงานใหญ่")).toBe(true);
    expect(isValidBranch("00012")).toBe(true);
    expect(isValidBranch("12")).toBe(false);
    expect(isValidBranch("123456")).toBe(false);
  });

  it("สาขาที่: เลขเกิน 5 หลัก = ไม่ครบ (ตรวจค่าที่พิมพ์ ไม่ใช่ค่าหลัง pad)", () => {
    expect(buyerChecks({ ...FULL, branchMode: "branch", branchNumber: "123456" })[3].ok).toBe(false);
    expect(buyerChecks({ ...FULL, branchMode: "branch", branchNumber: "1a" })[3].ok).toBe(false);
  });

  it("trim ชื่อ/ที่อยู่ก่อนเก็บ", () => {
    const b = buyerFromForm({ ...FULL, name: "  ก  ", address: " ข " });
    expect(b.name).toBe("ก");
    expect(b.address).toBe("ข");
  });
});

describe("B31 — Q4 เลขผู้เสียภาษี: 13 หลักตัวเลขเท่านั้น ไม่ตรวจ checksum", () => {
  it("ตัดขีด/ช่องว่างที่พิมพ์มา", () => {
    expect(normalizeTaxId("0-1055-58123-45-6")).toBe("0105558123456");
    expect(normalizeTaxId(" 0105558123456 ")).toBe("0105558123456");
    expect(normalizeTaxId(null)).toBe("");
  });
  it("checksum ผิดก็ผ่าน (เจ้าของสั่ง)", () => {
    // 0105558123450 — หลักสุดท้ายไม่ตรงสูตรตรวจของกรมสรรพากร แต่ต้องผ่าน
    expect(buyerChecks({ ...FULL, taxId: "0105558123450" })[2].ok).toBe(true);
  });
  it("12/14 หลัก หรือมีตัวอักษร = ไม่ผ่าน", () => {
    for (const t of ["010555812345", "01055581234567", "010555812345A"]) {
      expect(buyerChecks({ ...FULL, taxId: t })[2].ok).toBe(false);
    }
  });
});

describe("B31 — ยอดบนใบ = ถอดจากยอดรวม VAT (B11)", () => {
  it("1,070 → ฐาน 1,000 · VAT 70", () => {
    expect(taxInvoiceAmounts(1070)).toEqual({ gross: 1070, base: 1000, vat: 70 });
  });
  it("350 → VAT 22.90 · ฐาน 327.10 (ฐาน = ยอด − VAT ไม่ปัดแยก)", () => {
    const s = taxInvoiceAmounts(350);
    expect(s.vat).toBe(22.9);
    expect(s.base).toBe(327.1);
    expect(s.base + s.vat).toBe(350);
  });
});

describe("B31 — Q3 วันที่ใบ + เดือนที่ยื่นแล้ว", () => {
  it("วันที่บนใบ = วันขายของบิล", () => {
    expect(issueDateOf({ businessDate: "2026-11-30" })).toBe("2026-11-30");
  });
  it("เดือนที่ยื่น ภพ.30 แล้ว = เตือน (ไม่ใช่ null) · เดือนอื่น = null", () => {
    expect(filedMonthWarn("2026-11-30", ["2026-11"])).toMatch(/ภพ\.30 เดือน 11\/2026 ยื่นไปแล้ว/);
    expect(filedMonthWarn("2026-12-01", ["2026-11"])).toBeNull();
    expect(filedMonthWarn(null, ["2026-11"])).toBeNull();
  });
});

describe("B31 — ปุ่มเทาบอกเหตุผล (Q8/Q10)", () => {
  const OK: IssueState = {
    isVat: true,
    sellerMissing: [],
    status: "ปกติ",
    dayPosted: false,
    hasLive: false,
    canWrite: true,
    businessDate: "2026-12-20",
    grandTotal: 350,
  };
  it("ครบเงื่อนไข = ออกได้", () => {
    expect(issueBlockReason(OK)).toBeNull();
  });
  it("ไม่จด VAT มาก่อนทุกข้อ", () => {
    expect(issueBlockReason({ ...OK, isVat: false, status: "เปิดอยู่" })).toMatch(/ไม่ได้จด VAT/);
  });
  it("บิลยังเปิด / ยกเลิก / มีใบแล้ว / วันลงบัญชีแล้ว", () => {
    expect(issueBlockReason({ ...OK, status: "เปิดอยู่" })).toMatch(/ยังไม่ได้รับเงิน/);
    expect(issueBlockReason({ ...OK, status: "ยกเลิก" })).toMatch(/ถูกยกเลิก/);
    expect(issueBlockReason({ ...OK, hasLive: true })).toMatch(/ออกใบกำกับภาษีเต็มรูปไปแล้ว/);
    expect(issueBlockReason({ ...OK, dayPosted: true })).toBe(
      "ยอดวันที่ 20/12/2026 ลงบัญชีไปแล้ว — ถอนการลงบัญชีวันนั้นก่อน (แท็บแดชบอร์ด) แล้วออกใบกำกับภาษีเต็มรูป แล้วลงบัญชีใหม่",
    );
  });
  it("🚨 F2-5 ข้อมูลผู้ขายไม่ครบ = ออกไม่ได้ + บอกช่องที่ขาด (ม.86/4)", () => {
    expect(sellerMissingFields({ name: "บริษัท ก", address: "1 ถนน", taxId: "0-1055-00000-00-1" })).toEqual([]);
    expect(sellerMissingFields({ name: "โรงที่สอง", address: null, taxId: null })).toEqual(["ที่อยู่", "เลขผู้เสียภาษี 13 หลัก"]);
    expect(sellerMissingFields({ name: "x", address: "  ", taxId: "123" })).toEqual(["ที่อยู่", "เลขผู้เสียภาษี 13 หลัก"]);
    expect(sellerMissingFields(null)).toEqual(["ชื่อกิจการ", "ที่อยู่", "เลขผู้เสียภาษี 13 หลัก"]);
    expect(issueBlockReason({ ...OK, sellerMissing: ["ที่อยู่"] })).toBe(
      "ข้อมูลกิจการยังไม่ครบ: ที่อยู่ — ใบกำกับภาษีเต็มรูปต้องมีชื่อ ที่อยู่ และเลขผู้เสียภาษีของผู้ขาย (กรอกที่ ตั้งค่า → กิจการ)",
    );
  });
  it("F2-5 วันที่ในข้อความตามรูปแบบหน้าจอ (D161) · ไม่ส่ง = DD/MM/YYYY เดิม", () => {
    const be = (iso: string) => `[${iso}]`;
    expect(issueBlockReason({ ...OK, dayPosted: true, fmtDate: be })).toContain("ยอดวันที่ [2026-12-20] ลงบัญชีไปแล้ว");
    expect(voidBlockReason({ canConfig: true, dayPosted: true, businessDate: "2026-12-20", fmtDate: be })).toContain("[2026-12-20]");
    expect(issuedText("BT261222-001", "2026-12-22", be)).toBe("ออกใบกำกับภาษีเต็มรูป BT261222-001 แล้ว (ลงวันที่ [2026-12-22] = วันขาย)");
    expect(issuedText("BT261222-001", "2026-12-22")).toContain("22/12/2026");
    expect(filedMonthWarn("2026-12-05", ["2026-12"], (p) => `<${p}>`)).toContain("ภพ.30 เดือน <2026-12> ยื่นไปแล้ว");
  });
  it("บิลยอด 0 (แถมทั้งบิล) ออกไม่ได้", () => {
    expect(issueBlockReason({ ...OK, grandTotal: 0 })).toMatch(/ยอด 0 บาท/);
  });
  it("ไม่มีสิทธิ์ขาย", () => {
    expect(issueBlockReason({ ...OK, canWrite: false })).toMatch(/ไม่มีสิทธิ์/);
  });
  it("ยกเลิกใบ: เฉพาะหัวหน้าบาร์/เจ้าของ · วันลงบัญชีแล้วไม่ได้", () => {
    expect(voidBlockReason({ canConfig: true, dayPosted: false, businessDate: "2026-12-20" })).toBeNull();
    expect(voidBlockReason({ canConfig: false, dayPosted: false, businessDate: null })).toMatch(/หัวหน้าบาร์/);
    expect(voidBlockReason({ canConfig: true, dayPosted: true, businessDate: "2026-12-20" })).toMatch(
      /ลงบัญชีไปแล้ว.*ยกเลิกใบกำกับภาษีเต็มรูป/,
    );
  });
  it("postedDayText ไม่มีวันที่ ไม่พัง", () => {
    expect(postedDayText(null, "ทำ")).toMatch(/^ยอดวันที่ ของบิลนี้/);
  });
});

describe("B31 — Q6 ข้อความอ้างอิงบนกระดาษ", () => {
  it("ออกแทนใบอย่างย่อ", () => {
    expect(replacesAbbrText("BR-261220-004")).toBe("ออกแทนใบกำกับภาษีอย่างย่อเลขที่ BR-261220-004");
    expect(replacesAbbrText(null)).toBeNull();
    expect(replacesAbbrText("  ")).toBeNull();
  });
  it("ออกแทนใบเต็มรูปที่ยกเลิก", () => {
    expect(replacesFullText("BT261220-001")).toBe("ออกแทนใบกำกับภาษีเต็มรูปเลขที่ BT261220-001 (ยกเลิก)");
    expect(replacesFullText(undefined)).toBeNull();
  });
  it("ตราบนใบอย่างย่อที่พิมพ์ซ้ำ", () => {
    expect(replacedStampText("BT261220-002")).toBe("ถูกแทนด้วยใบกำกับภาษีเต็มรูปเลขที่ BT261220-002");
    expect(replacedStampText("")).toBeNull();
  });
});
