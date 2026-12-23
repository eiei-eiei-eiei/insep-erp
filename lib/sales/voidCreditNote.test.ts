import { describe, it, expect } from "vitest";
import {
  latestLiveCn, cnVoidBlockText, cnRefundOf, cnRefundWarn, cnVoidResultText, cnVoidConfirmText,
  CN_VOID_NO_CAP, CN_CANCEL_KIND_TEXT, CN_REPLACE_PARTIAL_TEXT, cnVoidedText, cnNotLatestText, cnVoidFiledText,
  type CnVoidRow,
} from "./voidCreditNote";
import { cnInputError, cnDateFiledText, CN_DATE_FILED_TAIL } from "./creditNote";

/** D232 — ด่าน/ประโยคของ "ยกเลิกใบลดหนี้ขาย" (ทั้ง 2 ทิศ: กดได้เมื่อควร · เทาเมื่อไม่ควร) */
const row = (cnNo: string, createdAt: string, extra: Partial<CnVoidRow> = {}): CnVoidRow => ({
  cnNo, kind: "return", cnDate: "2026-12-10", createdAt, voided: false, ...extra,
});

describe("latestLiveCn — ใบล่าสุดที่ยังไม่ยกเลิก", () => {
  it("เรียงเวลาที่ออก ไม่ใช่เลข (ใบที่ออกทีหลังแต่ลงวันที่ก่อนได้เลขน้อยกว่า)", () => {
    const rows = [row("CN-261210-002", "2026-12-10T03:00:00Z"), row("CN-261205-001", "2026-12-12T03:00:00Z")];
    expect(latestLiveCn(rows)).toBe("CN-261205-001");
  });
  it("ข้ามใบที่ยกเลิก · เวลาเท่ากัน = เลขมากกว่า · ไม่มีใบ = null", () => {
    const rows = [
      row("CN-1", "2026-12-10T03:00:00Z"),
      row("CN-2", "2026-12-10T03:00:00Z"),
      row("CN-3", "2026-12-11T03:00:00Z", { voided: true }),
    ];
    expect(latestLiveCn(rows)).toBe("CN-2");
    expect(latestLiveCn([row("CN-1", "x", { voided: true })])).toBeNull();
  });
});

describe("cnVoidBlockText — 2 ทิศ", () => {
  const rows = [row("CN-1", "2026-12-10T01:00:00Z"), row("CN-2", "2026-12-11T01:00:00Z")];
  const base = { canConfig: true, rows, filedMonths: [] as string[], mode: "void" as const };
  it("✅ ใบล่าสุด · เดือนยังไม่ยื่น · ใบบางส่วน = กดได้", () => {
    expect(cnVoidBlockText({ ...base, cnNo: "CN-2" })).toBeNull();
  });
  it("❌ ไม่มีสิทธิ์ · ยกเลิกแล้ว · ไม่ใช่ใบล่าสุด · เดือนยื่นแล้ว", () => {
    expect(cnVoidBlockText({ ...base, canConfig: false, cnNo: "CN-2" })).toBe(CN_VOID_NO_CAP);
    expect(cnVoidBlockText({ ...base, cnNo: "CN-1" })).toBe(cnNotLatestText("CN-2"));
    expect(cnVoidBlockText({ ...base, cnNo: "CN-9" })).toBe(cnVoidedText("CN-9"));
    const voided = [rows[0], { ...rows[1], voided: true }];
    expect(cnVoidBlockText({ ...base, rows: voided, cnNo: "CN-2" })).toBe(cnVoidedText("CN-2"));
    // ยกเลิกใบหลังแล้ว ใบก่อนกลายเป็นใบล่าสุด = กดได้
    expect(cnVoidBlockText({ ...base, rows: voided, cnNo: "CN-1" })).toBeNull();
    expect(cnVoidBlockText({ ...base, filedMonths: ["2026-12"], cnNo: "CN-2" })).toBe(cnVoidFiledText("2026-12-10"));
  });
  it("เดือนแสดงตามรูปแบบที่ส่งมา (D161) · อ่านเดือนที่ยื่นไม่ได้ (null) = ไม่บล็อกบนจอ", () => {
    expect(cnVoidBlockText({ ...base, filedMonths: ["2026-12"], cnNo: "CN-2", fmtMonth: () => "ธ.ค. 2569" }))
      .toBe("ภพ.30 เดือน ธ.ค. 2569 ยื่นแล้ว — ยกเลิกใบลดหนี้ไม่ได้ (ภาษีของงวดที่ยื่นไปแล้วจะเปลี่ยน)");
    expect(cnVoidBlockText({ ...base, filedMonths: null, cnNo: "CN-2" })).toBeNull();
  });
  it("ใบยกเลิกทั้งออเดอร์: ยกเลิกเปล่า ❌ · ออกใบใหม่แทน ✅ · ใบบางส่วนออกใบใหม่แทน ❌", () => {
    const c = [row("CN-1", "t", { kind: "cancel" })];
    expect(cnVoidBlockText({ ...base, rows: c, cnNo: "CN-1" })).toBe(CN_CANCEL_KIND_TEXT);
    expect(cnVoidBlockText({ ...base, rows: c, cnNo: "CN-1", mode: "replace" })).toBeNull();
    expect(cnVoidBlockText({ ...base, cnNo: "CN-2", mode: "replace" })).toBe(CN_REPLACE_PARTIAL_TEXT);
  });
});

