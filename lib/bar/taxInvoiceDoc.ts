/**
 * lib/bar/taxInvoiceDoc — ใบกำกับภาษีเต็มรูปของบาร์ ขนาด **A4** (D224 · Q9 ✅ ทำทั้ง A4 และ 80 มม.)
 *
 * ★ A4 เป็นปุ่มแรก — กระดาษความร้อนซีดก่อนครบอายุเก็บเอกสาร 5 ปี
 * ★ เปิดผ่าน "หน้าต่างเอกสาร" `showDocWindow()` (D219) — พิมพ์ · คัดลอกเป็นภาพ · แชร์ · 1 หน้า = 1 `.ti-page`
 * 🚫 `lib/bar` ห้าม import `lib/sales` (isolation) ⇒ ผังเรียบ ๆ ของบาร์เอง ไม่ยก `salesDocHtml`
 * 🚨 เนื้อหาทั้งหมดประกอบจาก **ค่าแช่** (`TaxInvoiceRecord`) — ผู้ซื้อ · วันที่ · ยอดก่อนภาษี/VAT
 *    รายการสินค้าอ่านจากบิล (ล็อกตั้งแต่ปิดบิล) · ยอดรวมของรายการต้องเท่ายอดบนใบ ไม่งั้นไม่พิมพ์
 * 🚨 ดำบนขาวเสมอ ไม่ผูก token ธีม (D43 — โหมดมืดพิมพ์ออกมาพื้นดำ)
 */
import type { BarTotals } from "./totals";
import { lineAmount } from "./totals";
import type { CartLine } from "./types";
import type { ReceiptSeller } from "./receipt";
import { formatDate, type DateFormat } from "../shared/dateFormat";
import { showDocWindow, viewerHead } from "../shared/docViewer";
import {
  TAX_FULL_TITLE,
  TAX_VOID_STAMP,
  branchText,
  taxInvoiceDocTitle,
  taxRefLines,
  type TaxInvoiceRecord,
} from "./taxInvoice";
import { vatLabel } from "./vat";

export type TaxInvoiceA4Input = {
  invoice: TaxInvoiceRecord;
  seller: ReceiptSeller;
  lines: readonly (CartLine & { voidedAt?: string | null })[];
  /** ยอดของบิล (`barTotals` จากส่วนลด/ปัดเศษที่บันทึกไว้ · R4) */
  totals: BarTotals;
  dateFormat: DateFormat;
};

export type TaxInvoiceA4 = {
  title: string;
  taxNo: string;
  date: string;
  refLines: string[];
  seller: { name: string; address: string | null; taxLine: string | null; phone: string | null; logoUrl: string | null };
  buyer: { name: string; address: string; taxLine: string; branch: string | null };
  lines: { no: number; name: string; qty: number; price: number; amount: number; comp: boolean }[];
  /** รวมเป็นเงิน (ก่อนส่วนลดท้ายบิล) · ส่วนลด · ปัดเศษ — รวม VAT ทั้งหมด (ราคาหน้าบาร์) */
  subTotal: number;
  lineDiscount: number;
  discount: number;
  rounding: number;
  /** ยอดรวมทั้งสิ้น = เงินที่รับ = `gross` บนใบ */
  gross: number;
  base: number;
  vat: number;
  vatLabel: string;
  voidStamp: string | null;
  voidReason: string | null;
};

/**
 * ยอดรายการในบิลต้องเท่ายอดบนใบ — ไม่เท่า = ข้อมูลเพี้ยน (รายการถูกแก้หลังออกใบ) ห้ามพิมพ์ใบที่ตัวเลขขัดกันเอง
 * ★ ใช้ทั้ง A4 และ 80 มม. (จอตรวจก่อนเปิดหน้าต่าง) · null = ตรงกัน
 */
export function taxInvoiceTotalsError(invoice: Pick<TaxInvoiceRecord, "taxNo" | "gross">, totals: Pick<BarTotals, "grandTotal">): string | null {
  if (Math.abs(Number(totals.grandTotal) - Number(invoice.gross)) < 0.005) return null;
  return (
    `ยอดรายการในบิล (${totals.grandTotal.toFixed(2)}) ไม่ตรงกับยอดบนใบกำกับภาษี ${invoice.taxNo} (${Number(invoice.gross).toFixed(2)}) — ` +
    "ยกเลิกใบนี้แล้วออกใหม่ (หัวหน้าบาร์)"
  );
}

