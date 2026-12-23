/**
 * lib/bar/creditNoteDoc — ใบลดหนี้ของบาร์ ขนาด **A4** (D228 · C3 · Q6 ✅ A4 อย่างเดียว)
 *
 * 🚨 รายการตาม ม.86/10: (1) คำว่า "ใบลดหนี้" เด่นชัด (ข้อหารือ 0811/พ.10090 — "ใบหักหนี้" = ผิด)
 *    (2) ผู้ออก + เลขภาษี + สาขา (3) ผู้ซื้อ (4) เลขที่ + วันที่ (5) เลข/วันที่ใบกำกับเดิม · มูลค่าเดิม ·
 *    มูลค่าที่ถูกต้อง · ผลต่าง · ภาษีของผลต่าง (6) เหตุที่ออก
 * ★ ตัวเลขทั้งหมดอ่านจาก**ค่าแช่**ใน `bar_credit_note` (พิมพ์ซ้ำไม่ขยับ · D66/D75) — ไม่มีสูตรคิดยอดในไฟล์นี้
 *   ตารางรายการแค่ "อธิบาย" ยอด: ใส่บรรทัดหัก/ปัดให้รวมได้เท่ายอดบนใบเสมอ (ไม่ปล่อยตัวเลขขัดกันเอง · แบบ D160/D167)
 * ★ ต้นฉบับ + สำเนา = 2 หน้า (แบบใบลดหนี้ฝั่งขาย) · เปิดผ่าน `showDocWindow()` (D219) · ดำบนขาว (D43)
 * 🚫 `lib/bar` ห้าม import `lib/sales` — ผังของบาร์เอง ใช้ CSS เดียวกับใบเต็มรูปบาร์ที่ลูกค้าถืออยู่
 */
import type { ReceiptSeller } from "./receipt";
import { formatDate, type DateFormat } from "../shared/dateFormat";
import { showDocWindow, viewerHead } from "../shared/docViewer";
import { A4_CSS, TAX_INVOICE_SHEET_CSS, esc, money } from "./taxInvoiceDoc";
import { branchText } from "./taxInvoice";
import { CN_TITLE, CN_VOID_STAMP, cnDocTitle, type BarCnRecord } from "./creditNote";
import { vatLabel } from "./vat";

/** บรรทัดของบิล (ใช้แค่ตอนลดทั้งใบ — แสดงว่าลดอะไรบ้าง) · ราคาต่อหน่วยรวม VAT หลังส่วนลดบรรทัด */
export type CnBillLine = { name: string; qty: number; amount: number; voided?: boolean };

export type CreditNoteA4 = {
  cnNo: string;
  date: string;
  refLine: string;
  seller: { name: string; address: string | null; taxLine: string | null; phone: string | null; logoUrl: string | null };
  buyer: { name: string; address: string; taxLine: string; branch: string | null };
  /** รวม VAT (ราคาหน้าบาร์) · Σ amount = total เสมอ */
  lines: { no: number | null; name: string; qty: number | null; price: number | null; amount: number }[];
  refBase: number;
  prior: number;
  correct: number;
  diff: number;
  vat: number;
  total: number;
  vatLabel: string;
  reasonText: string;
  refundLine: string;
  voidStamp: string | null;
  voidReason: string | null;
};

const r2 = (n: number) => Math.round(n * 100) / 100;