describe("Q2 — ใบที่คืนเงินไปแล้ว", () => {
  const tx = { status: "ปกติ", account_name: "กสิกร", ap_ar_status: null, settled_on: null, transaction_date: "2026-12-10", net_amount: 107 };
  it("คืนตอนออก / AP ที่เคลียแล้ว = คืนแล้ว · AP ค้าง / บิลยกเลิก = ยังไม่คืน", () => {
    expect(cnRefundOf(tx)).toEqual({ account: "กสิกร", amount: 107, date: "2026-12-10" });
    expect(cnRefundOf({ ...tx, settled_on: "2026-12-15" })?.date).toBe("2026-12-15");
    expect(cnRefundOf({ ...tx, ap_ar_status: "AP", account_name: null })).toBeNull();
    expect(cnRefundOf({ ...tx, status: "ยกเลิก" })).toBeNull();
    expect(cnRefundOf(null)).toBeNull();
  });
  it("กล่องเหลืองบอกบัญชี/ยอด/วันที่ + ทางออกต่อชนิดใบ", () => {
    const w = cnRefundWarn(cnRefundOf(tx), "return", (d) => d, (n) => n.toFixed(2))!;
    expect(w).toContain("฿107.00 จากบัญชี กสิกร วันที่ 2026-12-10");
    expect(w).toContain("เงินที่คืนจริงจะหายจากยอดบัญชี");
    expect(w).toContain("ให้ออกใบใหม่แทน");
    expect(cnRefundWarn(cnRefundOf(tx), "cancel", (d) => d, String)).toContain("ใบใหม่ลงเงินคืนใหม่");
    expect(cnRefundWarn(null, "return", String, String)).toBeNull();
  });
});

describe("ผลหลังยกเลิก + กล่องยืนยัน", () => {
  it("คลังติดลบ / เดือนสรรพสามิตปิด = เหลือง · ปกติ = เขียว", () => {
    expect(cnVoidResultText("CN-1", { negative_stock: [], excise_locked_months: [] })).toEqual({ warn: false, text: "ยกเลิกใบลดหนี้ CN-1 แล้ว" });
    const r = cnVoidResultText("CN-1", { negative_stock: [{ item: "เหล้า A", qty_after: -2 }], excise_locked_months: ["2026-12"] });
    expect(r.warn).toBe(true);
    expect(r.text).toContain("คลังติดลบ: เหล้า A -2");
    expect(r.text).toContain("เดือน 12/2026 ปิดบัญชีสรรพสามิตไปแล้ว");
  });
  it("ยืนยันบอกสต็อกเฉพาะใบที่รับคืนเข้าสต็อก", () => {
    expect(cnVoidConfirmText({ cnNo: "CN-1", kind: "return", total: 107, restocked: true }, String)).toContain("สินค้าที่รับคืนเข้าสต็อกจะถูกหักออก");
    expect(cnVoidConfirmText({ cnNo: "CN-1", kind: "discount", total: 107, restocked: false }, String)).not.toContain("สต็อก");
  });
});

describe("D232 Q4 — ห้ามลงวันที่ใบลดหนี้ในเดือนที่ยื่น ภพ.30 แล้ว (ฝั่งจอ)", () => {
  const bills = [{ txId: "T", date: "2026-11-05", taxInvoiceNo: "INV", taxInvoiceDate: "2026-11-05", preVat: 100, vat: 7, net: 107, wht: 0 }];
  const ok = { reason: "return", detail: "", bills, today: "2026-12-24" };
  it("❌ เดือนที่ยื่นแล้ว · ✅ เดือนปัจจุบัน · ไม่ส่งเดือนที่ยื่น = ไม่ตรวจ", () => {
    expect(cnInputError({ ...ok, date: "2026-11-20", filedVatMonths: ["2026-11"] })).toBe(cnDateFiledText("2026-11-20"));
    expect(cnInputError({ ...ok, date: "2026-12-24", filedVatMonths: ["2026-11"] })).toBeNull();
    expect(cnInputError({ ...ok, date: "2026-11-20" })).toBeNull();
  });
  it("ประโยคบอกทางออก + เดือนตามรูปแบบแอป", () => {
    expect(cnDateFiledText("2026-11-20")).toBe(`ภพ.30 เดือน 11/2026 ${CN_DATE_FILED_TAIL}`);
    expect(cnDateFiledText("2026-11-20", () => "พ.ย. 2569")).toBe("ภพ.30 เดือน พ.ย. 2569 ยื่นแล้ว — ลงวันที่ใบลดหนี้ในเดือนที่ยังไม่ยื่น ภพ.30");
  });
});

