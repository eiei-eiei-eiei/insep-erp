/**
 * D224 — พิมพ์ใบกำกับภาษีเต็มรูปของบาร์ (A4 · 80 มม.) — ใช้ร่วม แท็บขาย + แท็บประวัติ
 *
 * ★ เนื้อหาประกอบจากค่าแช่ (`TaxInvoiceRecord`) เท่านั้น — กติกาอยู่ `lib/bar/taxInvoiceDoc` / `lib/bar/receipt`
 * 🪤 A4: `window.open` ต้องเกิด**ก่อน await ใด ๆ** ในจังหวะกดปุ่ม ไม่งั้นเบราว์เซอร์บล็อก popup
 *    ⇒ ฟังก์ชัน A4 เป็น sync ทั้งตัว (lib ใบ A4 import แบบ static — เล็ก ไม่มี QR)
 * คืนข้อความ error (ให้จอขึ้น toast) · null = เปิดหน้าต่างได้
 */
import type { CartLine } from "@/lib/bar/types";
import type { BarTotals } from "@/lib/bar/totals";
import type { DateFormat } from "@/lib/shared/dateFormat";
import type { ReceiptLayout } from "@/lib/bar/layout";
import { buildReceipt, type ReceiptSeller } from "@/lib/bar/receipt";
import type { TaxInvoiceRecord } from "@/lib/bar/taxInvoice";
import { buildTaxInvoiceA4, showTaxInvoiceA4, taxInvoiceTotalsError } from "@/lib/bar/taxInvoiceDoc";
import type { BarCnRecord } from "@/lib/bar/creditNote";
import { buildCreditNoteA4, showCreditNoteA4, type CnBillLine } from "@/lib/bar/creditNoteDoc";

export type TaxPrintCtx = {
  seller: ReceiptSeller | null;
  lines: (CartLine & { voidedAt?: string | null })[];
  /** ยอดของบิลจากส่วนลด/ปัดเศษที่บันทึกไว้ (R4) */
  totals: BarTotals;
  dateFormat: DateFormat;
};

const POPUP_BLOCKED = "เบราว์เซอร์บล็อกหน้าต่างเอกสาร — อนุญาต pop-up ให้เว็บนี้ก่อน";
const NO_SELLER = "ยังไม่ได้ตั้งกิจการของบาร์ — พิมพ์เอกสารไม่ได้";

/** A4 (ปุ่มแรก — กระดาษความร้อนซีดก่อนครบอายุเก็บ 5 ปี) */
export function printTaxInvoiceA4(rec: TaxInvoiceRecord, ctx: TaxPrintCtx): string | null {
  if (!ctx.seller) return NO_SELLER;
  // ตรวจก่อนเปิดหน้าต่าง — ยอดขัดกันไม่ต้องมีหน้าต่างว่างค้าง
  const err = taxInvoiceTotalsError(rec, ctx.totals);
  if (err) return err;
  const w = window.open("", "_blank", "width=900,height=1200");
  if (!w) return POPUP_BLOCKED;
  try {
    showTaxInvoiceA4(w, buildTaxInvoiceA4({ invoice: rec, seller: ctx.seller, lines: ctx.lines, totals: ctx.totals, dateFormat: ctx.dateFormat }));
    return null;
  } catch (e) {
    w.close();
    return e instanceof Error ? e.message : "เปิดใบกำกับภาษีไม่สำเร็จ";
  }
}

/** 80 มม. — ผ่าน `openPrint80` เดิม (DocKind `tax-full`) */
export async function printTaxInvoice80(
  rec: TaxInvoiceRecord,
  ctx: TaxPrintCtx & { layout: Partial<ReceiptLayout> | null; footer?: string | null; channel?: string | null },
): Promise<string | null> {
  if (!ctx.seller) return NO_SELLER;
  const err = taxInvoiceTotalsError(rec, ctx.totals);
  if (err) return err;
  const doc = buildReceipt({
    status: "ปกติ",
    saleNo: rec.saleNo,
    lines: ctx.lines,
    totals: ctx.totals,
    seller: ctx.seller,
    printedAt: new Date().toISOString(),
    dateFormat: ctx.dateFormat,
    footer: ctx.footer ?? null,
    qrPayload: null,
    layout: ctx.layout ?? undefined,
    channel: ctx.channel ?? null,
    taxInvoice: rec,
  });
  const { receiptHtml, openPrint80, receiptCss } = await import("@/lib/bar/print80");
  const ok = openPrint80(receiptHtml(doc, null), doc.title, receiptCss(doc.layout.paper, doc.layout.fontLarge), {
    docNo: doc.docNo,
    paper: doc.layout.paper,
  });
  return ok ? null : POPUP_BLOCKED;
}

/**
 * D228 — ใบลดหนี้ A4 (ต้นฉบับ + สำเนา) · เนื้อหาจากค่าแช่ `bar_credit_note` (`lib/bar/creditNoteDoc`)
 * 🪤 sync ทั้งตัว — `window.open` ต้องเกิดในจังหวะกดปุ่ม
 */
export function printCreditNoteA4(
  cn: BarCnRecord,
  ctx: { seller: ReceiptSeller | null; billLines: CnBillLine[]; dateFormat: DateFormat },
): string | null {
  if (!ctx.seller) return NO_SELLER;
  const w = window.open("", "_blank", "width=900,height=1200");
  if (!w) return POPUP_BLOCKED;
  try {
    showCreditNoteA4(w, buildCreditNoteA4({ cn, seller: ctx.seller, billLines: ctx.billLines, dateFormat: ctx.dateFormat }));
    return null;
  } catch (e) {
    w.close();
    return e instanceof Error ? e.message : "เปิดใบลดหนี้ไม่สำเร็จ";
  }
}
