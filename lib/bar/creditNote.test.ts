/**
 * golden B32 — ใบลดหนี้ / เปลี่ยนใบกำกับเต็มรูปของบาร์ (D228 · แผน docs/plans/BAR_CN_PLAN.md)
 * ส่วน TS ล้วน — เทสอ่านซอร์ส SQL 0134 อยู่ท้ายไฟล์
 */
import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import {
  barCnMode, barCnCtx, barCnTotals, barCnInputError, defaultRefundAccount,
  unpostBlockReason, unpostWarnText, unpostConfirmDetail, UNPOST_FILED_TAIL, UNPOST_FILED_UNKNOWN_TEXT, UNPOST_CONFIRM_BASE,
  cnIssueBlockReason, cnVoidBlockReason, replaceBlockReason, cnLiveLockText, cnNeedsPostedText, cnVoidFiledText,
  CN_NEEDS_POSTED_TAIL, CN_LIVE_LOCK_TAIL, CN_VOID_FILED_TAIL, REPLACE_BUYER_KEYS, CN_UNPOST_LOCK_TAIL, cnUnpostLockText,
  barVoidInvoiceReason, cnDateFiledWarn, replaceFiledWarn, cnBadgeText, bangkokDate, cnByDay, cnDayText, cnPeriodText, cnNosByRefDay,
  type BarCnInvoice, type BarCnLine, type BarPriorCn, type BarCnRecord,
  replacedDescription, FULL_INVOICE_DESC_LABEL, laterLiveCnNos, cnVoidLaterText, CN_VOID_LATER_TAIL,
  postFiledWarn, postDayConfirmDetail, postAllFiledWarn, POST_FILED_TAIL, POST_FILED_UNKNOWN_TEXT,
  replaceSaveCustomer, saleLockText,
} from "./creditNote";
import { liveInvoiceLockText } from "./taxInvoice";
import * as shared from "../shared/creditNote";
import * as sales from "../sales/creditNote";

// ใบ 1,070 = 1,000 + 70 (B11) · A 2 แก้ว 600 · B 1 ขวด 470
const INV: BarCnInvoice = { taxNo: "BT261201-001", saleNo: "B261201-001", issueDate: "2026-12-01", base: 1000, vat: 70, gross: 1070 };
const LINES: BarCnLine[] = [
  { lineNo: 1, name: "A", qty: 2, amount: 600 },
  { lineNo: 2, name: "B", qty: 1, amount: 470 },
];
const asPrior = (r: { diff: number; vat: number; total: number; lines: { id: number; qty: number }[] }): BarPriorCn => ({
  diff: r.diff, vat: r.vat, total: r.total, items: r.lines.map((l) => ({ id: l.id, qty: l.qty })),
});
function ok<T>(r: T | string): T {
  if (typeof r === "string") throw new Error(r);
  return r;
}

describe("B32 ส่วน ค — ถอนบัญชีในเดือนที่ยื่น ภพ.30 แล้ว", () => {
  it("เดือนที่ยื่นแล้ว = ปุ่มเทา + บอกทางไป (ใบลดหนี้ · เปลี่ยนใบ · ถอนการบันทึกยื่น)", () => {
    const t = unpostBlockReason("2026-11-15", ["2026-11"]);
    expect(t).toBe(`ภพ.30 เดือน 11/2026 ${UNPOST_FILED_TAIL}`);
    expect(t).toMatch(/ใบลดหนี้/);
    expect(t).toMatch(/เปลี่ยนใบกำกับภาษี/);
    expect(t).toMatch(/ถอนการบันทึกยื่น/);
  });
  it("2 ทิศ: เดือนที่ยังไม่ยื่น = กดได้ · อ่านสถานะไม่ได้ = ไม่บล็อกบนจอ (DB ตัดสิน)", () => {
    expect(unpostBlockReason("2026-11-15", ["2026-10"])).toBeNull();
    expect(unpostBlockReason("2026-11-15", [])).toBeNull();
    expect(unpostBlockReason("2026-11-15", null)).toBeNull();
  });
  it("Q3 เดือนก่อนที่ยังไม่ยื่น = เตือนเหลือง ไม่บล็อก · เดือนนี้ = ไม่เตือน", () => {
    expect(unpostWarnText("2026-11-30", "2026-12-02", [])).toMatch(/เดือน 11\/2026 ซึ่งผ่านไปแล้ว/);
    expect(unpostWarnText("2026-12-01", "2026-12-02", [])).toBeNull();
    expect(unpostWarnText("2026-12-01", "2026-12-02", null)).toBe(UNPOST_FILED_UNKNOWN_TEXT);
    expect(unpostConfirmDetail("2026-12-01", "2026-12-02", [])).toBe(UNPOST_CONFIRM_BASE);
    expect(unpostConfirmDetail("2026-11-30", "2026-12-02", [])).toMatch(/^บิลบัญชีของวันนั้น.* · ⚠️ วันนี้อยู่เดือน/);
  });
  it("รูปเดือนตามจอ (df.month) ส่งเข้าได้", () => {
    expect(unpostBlockReason("2026-11-15", ["2026-11"], (p) => `[${p}]`)).toMatch(/^ภพ\.30 เดือน \[2026-11\] ยื่นแล้ว/);
  });
});

describe("B32 — ทางที่จอเสนอ (barCnMode)", () => {
  const base = { issueDate: "2026-12-01", today: "2026-12-20" };
  it("วันขายยังไม่ลงบัญชี = ยกเลิกแบบเดิม (ไม่เปิดใบลดหนี้)", () => {
    expect(barCnMode({ ...base, dayPosted: false, filedMonths: ["2026-12"] })).toBe("void");
  });
  it("ลงแล้ว · เดือนนี้ · ยังไม่ยื่น = เลือกได้ · อ่านไม่ได้ = เลือกได้ (DB ตัดสิน)", () => {
    expect(barCnMode({ ...base, dayPosted: true, filedMonths: [] })).toBe("choice");
    expect(barCnMode({ ...base, dayPosted: true, filedMonths: null })).toBe("choice");
  });
  it("ลงแล้ว · เดือนที่ยื่นแล้ว หรือเดือนก่อน = ใบลดหนี้", () => {
    expect(barCnMode({ ...base, dayPosted: true, filedMonths: ["2026-12"] })).toBe("credit_note");
    expect(barCnMode({ ...base, today: "2027-01-03", dayPosted: true, filedMonths: [] })).toBe("credit_note");
    expect(barCnMode({ ...base, today: "2027-01-03", dayPosted: true, filedMonths: null })).toBe("credit_note");
  });
});

