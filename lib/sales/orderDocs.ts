/**
 * lib/sales/orderDocs — เอกสารของออเดอร์ 1 ใบ: ปุ่มพิมพ์เดิมออกใบไหนบ้าง + รายการ "เอกสาร" บนมือถือ (D251)
 *
 * ★ `firstDocTypes` / `closedDocTypes` ย้ายมาจาก OrdersTab ทั้งก้อน (ผลเท่าเดิม) — จอคอมกับมือถือพิมพ์ชุดเดียวกัน
 * 🚨 ชื่อใบบนลิสต์ต้องตรงกับหัวใบที่พิมพ์จริง (print.ts) · ผู้ไม่จด VAT ห้ามมีคำว่าใบกำกับภาษี (ม.86/13 · D154)
 */
import { docVatAtIssue, type DocVatSource } from "./docVat";
import type { Installment } from "./installments";

type DocOrder = DocVatSource & {
  status: string; deposit: number; dueDate: string; invNo: string;
  installments?: Installment[];
};

/** ปุ่ม "พิมพ์ชุดแรก" */
export function firstDocTypes(o: Pick<DocOrder, "status" | "deposit">): string[] {
  if (o.status === "รอชำระมัดจำ") return ["invoice-deposit"]; // D45 — ใบแจ้งหนี้ค่ามัดจำ
  if (o.deposit > 0) return ["invoice", "tax-invoice-deposit"];
  if (o.status === "รอชำระเงิน (จ่ายเต็ม)") return ["invoice-only"];
  return ["invoice"];
}
/** ปุ่ม "พิมพ์ใบกำกับฯ" (ปิดการขายแล้ว) */
export function closedDocTypes(o: Pick<DocOrder, "deposit" | "dueDate">): string[] {
  if (o.deposit > 0) return ["tax-invoice-balance"];
  if (o.dueDate === "" && o.deposit === 0) return ["tax-invoice-receipt-do"];
  return ["tax-invoice-receipt"];
}

/** ชื่อใบ — คำเดียวกับหัวใบใน print.ts */
export function docName(type: string, o: DocOrder, isVat: boolean): string {
  const receipt = docVatAtIssue(type, o, null, isVat) ? "ใบกำกับภาษี/ใบเสร็จรับเงิน" : "ใบเสร็จรับเงิน";
  switch (type) {
    case "invoice": return "ใบแจ้งหนี้/ใบส่งสินค้า";
    case "invoice-only": return "ใบแจ้งหนี้";
    case "invoice-deposit": return "ใบแจ้งหนี้ค่ามัดจำ";
    case "tax-invoice-deposit": return `${receipt} (มัดจำ)`;
    case "tax-invoice-balance": return `${receipt} (ยอดที่เหลือ)`;
    case "tax-invoice-receipt-do": return `${receipt}/ใบส่งสินค้า`;
    default: return receipt;
  }
}

export type OrderDoc = {
  /** `quotation` · `first` · `closed` · `cancelled` · `creditNotes` = ปุ่มพิมพ์เดิม · อื่น ๆ = docType ของแผนงวด */
  id: string;
  label: string;
  sub?: string;
  /** ยังออกใบนี้ไม่ได้ */
  reason?: string;
};
const NOT_YET = "ยังไม่ถึงขั้นที่ออกใบนี้";

/** เอกสารทุกใบของออเดอร์ — เปิดได้ = มีปุ่มพิมพ์เดิมของใบนั้น · ยังไม่ถึงขั้น = เทาพร้อมเหตุผล */
export function orderDocs(o: DocOrder, c: { isVat: boolean; creditNotes?: readonly { cnNo: string; voided: boolean }[] }): OrderDoc[] {
  const cancelled = o.status === "ยกเลิก";
  const out: OrderDoc[] = [{ id: "quotation", label: "ใบเสนอราคา", sub: cancelled ? "มีตรายกเลิก" : undefined }];
  const cn = c.creditNotes ?? [];
  const cnRow: OrderDoc[] = cn.length ? [{ id: "creditNotes", label: "ใบลดหนี้", sub: cn.map((n) => n.cnNo + (n.voided ? " (ยกเลิก)" : "")).join(" · ") }] : [];
  if (cancelled) {
    // กติกาเดียวกับปุ่ม "พิมพ์ใบที่ยกเลิก" (D159): มีใบลดหนี้ปกติ = ใบกำกับเดิมยังใช้ได้
    if (!cn.some((n) => !n.voided)) out.push({ id: "cancelled", label: "ใบที่ยกเลิก", sub: "ทุกใบที่เคยออก พร้อมตรายกเลิก" });
    return [...out, ...cnRow];
  }
  const receipt = docName("tax-invoice-receipt", o, c.isVat);
  if (o.installments?.length) {
    for (const i of [...o.installments].sort((a, b) => a.seq - b.seq)) {
      const sub = `งวดที่ ${i.seq}${i.label ? ` ${i.label}` : ""}`;
      if (i.invNo && !i.paid) out.push({ id: `invoice-installment:${i.seq}`, label: "ใบแจ้งหนี้", sub: `${sub} · ${i.invNo}` });
      if (i.paid) out.push({ id: `tax-invoice-installment:${i.seq}`, label: receipt, sub });
    }
    if (!o.installments.some((i) => i.paid || i.invNo)) out.push({ id: "tax-invoice-installment", label: "ใบแจ้งหนี้ / ใบเสร็จ รายงวด", reason: NOT_YET });
    out.push({ id: "invoice", label: docName("invoice", o, c.isVat), reason: o.invNo ? undefined : NOT_YET });
    return [...out, ...cnRow];
  }
  if (o.status === "รอคอนเฟิร์ม") out.push({ id: "first", label: "ใบแจ้งหนี้", reason: NOT_YET });
  else out.push({ id: "first", label: firstDocTypes(o).map((t) => docName(t, o, c.isVat)).join(" + ") });
  if (o.status === "ปิดการขาย") out.push({ id: "closed", label: closedDocTypes(o).map((t) => docName(t, o, c.isVat)).join(" + ") });
  else out.push({ id: "closed", label: receipt, reason: NOT_YET });
  return [...out, ...cnRow];
}
