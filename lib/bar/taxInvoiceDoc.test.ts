import { describe, it, expect } from "vitest";
import { buildReceipt, docKind, shouldShowQr, type ReceiptInput } from "./receipt";
import { receiptHtml } from "./print80";
import { resolveLayout } from "./layout";
import { barTotals } from "./totals";
import { vatFromGross } from "./vat";
import type { CartLine } from "./types";
import { branchText, taxInvoiceFromRow, type TaxInvoiceRecord } from "./taxInvoice";
import {
  buildTaxInvoiceA4,
  taxInvoiceA4Document,
  taxInvoiceA4Html,
  taxInvoiceTotalsError,
  TAX_INVOICE_SHEET_CSS,
} from "./taxInvoiceDoc";

/**
 * golden **B31** (ต่อ) — ใบพิมพ์ใบกำกับภาษีเต็มรูปของบาร์ (D224 F2-3)
 * 🚨 ใบประกอบจาก **ค่าแช่** เท่านั้น: ผู้ซื้อ/วันที่/ยอดภาษีบนกระดาษ = แถว `bar_tax_invoice` = แถวในบัญชี (I4)
 * ★ เลขตัวอย่างใช้รูปจริงของระบบ `BT261110-001` (ตัวนำหน้าติดวันที่)
 */

const LINES: CartLine[] = [
  { menuId: "M1", menuName: "Negroni", qty: 2, price: 260 },
  { menuId: "M2", menuName: "ทดสอบ D224 ของหวาน", qty: 1, price: 550 },
];
const TOT = barTotals(LINES); // 1,070

const INV: TaxInvoiceRecord = {
  taxNo: "BT261110-001",
  saleNo: "B261110-003",
  issueDate: "2026-11-10",
  status: "ปกติ",
  buyer: { name: "ทดสอบ D224 บริษัทผู้ซื้อ จำกัด", address: "99 ถนนทดสอบ กรุงเทพฯ", taxId: "0105561234567", branch: "สำนักงานใหญ่" },
  gross: 1070,
  base: 1000,
  vat: 70,
  abbrNo: "BR261111-004",
  replacesNo: null,
  voidReason: null,
};
const SELLER = { name: "บริษัท ทดสอบ D224 จำกัด", address: "1 ถนนผู้ขาย", taxId: "0105500000001", branch: "00000", isVat: true };

const r80 = (over: Partial<ReceiptInput> = {}): ReceiptInput => ({
  status: "ปกติ",
  saleNo: INV.saleNo,
  rcptNo: INV.abbrNo,
  lines: LINES,
  totals: TOT,
  seller: SELLER,
  printedAt: "2026-11-11T01:10:00+07:00",
  dateFormat: "dd_mm_yyyy_be",
  taxInvoice: INV,
  ...over,
});

describe("branchText — สาขาบนใบ", () => {
  it("ผู้ซื้อ: ว่าง = ไม่ระบุ → ไม่พิมพ์ (D223) · สนญ. · เลขสาขา", () => {
    expect(branchText("", "buyer")).toBeNull();
    expect(branchText("สำนักงานใหญ่", "buyer")).toBe("สำนักงานใหญ่");
    expect(branchText("00002", "buyer")).toBe("สาขาที่ 00002");
  });
  it("ผู้ขาย: ว่าง/-/00000 = สำนักงานใหญ่ (กติกาเดียวกับ formatBranch ของ ภพ.30) · 1-4 หลักเติม 0", () => {
    for (const b of [null, "", "-", "00000", "สำนักงานใหญ่"]) expect(branchText(b, "seller")).toBe("สำนักงานใหญ่");
    expect(branchText("12", "seller")).toBe("สาขาที่ 00012");
  });
});

describe("taxInvoiceFromRow — แถว DB → ค่าแช่", () => {
  it("ตัวเลข numeric (string จาก PostgREST) เป็น number · null คงเป็น null", () => {
    const r = taxInvoiceFromRow({
      tax_no: "BT261110-001", sale_no: "B1", issue_date: "2026-11-10", status: "ยกเลิก",
      buyer_name: "ก", buyer_address: "ข", buyer_tax_id: "0105561234567", buyer_branch: "",
      gross: "1070.00", base: "1000.00", vat: "70.00", abbr_no: null, replaces_no: "BT261110-000", void_reason: "พิมพ์ผิด",
    });
    expect(r).toMatchObject({ status: "ยกเลิก", gross: 1070, base: 1000, vat: 70, abbrNo: null, replacesNo: "BT261110-000" });
    expect(r.buyer.branch).toBe("");
  });
});