describe("B32 — ยอดผ่านสูตรกลาง (partialTotals ตัวเดียวกับแอปขาย)", () => {
  it("ลดทั้งใบ = ยอดใบเดิมเป๊ะ (ไม่ถอด VAT ใหม่)", () => {
    const r = ok(barCnTotals({ kind: "full" }, barCnCtx(INV, LINES, [], 1070)));
    expect([r.diff, r.vat, r.total, r.refund, r.wht, r.closing]).toEqual([1000, 70, 1070, 1070, 0, true]);
    expect(r.correct).toBe(0);
  });

  it("คืน 1 แก้ว → ลดราคา 100 → คืนที่เหลือทั้งหมด: Σ ใบลดหนี้ = ใบเดิมทุกสตางค์", () => {
    const r1 = ok(barCnTotals({ kind: "return", qtys: { 1: 1 } }, barCnCtx(INV, LINES, [], 1070)));
    expect([r1.diff, r1.vat, r1.total, r1.closing]).toEqual([280.37, 19.63, 300, false]);
    const p1 = [asPrior(r1)];
    const r2 = ok(barCnTotals({ kind: "discount", gross: 100 }, barCnCtx(INV, LINES, p1, 1070)));
    expect([r2.diff, r2.vat, r2.total]).toEqual([93.46, 6.54, 100]);
    const p2 = [...p1, asPrior(r2)];
    // คืนที่เหลือครบทุกรายการ = ปิดยอดที่เหลือพอดี (มูลค่าตามราคา 770 > ยอดที่เหลือ 670 ก็ไม่ถูกปฏิเสธ)
    const r3 = ok(barCnTotals({ kind: "return", qtys: { 1: 1, 2: 1 } }, barCnCtx(INV, LINES, p2, 1070)));
    expect(r3.closing).toBe(true);
    expect([r3.diff, r3.vat, r3.total]).toEqual([626.17, 43.83, 670]);
    const sum = (k: "diff" | "vat" | "total") => Math.round((r1[k] + r2[k] + r3[k]) * 100) / 100;
    expect([sum("diff"), sum("vat"), sum("total")]).toEqual([1000, 70, 1070]);
    // ครบแล้ว ออกต่อไม่ได้
    expect(barCnTotals({ kind: "full" }, barCnCtx(INV, LINES, [...p2, asPrior(r3)], 1070))).toBe("ใบกำกับภาษีนี้ลดหนี้ครบยอดแล้ว");
  });

  it("ส่วนลดท้ายบิล/ปัดเศษ เฉลี่ยตามสัดส่วนเดิม (grand_total/ยอดบรรทัด)", () => {
    const inv: BarCnInvoice = { ...INV, base: 841.12, vat: 58.88, gross: 900 };
    const lines: BarCnLine[] = [{ lineNo: 1, name: "A", qty: 2, amount: 500 }, { lineNo: 2, name: "B", qty: 1, amount: 500 }];
    const r = ok(barCnTotals({ kind: "return", qtys: { 2: 1 } }, barCnCtx(inv, lines, [], 900)));
    expect(r.total).toBe(450);
  });

  it("หลังลดบางส่วน 'ลดทั้งใบ' = ยอดที่เหลือพอดี", () => {
    const r1 = ok(barCnTotals({ kind: "discount", gross: 107 }, barCnCtx(INV, LINES, [], 1070)));
    const r = ok(barCnTotals({ kind: "full" }, barCnCtx(INV, LINES, [asPrior(r1)], 1070)));
    expect([r.diff, r.vat, r.total]).toEqual([900, 63, 963]);
  });

  it("ทางผิด: คืนเกินที่ขาย · ไม่เลือกรายการ · ลดเกินยอดที่เหลือ · ของแถมอย่างเดียว · บรรทัดที่ยกเลิกไม่นับ", () => {
    const ctx = barCnCtx(INV, LINES, [], 1070);
    expect(barCnTotals({ kind: "return", qtys: { 1: 3 } }, ctx)).toBe("A: คืนได้ไม่เกิน 2 (ขาย 2)");
    expect(barCnTotals({ kind: "return", qtys: {} }, ctx)).toBe("เลือกรายการและจำนวนที่ลูกค้าคืน");
    expect(barCnTotals({ kind: "discount", gross: 2000 }, ctx)).toMatch(/^ลดได้ไม่เกินยอดที่เหลือ 1,070/);
    const withComp = barCnCtx(INV, [...LINES, { lineNo: 3, name: "แถม", qty: 1, amount: 0 }], [], 1070);
    expect(barCnTotals({ kind: "return", qtys: { 3: 1 } }, withComp)).toMatch(/ของแถม/);
    const withVoid = barCnCtx(INV, [...LINES, { lineNo: 4, name: "ยกเลิก", qty: 1, amount: 50, voided: true }], [], 1070);
    expect(withVoid.items.map((i) => i.id)).toEqual([1, 2]);
  });
});