/** บรรทัดในตาราง — ปิดด้วยบรรทัดหัก/ปัดให้รวมได้เท่า `total` (ไม่ใช่สูตรคิดยอด) */
export function creditNoteLines(cn: Pick<BarCnRecord, "kind" | "items" | "total">, billLines: readonly CnBillLine[]): CreditNoteA4["lines"] {
  if (cn.kind === "discount") {
    return [{ no: 1, name: "ลดราคาสินค้า/บริการตามใบกำกับภาษีเดิม", qty: 1, price: cn.total, amount: cn.total }];
  }
  const src = cn.kind === "return"
    ? cn.items.map((i) => ({ name: i.name, qty: i.qty, price: i.price, amount: r2(i.qty * i.price) }))
    : billLines.filter((l) => !l.voided && l.qty > 0).map((l) => ({ name: l.name, qty: l.qty, price: r2(l.amount / l.qty), amount: r2(l.amount) }));
  const out: CreditNoteA4["lines"] = src.map((l, i) => ({ no: i + 1, ...l }));
  // ส่วนลดท้ายบิล / ปัดเศษ / ลดหนี้ครั้งก่อน ถูกเฉลี่ยในยอดของใบ ⇒ บรรทัดปิดให้ตารางรวมได้เท่ายอดบนใบ
  const gap = r2(out.reduce((s, l) => s + l.amount, 0) - cn.total);
  if (gap > 0.004) out.push({ no: null, name: "หัก ส่วนลดท้ายบิล / ยอดที่ลดหนี้ไปแล้ว", qty: null, price: null, amount: -gap });
  else if (gap < -0.004) out.push({ no: null, name: "ปัดเศษตามใบกำกับภาษีเดิม", qty: null, price: null, amount: -gap });
  return out;
}

export function buildCreditNoteA4(input: {
  cn: BarCnRecord;
  seller: ReceiptSeller;
  billLines: readonly CnBillLine[];
  dateFormat: DateFormat;
}): CreditNoteA4 {
  const { cn, seller: s } = input;
  const sellerBranch = branchText(s.branch, "seller");
  const date = (iso: string) => formatDate(iso, input.dateFormat);
  return {
    cnNo: cn.cnNo,
    date: date(cn.cnDate),
    refLine: `อ้างอิงใบกำกับภาษีเลขที่ ${cn.taxNo} ลงวันที่ ${date(cn.refDate)}`,
    seller: {
      name: s.name,
      address: s.address?.trim() || null,
      taxLine: s.taxId ? `เลขประจำตัวผู้เสียภาษี ${s.taxId}${sellerBranch ? ` (${sellerBranch})` : ""}` : null,
      phone: s.phone?.trim() || null,
      logoUrl: s.logoUrl?.trim() || null,
    },
    buyer: {
      name: cn.buyer.name,
      address: cn.buyer.address,
      taxLine: `เลขประจำตัวผู้เสียภาษี ${cn.buyer.taxId}`,
      branch: branchText(cn.buyer.branch, "buyer"),
    },
    lines: creditNoteLines(cn, input.billLines),
    refBase: cn.refBase,
    prior: r2(cn.refBase - cn.original),
    correct: cn.correct,
    diff: cn.diff,
    vat: cn.vat,
    total: cn.total,
    vatLabel: vatLabel(),
    reasonText: cn.reasonText,
    refundLine: cn.refundAccount ? `คืนเงินให้ลูกค้าแล้ว จากบัญชี: ${cn.refundAccount}` : "",
    voidStamp: cn.status === "ยกเลิก" ? CN_VOID_STAMP : null,
    voidReason: cn.status === "ยกเลิก" ? cn.voidReason : null,
  };
}

/** หน้าต่อหน้า (ต้นฉบับ/สำเนา) ขึ้นกระดาษแผ่นใหม่ — เฉพาะตอนพิมพ์ */
const CN_EXTRA_CSS = `
  .ti-page + .ti-page { page-break-before: always; break-before: page; }
  .copy { font-size: 12px; font-weight: 600; }
  .reason { border: 1px solid #000; padding: 2mm 3mm; margin-top: 3mm; font-size: 13px; }
  @media screen { .ti-page + .ti-page { margin-top: 6mm; } }
`;

const COPIES = ["ต้นฉบับ / Original", "สำเนา / Copy"] as const;