describe("80 มม. — DocKind tax-full", () => {
  it("มีใบเต็มรูป = ชนิด tax-full เสมอ (แม้ไม่ได้ขอใบเสร็จ) · ไม่มี QR เด็ดขาด", () => {
    expect(docKind({ status: "ปกติ", taxInvoice: INV })).toBe("tax-full");
    expect(shouldShowQr({ status: "เปิดอยู่", qrPayload: "x", taxInvoice: INV })).toBe(false);
    const d = buildReceipt(r80({ qrPayload: "x" }));
    expect(d.hasQr).toBe(false);
  });

  it("หัว 'ใบกำกับภาษี' · เลขที่ = เลขใบ · วันที่ = วันขาย (ไม่ใช่เวลาพิมพ์) · อ้างใบอย่างย่อ", () => {
    const d = buildReceipt(r80());
    expect(d.title).toBe("ใบกำกับภาษี/ใบเสร็จรับเงิน");
    expect(d.docNo).toBe("BT261110-001");
    expect(d.docDate).toBe("10/11/2569");
    expect(d.refLines).toEqual(["ออกแทนใบกำกับภาษีอย่างย่อเลขที่ BR261111-004"]);
  });

  it("🚨 ผู้ซื้อมาจากค่าแช่ ไม่ใช่ buyer ที่ส่งมา (ลูกค้าบาร์แก้ทีหลังได้)", () => {
    const d = buildReceipt(r80({ buyer: { name: "ชื่อใหม่ในทะเบียนลูกค้า" } }));
    expect(d.buyer?.name).toBe(INV.buyer.name);
    expect(d.buyerBranch).toBe("สำนักงานใหญ่");
    expect(d.sellerBranch).toBe("สำนักงานใหญ่");
  });

  it("🚨 ยอดภาษีบนกระดาษ = ค่าแช่บนใบ (I4) ไม่คิดใหม่", () => {
    const d = buildReceipt(r80({ taxInvoice: { ...INV, base: 999.99, vat: 70.01 } }));
    expect(d.vat).toEqual({ base: 999.99, vat: 70.01, gross: 1070 });
    // ใบปกติ: เท่าสูตร B11 พอดี
    expect(buildReceipt(r80()).vat).toEqual(vatFromGross(1070));
  });

  it("🚨 บล็อกผู้ซื้อเปิดบังคับ แม้ผังที่ตั้งไว้ปิดบล็อกลูกค้า — ล็อกพร้อมเหตุผล", () => {
    const d = buildReceipt(r80({ layout: { off: ["buyer"] } }));
    expect(d.layout.on("buyer")).toBe(true);
    expect(d.layout.lockReason("buyer")).toMatch(/ใบกำกับภาษีเต็มรูปต้องมีข้อมูลผู้ซื้อ/);
    const html = receiptHtml(d);
    expect(html).toContain("ผู้ซื้อ");
    expect(html).toContain(INV.buyer.name);
    expect(html).toContain("เลขประจำตัวผู้เสียภาษี 0105561234567");
    // ★ สลิปปกติ: ปิดบล็อกลูกค้าได้เหมือนเดิม
    expect(resolveLayout({ off: ["buyer"] }, { isVat: true }).on("buyer")).toBe(false);
  });

  it("🚨 F2-5 ที่อยู่ผู้ขายเปิดบังคับ แม้ร้านปิดไว้ (siamdist ปิดอยู่จริง) — ใบอย่างย่อยังปิดได้", () => {
    const d = buildReceipt(r80({ layout: { off: ["sellerAddress", "buyer"] } }));
    expect(d.layout.on("sellerAddress")).toBe(true);
    expect(d.layout.lockReason("sellerAddress")).toBe("ปิดไม่ได้ — ใบกำกับภาษีเต็มรูปต้องมีที่อยู่ผู้ขาย");
    expect(d.layout.lockReason("buyer")).toBe("ปิดไม่ได้ — ใบกำกับภาษีเต็มรูปต้องมีข้อมูลผู้ซื้อ");
    expect(receiptHtml(d)).toContain(SELLER.address);
    const abbr = buildReceipt(r80({ taxInvoice: null, layout: { off: ["sellerAddress"] } }));
    expect(abbr.layout.on("sellerAddress")).toBe(false);
    expect(receiptHtml(abbr)).not.toContain(SELLER.address);
  });

  it("กระดาษมีครบ: เลขที่ · วันที่ · อ้างอิง · เลขภาษี+สาขาผู้ขาย · VAT แยก", () => {
    const html = receiptHtml(buildReceipt(r80()));
    for (const t of [
      "เลขที่ BT261110-001", "วันที่ 10/11/2569", "ออกแทนใบกำกับภาษีอย่างย่อเลขที่ BR261111-004",
      "เลขประจำตัวผู้เสียภาษี 0105500000001 (สำนักงานใหญ่)", "ยอดก่อนภาษี", "1,000.00", "70.00",
    ]) expect(html, t).toContain(t);
  });

  it("ผู้ซื้อไม่ระบุสาขา (บุคคล) → ไม่พิมพ์บรรทัดสาขา", () => {
    const d = buildReceipt(r80({ taxInvoice: { ...INV, buyer: { ...INV.buyer, branch: "" } } }));
    expect(d.buyerBranch).toBeNull();
  });

  it("ใบที่ยกเลิกแล้วพิมพ์ซ้ำ → ตรา 'ใบกำกับภาษีนี้ถูกยกเลิก' · ใบออกใหม่อ้าง 'ออกแทน…(ยกเลิก)'", () => {
    expect(buildReceipt(r80({ taxInvoice: { ...INV, status: "ยกเลิก" } })).voidStamp).toBe("ใบกำกับภาษีนี้ถูกยกเลิก");
    const re = buildReceipt(r80({ taxInvoice: { ...INV, taxNo: "BT261110-002", replacesNo: "BT261110-001" } }));
    expect(re.refLines).toContain("ออกแทนใบกำกับภาษีเต็มรูปเลขที่ BT261110-001 (ยกเลิก)");
  });
});

