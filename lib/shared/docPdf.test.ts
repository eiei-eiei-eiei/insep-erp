/**
 * D219 เฟส 2-3 — ดาวน์โหลด PDF ในหน้าต่างเอกสาร + หน้าต่างไฟล์ PDF (50ทวิ · ภส.)
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { docPdfFileName, pdfButtonLabel, pdfDisabledReason, pdfPageSizePt, IMAGE_FAILED_TEXT } from "./docImage";
import {
  pdfBatchResult,
  pdfDownloadAllLabel,
  pdfPrintAllLabel,
  pdfShareAllLabel,
  pdfShareDisabledReason,
  pdfSheetWidthMm,
  wht50File,
} from "./pdfDoc";

const src = (p: string) => readFileSync(path.join(process.cwd(), p), "utf8");

describe("ปุ่มดาวน์โหลด PDF ในหน้าต่างเอกสาร (เฟส 2)", () => {
  it("หน้าเดียว = ดาวน์โหลด PDF · หลายหน้าบอกจำนวนที่ติ๊ก", () => {
    expect(pdfButtonLabel(1, 1)).toBe("ดาวน์โหลด PDF");
    expect(pdfButtonLabel(1, 2)).toBe("ดาวน์โหลด PDF 1 จาก 2 หน้า");
  });
  it("ปุ่มเทาบอกเหตุผล: กำลังเตรียม · ภาพเสีย · ไม่ได้เลือกหน้า · ไม่ขึ้นกับการแชร์ของเบราว์เซอร์", () => {
    expect(pdfDisabledReason(2, "loading")).toBe("กำลังเตรียมภาพ…");
    expect(pdfDisabledReason(2, "failed")).toBe(IMAGE_FAILED_TEXT);
    expect(pdfDisabledReason(0, "ready")).toMatch(/ยังไม่ได้เลือกหน้า/);
    expect(pdfDisabledReason(1, "ready")).toBe("");
  });
  it("ชื่อไฟล์ = ชื่อเอกสาร (title) · ว่าง = ป้ายหน้าแรก + เลขที่", () => {
    expect(docPdfFileName("รายงานภาษี_2026-12", "ภพ.30 รายงานภาษีขาย")).toBe("รายงานภาษี_2026-12.pdf");
    expect(docPdfFileName("", "ใบเสนอราคา", "QU2612-001")).toBe("ใบเสนอราคา_QU2612-001.pdf");
  });
  it("🚨 ขนาดหน้า = ขนาดแผ่นจริง: แผ่น A4 แนวนอน 297 มม. (1122.5 px × 2) = 841.9 pt · แนวตั้ง 210 มม. = 595.3 pt", () => {
    const [w, h] = pdfPageSizePt(2245, 1588, 2);
    expect(w).toBeCloseTo(841.9, 0);
    expect(h).toBeCloseTo(595.5, 0);
    expect(pdfPageSizePt(1587, 2245, 2)[0]).toBeCloseTo(595.1, 0);
    // บิลบาร์ใช้ pixelRatio สูงกว่า — ขนาดกระดาษต้องไม่โตตาม
    expect(pdfPageSizePt(302 * 3, 900, 3)[0]).toBeCloseTo(226.5, 1);
  });
  it("docViewer: PDF ประกอบจากภาพที่เตรียมไว้ (ตัวเดียวกับคัดลอก/แชร์) · โหลด pdf-lib ตอนกด · หน้าตามที่ติ๊ก", () => {
    const s = src("lib/shared/docViewer.ts");
    expect(s).toContain('await import("pdf-lib")');
    expect(s).toContain("list.map((p) => p.blob)");
    expect(s).toContain("downloadPdf(pages.filter((p) => p.check.checked))");
    expect(s).not.toMatch(/^import .*pdf-lib/m);
  });
});

describe("หน้าต่างไฟล์ PDF — 50ทวิ · ภส. (เฟส 3)", () => {
  it("ป้ายปุ่ม: ไฟล์เดียว vs หลายไฟล์", () => {
    expect(pdfDownloadAllLabel(1)).toBe("ดาวน์โหลด PDF");
    expect(pdfDownloadAllLabel(3)).toBe("ดาวน์โหลดทั้งหมด (3 ไฟล์)");
    expect(pdfPrintAllLabel(1)).toBe("พิมพ์");
    expect(pdfPrintAllLabel(2)).toBe("พิมพ์ทั้งหมด (2 ไฟล์)");
    expect(pdfShareAllLabel(2)).toBe("แชร์ทั้งหมด (2 ไฟล์)");
  });
  it("แชร์ไม่ได้ต้องบอกทางอื่นบนจอ", () => {
    expect(pdfShareDisabledReason("ok")).toBe("");
    expect(pdfShareDisabledReason("no-api")).toMatch(/ดาวน์โหลด/);
    expect(pdfShareDisabledReason("no-files")).toMatch(/PDF/);
  });
  it("🚨 ภส. ได้บางฟอร์ม = เหลือง (เดิมแดงทั้งที่ได้ไฟล์ไปแล้ว · D79) · ครบ = เขียว · ไม่ได้เลย = แดง", () => {
    expect(pdfBatchResult(["a.pdf", "b.pdf"], [], true).tone).toBe("ok");
    const part = pdfBatchResult(["a.pdf"], [{ name: "ภส07-04_งบเดือน", error: "โหลด template ล้มเหลว" }], true);
    expect(part.tone).toBe("warn");
    expect(part.text).toContain("สร้างได้ 1 จาก 2 ฟอร์ม");
    expect(part.text).toContain("ภส07-04_งบเดือน: โหลด template ล้มเหลว");
    expect(pdfBatchResult([], [{ name: "x", error: "e" }], true).tone).toBe("err");
  });
  it("หน้าต่างถูกบล็อก = ดาวน์โหลดตรงแทน (เหลือง · บอกว่าไฟล์อยู่ไหน)", () => {
    const r = pdfBatchResult(["a.pdf"], [], false);
    expect(r.tone).toBe("warn");
    expect(r.text).toContain("โฟลเดอร์ดาวน์โหลด");
  });
  it("50ทวิ: ชื่อไฟล์มีเลขที่ · ตัด / ที่เป็นชื่อไฟล์ไม่ได้", () => {
    const f = wht50File("W2612/003", new Uint8Array([1]));
    expect(f.fileName).toBe("50ทวิ_W2612-003.pdf");
    expect(f.label).toBe("50ทวิ เลขที่ W2612/003");
  });
  it("แผ่นบนจอกว้างตามหน้า PDF (595.28 pt = 210 มม. · 841.89 pt = 297 มม.)", () => {
    expect(pdfSheetWidthMm(595.28)).toBe(210);
    expect(pdfSheetWidthMm(841.89)).toBe(297);
  });
  it("🚨 pdfViewer: ส่งสำเนาให้ pdf.js (.slice — ไม่งั้นไฟล์ที่ดาวน์โหลดเหลือ 0 ไบต์) · วาดตัวอักษรเป็นเส้น · ปุ่มใช้ไบต์ตัวจริง", () => {
    const s = src("lib/shared/pdfViewer.ts");
    expect(s).toMatch(/getDocument\(\{ data: files\[i\]\.bytes\.slice\(\)/);
    expect(s).toContain("disableFontFace: true");
    expect(s).toContain("new w.Blob([f.bytes as BlobPart]");
    expect(s).toContain("new w.File([f.bytes as BlobPart]");
    // ภาพพรีวิวห้ามกลายเป็นไฟล์ — ไม่มี toBlob/toDataURL จาก canvas
    expect(s).not.toMatch(/canvas\.(toBlob|toDataURL)/);
    // Ctrl+P ในหน้าต่างนี้ห้ามพิมพ์ภาพพรีวิวแทนฟอร์มจริง
    expect(s).toMatch(/@media print \{\n  body > \* \{ display: none !important; \}/);
  });
  it("50ทวิ (บัญชี) + ภส. (ผลิต) เปิดผ่าน showPdfWindow · เลิกพาแท็บไป blob เปล่า / ดาวน์โหลดเงียบ", () => {
    const tax = src("app/(app)/accounting/_components/TaxDocsTab.tsx");
    expect(tax).toContain("showPdfWindow(win, `50ทวิ ${doc.docNo}`, [file])");
    expect(tax).not.toContain("win.location.href = url");
    const ex = src("app/(app)/production/_components/ExciseTab.tsx");
    expect(ex).toContain("showPdfWindow(w, `ฟอร์ม ภส. ${df.month(month)}`, done)");
    expect(ex).toContain("pdfBatchResult(");
    // ชื่อไฟล์เดิม (ผู้ใช้/ผู้ทำบัญชีอ้างชื่อนี้อยู่)
    expect(ex).toContain("fileName: `${j.file}_${month}.pdf`");
    // หน้าต่างเปิดก่อน await แรก (popup blocker)
    const gen = ex.slice(ex.indexOf("async function generate()")).split("\n").filter((l) => !/^\s*\/\//.test(l)).join("\n");
    expect(gen.indexOf('window.open("", "_blank")')).toBeLessThan(gen.indexOf("await "));
  });
});

describe("พิมพ์บนมือถือ — เปิดแท็บก่อนรอรวมไฟล์", () => {
  it("🪤 w.open ของมือถือมาก่อน await แรกใน print()", () => {
    const s = readFileSync(path.join(process.cwd(), "lib/shared/pdfViewer.ts"), "utf8");
    // ตัดบรรทัดคอมเมนต์ทิ้งก่อน — คอมเมนต์มีคำว่า await (เทสต้องตรวจโค้ดจริง · D92/D95)
    const body = s.slice(s.indexOf("async function print(")).split("\n").filter((l) => !/^\s*\/\//.test(l)).join("\n");
    expect(body.indexOf('w.open("", "_blank")')).toBeGreaterThan(-1);
    expect(body.indexOf('w.open("", "_blank")')).toBeLessThan(body.indexOf("await "));
  });
});
