import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { invoiceQr, isUnpaidInvoice, promptPayFromEntity, quotationQr, receivedOf } from "./docPromptPay";
import { companyFromEntity } from "./company";
import { isValidPromptPayPayload, parseEmvTags, PROMPTPAY_TYPES, type PromptPayTarget } from "@/lib/shared/promptpay";
import { quotationHtml, salesDocsHtml, type QuotationDoc } from "@/app/(app)/sales/_components/print";
import { COMPANY, ITEMS, planned, vatOrder } from "./salesDocHtml.fixtures";

/**
 * D222 — QR พร้อมเพย์บนใบเสนอราคา / ใบแจ้งหนี้
 * ★ ยอดที่ฝัง (ผู้ใช้ตัดสิน): ใบเสนอราคา = ยอดชำระสุทธิ / แบ่งงวด = งวดที่ 1 · ใบแจ้งหนี้ = ยอดค้างของใบนั้น
 * 🚨 อ่านยอดกลับจาก payload จริง (tag 54) ไม่ใช่เชื่อ field `amount` ที่ฟังก์ชันคืนมา
 */
const PP: PromptPayTarget = { type: "mobile", id: "081-234-5678" };
const amountIn = (payload: string) => {
  // tag 29 ซ้อน sub-tag — parseEmvTags อ่านชั้นบนสุด ⇒ tag 54 อยู่ชั้นบน
  return Number(parseEmvTags(payload)["54"]);
};
const idIn = (payload: string) => parseEmvTags(parseEmvTags(payload)["29"])["01"];

describe("promptPayFromEntity — ไม่ครบ = ไม่มี QR (ห้ามเดา)", () => {
  it("ครบ → ปลายทาง", () => {
    expect(promptPayFromEntity({ promptpay_type: "mobile", promptpay_id: " 0812345678 " })).toEqual({ type: "mobile", id: "0812345678" });
  });
  it("ไม่มีเลข / ไม่มีชนิด / ชนิดแปลก → null (ไม่เดาเป็นเบอร์มือถือ)", () => {
    expect(promptPayFromEntity({ promptpay_type: "mobile", promptpay_id: "" })).toBeNull();
    expect(promptPayFromEntity({ promptpay_type: null, promptpay_id: "0812345678" })).toBeNull();
    expect(promptPayFromEntity({ promptpay_type: "phone", promptpay_id: "0812345678" })).toBeNull();
    expect(promptPayFromEntity(null)).toBeNull();
  });
  it("companyFromEntity: ไม่ตั้ง = ไม่มี key promptPay (หน้าตา CompanyInfo เดิม) · ตั้ง = มี", () => {
    expect("promptPay" in companyFromEntity({ name: "ก" })).toBe(false);
    expect(companyFromEntity({ name: "ก", promptpay_type: "natid", promptpay_id: "0105500000000" }).promptPay)
      .toEqual({ type: "natid", id: "0105500000000" });
  });
});

describe("quotationQr — ยอดที่ฝัง", () => {
  it("ไม่แบ่งงวด = ยอดชำระสุทธิ (หลังหัก ณ ที่จ่าย)", () => {
    const q = quotationQr(PP, { netPayable: 2080, grandTotal: 2140 })!;
    expect(isValidPromptPayPayload(q.payload)).toBe(true);
    expect(amountIn(q.payload)).toBe(2080);
    expect(idIn(q.payload)).toBe("0066812345678");
    expect(q.caption).toBe("สแกนจ่ายยอดชำระสุทธิ");
  });
  it("netPayable ว่าง/0 = ยอดรวมทั้งสิ้น (แบบเดียวกับ setupDoc)", () => {
    expect(amountIn(quotationQr(PP, { netPayable: 0, grandTotal: 2140 })!.payload)).toBe(2140);
  });
  it("แบ่งงวด = ยอดงวดที่ 1", () => {
    const q = quotationQr(PP, { netPayable: 2140, grandTotal: 2140, firstInstallment: 1070 })!;
    expect(amountIn(q.payload)).toBe(1070);
    expect(q.caption).toBe("สแกนจ่ายงวดที่ 1");
  });
  it("ไม่มี QR: ไม่ตั้งพร้อมเพย์ · ใบยกเลิก · พิมพ์ซ้ำหลังรับเงินแล้ว · ยอด 0", () => {
    expect(quotationQr(null, { netPayable: 2140, grandTotal: 2140 })).toBeNull();
    expect(quotationQr({ type: "mobile", id: "123" }, { netPayable: 2140, grandTotal: 2140 })).toBeNull();
    expect(quotationQr(PP, { netPayable: 2140, grandTotal: 2140, cancelled: true })).toBeNull();
    expect(quotationQr(PP, { netPayable: 2140, grandTotal: 2140, received: 1000 })).toBeNull();
    expect(quotationQr(PP, { netPayable: 0, grandTotal: 0 })).toBeNull();
  });
});