describe("Q6 — ใบอย่างย่อที่พิมพ์ซ้ำของบิลที่มีใบเต็มรูปแล้ว", () => {
  const abbr = (over: Partial<ReceiptInput> = {}) =>
    buildReceipt(r80({ taxInvoice: null, wantReceipt: true, replacedBy: "BT261110-001", ...over }));
  it("ตรา 'ถูกแทนด้วยใบกำกับภาษีเต็มรูปเลขที่ …' บนใบเสร็จและใบแจ้งรายการที่ปิดแล้ว", () => {
    expect(abbr().replacedStamp).toBe("ถูกแทนด้วยใบกำกับภาษีเต็มรูปเลขที่ BT261110-001");
    expect(abbr({ wantReceipt: false }).replacedStamp).toBe("ถูกแทนด้วยใบกำกับภาษีเต็มรูปเลขที่ BT261110-001");
    expect(receiptHtml(abbr())).toContain("ถูกแทนด้วยใบกำกับภาษีเต็มรูปเลขที่ BT261110-001");
  });
  it("ไม่มีใบเต็มรูป = ไม่มีตรา (หน้าตาเดิม)", () => {
    expect(abbr({ replacedBy: null }).replacedStamp).toBeNull();
  });
  it("🚨 ตราอยู่ในบล็อกที่ปิดไม่ได้ (voidStamp) — ผังที่ปิดทุกอย่างก็ยังเห็น", () => {
    const html = receiptHtml(abbr({ layout: { off: ["buyer", "footer", "headText", "logo", "channel", "compSummary"] } }));
    expect(html).toContain("ถูกแทนด้วย");
  });
});

describe("🚨 เอกสารชนิดเดิมหน้าตาเดิม (ไม่มีช่องใหม่โผล่)", () => {
  it("ใบเสร็จ/ใบแจ้งรายการ: ไม่มีวันที่ใบ · ไม่มีบรรทัดอ้างอิง · ไม่มีสาขา · ป้ายยังเป็น 'ลูกค้า'", () => {
    const d = buildReceipt(r80({ taxInvoice: null, wantReceipt: true, buyer: { name: "ลูกค้าประจำ", branch: "00002" } }));
    expect([d.docDate, d.sellerBranch, d.buyerBranch, d.replacedStamp]).toEqual([null, null, null, null]);
    expect(d.refLines).toEqual([]);
    const html = receiptHtml(d);
    expect(html).toContain("ลูกค้า");
    expect(html).not.toContain("ผู้ซื้อ");
    expect(html).not.toContain("สาขาที่");
    expect(html).toContain("เลขประจำตัวผู้เสียภาษี 0105500000001</div>");
  });
});