// ── รายงานฝั่งบัญชี: ใบที่ยกเลิก = บิลยกเลิก → ไม่อยู่ใน ภพ.30 / แดชบอร์ด (ไม่แก้สูตร — ด่าน status เดิม A2) ──
import { taxReport, dashboardData, type Tx } from "../accounting/calc";
import { SALES_CREDIT_TYPE } from "../accounting/creditNote";
import { creditNoteDocsHtml } from "@/app/(app)/sales/_components/print";
import { COMPANY, ITEMS, vatOrder } from "./salesDocHtml.fixtures";

describe("D232 — บิลลดหนี้ขายที่ยกเลิกไม่นับในรายงาน", () => {
  const EID = "EID01";
  const tx = (o: Partial<Tx>): Tx => ({
    tx_id: "X", transaction_date: "2026-11-05", type: SALES_CREDIT_TYPE, account_name: "ธนาคาร", category: "รายได้ค่าสินค้า",
    contact_name: "ลูกค้า ก", amount_after_discount: 1000, vat_amount: 70, wht_rate: 0, wht_amount: 0, net_amount: 1070,
    tax_invoice_no: "CN-1", tax_invoice_date: "2026-11-05", status: "ปกติ", entity_id: EID, ap_ar_status: null, ...o,
  });
  it("ใบปกติหักภาษีขาย · ยกเลิกแล้ว = ภาษีขายกลับเท่าก่อนออก · ใบใหม่แทนหักครั้งเดียว", () => {
    const live = tx({ tx_id: "C1" });
    const voided = tx({ tx_id: "C1", status: "ยกเลิก" });
    const replacement = tx({ tx_id: "C2", tax_invoice_no: "CN-2" });
    expect(taxReport("2026-11", EID, 0, [live], {}).totalSalesVat).toBe(-70);
    expect(taxReport("2026-11", EID, 0, [voided], {}).totalSalesVat).toBe(0);
    const r = taxReport("2026-11", EID, 0, [voided, replacement], {});
    expect(r.sales.map((s) => s.invoiceNo)).toEqual(["CN-2"]);
    expect(r.totalSalesVat).toBe(-70);
  });
  it("แดชบอร์ด: ใบที่ยกเลิกไม่ลดรายรับ", () => {
    const none = new Set<string>();
    const a = dashboardData("2026-11", EID, [tx({ tx_id: "C1", status: "ยกเลิก" })], none);
    const b = dashboardData("2026-11", EID, [], none);
    expect(a).toEqual(b);
    // positive control — ใบปกติทำให้แดชบอร์ดเปลี่ยนจริง (ไม่ใช่ฟังก์ชันไม่สนแถวนี้เลย)
    expect(dashboardData("2026-11", EID, [tx({ tx_id: "C1" })], none)).not.toEqual(b);
  });
});

describe("D232 — พิมพ์ใบที่ยกเลิก: ตรา + หัว (ยกเลิก) · ใบปกติไม่เปลี่ยน", () => {
  const cn = {
    cnNo: "CN-261105-001", cnDate: "2026-11-05", reasonText: "คืนสินค้า",
    refs: [{ docNo: "TAX-1", date: "2026-10-15", preVat: 1000, vat: 70 }],
    original: 1000, correct: 0, diff: 1000, vat: 70, total: 1070, refund: 1070, wht: 0, refundAccount: "",
  };
  it("ใบที่ยกเลิกมีตรา + data-doc-title (ยกเลิก) · ใบแทนพิมพ์เลขใบเดิม", () => {
    const live = creditNoteDocsHtml(COMPANY, vatOrder(0), ITEMS, cn);
    const voided = creditNoteDocsHtml(COMPANY, vatOrder(0), ITEMS, { ...cn, voided: true });
    expect(live).not.toContain("ใบลดหนี้ (ยกเลิก)");
    expect(voided).toContain('data-doc-title="ใบลดหนี้ (ยกเลิก)"');
    expect(voided).toContain("position:relative;");
    expect(creditNoteDocsHtml(COMPANY, vatOrder(0), ITEMS, { ...cn, replacesCnNo: "CN-261101-001" })).toContain("ออกแทนใบเลขที่");
  });
});