describe("B32 — ช่องก่อนออก + ปุ่มเทา", () => {
  const f = { reason: "return", detail: "", date: "2026-12-20", today: "2026-12-20", issueDate: "2026-12-01", refundAccount: "เงินสดบาร์" };
  it("ช่องครบ = ผ่าน · ข้อความเหตุ/วันที่มาจากตัวกลางของแอปขาย", () => {
    expect(barCnInputError(f)).toBeNull();
    expect(barCnInputError({ ...f, reason: "x" })).toBe("เลือกเหตุที่ออกใบลดหนี้");
    expect(barCnInputError({ ...f, date: "2026-11-30" })).toBe("วันที่ใบลดหนี้ต้องไม่ก่อนวันที่ใบกำกับเดิม (2026-12-01)");
    expect(barCnInputError({ ...f, date: "2026-12-21" })).toBe("วันที่ใบลดหนี้ต้องไม่เป็นวันในอนาคต");
  });
  it("Q4 — ต้องเลือกบัญชีคืนเงิน (ไม่มีค้างจ่าย)", () => {
    expect(barCnInputError({ ...f, refundAccount: " " })).toBe("เลือกบัญชีที่คืนเงินให้ลูกค้า");
  });
  it("บัญชีคืนเงินค่าตั้งต้น = กติกาเดียวกับลงบัญชีรายวัน (D116)", () => {
    expect(defaultRefundAccount("เงินสด", "กสิกร", "เงินสดบาร์")).toBe("เงินสดบาร์");
    expect(defaultRefundAccount("เงินสด", "กสิกร", null)).toBe("กสิกร");
    expect(defaultRefundAccount("โอน/QR", "กสิกร", "เงินสดบาร์")).toBe("กสิกร");
  });
  it("ปุ่มออกใบลดหนี้: สิทธิ์ · ไม่จด VAT · วันยังไม่ลง · ลดครบแล้ว · กดได้", () => {
    const s = { canConfig: true, dayPosted: true, issueDate: "2026-12-01", remainingGross: 100, isVat: true };
    expect(cnIssueBlockReason(s)).toBeNull();
    expect(cnIssueBlockReason({ ...s, canConfig: false })).toMatch(/หัวหน้าบาร์/);
    expect(cnIssueBlockReason({ ...s, isVat: false })).toMatch(/ไม่ได้จดทะเบียน VAT/);
    expect(cnIssueBlockReason({ ...s, dayPosted: false })).toBe(cnNeedsPostedText("2026-12-01"));
    expect(cnIssueBlockReason({ ...s, remainingGross: 0 })).toMatch(/ครบยอด/);
  });
  it("ปุ่มยกเลิกใบลดหนี้: เดือนที่ยื่นแล้วเทา · ยังไม่ยื่น/อ่านไม่ได้กดได้", () => {
    expect(cnVoidBlockReason({ canConfig: true, cnDate: "2026-12-20", filedMonths: ["2026-12"] })).toBe(cnVoidFiledText("2026-12-20"));
    expect(cnVoidBlockReason({ canConfig: true, cnDate: "2026-12-20", filedMonths: [] })).toBeNull();
    expect(cnVoidBlockReason({ canConfig: true, cnDate: "2026-12-20", filedMonths: null })).toBeNull();
  });
  it("ปุ่มเปลี่ยนใบ: มีใบลดหนี้ปกติ = ไม่ได้ · วันยังไม่ลง = ชี้ไปยกเลิกใบแบบเดิม", () => {
    const s = { canConfig: true, dayPosted: true, liveCnNos: [] as string[], issueDate: "2026-12-01" };
    expect(replaceBlockReason(s)).toBeNull();
    expect(replaceBlockReason({ ...s, liveCnNos: ["BCN261220-001"] })).toBe(cnLiveLockText(["BCN261220-001"]));
    expect(replaceBlockReason({ ...s, dayPosted: false })).toMatch(/ยกเลิกใบกำกับภาษี แล้วออกใบใหม่/);
  });
});