/** ใบ 1 หน้า (ต้นฉบับหรือสำเนา) — `data-doc-*` ให้ตัวแสดงเอกสารตั้งป้าย/ชื่อไฟล์ภาพ */
export function creditNotePageHtml(d: CreditNoteA4, copy: string): string {
  const row = (label: string, v: string, cls = "") => `<tr class="${cls}"><td>${esc(label)}</td><td class="n">${v}</td></tr>`;
  const lines = d.lines
    .map(
      (l) => `<tr>
  <td class="c">${l.no ?? ""}</td>
  <td>${esc(l.name)}</td>
  <td class="n">${l.qty ?? ""}</td>
  <td class="n">${l.price == null ? "" : money(l.price)}</td>
  <td class="n">${money(l.amount)}</td>
</tr>`,
    )
    .join("");
  return `
<div class="ti-page" data-doc-title="${esc(cnDocTitle(d.cnNo))}" data-doc-copy="${esc(copy)}" data-doc-no="${esc(d.cnNo)}">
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
      <div class="t">${esc(CN_TITLE)}</div>
      <div class="copy">(${esc(copy)})</div>
      <div>เลขที่ <b>${esc(d.cnNo)}</b></div>
      <div>วันที่ ${esc(d.date)}</div>
      <div class="muted">${esc(d.refLine)}</div>
    </div>
  </div>
  <div class="box">
    <div class="lbl">ผู้ซื้อ</div>
    <div>${esc(d.buyer.name)}</div>
    <div>${esc(d.buyer.address)}</div>
    <div>${esc(d.buyer.taxLine)}${d.buyer.branch ? ` (${esc(d.buyer.branch)})` : ""}</div>
  </div>
  <table>
    <thead><tr><th class="c">ลำดับ</th><th>รายการที่ลดหนี้</th><th class="n">จำนวน</th><th class="n">ราคาต่อหน่วย</th><th class="n">จำนวนเงิน</th></tr></thead>
    <tbody>${lines}</tbody>
  </table>
  <table class="sum">
    ${row("มูลค่าตามใบกำกับภาษีเดิม", money(d.refBase))}
    ${d.prior > 0.004 ? row("หัก ลดหนี้ครั้งก่อน", "-" + money(d.prior)) : ""}
    ${row("มูลค่าที่ถูกต้อง", money(d.correct))}
    ${row("ผลต่าง (มูลค่าที่ลดลง)", money(d.diff))}
    ${row(`${d.vatLabel} ของผลต่าง`, money(d.vat))}
    ${row("รวมลดหนี้ทั้งสิ้น", money(d.total), "grand")}
  </table>
  <div class="reason"><b>เหตุที่ออกใบลดหนี้:</b> ${esc(d.reasonText)}${d.refundLine ? `<div class="muted">${esc(d.refundLine)}</div>` : ""}</div>
  <div class="note">ราคาในตารางรวมภาษีมูลค่าเพิ่มแล้ว${d.voidReason ? ` · เหตุผลที่ยกเลิก: ${esc(d.voidReason)}` : ""}</div>
  <div class="sign"><div>ผู้รับใบลดหนี้</div><div>ผู้มีอำนาจลงนาม</div></div>
</div>`;
}

/** เอกสารทั้งชุด: ต้นฉบับ + สำเนา */
export function creditNoteA4Document(d: CreditNoteA4): string {
  return (
    `<!DOCTYPE html><html lang="th"><head><meta charset="utf-8"><title>${esc(cnDocTitle(d.cnNo))}</title>` +
    `<style>${A4_CSS}${CN_EXTRA_CSS}</style>${viewerHead(TAX_INVOICE_SHEET_CSS, "width=860")}</head>` +
    `<body>${COPIES.map((c) => creditNotePageHtml(d, c)).join("")}</body></html>`
  );
}

/** 🪤 `w` ต้องเปิดตรงจากการกดปุ่ม (ก่อน await) — ผู้เรียกเปิดเองแล้วส่งมา */
export function showCreditNoteA4(w: Window, d: CreditNoteA4): void {
  showDocWindow(w, creditNoteA4Document(d), { pageSelector: ".ti-page" });
}
