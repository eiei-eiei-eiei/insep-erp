import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  DOC_LOGO_BOX,
  DOC_LOGO_POSITIONS,
  DOC_LOGO_SIZES,
  docLogoImg,
  toDocLogoPosition,
  toDocLogoSize,
} from "./docLogo";
import { companyFromEntity } from "./company";
import { quotationHtml, salesDocsHtml, companyHeaderPreviewHtml, type QuotationDoc } from "@/app/(app)/sales/_components/print";
import { COMPANY, ITEMS, vatOrder } from "./salesDocHtml.fixtures";

const URL = "https://p.supabase.co/storage/v1/object/public/branding/t/EID01/entity-a.png";

describe("D208 ชุดปิดตำแหน่ง/ขนาด", () => {
  it("ค่าแปลก = ค่าเริ่มต้น (ซ้ายของชื่อ · กลาง)", () => {
    expect(toDocLogoPosition("x")).toBe("left");
    expect(toDocLogoPosition(null)).toBe("left");
    expect(toDocLogoSize("xl")).toBe("m");
    expect(toDocLogoPosition("above")).toBe("above");
    expect(toDocLogoSize("l")).toBe("l");
  });
  it("ทุกตำแหน่งที่วาด × ทุกขนาด มีกรอบ · ใหญ่ขึ้นตามลำดับ", () => {
    for (const p of ["left", "above"] as const) {
      const b = DOC_LOGO_BOX[p];
      expect(b.s.h).toBeLessThan(b.m.h);
      expect(b.m.h).toBeLessThan(b.l.h);
      expect(b.s.w).toBeLessThan(b.m.w);
      expect(b.m.w).toBeLessThan(b.l.w);
    }
  });
  it("🚨 ซ้ายของชื่อ: กว้างสุดเหลือที่ให้ชื่อบริษัท ≥ 35 มม. (ช่องซ้าย ~95 มม.)", () => {
    for (const s of DOC_LOGO_SIZES) expect(95 - DOC_LOGO_BOX.left[s].w - 3).toBeGreaterThanOrEqual(35);
  });
  it("ตรงกับ CHECK ใน migration 0128", () => {
    const m = fs.readFileSync(path.join(process.cwd(), "supabase/migrations/20261204000128_doc_logo_layout.sql"), "utf8");
    expect(m).toContain(`check (doc_logo_position in (${DOC_LOGO_POSITIONS.map((p) => `'${p}'`).join(", ")}))`);
    expect(m).toContain(`check (doc_logo_size in (${DOC_LOGO_SIZES.map((p) => `'${p}'`).join(", ")}))`);
  });
});

describe("D208 docLogoImg", () => {
  it("ไม่มีลิงก์ · ไม่แสดง · ไม่ใช่ http(s) = ไม่วาด", () => {
    expect(docLogoImg("", "left", "m")).toBe("");
    expect(docLogoImg(URL, "none", "m")).toBe("");
    expect(docLogoImg("javascript:alert(1)", "left", "m")).toBe("");
  });
  it("กรอบตามตำแหน่ง/ขนาด + contain (ไม่ตัด ไม่ยืด)", () => {
    const h = docLogoImg(URL, "above", "l");
    expect(h).toContain(`max-height:${DOC_LOGO_BOX.above.l.h}mm`);
    expect(h).toContain(`max-width:${DOC_LOGO_BOX.above.l.w}mm`);
    expect(h).toContain("object-fit:contain");
  });
  it("ลิงก์ถูก escape เป็น attribute", () => {
    expect(docLogoImg('https://x/a.png"><script>x</script>', "left", "m")).not.toContain("<script>");
  });
});

describe("D208 หัวเอกสารขาย", () => {
  const withLogo = (pos: string, size = "m") =>
    companyFromEntity({ name: "บริษัท ทดสอบ จำกัด", tax_id: "0105558123456", logo_url: URL, doc_logo_position: pos, doc_logo_size: size });
  it("ไม่มีโลโก้ = CompanyInfo ไม่มี key โลโก้ (object เดิม) และหัวไม่มีรูป", () => {
    const c = companyFromEntity({ name: "บริษัท ทดสอบ จำกัด" });
    expect("logoUrl" in c).toBe(false);
    expect(companyHeaderPreviewHtml(c)).not.toContain("<img");
  });
  it("ซ้ายของชื่อ: รูปอยู่ก่อนชื่อในแถวเดียวกัน (flex)", () => {
    const h = companyHeaderPreviewHtml(withLogo("left"));
    expect(h.indexOf(URL)).toBeGreaterThan(-1);
    expect(h.indexOf(URL)).toBeLessThan(h.indexOf("บริษัท ทดสอบ จำกัด"));
    expect(h).toContain("display:flex");
  });
  it("เหนือชื่อ: รูปอยู่ก่อนชื่อ ไม่ใช้ flex", () => {
    const h = companyHeaderPreviewHtml(withLogo("above", "s"));
    expect(h.indexOf(URL)).toBeLessThan(h.indexOf("บริษัท ทดสอบ จำกัด"));
    expect(h).not.toContain("display:flex");
    expect(h).toContain(`max-height:${DOC_LOGO_BOX.above.s.h}mm`);
  });
  it("ไม่แสดง = เหมือนไม่มีโลโก้ทุกตัวอักษร", () => {
    const none = withLogo("none");
    const plain = companyFromEntity({ name: "บริษัท ทดสอบ จำกัด", tax_id: "0105558123456" });
    expect(companyHeaderPreviewHtml(none)).toBe(companyHeaderPreviewHtml(plain));
  });
  it("ขึ้นทุกเอกสารขาย (ใบกำกับ ต้นฉบับ+สำเนา · ใบเสนอราคา)", () => {
    const c = { ...COMPANY, logoUrl: URL, logoPosition: "left" as const, logoSize: "m" as const };
    const tax = salesDocsHtml(c, vatOrder(0), ITEMS, ["tax-invoice"] as never);
    expect(tax.split(URL).length - 1).toBeGreaterThanOrEqual(2);
    const Q: QuotationDoc = {
      quNo: "QU1", dateISO: "2026-11-14", quExp: "-", customerName: "ลูกค้า", customerAddress: "", customerTaxId: "", customerBranch: "",
      creditTerm: 30, items: ITEMS, subTotal: 2000, discount: 0, subDiscount: 2000, vat: 140, grandTotal: 2140,
      whtPercent: 0, whtAmount: 0, netPayable: 2140, remarks: "", saleName: "",
    };
    const q = quotationHtml(c, Q);
    expect(q).toContain(URL);
  });
});

describe("D208 บิลบาร์: โลโก้มีเพดานสูงด้วย (เดิมมีแต่กว้าง — โลโก้สี่เหลี่ยม/แนวตั้งสูง 40-80 มม.)", () => {
  it("CSS กระดาษ 80/58 มม. มี max-height ตาม BAR_LOGO_MAX_H_MM + contain", async () => {
    const { receiptCss, BAR_LOGO_MAX_H_MM, barLogoMaxWmm } = await import("@/lib/bar/print80");
    for (const p of [80, 58] as const) {
      const css = receiptCss(p);
      expect(css).toContain(`max-width: ${barLogoMaxWmm(p)}mm; max-height: ${BAR_LOGO_MAX_H_MM}mm`);
      expect(css).toContain("object-fit: contain");
    }
    expect(barLogoMaxWmm(80)).toBe(40);
  });
});