describe("B32 C0 — ของกลางย้ายไป lib/shared โดยแอปขายเห็นตัวเดียวกัน", () => {
  it("แอปขาย re-export ตัวเดียวกัน (ไม่มีสูตรชุดที่สอง)", () => {
    expect(sales.partialTotals).toBe(shared.partialTotals);
    expect(sales.partialRemaining).toBe(shared.partialRemaining);
    expect(sales.cnTotals).toBe(shared.cnTotals);
    expect(sales.cnInvoiceLines).toBe(shared.cnInvoiceLines);
    expect(sales.CN_REASONS).toBe(shared.CN_REASONS);
  });
  it("ข้อความขายเดิมไม่เปลี่ยน (subject ค่าปริยาย = ออเดอร์นี้)", () => {
    const ctx = { bills: [], prior: [], items: [], grandTotal: 0, whtPercent: 0 };
    expect(shared.partialTotals({ mode: "discount", gross: 1 }, ctx)).toBe("ออเดอร์นี้ไม่มีใบกำกับภาษีให้ลดหนี้");
  });
  it("lib/shared/creditNote ไม่ import โมดูลอื่น (ของกลางล้วน)", () => {
    const src = readFileSync("lib/shared/creditNote.ts", "utf8");
    expect(src).not.toMatch(/from "\.\.\/(sales|bar|accounting|production)\//);
  });
});

// ── ฝาแฝด SQL 0134 ─────────────────────────────────────────────────────────────
const MIG = "supabase/migrations";
const mig0134 = () => {
  const f = readdirSync(MIG).find((x) => x.includes("000134_"));
  if (!f) throw new Error("ไม่พบ migration 0134");
  return readFileSync(`${MIG}/${f}`, "utf8").replace(/\r\n/g, "\n");
};
const fnBody = (src: string, name: string) => {
  const m = src.match(new RegExp(`create or replace function ${name}\\([\\s\\S]*?\\nend \\$fn\\$;`));
  if (!m) throw new Error(`ไม่พบ ${name} ใน 0134`);
  return m[0];
};
const codeOnly = (s: string) => s.replace(/--[^\n]*/g, "");

describe("B32 SQL ⇄ TS (0134)", () => {
  it("ส่วน ค: fn_bar_unpost_day เช็ค tax_filings kind vat ที่ยังไม่ reopen · ข้อความเดียวกับจอ", () => {
    const b = codeOnly(fnBody(mig0134(), "fn_bar_unpost_day"));
    expect(b).toMatch(/from tax_filings f[\s\S]{0,200}f\.kind = 'vat'[\s\S]{0,200}f\.period = to_char\(p_date, 'YYYY-MM'\)[\s\S]{0,80}f\.reopened_at is null/);
    expect(b).toContain(`'ภพ.30 เดือน % ${UNPOST_FILED_TAIL}', to_char(p_date, 'MM/YYYY')`);
    // ด่านต้องมาก่อนการยกเลิกแถวบัญชี
    expect(b.indexOf("tax_filings")).toBeLessThan(b.indexOf("update transactions set status"));
  });
  it("fn_bar_unpost_day: วันที่มีใบลดหนี้ปกติ ถอนไม่ได้ (ใบลดหนี้ค้างโดยไม่มีใบเดิม) · ข้อความเดียวกับจอ", () => {
    expect(cnUnpostLockText("2026-12-05", ["BCN261220-001"])).toBe(
      `ยอดวันที่ 05/12/2026 มีใบลดหนี้เลขที่ BCN261220-001 ${CN_UNPOST_LOCK_TAIL}`,
    );
    const b = codeOnly(fnBody(mig0134(), "fn_bar_unpost_day"));
    expect(b).toMatch(/from bar_credit_note c[\s\S]{0,300}c\.status = 'ปกติ'/);
    expect(b).toContain(`'ยอดวันที่ % มีใบลดหนี้เลขที่ % ${CN_UNPOST_LOCK_TAIL}', to_char(p_date, 'DD/MM/YYYY')`);
    expect(b.indexOf("bar_credit_note")).toBeLessThan(b.indexOf("update transactions set status"));
  });
  it("fn_bar_credit_note: bar.config · ต้องลงบัญชีแล้ว · ไม่คิดยอดเอง · คืนเงินตอนออก (ไม่เขียน ap_ar_status)", () => {
    const b = codeOnly(fnBody(mig0134(), "fn_bar_credit_note"));
    expect(b).toMatch(/bar_guard\(p_entity, 'bar\.config'\)/);
    expect(b).toContain(CN_NEEDS_POSTED_TAIL);
    expect(b).toMatch(/'ลดหนี้ขาย'/);
    expect(b).not.toMatch(/ap_ar_status/);
    expect(b).not.toMatch(/\* 7 \/ 107|7\.0 \/ 107/); // ไม่ถอด VAT เอง — ยอดมาจาก lib
    expect(b).toMatch(/'bar'\s*\)/); // source = bar (ล็อกจากฝั่งบัญชีด้วย trigger เดิม)
  });
  it("ด่านใบลดหนี้ปกติบนบิล: ยกเลิกบิล · ย้ายวัน · ยกเลิกใบ · เปลี่ยนใบ ใช้ข้อความเดียวกับจอ", () => {
    const src = mig0134();
    for (const fn of ["fn_bar_void_sale", "fn_bar_edit_sale", "fn_bar_void_tax_invoice", "fn_bar_replace_tax_invoice"]) {
      expect(codeOnly(fnBody(src, fn)), fn).toContain(CN_LIVE_LOCK_TAIL);
    }
  });
  it("ยกเลิกใบลดหนี้: เดือนที่ยื่นแล้วห้าม · ข้อความเดียวกับจอ", () => {
    const b = codeOnly(fnBody(mig0134(), "fn_bar_void_credit_note"));
    expect(b).toMatch(/from tax_filings f[\s\S]{0,300}reopened_at is null/);
    expect(b).toContain(CN_VOID_FILED_TAIL);
  });
  it("เปลี่ยนใบ (Q2): ช่องผู้ซื้อ whitelist เดียวกับ TS · แก้แถวบัญชีเฉพาะคู่ค้า/เลขใบ · ตรวจยอดไม่ขยับ", () => {
    const b = codeOnly(fnBody(mig0134(), "fn_bar_replace_tax_invoice"));
    for (const k of REPLACE_BUYER_KEYS) expect(b).toContain(`'${k}'`);
    const upd = b.match(/update transactions\s+set ([\s\S]*?)\s+where/);
    expect(upd?.[1].replace(/\s+/g, " ")).toBe("contact_id = v_contact, contact_name = v_new.buyer_name, tax_invoice_no = v_new.tax_no");
    expect(b).toMatch(/is distinct from/); // ตรวจซ้ำหลัง update ว่ายอด/VAT/วันที่ไม่ขยับ
  });
});