/** ประกอบเนื้อหาใบ — ไม่มี HTML (เทสคุม) */
export function buildTaxInvoiceA4(input: TaxInvoiceA4Input): TaxInvoiceA4 {
  const err = taxInvoiceTotalsError(input.invoice, input.totals);
  if (err) throw new Error(err);
  const ti = input.invoice;
  const s = input.seller;
  const sellerBranch = branchText(s.branch, "seller");
  const live = input.lines.filter((l) => !l.voidedAt);
  return {
    title: TAX_FULL_TITLE,
    taxNo: ti.taxNo,
    date: formatDate(ti.issueDate, input.dateFormat),
    refLines: taxRefLines(ti),
    seller: {
      // ★ ชื่อตามทะเบียน (กิจการ) ไม่ใช่ชื่อร้านในผังบิล — ใบเต็มรูปต้องมีชื่อผู้ประกอบการ
      name: s.name,
      address: s.address?.trim() || null,
      taxLine: s.taxId ? `เลขประจำตัวผู้เสียภาษี ${s.taxId}${sellerBranch ? ` (${sellerBranch})` : ""}` : null,
      phone: s.phone?.trim() || null,
      logoUrl: s.logoUrl?.trim() || null,
    },
    buyer: {
      name: ti.buyer.name,
      address: ti.buyer.address,
      taxLine: `เลขประจำตัวผู้เสียภาษี ${ti.buyer.taxId}`,
      branch: branchText(ti.buyer.branch, "buyer"),
    },
    lines: live.map((l, i) => ({
      no: i + 1,
      name: l.menuName,
      qty: l.qty,
      price: l.price,
      amount: lineAmount(l),
      comp: Boolean(l.isComp),
    })),
    subTotal: input.totals.subTotal,
    lineDiscount: input.totals.lineDiscountTotal,
    discount: input.totals.discount,
    rounding: input.totals.rounding,
    gross: ti.gross,
    base: ti.base,
    vat: ti.vat,
    vatLabel: vatLabel(),
    voidStamp: ti.status === "ยกเลิก" ? TAX_VOID_STAMP : null,
    voidReason: ti.status === "ยกเลิก" ? ti.voidReason : null,
  };
}

export const money = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export function esc(s: string): string {
  return String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c] as string));
}

export const A4_CSS = `
  * { box-sizing: border-box; }
  body { font-family: "Sarabun","TH Sarabun New",sans-serif; margin: 0; padding: 0; color: #000; background: #fff; font-size: 14px; }
  .ti-page { width: 190mm; margin: 0 auto; padding: 8mm; position: relative; }
  .head { display: flex; justify-content: space-between; align-items: flex-start; gap: 6mm;
          border-bottom: 2px solid #000; padding-bottom: 3mm; margin-bottom: 4mm; }
  .head h1 { font-size: 18px; margin: 0 0 1mm; }
  .logo { max-height: 18mm; max-width: 45mm; object-fit: contain; display: block; margin-bottom: 2mm; }
  .doc { text-align: right; min-width: 70mm; }
  .doc .t { font-size: 22px; font-weight: 700; }
  .muted { color: #333; font-size: 12px; }
  .box { border: 1px solid #000; padding: 2mm 3mm; margin-bottom: 4mm; }
  .box .lbl { font-weight: 700; margin-bottom: 1mm; }
  table { width: 100%; border-collapse: collapse; }
  th, td { padding: 1.5mm 2mm; vertical-align: top; }
  thead th { border-top: 1px solid #000; border-bottom: 1px solid #000; text-align: left; }
  td.n, th.n { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
  td.c, th.c { text-align: center; width: 10mm; }
  tbody tr:last-child td { border-bottom: 1px solid #000; }
  .sum { width: 85mm; margin-left: auto; margin-top: 2mm; }
  .sum td { padding: 1mm 2mm; }
  .sum .grand td { border-top: 1px solid #000; border-bottom: 3px double #000; font-weight: 700; font-size: 16px; }
  .note { margin-top: 3mm; font-size: 12px; }
  .stamp { position: absolute; top: 60mm; left: 50%; transform: translateX(-50%) rotate(-12deg);
           border: 3px solid #000; padding: 2mm 6mm; font-size: 24px; font-weight: 700; background: #fff; }
  .sign { margin-top: 16mm; display: flex; justify-content: space-between; }
  .sign div { width: 45%; text-align: center; border-top: 1px dotted #000; padding-top: 2mm; font-size: 12px; }
  @page { size: A4; margin: 8mm; }
`;

/**
 * แผ่นบนจอ — กว้างเท่า A4 สูงตามเนื้อหา
 * 🚨 อยู่ใน `@media screen` เท่านั้น — กระดาษที่พิมพ์ยังเป็น A4_CSS เดิมทุกบรรทัด (D219)
 */
export const TAX_INVOICE_SHEET_CSS = `@media screen {
  .dv-sheet { width: 210mm; padding: 2mm 10mm 4mm; }
  .dv-sheet .ti-page { margin: 0; }
}`;