describe("receivedOf — ใบเสนอราคาพิมพ์ซ้ำ: รับเงินแล้ว = ไม่มี QR", () => {
  it("🐛 จ่ายเต็มแล้ว deposit ยังเป็น 0 (เจอในเบราว์เซอร์ QU260928-005) → นับจากยอดค้าง", () => {
    expect(receivedOf({ deposit: 0, netPayable: 1050, grandTotal: 1050, outstandingBalance: 0 })).toBe(1050);
  });
  it("ยังไม่รับ (รอคอนเฟิร์ม/รอชำระ ยอดค้าง = ยอดสุทธิ) → 0", () => {
    expect(receivedOf({ deposit: 0, netPayable: 1050, grandTotal: 1050, outstandingBalance: 1050 })).toBe(0);
  });
  it("รับมัดจำแล้ว → ยอดมัดจำ", () => {
    expect(receivedOf({ deposit: 175, netPayable: 350, grandTotal: 350, outstandingBalance: 175 })).toBe(175);
  });
});

describe("invoiceQr — เฉพาะใบแจ้งหนี้ที่ยังค้าง", () => {
  it("ใบแจ้งหนี้ทุกแบบ ยอด = ยอดค้างของใบ", () => {
    for (const dt of ["invoice", "invoice-only", "invoice-deposit", "invoice-installment"]) {
      const q = invoiceQr(PP, { docType: dt, outstandingBalance: 1234.5, orderOutstanding: 1234.5 })!;
      expect(amountIn(q.payload), dt).toBe(1234.5);
    }
  });
  it("ใบรายงวดบอกงวดใต้ QR", () => {
    expect(invoiceQr(PP, { docType: "invoice-installment", outstandingBalance: 100, instTag: "งวดที่ 2/3", orderOutstanding: 300 })!.caption).toBe("สแกนจ่ายงวดที่ 2/3");
  });
  it("🐛 พิมพ์ซ้ำหลังจ่ายแล้ว (เจอในเบราว์เซอร์ QU260928-005): ออเดอร์ตอนนี้ไม่ค้าง / ค้างน้อยกว่ายอดของใบ / งวดรับแล้ว = ไม่มี QR", () => {
    expect(invoiceQr(PP, { docType: "invoice", outstandingBalance: 1050, orderOutstanding: 0 })).toBeNull();
    expect(invoiceQr(PP, { docType: "invoice", outstandingBalance: 1050, orderOutstanding: 500 })).toBeNull();
    expect(invoiceQr(PP, { docType: "invoice-installment", outstandingBalance: 100, orderOutstanding: 300, settled: true })).toBeNull();
    // ค้างมากกว่ายอดของใบ (งวดอื่นยังไม่จ่าย) = ยังมี QR ยอดของใบ
    expect(amountIn(invoiceQr(PP, { docType: "invoice-installment", outstandingBalance: 100, orderOutstanding: 300 })!.payload)).toBe(100);
  });
  it("ไม่มี QR: ใบกำกับภาษี/ใบเสร็จ · ใบลดหนี้ · ไม่ค้าง · ยกเลิก", () => {
    for (const dt of ["tax-invoice-receipt", "tax-invoice-deposit", "tax-invoice-installment", "credit-note"])
      expect(invoiceQr(PP, { docType: dt, outstandingBalance: 100, orderOutstanding: 100 }), dt).toBeNull();
    expect(invoiceQr(PP, { docType: "invoice", outstandingBalance: 0, orderOutstanding: 100 })).toBeNull();
    expect(invoiceQr(PP, { docType: "invoice", outstandingBalance: 100, cancelled: true, orderOutstanding: 100 })).toBeNull();
  });
  it("isUnpaidInvoice = เงื่อนไขเดียวกับกล่องเลขบัญชีของใบแจ้งหนี้", () => {
    expect(isUnpaidInvoice("invoice", 1)).toBe(true);
    expect(isUnpaidInvoice("tax-invoice-balance", 1)).toBe(false);
  });
});

