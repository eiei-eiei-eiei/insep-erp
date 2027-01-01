/**
 * lib/accounting/whtIssue — ค่าตั้งต้นของใบ 50ทวิ + สิ่งที่ส่งบันทึก/พิมพ์ (D251)
 * ★ จอคอมออกทีละใบ มือถือเลือกหลายใบ — ต้องได้ใบเหมือนกันทุกช่อง จึงประกอบที่นี่ที่เดียว
 */
import { isCorporate } from "./calc";
import { buildWht50PrintData } from "./wht";
import type { Wht50Doc } from "../pdf/wht50";

export const WHT_SEQ = [
  { v: 1, label: "1. เงินเดือน/ค่าจ้าง ม.40(1)" },
  { v: 2, label: "2. ค่าธรรมเนียม/นายหน้า ม.40(2)" },
  { v: 3, label: "3. ค่าแห่งลิขสิทธิ์ ม.40(3)" },
  { v: 4, label: "4. ดอกเบี้ย/เงินปันผล ม.40(4)" },
  { v: 5, label: "5. ค่าจ้างทำของ/บริการ/ค่าเช่า (ม.3 เตรส)" },
  { v: 6, label: "6. อื่นๆ" },
];

export type WhtQueueRow = {
  transactionId: string; contactName: string; contactId: string; category: string;
  amount: number; whtAmount: number; transactionDateISO: string;
};
/** ช่องที่ผู้ใช้แก้ได้บนใบ · docNo ว่าง = ใช้เลขที่ระบบเสนอตอนออก */
export type WhtForm = { docNo: string; pndType: string; seq: number; otherDesc: string; issueDate: string; paymentDate: string };

/** ค่าตั้งต้นของใบใหม่ = ข้อ 5 จ้างทำของ/บริการ/ค่าเช่า (D251 · เดิมข้อ 6 อื่นๆ) — ใบที่ออกแล้วใช้ข้อที่บันทึกไว้เสมอ */
export const WHT_SEQ_DEFAULT = 5;
/** ข้อเดียวที่แบบมีช่อง "ระบุ" ให้พิมพ์ */
const WHT_SEQ_OTHER = 6;

export function whtFormOf(p: WhtQueueRow, today: string): WhtForm {
  return {
    docNo: "",
    pndType: isCorporate(p.contactName) ? "ภ.ง.ด.53" : "ภ.ง.ด.3",
    seq: WHT_SEQ_DEFAULT,
    otherDesc: p.category,
    issueDate: today,
    paymentDate: p.transactionDateISO || today,
  };
}

/** ที่ส่ง `issueWhtAction` — 1 บิล = 1 ใบ */
export function whtIssueInput(p: WhtQueueRow, f: WhtForm, docNo: string, entityId: string) {
  return {
    docNo, txIds: [p.transactionId], contactName: p.contactName, contactId: p.contactId, whtAmount: p.whtAmount, pndType: f.pndType,
    incomeType: f.otherDesc, incomeSeq: f.seq, baseAmount: p.amount, issueDate: f.issueDate, paymentDate: f.paymentDate, entityId,
  };
}

/** ที่ส่ง `updateWhtAction` (แก้ใบที่ออกแล้ว — ยอดบนใบแก้ไม่ได้ ต้องยกเลิกแล้วออกใหม่) */
export function whtUpdateInput(entityId: string, oldDocNo: string, f: Omit<WhtForm, "paymentDate">) {
  return { entityId, oldDocNo, newDocNo: f.docNo, issueDate: f.issueDate, pndType: f.pndType, incomeSeq: f.seq, incomeType: f.otherDesc };
}

type Ctx = { entInfo: Wht50Doc["entInfo"]; payee: { name: string; address: string; taxId: string } };
/** ที่พิมพ์ลงฟอร์ม */
export function whtDocOf(p: WhtQueueRow, f: WhtForm, docNo: string, ctx: Ctx): Wht50Doc {
  const print = buildWht50PrintData({ docNo, whtAmount: p.whtAmount, transactionDate: f.issueDate, paymentDate: f.paymentDate });
  return {
    docNo, entInfo: ctx.entInfo, payeeName: ctx.payee.name, payeeAddress: ctx.payee.address, payeeTaxId: ctx.payee.taxId,
    pndType: f.pndType, seq: f.seq, otherDesc: f.otherDesc, amount: p.amount, whtAmount: p.whtAmount,
    dateText: print.dateText, bahtText: print.bahtText, issueDateISO: f.issueDate,
  };
}

/** บรรทัดใต้ชื่อ — ใบจะออกเป็นแบบไหน เห็นก่อนกด (ค่าตั้งต้นเป็นการเดาจากชื่อ) · คำ "ระบุ" ขึ้นเฉพาะข้อ 6 (ข้ออื่นไม่พิมพ์ลงใบ) */
export function whtFormText(f: WhtForm): string {
  const s = WHT_SEQ.find((x) => x.v === f.seq)?.label ?? "";
  const spec = f.seq === WHT_SEQ_OTHER ? f.otherDesc.trim() : "";
  return [f.pndType, spec ? `${s} (${spec})` : s, f.docNo.trim() ? `เลขที่ ${f.docNo.trim()}` : ""].filter(Boolean).join(" · ");
}

/**
 * ผลของการออกหลายใบ — ออกทีละใบตามลำดับ เจอใบที่ไม่ผ่านแล้วหยุด
 * 🚨 ออกไปแล้วบางใบ = เหลือง ไม่ใช่แดง (แดง = ผู้ใช้นึกว่าไม่ได้อะไรเลยแล้วกดซ้ำ) · D79
 */
export function whtIssueResult(p: { total: number; issued: string[]; error?: string | null; pdfError?: string | null }): { ok: boolean; warn?: boolean; text: string } {
  const n = p.issued.length, nos = p.issued.join(", ");
  if (n === 0) return { ok: false, text: p.error || "ออก 50ทวิ ไม่สำเร็จ" };
  const pdf = p.pdfError ? ` · สร้าง PDF ไม่ได้ (${p.pdfError}) กด พิมพ์ซ้ำ ที่ใบที่ออกแล้ว` : "";
  if (n < p.total) return { ok: false, warn: true, text: `ออกแล้ว ${n} จาก ${p.total} ใบ (เลขที่ ${nos}) แล้วหยุด — ${p.error || "ใบถัดไปออกไม่ได้"} · ใบที่เหลือยังอยู่ในรายการรอออก${pdf}` };
  if (pdf) return { ok: false, warn: true, text: `บันทึก 50ทวิ เลขที่ ${nos} แล้ว${pdf}` };
  return { ok: true, text: `ออก 50ทวิ ${n} ใบแล้ว (เลขที่ ${nos})` };
}