describe("ประโยคบนจอ C4 — ปุ่มยกเลิกใบ · เตือนเหลือง · ป้าย", () => {
  const base = { canConfig: true, dayPosted: true, businessDate: "2026-11-16", today: "2026-12-23", liveCnNos: [] as string[] };
  it("ปุ่มยกเลิกใบ: ไม่มีสิทธิ์ → มีใบลดหนี้ → วันยังไม่ลง (กดได้) — ลำดับ", () => {
    expect(barVoidInvoiceReason({ ...base, canConfig: false, filedMonths: [] })).toMatch(/เฉพาะหัวหน้าบาร์/);
    expect(barVoidInvoiceReason({ ...base, liveCnNos: ["BCN1"], filedMonths: [] })).toBe(cnLiveLockText(["BCN1"]));
    expect(barVoidInvoiceReason({ ...base, dayPosted: false, filedMonths: ["2026-11"] })).toBeNull();
  });
  it("วันลงแล้ว: เดือนยื่นแล้ว/ผ่านไปแล้ว = ใบลดหนี้/เปลี่ยนใบ ไม่บอกให้ถอน · เดือนนี้ = บอกทั้งสองทาง", () => {
    const filed = barVoidInvoiceReason({ ...base, filedMonths: ["2026-11"] })!;
    expect(filed).toContain("เดือนนั้นยื่น ภพ.30 แล้ว — ยกเลิกใบไม่ได้");
    expect(filed).not.toContain("ถอนการลงบัญชี");
    expect(barVoidInvoiceReason({ ...base, filedMonths: [] })).toContain("เดือนนั้นผ่านไปแล้ว");
    const cur = barVoidInvoiceReason({ ...base, businessDate: "2026-12-01", filedMonths: [] })!;
    expect(cur).toContain("ออกใบลดหนี้");
    expect(cur).toContain("ถอนการลงบัญชีวันนั้นก่อน");
  });
  it("cnDateFiledWarn / replaceFiledWarn: เตือนเฉพาะเดือนที่ยื่นแล้ว · อ่านไม่ได้ (null) ไม่เดา", () => {
    expect(cnDateFiledWarn("2026-11-30", ["2026-11"])).toMatch(/^ภพ\.30 เดือน 11\/2026 ยื่นแล้ว — ใบลดหนี้ลงวันที่นี้/);
    expect(cnDateFiledWarn("2026-12-01", ["2026-11"])).toBeNull();
    expect(cnDateFiledWarn("2026-11-30", null)).toBeNull();
    expect(replaceFiledWarn("2026-10-15", ["2026-10"])).toContain("ต้องยื่นแบบเพิ่มเติมหรือไม่");
    expect(replaceFiledWarn("2026-10-15", null)).toBeNull();
  });
  it("cnBadgeText: นับเฉพาะใบปกติของบิลนั้น", () => {
    const mk = (cnNo: string, saleNo: string, total: number, status: "ปกติ" | "ยกเลิก") =>
      ({ cnNo, saleNo, total, status }) as unknown as Parameters<typeof cnBadgeText>[0][number];
    const list = [mk("1", "S1", 300, "ปกติ"), mk("2", "S1", 100, "ปกติ"), mk("3", "S1", 50, "ยกเลิก"), mk("4", "S2", 9, "ปกติ")];
    expect(cnBadgeText(list, "S1", (n) => n.toFixed(2))).toBe("ลดหนี้ 2 ใบ −400.00");
    expect(cnBadgeText(list, "S9", (n) => n.toFixed(2))).toBeNull();
  });
  it("bangkokDate: ตีหนึ่งไทย = วันใหม่แล้ว (UTC ยังเป็นเมื่อวาน)", () => {
    expect(bangkokDate(new Date("2026-12-22T18:30:00Z"))).toBe("2026-12-23");
  });
});

describe("แดชบอร์ด — ใบลดหนี้แยกบรรทัด", () => {
  const rows = [
    { cn_date: "2026-12-01", total_amount: "300.00", status: "ปกติ" },
    { cn_date: "2026-12-01", total_amount: "100.10", status: "ปกติ" },
    { cn_date: "2026-12-01", total_amount: "999", status: "ยกเลิก" },
    { cn_date: "2026-12-02", total_amount: 50, status: "ปกติ" },
  ];
  const m2 = (n: number) => n.toFixed(2);
  it("รวมต่อวันเฉพาะใบปกติ", () => {
    expect(cnByDay(rows).get("2026-12-01")).toEqual({ n: 2, total: 400.1 });
    expect(cnDayText(cnByDay(rows).get("2026-12-01"), m2)).toBe("ใบลดหนี้ 2 ใบ −400.10");
    expect(cnDayText(undefined, m2)).toBeNull();
  });
  it("สรุปช่วง: บอกว่ายอดขายข้างบนไม่ได้หัก · ไม่มีใบ = null", () => {
    expect(cnPeriodText(rows, m2)).toMatch(/^หัก ใบลดหนี้ 3 ใบ −450\.10 .*ไม่ได้หักให้/);
    expect(cnPeriodText([], m2)).toBeNull();
  });
});

describe("แดชบอร์ด — ปุ่มถอนเทาเมื่อใบกำกับของวันนั้นมีใบลดหนี้ (ฝาแฝด fn_bar_unpost_day)", () => {
  it("จัดตามวันที่ใบเดิม ไม่ใช่วันที่ออกใบลดหนี้ · ใบยกเลิกไม่นับ", () => {
    const m = cnNosByRefDay([
      { cn_no: "BCN261223-002", ref_date: "2026-12-01", status: "ปกติ" },
      { cn_no: "BCN261223-001", ref_date: "2026-12-01", status: "ปกติ" },
      { cn_no: "BCN261223-003", ref_date: "2026-12-02", status: "ยกเลิก" },
    ]);
    expect(m.get("2026-12-01")).toEqual(["BCN261223-001", "BCN261223-002"]);
    expect(m.has("2026-12-02")).toBe(false);
    expect(cnUnpostLockText("2026-12-01", m.get("2026-12-01")!)).toMatch(/BCN261223-001, BCN261223-002 .*ต้องยกเลิกใบลดหนี้ก่อน/);
  });
});

// ── B33 · D231 (migration 0136) ─────────────────────────────────────────────────
const mig0136 = () => {
  const f = readdirSync(MIG).find((x) => x.includes("000136_"));
  if (!f) throw new Error("ไม่พบ migration 0136");
  return readFileSync(`${MIG}/${f}`, "utf8").replace(/\r\n/g, "\n");
};