describe("บนกระดาษจริง (quotationHtml / salesDocsHtml)", () => {
  const Q: QuotationDoc = {
    quNo: "QU1", dateISO: "2026-11-06", quExp: "30", customerName: "ลูกค้า", customerAddress: "", customerTaxId: "", customerBranch: "",
    creditTerm: 30, items: ITEMS, subTotal: 2000, discount: 0, subDiscount: 2000, vat: 140, grandTotal: 2140,
    whtPercent: 0, whtAmount: 0, netPayable: 2140, remarks: "", saleName: "",
  };
  const WITH = { ...COMPANY, promptPay: PP };

  it("ไม่ตั้งพร้อมเพย์ = ไม่มี QR และไม่มีกรอบห่อ (เอกสารเหมือนเดิม)", () => {
    const h = quotationHtml(COMPANY, Q) + salesDocsHtml(COMPANY, vatOrder(0, { outstandingBalance: 2140 }), ITEMS, ["invoice-only"]);
    expect(h).not.toContain("<svg");
    expect(h).not.toContain("พร้อมเพย์");
    expect(h).not.toContain("gap:4mm");
  });
  it("ใบเสนอราคา: QR 20 มม. ใต้ยอดรวม (ไม่อยู่ในกล่องเลขบัญชี) · ยอดเท่าบรรทัดล่างสุด = ไม่พิมพ์ยอดซ้ำ", () => {
    const h = quotationHtml(WITH, Q);
    expect(h).toContain("<svg");
    expect(h).toContain("width:20mm");
    expect(h).toContain("พร้อมเพย์ 081-234-5678");
    expect(h).not.toContain("2,140.00 บาท");
    // แบบ ข. (ผู้ใช้เลือก 2026-12-20): QR อยู่หลังตารางยอดรวม ไม่อยู่ในกล่องเหลือง
    expect(h.indexOf("<svg")).toBeGreaterThan(h.indexOf("ยอดรวมทั้งสิ้น"));
    const box = h.slice(h.indexOf("background-color:#fffbeb"), h.indexOf("ยอดรวมทั้งสิ้น"));
    expect(box).not.toContain("<svg");
  });
  it("ใบเสนอราคาแบ่งงวด / มีหัก ณ ที่จ่าย: ยอดใน QR ไม่เท่ายอดรวม → พิมพ์ยอดใต้ข้อความ", () => {
    const plan = quotationHtml(WITH, { ...Q, firstInstallment: 1070 });
    expect(plan).toContain("สแกนจ่ายงวดที่ 1");
    expect(plan).toContain("1,070.00 บาท");
    // หัก ณ ที่จ่าย: บรรทัดล่างสุด = ยอดชำระสุทธิ = ยอดใน QR → ไม่ซ้ำ
    const wht = quotationHtml(WITH, { ...Q, whtPercent: 3, whtAmount: 60, netPayable: 2080 });
    expect(wht).toContain("<svg");
    expect(wht).not.toContain("2,080.00 บาท");
  });
  it("ใบเสนอราคาที่ยกเลิก / รับเงินแล้ว ไม่มี QR", () => {
    expect(quotationHtml(WITH, { ...Q, cancelled: true })).not.toContain("<svg");
    expect(quotationHtml(WITH, { ...Q, received: 500 })).not.toContain("<svg");
  });
  it("ใบแจ้งหนี้ค้างชำระมี QR · ใบกำกับภาษี/ใบเสร็จไม่มี · ออเดอร์ยกเลิกไม่มี", () => {
    const unpaid = vatOrder(0, { deposit: 0, outstandingBalance: 2140 });
    const inv = salesDocsHtml(WITH, unpaid, ITEMS, ["invoice-only"]);
    expect(inv).toContain("<svg");
    expect(inv).toContain("2,140.00 บาท");
    expect(salesDocsHtml(WITH, vatOrder(0), ITEMS, ["tax-invoice-receipt"])).not.toContain("<svg");
    expect(salesDocsHtml(WITH, unpaid, ITEMS, ["invoice-only"], { cancelled: true })).not.toContain("<svg");
    // 🐛 ใบแจ้งหนี้ตอนส่งเครดิต พิมพ์ซ้ำหลังจ่ายครบ: ยอดบนใบยังเป็นยอดวันที่ออก แต่ไม่มี QR
    const paidLater = salesDocsHtml(WITH, vatOrder(0, { deposit: 0, outstandingBalance: 0 }), ITEMS, ["invoice"]);
    expect(paidLater).toContain("2,140.00");
    expect(paidLater).not.toContain("<svg");
  });
  it("ใบแจ้งหนี้: QR อยู่ใต้ยอด ไม่อยู่ในกล่องเลขบัญชี · ไม่มีเลขบัญชี = กล่องเดิม + QR ใต้ยอด", () => {
    const h = salesDocsHtml(WITH, vatOrder(0, { deposit: 0, outstandingBalance: 2140 }), ITEMS, ["invoice-only"]);
    const page = h.slice(0, h.indexOf("</svg>") + 6);
    expect(page.lastIndexOf("ช่องทางการโอนเงิน")).toBeLessThan(page.indexOf("<svg"));
    const noBank = salesDocsHtml({ ...WITH, bank: "" }, vatOrder(0, { deposit: 0, outstandingBalance: 2140 }), ITEMS, ["invoice-only"]);
    expect(noBank).toContain("<svg");
    expect(noBank).not.toContain("ช่องทางการโอนเงิน");
  });
  it("ใบแจ้งหนี้งวดที่ 2 ฝังยอดงวด 2 (หลังงวด 1 รับแล้ว)", () => {
    const o = planned(vatOrder(0, { outstandingBalance: 1140 }), true);
    const h = salesDocsHtml(WITH, o, ITEMS, ["invoice-installment:2"]);
    expect(h).toContain(`${(o.netPayable - 1000).toLocaleString("en-US", { minimumFractionDigits: 2 })} บาท`);
    expect(h).toContain("สแกนจ่ายงวดที่ 2/2");
    // งวดที่ 1 รับแล้ว — พิมพ์ใบแจ้งหนี้งวด 1 ซ้ำไม่มี QR
    expect(salesDocsHtml(WITH, o, ITEMS, ["invoice-installment:1"])).not.toContain("<svg");
  });
});

describe("ฝาแฝด SQL — ชนิดพร้อมเพย์ ↔ CHECK ใน 0130", () => {
  it("ชุดเดียวกัน", () => {
    const dir = join(process.cwd(), "supabase", "migrations");
    const f = readdirSync(dir).find((n) => n.endsWith("_entity_promptpay.sql"))!;
    const sql = readFileSync(join(dir, f), "utf8");
    const m = /promptpay_type in \(([^)]*)\)/.exec(sql)!;
    const inSql = m[1].split(",").map((s) => s.trim().replace(/'/g, "")).sort();
    expect(inSql).toEqual([...PROMPTPAY_TYPES].sort());
  });
});
