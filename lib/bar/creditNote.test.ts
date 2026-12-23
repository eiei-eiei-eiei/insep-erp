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
  type BarCnInvoice, type BarCnLine, type BarPriorCn,
} from "./creditNote";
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
