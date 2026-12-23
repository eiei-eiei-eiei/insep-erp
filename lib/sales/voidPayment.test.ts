import { describe, it, expect } from "vitest";
import {
  snapshotMatches, voidPaymentBlock, voidPaymentBlockText, voidReasonError, voidPaymentConfirmText,
  VOID_PAY_BLOCK, type VoidPayCtx, type VoidPayRow,
} from "./voidPayment";

const row = (seq: number, x: Partial<VoidPayRow> = {}): VoidPayRow => ({
  seq, voided: false, hasSnapshot: true, afterMatches: true, bill: { date: "2026-12-10", vat: 70 }, ...x,
});
const ctx = (x: Partial<VoidPayCtx> = {}): VoidPayCtx => ({
  orderStatus: "รอคลังจัดส่ง", hasCreditNote: false, rows: [row(1)], todayMonth: "2026-12", filedVatMonths: new Set(), ...x,
});

describe("D230 voidPaymentBlock — ลำดับด่าน (ฝาแฝด fn_sales_void_payment)", () => {
  it("ผ่านทุกด่าน = null", () => {
    expect(voidPaymentBlock(ctx(), 1)).toBeNull();
    expect(voidPaymentBlockText(ctx(), 1)).toBeNull();
  });
  it("ออเดอร์ยกเลิก มาก่อนทุกด่าน", () => {
    expect(voidPaymentBlock(ctx({ orderStatus: "ยกเลิก", hasCreditNote: true }), 1)).toBe("cancelled");
  });
  it("ครั้งที่ยกเลิกไปแล้ว / ไม่มีครั้งนั้น", () => {
    expect(voidPaymentBlock(ctx({ rows: [row(1, { voided: true })] }), 1)).toBe("voided");
    expect(voidPaymentBlock(ctx(), 9)).toBe("voided");
  });
  it("มีใบลดหนี้ = ไม่ได้", () => {
    expect(voidPaymentBlock(ctx({ hasCreditNote: true }), 1)).toBe("credit_note");
  });
  it("ได้เฉพาะครั้งล่าสุดที่ยังไม่ยกเลิก — ครั้งหลังยกเลิกแล้ว ครั้งก่อนกลายเป็นล่าสุด", () => {
    const two = ctx({ rows: [row(1), row(2)] });
    expect(voidPaymentBlock(two, 1)).toBe("not_latest");
    expect(voidPaymentBlock(two, 2)).toBeNull();
    const afterVoid = ctx({ rows: [row(1), row(2, { voided: true })] });
    expect(voidPaymentBlock(afterVoid, 1)).toBeNull();
  });
  it("ไม่มี snapshot (รับก่อน 0135) / ออเดอร์เปลี่ยนไปแล้ว", () => {
    expect(voidPaymentBlock(ctx({ rows: [row(1, { hasSnapshot: false, afterMatches: false })] }), 1)).toBe("no_snapshot");
    expect(voidPaymentBlock(ctx({ rows: [row(1, { afterMatches: false })] }), 1)).toBe("changed");
  });
  it("ด่าน VAT = cancelMode (D159): เดือนก่อน / ยื่น ภพ.30 แล้ว = ต้องลดหนี้ · ไม่มี VAT = ผ่าน", () => {
    expect(voidPaymentBlock(ctx({ rows: [row(1, { bill: { date: "2026-11-30", vat: 70 } })] }), 1)).toBe("vat_locked");
    expect(voidPaymentBlock(ctx({ filedVatMonths: new Set(["2026-12"]) }), 1)).toBe("vat_locked");
    expect(voidPaymentBlock(ctx({ rows: [row(1, { bill: { date: "2026-11-30", vat: 0 } })] }), 1)).toBeNull();
    expect(voidPaymentBlock(ctx({ rows: [row(1, { bill: null })] }), 1)).toBeNull();
  });
  it("ทุก key มีประโยค", () => {
    for (const [k, v] of Object.entries(VOID_PAY_BLOCK)) expect(v.length, k).toBeGreaterThan(10);
  });
});

describe("snapshotMatches", () => {
  const after = { status: "รอคลังจัดส่ง", deposit: 500, outstanding_balance: 570, next_status: "ชำระยอดค้าง" };
  it("เท่ากันทุกช่อง (ตัวเลขทนเศษ string/number)", () => {
    expect(snapshotMatches(after, { ...after, deposit: "500.00", outstanding_balance: 570.001 })).toBe(true);
  });
  it("ช่องไหนเปลี่ยน = false · ไม่มี snapshot = false", () => {
    expect(snapshotMatches(after, { ...after, status: "จัดส่งแล้ว" })).toBe(false);
    expect(snapshotMatches(after, { ...after, outstanding_balance: 0 })).toBe(false);
    expect(snapshotMatches(null, after)).toBe(false);
  });
});

describe("ข้อความกล่องยืนยัน / เหตุผล", () => {
  it("เหตุผลสั้นเกิน = error", () => {
    expect(voidReasonError("  ")).not.toBeNull();
    expect(voidReasonError("พิมพ์ยอดผิด")).toBeNull();
  });
  it("บอกเลขเอกสารที่จะยกเลิก + ไม่ใช้เลขซ้ำ", () => {
    const t = voidPaymentConfirmText({ seq: 2, label: "ชำระยอดค้าง", amount: 1070, docNo: "IV-0002" }, (n) => n.toFixed(2));
    expect(t).toContain("ครั้งที่ 2");
    expect(t).toContain("IV-0002");
    expect(t).toContain("ไม่ถูกใช้ซ้ำ");
  });
});
