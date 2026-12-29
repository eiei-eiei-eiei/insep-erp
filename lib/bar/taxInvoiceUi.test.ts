import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { saleRowActions } from "./rowActions";
import {
  FILED_UNKNOWN_TEXT,
  issuedText,
  liveInvoiceLockText,
  taxFullCountByDay,
  taxFullDayText,
} from "./taxInvoice";

/**
 * golden **B31** (ต่อ) — ประโยคบนจอ + การต่อสายของจอใบกำกับภาษีเต็มรูป (D224 F2-4)
 * ★ เทสอ่านซอร์สตรวจ **โค้ดจริง** ไม่ใช่คำในคอมเมนต์ (D92/D95)
 */
const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");
const BAR = "app/(app)/bar/";

describe("ประโยคบนจอ (ตัดสินใน lib · D84)", () => {
  it("แดชบอร์ด: นับเฉพาะใบปกติต่อวันขาย · ไม่มีใบ = ไม่มีบรรทัด", () => {
    const m = taxFullCountByDay([
      { issue_date: "2026-11-10", status: "ปกติ" },
      { issue_date: "2026-11-10", status: "ปกติ" },
      { issue_date: "2026-11-10", status: "ยกเลิก" },
      { issue_date: "2026-11-11", status: "ยกเลิก" },
    ]);
    expect(m.get("2026-11-10")).toBe(2);
    expect(m.has("2026-11-11")).toBe(false);
    expect(taxFullDayText(0, true)).toBeNull();
    expect(taxFullDayText(2, true)).toBe("เต็มรูป 2 ใบ · แยกแถวในบัญชี 2 แถว");
    expect(taxFullDayText(1, false)).toContain("เต็มรูป 1 ใบ");
  });

  it("บิลที่มีใบเต็มรูป: บอกว่ายกเลิกบิล/ย้ายวันไม่ได้ + ต้องทำอะไร + เปลี่ยนวิธีรับเงินยังได้", () => {
    const t = liveInvoiceLockText("BT261110-001");
    expect(t).toContain("BT261110-001");
    expect(t).toContain("ยกเลิกใบกำกับภาษีก่อน");
    expect(t).toContain("เปลี่ยนวิธีรับเงินยังทำได้");
  });

  it("toast หลังออก: เลขที่ + วันที่บนใบ = วันขาย", () => {
    expect(issuedText("BT261110-001", "2026-11-10")).toBe("ออกใบกำกับภาษีเต็มรูป BT261110-001 แล้ว (ลงวันที่ 10/11/2026 = วันขาย)");
  });

  it("🚨 ดูสถานะยื่น ภพ.30 ไม่ได้ ≠ ยังไม่ยื่น — มีประโยคบอกตรง ๆ", () => {
    expect(FILED_UNKNOWN_TEXT).toContain("ดูไม่ได้");
  });
});

