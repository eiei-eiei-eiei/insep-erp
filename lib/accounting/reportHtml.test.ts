import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { taxReportHtml, whtReportHtml, REPORT_SHEET_CSS } from "./reportHtml";
import type { TaxReport, WhtReport } from "./calc";
import { docImageFileName, docPageLabel } from "../shared/docImage";

/**
 * D219 — ภพ.30 / ภงด.3/53 เปิดในหน้าต่างเอกสารกลาง (พิมพ์ · คัดลอกเป็นภาพ · แชร์)
 * 🚨 เนื้อหาบนกระดาษต้องเหมือนเดิม — เทียบกับโค้ดก่อนเปลี่ยนแล้ว (body เหมือนทุกไบต์ ต่างแค่ data-doc-*)
 */
const ENT = { name: "บริษัท ทดสอบ จำกัด", tax_id: "0105555000000", branch: "00000" };
const row = (i: number) => ({
  date: "01.11.69", invoiceNo: `INV-${i}`, name: `ร้าน "ทดสอบ" ${i}`, taxId: "0105555000000",
  isHQMark: "/", branchMark: "", amount: 1000, vat: 70, sortTs: i,
});
const TAX: TaxReport = {
  period: "2026-11", sales: Array.from({ length: 12 }, (_, i) => row(i)), purchases: [],
  totalSalesAmount: 12000, totalSalesVat: 840, totalPurchaseAmount: 0, totalPurchaseVat: 0,
  forwardedVatIn: 0, netPayable: 840, forwardedVatOut: 0,
};
const wr = (i: number) => ({ date: "01/11/69", taxId: "1", contactName: `คน ${i}`, category: "ค่าจ้าง", whtRate: 3, amountPaid: 100, whtAmount: 3, address: "-" });
const WHT: WhtReport = { pnd3: [wr(1)], pnd53: [], pnd3TotalPaid: 100, pnd3TotalWht: 3, pnd53TotalPaid: 0, pnd53TotalWht: 0 };

const titles = (h: string) => [...h.matchAll(/data-doc-title="([^"]*)"/g)].map((m) => m[1]);
const pages = (h: string) => (h.match(/<div class="page /g) ?? []).length;

describe("D219 ภพ.30 / ภงด.3/53 ในหน้าต่างเอกสาร", () => {
  const tax = taxReportHtml("2026-11", ENT, TAX);
  const wht = whtReportHtml("2026-11", ENT, WHT);

  it("🚨 ไม่มีปุ่มพิมพ์ฝังในหน้าแล้ว (แถบปุ่มมาจาก docViewer ที่เดียว)", () => {
    for (const h of [tax, wht]) {
      expect(h).not.toContain("window.print");
      expect(h).not.toContain("btn-print");
    }
  });

  it("ทุกหน้ากระดาษมีป้าย — หลายหน้าบอก หน้า x/y", () => {
    // ขาย 12 แถว (11 ต่อหน้า) = 2 หน้า · ซื้อว่าง = 1 หน้า
    expect(pages(tax)).toBe(3);
    expect(titles(tax)).toEqual(["ภพ.30 รายงานภาษีขาย หน้า 1/2", "ภพ.30 รายงานภาษีขาย หน้า 2/2", "ภพ.30 รายงานภาษีซื้อ"]);
    expect(pages(wht)).toBe(2);
    expect(titles(wht)).toEqual(["ภงด.3 บุคคลธรรมดา", "ภงด.53 นิติบุคคล"]);
    expect(tax).toContain('data-doc-no="2026-11"');
  });

  it("ชื่อไฟล์ภาพบอกเอกสาร + หน้า + เดือน", () => {
    expect(docImageFileName(docPageLabel(titles(tax)[1]), "2026-11", 1)).toBe("ภพ.30_รายงานภาษีขาย_หน้า_2-2_2026-11.png");
  });

  it("มือถือย่อทั้งแผ่น A4 แนวนอนให้พอดีจอ + แผ่นกว้าง 297 มม.", () => {
    expect(tax).toContain('<meta name="viewport" content="width=1180">');
    expect(REPORT_SHEET_CSS).toContain("width: 297mm");
  });

  it("🚨 CSS ของแผ่นอยู่ใน @media screen ทั้งก้อน — กระดาษที่พิมพ์ไม่ถูกแตะ", () => {
    const css = REPORT_SHEET_CSS.trim();
    expect(css.startsWith("@media screen {")).toBe(true);
    expect(css).not.toContain("@media print");
  });

  it("🚨 หน้าที่ 2+ ยังเว้นบนตอนพิมพ์ — แผ่นห่อทำให้ .page + .page ไม่ติดกันแล้ว ต้องมีตัวคู่", () => {
    expect(tax).toContain(".page + .page,.dv-sheet ~ .dv-sheet .page{padding-top:14mm}");
  });

  it("ชื่อร้านที่มีเครื่องหมายคำพูดไม่ถูก escape ต่างจากเดิมในเนื้อหา (กระดาษเหมือนเดิมทุกไบต์)", () => {
    expect(tax).toContain('ร้าน "ทดสอบ" 0');
  });

  it("แท็บเอกสารสรรพากรเปิดผ่าน showDocWindow (ไม่เขียนหน้าต่างเอง)", () => {
    const src = readFileSync("app/(app)/accounting/_components/TaxDocsTab.tsx", "utf8");
    expect(src).toMatch(/showDocWindow\(w, taxReportHtml\(/);
    expect(src).toMatch(/showDocWindow\(w, whtReportHtml\(/);
    expect(src).not.toMatch(/document\.write\(/);
  });
});