/** ใบ 1 หน้า — `data-doc-*` ให้ตัวแสดงเอกสารตั้งป้าย/ชื่อไฟล์ภาพ */
export function taxInvoiceA4Html(d: TaxInvoiceA4): string {
  const row = (label: string, v: string, cls = "") => `<tr class="${cls}"><td>${esc(label)}</td><td class="n">${v}</td></tr>`;
  const lines = d.lines
    .map(
      (l) => `<tr>
  <td class="c">${l.no}</td>
  <td>${esc(l.name)}${l.comp ? " (แถม)" : ""}</td>
  <td class="n">${l.qty}</td>
  <td class="n">${l.comp ? "—" : money(l.price)}</td>
  <td class="n">${l.comp ? "—" : money(l.amount)}</td>
</tr>`,
    )
    .join("");
  return `
<div class="ti-page" data-doc-title="${esc(taxInvoiceDocTitle(d.taxNo))}" data-doc-no="${esc(d.taxNo)}">
  ${d.voidStamp ? `<div class="stamp">${esc(d.voidStamp)}</div>` : ""}
  <div class="head">
    <div>
      ${d.seller.logoUrl ? `<img class="logo" src="${esc(d.seller.logoUrl)}" alt="">` : ""}
      <h1>${esc(d.seller.name)}</h1>
      ${d.seller.address ? `<div class="muted">${esc(d.seller.address)}</div>` : ""}
      ${d.seller.taxLine ? `<div class="muted">${esc(d.seller.taxLine)}</div>` : ""}
      ${d.seller.phone ? `<div class="muted">โทร ${esc(d.seller.phone)}</div>` : ""}
    </div>
    <div class="doc">
      <div class="t">${esc(d.title)}</div>
      <div>เลขที่ <b>${esc(d.taxNo)}</b></div>
      <div>วันที่ ${esc(d.date)}</div>
      ${d.refLines.map((t) => `<div class="muted">${esc(t)}</div>`).join("")}
    </div>
  </div>
  <div class="box">
    <div class="lbl">ผู้ซื้อ</div>
    <div>${esc(d.buyer.name)}</div>
    <div>${esc(d.buyer.address)}</div>
    <div>${esc(d.buyer.taxLine)}${d.buyer.branch ? ` (${esc(d.buyer.branch)})` : ""}</div>
  </div>
  <table>
    <thead><tr><th class="c">ลำดับ</th><th>รายการ</th><th class="n">จำนวน</th><th class="n">ราคาต่อหน่วย</th><th class="n">จำนวนเงิน</th></tr></thead>
    <tbody>${lines}</tbody>
  </table>
  <table class="sum">
    ${d.lineDiscount > 0 ? row("ส่วนลดรายการ", "-" + money(d.lineDiscount)) : ""}
    ${row("รวมเป็นเงิน", money(d.subTotal))}
    ${d.discount > 0 ? row("ส่วนลดท้ายบิล", "-" + money(d.discount)) : ""}
    ${d.rounding !== 0 ? row("ปัดเศษ", (d.rounding > 0 ? "+" : "") + money(d.rounding)) : ""}
    ${row("ยอดก่อนภาษี", money(d.base))}
    ${row(d.vatLabel, money(d.vat))}
    ${row("ยอดรวมทั้งสิ้น", money(d.gross), "grand")}
  </table>
  <div class="note">ราคาสินค้ารวมภาษีมูลค่าเพิ่มแล้ว${d.voidReason ? ` · เหตุผลที่ยกเลิก: ${esc(d.voidReason)}` : ""}</div>
  <div class="sign"><div>ผู้รับเงิน</div><div>ผู้มีอำนาจลงนาม</div></div>
</div>`;
}

/** เอกสารทั้งหน้า (ไม่รวมแถบปุ่ม — ติดตั้งทีหลังด้วย mountDocViewer ผ่าน showDocWindow) */
export function taxInvoiceA4Document(d: TaxInvoiceA4): string {
  return (
    `<!DOCTYPE html><html lang="th"><head><meta charset="utf-8"><title>${esc(taxInvoiceDocTitle(d.taxNo))}</title>` +
    `<style>${A4_CSS}</style>${viewerHead(TAX_INVOICE_SHEET_CSS, "width=860")}</head>` +
    `<body>${taxInvoiceA4Html(d)}</body></html>`
  );
}

/**
 * เปิดใบ A4 ในหน้าต่างเอกสาร
 * 🪤 `w` ต้องเปิดตรงจากการกดปุ่ม (ก่อน await) ไม่งั้นเบราว์เซอร์บล็อก popup — ผู้เรียกเปิดเองแล้วส่งมา
 */
export function showTaxInvoiceA4(w: Window, d: TaxInvoiceA4): void {
  showDocWindow(w, taxInvoiceA4Document(d), { pageSelector: ".ti-page" });
}