describe("server actions (อ่านซอร์ส)", () => {
  const src = read(`${BAR}actions.ts`);
  const fn = (name: string) => {
    const i = src.indexOf(`export async function ${name}`);
    expect(i, name).toBeGreaterThan(-1);
    return src.slice(i, src.indexOf("\nexport ", i + 10));
  };

  it("🚨 ไม่มีสิทธิ์ acct.read → filedMonths: null (ห้ามคืน [] = 'ยังไม่ยื่น' ปลอม · D89)", () => {
    const f = fn("vatFiledMonthsAction");
    expect(f).toMatch(/if \(!can\(await currentRole\(\), "acct\.read"\)\) return okOf\(\{ filedMonths: null \}\)/);
    expect(f).toContain('.is("reopened_at", null)');
    expect(f).toContain('.eq("kind", "vat")');
    expect(f).toMatch(/if \(error\) return \{ ok: false/);
  });

  it("ออกใบ: ตรวจผู้ซื้อด้วยกติกาเดียวกับป๊อปอัพก่อนยิง RPC · ส่งกิจการของจอ", () => {
    const f = fn("issueTaxInvoiceAction");
    expect(f).toContain("buyerMissingText(input.buyer)");
    expect(f).toContain("buyerError(buyer)");
    expect(f).toContain('rpc("fn_bar_issue_tax_invoice"');
    expect(f).toContain("p_entity: entity");
  });

  it("ยกเลิกใบ: เหตุผลบังคับ (ประโยคเดียวกับ SQL)", () => {
    const f = fn("voidTaxInvoiceAction");
    expect(f).toContain("ต้องระบุเหตุผลที่ยกเลิกใบกำกับภาษี");
    expect(read("supabase/migrations/20261222000132_bar_tax_invoice.sql")).toContain("ต้องระบุเหตุผลที่ยกเลิกใบกำกับภาษี");
  });

  it("ค้นบิลคืนใบเต็มรูปของบิลที่แสดง (ทั้งปกติและยกเลิก) · แดชบอร์ดนับใบปกติ", () => {
    expect(fn("searchSalesAction")).toContain('.from("bar_tax_invoice")');
    expect(fn("dashboardAction")).toMatch(/from\("bar_tax_invoice"\)[^\n]*\.eq\("status", "ปกติ"\)/);
  });
});

describe("จอ (อ่านซอร์ส)", () => {
  it("ป๊อปอัพใช้ BranchRadios ตัวกลาง (D223) · ปุ่มเทาเมื่อข้อมูลขาด + บอกบนจอ", () => {
    const src = read(`${BAR}_components/TaxInvoiceDialog.tsx`);
    expect(src).toContain("<BranchRadios");
    expect(src).toMatch(/disabled=\{busy \|\| Boolean\(missing\)\}/);
    expect(src).toMatch(/\{missing && <p[^>]*>\{missing\}<\/p>\}/);
    expect(src).toContain("{FILED_UNKNOWN_TEXT}");
    expect(src).not.toMatch(/window\.(confirm|alert)\(/);
  });

  it("แท็บประวัติ: ปุ่มออกใบเทา + เหตุผลบนจอ (ไม่ใช่ title=) · ส่ง replacedBy ให้ใบอย่างย่อที่พิมพ์ซ้ำ", () => {
    const src = read(`${BAR}_components/HistoryTab.tsx`);
    // D244 — ปุ่มมาจาก lib/bar/rowActions: issueWhy / ใบเต็มรูปที่ยังใช้ / สิทธิ์ → เหตุผลของปุ่ม · จอปิดปุ่มตามเหตุผล
    expect(src).toMatch(/disabled=\{busy \|\| Boolean\(a\.reason\)\}/);
    expect(src).toMatch(/hasLiveInvoice: Boolean\(liveInv\), issueWhy, lockWhy \}/);
    const acts = (p: object) => saleRowActions({ status: "ปกติ", rcptNo: null }, { canWrite: true, canConfig: true, hasLiveInvoice: false, issueWhy: null, lockWhy: null, ...p });
    const why = (k: string, p: object) => acts(p).find((a) => a.key === k)?.reason;
    expect(why("taxInvoice", { issueWhy: "เหตุ" })).toBe("เหตุ");
    expect(why("taxInvoice", {})).toBeFalsy();
    expect(why("void", { canConfig: false })).toBeTruthy();
    expect(why("void", { hasLiveInvoice: true, lockWhy: "ล็อก" })).toBe("ล็อก");
    expect(why("void", {})).toBeFalsy();
    expect(src).toContain("ออกใบกำกับภาษีเต็มรูปไม่ได้: {issueWhy}");
    expect(src).toContain("ยกเลิกใบไม่ได้: {voidWhy}");
    expect(src).toMatch(/replacedBy: taxInvoices\.find\(\(i\) => i\.saleNo === s\.sale_no && i\.status === "ปกติ"\)/);
  });

  it("แท็บขาย: ปุ่มออกใบหลังรับเงิน ไม่ซ่อนเมื่อออกไม่ได้ (เทา + เหตุผล · Q10)", () => {
    const src = read(`${BAR}_components/PosParts.tsx`);
    expect(src).toMatch(/disabled=\{busy \|\| Boolean\(taxWhy\)\} onClick=\{onTaxIssue\}/);
    expect(src).toContain("ออกใบกำกับภาษีเต็มรูปไม่ได้: {taxWhy}");
    const wired = read(`${BAR}_components/PosDialogs.tsx`);
    expect(wired).toContain("replacedBy: justClosed.taxInv?.taxNo ?? null");
    expect(wired).toMatch(/taxWhy=\{issueBlockReason\(/);
    // จอคอมกับมือถือใช้แผงเดียวกัน (D247)
    for (const f of ["PosTab.tsx", "PosSheets.tsx"]) expect(read(`${BAR}_components/${f}`), f).toContain("<ClosedInfo p={p} />");
  });

  it("🪤 A4 เปิดหน้าต่างแบบ sync (ไม่มี await ก่อน window.open — popup ถูกบล็อก)", () => {
    const src = read(`${BAR}_components/taxInvoicePrint.ts`);
    const a4 = src.slice(src.indexOf("export function printTaxInvoiceA4"), src.indexOf("export async function printTaxInvoice80"));
    expect(a4).toContain("window.open(");
    expect(a4).not.toContain("await ");
  });
});