describe("B33 ข้อ 1 — description หลังเปลี่ยนใบกำกับ (replacedDescription)", () => {
  const D = (no: string) => `ยอดขายบาร์ 20/12/2026 · โอน/QR · ${FULL_INVOICE_DESC_LABEL}${no} (บิล B261220-001)`;
  it("รอบแรก: ชี้เลขใหม่ + (ออกแทน เลขเดิม) · ท่อนอื่นคงเดิม", () => {
    expect(replacedDescription(D("BT261220-001"), "BT261220-001", "BT261220-002", null)).toBe(
      "ยอดขายบาร์ 20/12/2026 · โอน/QR · ใบกำกับภาษีเต็มรูป BT261220-002 (ออกแทน BT261220-001) (บิล B261220-001)",
    );
  });
  it("เปลี่ยนซ้ำรอบ 2: ไม่พอกวงเล็บ (ใช้ replaces_no ที่แช่ไว้)", () => {
    const r1 = replacedDescription(D("BT-001"), "BT-001", "BT-002", null);
    expect(replacedDescription(r1, "BT-002", "BT-003", "BT-001")).toBe(
      "ยอดขายบาร์ 20/12/2026 · โอน/QR · ใบกำกับภาษีเต็มรูป BT-003 (ออกแทน BT-002) (บิล B261220-001)",
    );
  });
  it("เลขจริงที่ตั้งรูปแบบได้ (prefix BT. · ตัวคั่น /) — '.' จับแบบตัวอักษรตรง ไม่ใช่อักขระอะไรก็ได้", () => {
    // ★ PREFIX_RE (lib/shared/docNumbering.ts) ยอม . / - · ตัวคั่น - / . "" ⇒ เลขจริงมี . และ / ได้ แต่ไม่มี ( +
    const real = "BT.261220/001";
    expect(replacedDescription(D(real), real, "BT.261220/002", null)).toBe(
      "ยอดขายบาร์ 20/12/2026 · โอน/QR · ใบกำกับภาษีเต็มรูป BT.261220/002 (ออกแทน BT.261220/001) (บิล B261220-001)",
    );
    // ถ้าเป็น regex "BT.261220/001" จะไปเจอ "BTX261220/001"
    expect(replacedDescription(D("BTX261220/001"), real, "X", null)).toBe(D("BTX261220/001"));
    const r1 = replacedDescription(D(real), real, "BT.261220/002", null);
    expect(replacedDescription(r1, "BT.261220/002", "BT.261220/003", real)).toBe(
      "ยอดขายบาร์ 20/12/2026 · โอน/QR · ใบกำกับภาษีเต็มรูป BT.261220/003 (ออกแทน BT.261220/002) (บิล B261220-001)",
    );
  });
  it("(เกินจริง · กันพลาดเผื่ออนาคต) อักขระ regex อื่น ( ) + ก็ยังจับแบบตัวอักษรตรง", () => {
    const odd = "T.69/(1)+001";
    expect(replacedDescription(D(odd), odd, "T.69/(1)+002", null)).toBe(
      "ยอดขายบาร์ 20/12/2026 · โอน/QR · ใบกำกับภาษีเต็มรูป T.69/(1)+002 (ออกแทน T.69/(1)+001) (บิล B261220-001)",
    );
    // "." ต้องไม่จับตัวอักษรอื่นแทน (ถ้าเป็น regex "T.69" จะเจอ "TX69")
    expect(replacedDescription(D("TX69/(1)+001"), odd, "X", null)).toBe(D("TX69/(1)+001"));
    // รอบสองที่ replaces_no มีวงเล็บ — ตัดท่อนเดิมครบ ไม่ตัดที่ ")" ตัวแรก
    const r1 = replacedDescription(D(odd), odd, "T.69/(1)+002", null);
    expect(replacedDescription(r1, "T.69/(1)+002", "T.69/(1)+003", odd)).toBe(
      "ยอดขายบาร์ 20/12/2026 · โอน/QR · ใบกำกับภาษีเต็มรูป T.69/(1)+003 (ออกแทน T.69/(1)+002) (บิล B261220-001)",
    );
  });
  it("ขอบเลข: BT-1 ไม่ไปเจอใน BT-10 · จบข้อความก็ได้", () => {
    expect(replacedDescription(D("BT-10"), "BT-1", "BT-2", null)).toBe(D("BT-10"));
    expect(replacedDescription("x ใบกำกับภาษีเต็มรูป BT-1", "BT-1", "BT-2", null)).toBe("x ใบกำกับภาษีเต็มรูป BT-2 (ออกแทน BT-1)");
  });
  it("คนแก้ข้อความไปแล้ว (ไม่มีเลขเดิม) = คงข้อความที่คนเขียน · null คง null", () => {
    expect(replacedDescription("ขายงานเลี้ยงบริษัท A", "BT-001", "BT-002", null)).toBe("ขายงานเลี้ยงบริษัท A");
    expect(replacedDescription(null, "BT-001", "BT-002", null)).toBeNull();
  });
  it("ใบเดิมที่ออกแทนใบอื่นก่อนลงบัญชี (description ไม่มีท่อนออกแทน) — ไม่ตัดอะไรเพิ่ม", () => {
    expect(replacedDescription(D("BT-002"), "BT-002", "BT-003", "BT-001")).toBe(
      "ยอดขายบาร์ 20/12/2026 · โอน/QR · ใบกำกับภาษีเต็มรูป BT-003 (ออกแทน BT-002) (บิล B261220-001)",
    );
  });
});

describe("B33 ข้อ 2 — ยกเลิกใบลดหนี้ได้เฉพาะใบล่าสุด", () => {
  const cn = (id: number, cnNo: string, status: "ปกติ" | "ยกเลิก" = "ปกติ", taxNo = "BT-001") =>
    ({ id, cnNo, taxNo, status }) as BarCnRecord;
  it("ใบหลัง = id มากกว่า (ไม่ใช่ cn_no) · เรียงใบล่าสุดก่อน · ไม่นับใบที่ยกเลิก/ใบกำกับอื่น", () => {
    // ใบ id 3 ลงวันย้อน → เลขน้อยกว่า แต่ออกทีหลัง
    const all = [cn(1, "BCN261220-002"), cn(2, "BCN261222-001"), cn(3, "BCN261219-001"), cn(4, "BCN261223-001", "ยกเลิก"), cn(5, "BCN261223-002", "ปกติ", "BT-009")];
    expect(laterLiveCnNos(all, all[0])).toEqual(["BCN261219-001", "BCN261222-001"]);
    expect(laterLiveCnNos(all, all[2])).toEqual([]);
  });
  it("ปุ่มเทา: สิทธิ์ → เดือนยื่นแล้ว → มีใบหลังยังปกติ", () => {
    const s = { canConfig: true, cnDate: "2026-12-20", filedMonths: [] as string[], laterLiveCnNos: ["BCN261223-002"] };
    expect(cnVoidBlockReason(s)).toBe(cnVoidLaterText(["BCN261223-002"]));
    expect(cnVoidLaterText(["BCN261223-002"])).toBe("ยกเลิกใบลดหนี้เลขที่ BCN261223-002 ก่อน — ใบนั้นหักยอดของใบนี้ไว้แล้ว (ยกเลิกจากใบล่าสุดย้อนลงมา)");
    expect(cnVoidBlockReason({ ...s, filedMonths: ["2026-12"] })).toBe(cnVoidFiledText("2026-12-20"));
    expect(cnVoidBlockReason({ ...s, canConfig: false })).toMatch(/เฉพาะหัวหน้าบาร์/);
    expect(cnVoidBlockReason({ ...s, laterLiveCnNos: [] })).toBeNull();
  });
});