describe("A4 — buildTaxInvoiceA4 / taxInvoiceA4Html", () => {
  const a4 = (over: Partial<TaxInvoiceRecord> = {}) =>
    buildTaxInvoiceA4({ invoice: { ...INV, ...over }, seller: SELLER, lines: LINES, totals: TOT, dateFormat: "dd_mm_yyyy_be" });

  it("เนื้อหาบังคับครบ (ม.86/4): ใบกำกับภาษี · ผู้ขาย+เลขภาษี+สาขา · ผู้ซื้อ 4 อย่าง · เลขที่ · วันที่ · รายการ · ก่อนภาษี · VAT · รวม", () => {
    const html = taxInvoiceA4Html(a4());
    for (const t of [
      "ใบกำกับภาษี/ใบเสร็จรับเงิน", SELLER.name, "เลขประจำตัวผู้เสียภาษี 0105500000001 (สำนักงานใหญ่)",
      INV.buyer.name, INV.buyer.address, "เลขประจำตัวผู้เสียภาษี 0105561234567 (สำนักงานใหญ่)",
      "BT261110-001", "วันที่ 10/11/2569", "Negroni", "ยอดก่อนภาษี", "1,000.00", "ภาษีมูลค่าเพิ่ม 7%", "70.00", "1,070.00",
      "ออกแทนใบกำกับภาษีอย่างย่อเลขที่ BR261111-004",
    ]) expect(html, t).toContain(t);
  });

  it("1 หน้า = 1 ธาตุ .ti-page มี data-doc-title/data-doc-no (D219)", () => {
    const html = taxInvoiceA4Html(a4());
    expect(html).toContain('class="ti-page" data-doc-title="ใบกำกับภาษี BT261110-001" data-doc-no="BT261110-001"');
    expect(html.match(/class="ti-page"/g)?.length).toBe(1);
  });

  it("🚨 แผ่นบนจออยู่ใน @media screen ทั้งก้อน · เอกสารมีหัวของตัวแสดงเอกสาร", () => {
    const css = TAX_INVOICE_SHEET_CSS.trim();
    expect(css.startsWith("@media screen {")).toBe(true);
    expect(css.endsWith("}")).toBe(true);
    const doc = taxInvoiceA4Document(a4());
    expect(doc).toContain("<title>ใบกำกับภาษี BT261110-001</title>");
    expect(doc).toContain("@page { size: A4");
  });

  it("ยอดก่อนภาษี/VAT/รวม = ค่าแช่บนใบ", () => {
    const d = a4({ base: 999.99, vat: 70.01 });
    expect([d.base, d.vat, d.gross]).toEqual([999.99, 70.01, 1070]);
  });

  it("🚨 ยอดรายการในบิลไม่ตรงยอดบนใบ → ไม่พิมพ์ (บอกให้ยกเลิกแล้วออกใหม่)", () => {
    expect(taxInvoiceTotalsError(INV, { grandTotal: 1070 })).toBeNull();
    expect(taxInvoiceTotalsError(INV, { grandTotal: 1060 })).toMatch(/ไม่ตรงกับยอดบนใบกำกับภาษี BT261110-001/);
    expect(() => a4({ gross: 1100 })).toThrow(/ยกเลิกใบนี้แล้วออกใหม่/);
  });

  it("ใบยกเลิก: ตรา + เหตุผล · escape ชื่อผู้ซื้อ", () => {
    const html = taxInvoiceA4Html(a4({ status: "ยกเลิก", voidReason: "พิมพ์ชื่อผิด", buyer: { ...INV.buyer, name: "<b>X</b>" } }));
    expect(html).toContain("ใบกำกับภาษีนี้ถูกยกเลิก");
    expect(html).toContain("เหตุผลที่ยกเลิก: พิมพ์ชื่อผิด");
    expect(html).toContain("&lt;b&gt;X&lt;/b&gt;");
  });
});