describe("B33 SQL ⇄ TS (0136)", () => {
  it("fn_bar_replace_tax_invoice: เขียน description ด้วย strpos/left/substr — ไม่มี regex · ตรวจซ้ำยอดเดิมยังอยู่", () => {
    const raw = fnBody(mig0136(), "fn_bar_replace_tax_invoice");
    const b = codeOnly(raw);
    expect(b).not.toMatch(/regexp_|~\*?\s*'|similar to|\blike\b/i);
    expect(b).toContain(`strpos(v_desc, '${FULL_INVOICE_DESC_LABEL}' || p_tax_no)`);
    expect(b).toContain("v_tail = '' or left(v_tail, 1) = ' '");
    expect(b).toContain("v_prev := ' (ออกแทน ' || v_old.replaces_no || ')'");
    expect(b).toContain(`v_desc := v_head || '${FULL_INVOICE_DESC_LABEL}' || v_new.tax_no || ' (ออกแทน ' || p_tax_no || ')' || v_tail`);
    const upd = b.match(/update transactions\s+set ([\s\S]*?)\s+where/);
    expect(upd?.[1].replace(/\s+/g, " ")).toBe(
      "contact_id = v_contact, contact_name = v_new.buyer_name, tax_invoice_no = v_new.tax_no, description = v_desc",
    );
    // ทูเพิลตรวจซ้ำยังครอบยอด/VAT/วันที่ และไม่มี description
    const at = b.indexOf("select * into v_after");
    const tuple = b.slice(at, b.indexOf("is distinct from", at));
    for (const k of ["base_amount", "vat_amount", "net_amount", "transaction_date", "tax_invoice_date", "status"]) expect(tuple).toContain(k);
    expect(tuple).not.toContain("description");
    expect(b).toContain(CN_LIVE_LOCK_TAIL); // ด่านเดิมจาก 0134 ยังอยู่
  });
  it("fn_bar_void_credit_note: ใบหลัง = id > v_cn.id · เรียง id desc · ข้อความเดียวกับจอ · ด่านมาก่อนการยกเลิกแถวบัญชี", () => {
    const raw = fnBody(mig0136(), "fn_bar_void_credit_note");
    const b = codeOnly(raw);
    expect(b).toMatch(/from bar_credit_note[\s\S]{0,200}tax_no = v_cn\.tax_no[\s\S]{0,80}status = 'ปกติ' and id > v_cn\.id/);
    expect(b).toContain("string_agg(cn_no, ', ' order by id desc)");
    expect(b).toContain(`'ยกเลิกใบลดหนี้เลขที่ % ${CN_VOID_LATER_TAIL}', v_later`);
    expect(b).not.toMatch(/order by cn_no/);
    expect(b.indexOf("tax_filings")).toBeLessThan(b.indexOf("id > v_cn.id"));
    expect(b.indexOf("id > v_cn.id")).toBeLessThan(b.indexOf("update transactions set status"));
    expect(b).toContain(CN_VOID_FILED_TAIL); // ด่านเดิมจาก 0134 ยังอยู่
    // คอมเมนต์กันคนมาเปลี่ยนเป็น cn_no (ผู้คุมสั่ง)
    expect(raw).toMatch(/ห้ามเปลี่ยนเป็นเรียง cn_no/);
  });
  it("0136 ไม่แตะ trigger ล็อก / fn_mig_truncate / fn_doc_*", () => {
    const src = codeOnly(mig0136());
    expect(src).not.toMatch(/trg_bar_tx_guard|trg_system_tx_guard|fn_mig_truncate|fn_doc_/);
  });
});

describe("B33 ข้อ 3 — เตือนตอนลงบัญชีวันในเดือนที่ยื่น ภพ.30 แล้ว (เตือน ไม่บล็อก)", () => {
  it("postFiledWarn: เดือนยื่นแล้ว = เตือน · ยังไม่ยื่น = null · อ่านไม่ได้ = เตือนว่าเช็คไม่ได้ (D89)", () => {
    expect(postFiledWarn("2026-12-05", ["2026-12"])).toBe(`ภพ.30 เดือน 12/2026 ${POST_FILED_TAIL}`);
    expect(postFiledWarn("2026-12-05", ["2026-11"])).toBeNull();
    expect(postFiledWarn("2026-12-05", [])).toBeNull();
    expect(postFiledWarn("2026-12-05", null)).toBe(POST_FILED_UNKNOWN_TEXT);
  });
  it("postDayConfirmDetail: กล่องขึ้นแม้ไม่มีบิลเปิด · ต่อท้ายประโยคเดิม · ไม่มีอะไร = ไม่ถาม", () => {
    expect(postDayConfirmDetail(null, "2026-12-05", ["2026-12"])).toBe(`⚠️ ภพ.30 เดือน 12/2026 ${POST_FILED_TAIL}`);
    expect(postDayConfirmDetail("วันนี้ยังเป็นวันขายปัจจุบัน", "2026-12-05", ["2026-12"])).toBe(
      `วันนี้ยังเป็นวันขายปัจจุบัน · ⚠️ ภพ.30 เดือน 12/2026 ${POST_FILED_TAIL}`,
    );
    expect(postDayConfirmDetail("วันนี้ยังเป็นวันขายปัจจุบัน", "2026-12-05", [])).toBe("วันนี้ยังเป็นวันขายปัจจุบัน");
    expect(postDayConfirmDetail(null, "2026-12-05", [])).toBeNull();
  });
  it("postAllFiledWarn: ลิสต์เดือน + วันที่ตรงเดือนยื่นแล้ว (เรียงวัน) · ไม่มีวันค้าง = null", () => {
    expect(postAllFiledWarn(["2026-12-03", "2026-11-30", "2026-11-02"], ["2026-11"])).toBe(
      `ภพ.30 เดือน 11/2026 ${POST_FILED_TAIL} · วันที่อยู่ในเดือนนั้น: 02/11/2026, 30/11/2026`,
    );
    expect(postAllFiledWarn(["2026-12-03"], ["2026-11"])).toBeNull();
    expect(postAllFiledWarn([], null)).toBeNull();
    expect(postAllFiledWarn(["2026-12-03"], null)).toBe(POST_FILED_UNKNOWN_TEXT);
  });
  it("DashboardTab: ลงรายวันใช้ postDayConfirmDetail · ลงย้อนหลังถามก่อนวนลง · DB ไม่แตะ (ไม่บล็อก)", () => {
    const src = readFileSync("app/(app)/bar/_components/DashboardTab.tsx", "utf8");
    expect(src).toMatch(/postDayConfirmDetail\(open, day\.date, filedMonths/);
    const all = src.slice(src.indexOf("async function postAll()"));
    expect(all.indexOf("postAllFiledWarn(")).toBeGreaterThan(0);
    expect(all.indexOf("postAllFiledWarn(")).toBeLessThan(all.indexOf("postDayAction("));
  });
});

describe("B33 ข้อ 4 — ป๊อปอัพเปลี่ยนใบ: บิลไม่มีลูกค้าบาร์", () => {
  it("ไม่มีลูกค้า = ส่ง false เสมอ (SQL 0132: true + ไม่มีลูกค้า = สร้างลูกค้าใหม่)", () => {
    expect(replaceSaveCustomer(false, true)).toBe(false);
    expect(replaceSaveCustomer(true, true)).toBe(true);
    expect(replaceSaveCustomer(true, false)).toBe(false);
  });
  it("จอ: ช่องติ๊กอยู่ใต้ hasBarCustomer · ค่าที่ส่งผ่าน replaceSaveCustomer · HistoryTab ส่งจาก customer_id ของบิล", () => {
    const src = readFileSync("app/(app)/bar/_components/CreditNoteDialog.tsx", "utf8").replace(/\r\n/g, "\n");
    expect(src).toMatch(/\{hasBarCustomer && \(\s*<label[\s\S]{0,300}อัปเดตข้อมูลนี้เข้าลูกค้าบาร์/);
    expect(src).toContain("saveCustomer: replaceSaveCustomer(hasBarCustomer, saveCustomer)");
    expect(readFileSync("app/(app)/bar/_components/HistoryTab.tsx", "utf8")).toContain("hasBarCustomer={Boolean(replacing.sale.customer_id)}");
  });
});

describe("B33 ข้อ 5 — ประโยคท้ายกล่องประวัติตามสาเหตุจริง (saleLockText)", () => {
  const base = { taxNo: "BT261205-001", liveCnNos: [] as string[], dayPosted: true, businessDate: "2026-12-05", filedMonths: [] as string[] };
  it("มีใบลดหนี้ = ข้อความเดียวกับด่าน SQL (มาก่อนเหตุอื่น)", () => {
    expect(saleLockText({ ...base, liveCnNos: ["BCN261220-001"], filedMonths: ["2026-12"] })).toBe(cnLiveLockText(["BCN261220-001"]));
  });
  it("ลงบัญชีแล้ว + เดือนยื่นแล้ว = ไม่บอกให้ยกเลิกใบ · ชี้ใบลดหนี้/เปลี่ยนใบ", () => {
    const t = saleLockText({ ...base, filedMonths: ["2026-12"] });
    expect(t).toBe(
      "บิลนี้มีใบกำกับภาษีเต็มรูปเลขที่ BT261205-001 และยอดวันที่ 05/12/2026 ลงบัญชีแล้ว และ ภพ.30 เดือน 12/2026 ยื่นแล้ว — " +
        "ยกเลิกทั้งบิลหรือย้ายวันขายไม่ได้ · ยอดลด/คืนของ ให้กด ออกใบลดหนี้ · ข้อมูลผู้ซื้อผิด ให้กด เปลี่ยนใบกำกับภาษี (เปลี่ยนวิธีรับเงินยังทำได้)",
    );
    expect(t).not.toMatch(/ยกเลิกใบกำกับภาษีก่อน/);
  });
  it("ลงบัญชีแล้ว (ยังไม่ยื่น / อ่านไม่ได้) = ต้องถอนก่อน", () => {
    expect(saleLockText(base)).toMatch(/ลงบัญชีแล้ว — ยกเลิกทั้งบิลหรือย้ายวันขาย ต้องถอนการลงบัญชีวันนั้น แล้วให้หัวหน้าบาร์ยกเลิกใบกำกับภาษีก่อน/);
    expect(saleLockText({ ...base, filedMonths: null })).toBe(saleLockText(base));
  });
  it("ยังไม่ลงบัญชี = ประโยคเดิม (ฝาแฝด fn_bar_void_sale · B31)", () => {
    expect(saleLockText({ ...base, dayPosted: false })).toBe(liveInvoiceLockText("BT261205-001"));
  });
  it("HistoryTab ใช้ saleLockText (ไม่เรียก liveInvoiceLockText ตรงแล้ว)", () => {
    const src = readFileSync("app/(app)/bar/_components/HistoryTab.tsx", "utf8");
    expect(src).toContain("saleLockText({");
    expect(src).not.toContain("liveInvoiceLockText");
  });
});
