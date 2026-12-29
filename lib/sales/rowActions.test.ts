import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ROLES, can } from "@/lib/shared/roles";
import { orderManagerNote, orderRowActions, orderSwipeKeys, saleMenuRowActions, type OrderActionKey, type OrderActionRow } from "./rowActions";
import { orderInfoRows, orderMoneyRows, type OrderInfoOrder } from "./orderInfo";

/** D244 รอบ 2 — ปุ่มต่อออเดอร์: ตัดสินที่เดียว ใช้ทั้งแถวจอคอม · หน้าการ์ด · ปัด · ⋮ */
const STATUSES = [
  "รอคอนเฟิร์ม", "รอชำระมัดจำ", "รอชำระเงิน (จ่ายเต็ม)", "รอคลังจัดส่ง",
  "ส่งของแล้วรอชำระยอดค้าง", "ส่งของแล้วรอชำระเงินเต็มจำนวน", "ปิดการขาย", "ยกเลิก",
];
const order = (p: Partial<OrderActionRow> = {}): OrderActionRow => ({ status: "รอคอนเฟิร์ม", netPayable: 1000, grandTotal: 1000, outstandingBalance: 1000, ...p });
const MANAGER = { canWrite: true, canConfig: true, isVat: true };
const STAFF = { canWrite: true, canConfig: false, isVat: true };
const keys = (o: OrderActionRow, c = MANAGER) => orderRowActions(o, c).map((a) => a.key);
const PRINTS: OrderActionKey[] = ["printFirst", "printClosed", "printCancelled", "creditNotes", "printQuotation"];

describe("สิทธิ์ของคนที่ล็อกอิน — ไล่ทุกบทบาท × ทุกสถานะ", () => {
  it.each([...ROLES])("%s", (role) => {
    const c = { canWrite: can(role, "sales.write"), canConfig: can(role, "sales.config"), isVat: true };
    for (const status of STATUSES) {
      for (const installments of [[], [{}]]) {
        const o = order({ status, installments, outstandingBalance: 400 });
        const acts = orderRowActions(o, c);
        const writes = acts.filter((a) => !PRINTS.includes(a.key));
        // ไม่มีสิทธิ์เขียน = เหลือแต่พิมพ์
        if (!c.canWrite) expect(writes, status).toEqual([]);
        // ปุ่มระดับหัวหน้า: กดได้ก็ต่อเมื่อ sales.config
        for (const a of acts.filter((x) => x.manager)) expect(!a.reason, `${status}/${a.key}`).toBe(c.canConfig);
        // ทุกใบพิมพ์ใบเสนอราคาได้
        expect(acts.at(-1)?.key).toBe("printQuotation");
      }
    }
  });
  it("มีครบทั้ง 3 ระดับจริง (เทสข้างบนไม่ผ่านลอย ๆ)", () => {
    const level = (r: (typeof ROLES)[number]) => `${can(r, "sales.write")}/${can(r, "sales.config")}`;
    expect(new Set(ROLES.map(level))).toEqual(new Set(["true/true", "true/false", "false/false"]));
    expect(level("viewer")).toBe("false/false");
  });
});

describe("ปุ่มตามสถานะ", () => {
  it("งานขั้นถัดไป (step) ตรงสถานะ และพนักงานขายกดได้", () => {
    const step = (status: string) => orderRowActions(order({ status }), STAFF).filter((a) => a.step).map((a) => a.key);
    expect(step("รอคอนเฟิร์ม")).toEqual(["invoiceFull", "sendCredit"]);
    expect(step("รอชำระมัดจำ")).toEqual(["depositSend", "fullSend"]);
    expect(step("รอชำระเงิน (จ่ายเต็ม)")).toEqual(["fullSend"]);
    expect(step("ส่งของแล้วรอชำระยอดค้าง")).toEqual(["payBalance"]);
    expect(step("ส่งของแล้วรอชำระเงินเต็มจำนวน")).toEqual(["payLater"]);
    expect(step("รอคลังจัดส่ง")).toEqual([]);
    expect(step("ปิดการขาย")).toEqual([]);
  });
  it("D147 — ออเดอร์แบ่งงวดไม่มีปุ่มรับเงิน/ส่งคลัง/ใบแจ้งหนี้แบบเดิม ทุกสถานะ (server ปฏิเสธอยู่แล้ว)", () => {
    const legacy: OrderActionKey[] = ["invoiceFull", "sendCredit", "depositSend", "fullSend", "voidDeposit", "payBalance", "payLater", "printFirst", "printClosed"];
    const seen = new Set<OrderActionKey>();
    for (const status of STATUSES) {
      const plan = keys(order({ status, installments: [{}] }));
      expect(plan.filter((k) => legacy.includes(k)), status).toEqual([]);
      keys(order({ status })).forEach((k) => seen.add(k));
    }
    // ออเดอร์ที่ไม่แบ่งงวดมีครบทุกปุ่มจริง
    for (const k of legacy) expect(seen.has(k), k).toBe(true);
  });
  it("D170 — รอคอนเฟิร์มไม่มีปุ่มมัดจำแบบเดิม", () => {
    expect(keys(order())).not.toContain("depositSend");
    expect(keys(order())).toEqual(["invoiceFull", "sendCredit", "edit", "cancel", "printQuotation"]);
  });
  it("ยกเลิกแล้ว: พิมพ์ใบที่ยกเลิก · มีใบลดหนี้ปกติ = พิมพ์ใบลดหนี้แทน · ใบลดหนี้ถูกยกเลิกหมด = พิมพ์ใบที่ยกเลิกได้", () => {
    const o = order({ status: "ยกเลิก", outstandingBalance: 0 });
    expect(keys(o)).toEqual(["printCancelled", "revive", "printQuotation"]);
    expect(orderRowActions(o, { ...MANAGER, creditNotes: [{ voided: false }] }).map((a) => a.key)).toEqual(["creditNotes", "revive", "printQuotation"]);
    const v = orderRowActions(o, { ...MANAGER, creditNotes: [{ voided: true }, { voided: true }] });
    expect(v.map((a) => a.key)).toEqual(["printCancelled", "creditNotes", "revive", "printQuotation"]);
    expect(v[1].label).toBe("ใบลดหนี้ (2)");
  });
  it("ออกใบลดหนี้: ปิดการขาย + จด VAT เท่านั้น", () => {
    const o = order({ status: "ปิดการขาย", outstandingBalance: 0 });
    expect(keys(o)).toEqual(["printFirst", "printClosed", "creditNote", "payments", "cancel", "printQuotation"]);
    expect(orderRowActions(o, { ...MANAGER, isVat: false }).map((a) => a.key)).not.toContain("creditNote");
  });
  it("พนักงานขาย: ปุ่มหัวหน้าเทา + ประโยคเดียวรวมทุกปุ่ม (D235) · หัวหน้าไม่มีประโยค", () => {
    const o = order({ status: "ปิดการขาย", outstandingBalance: 0 });
    expect(orderManagerNote(orderRowActions(o, STAFF))).toBe("ออกใบลดหนี้ · แก้/ยกเลิกการรับเงิน · ยกเลิกออเดอร์ ได้เฉพาะหัวหน้าฝ่ายขายขึ้นไป");
    expect(orderManagerNote(orderRowActions(o, MANAGER))).toBeNull();
  });
});

describe("ปุ่มหลังการปัด", () => {
  it("สูงสุด 3 · ไม่มีปุ่มเทา · ไม่มีงานขั้นถัดไป (อยู่บนหน้าการ์ดแล้ว) · ยกเลิกอยู่ขวาสุดเสมอ", () => {
    for (const status of STATUSES) for (const c of [MANAGER, STAFF, { canWrite: false, canConfig: false, isVat: true }]) {
      const acts = orderRowActions(order({ status }), c);
      const sw = orderSwipeKeys(acts);
      expect(sw.length).toBeGreaterThan(0);
      expect(sw.length).toBeLessThanOrEqual(3);
      for (const k of sw) {
        const a = acts.find((x) => x.key === k)!;
        expect(a.reason, `${status}/${k}`).toBeFalsy();
        expect(a.step).toBeFalsy();
      }
      if (sw.includes("cancel")) expect(sw.at(-1)).toBe("cancel");
    }
    expect(orderSwipeKeys(orderRowActions(order(), MANAGER))).toEqual(["edit", "printQuotation", "cancel"]);
    expect(orderSwipeKeys(orderRowActions(order(), STAFF))).toEqual(["edit", "printQuotation"]);
  });
});

it("เมนูขาย: แก้/ลบ เฉพาะ sales.config", () => {
  expect(saleMenuRowActions(true).map((a) => a.key)).toEqual(["edit", "delete"]);
  expect(saleMenuRowActions(false)).toEqual([]);
});

describe("แผ่นรายละเอียดออเดอร์", () => {
  const o: OrderInfoOrder = {
    orderNo: "", createdOn: "2026-12-01", customerName: "ร้าน ก", saleName: "", category: "ขายสินค้า", remarks: " ",
    subTotal: 1000, subDiscount: 900, vatAmount: 63, grandTotal: 963, whtPercent: 3, whtAmount: 27, netPayable: 936, outstandingBalance: 400,
    invNo: "INV-1", taxNo1: "T1", taxNo2: "T2", rcptNo1: "", rcptNo2: "", depInvNo: "", dueDate: "",
  };
  const c = { money: (n: number) => n.toFixed(2), date: (s: string | null | undefined) => s ?? "" };
  it("ช่องที่ไม่มีค่าไม่แสดง · เลขใบกำกับ 2 ใบอยู่บรรทัดเดียว", () => {
    expect(orderInfoRows(o, c).map((r) => `${r.k}=${r.v}`)).toEqual(["วันที่=2026-12-01", "ใบแจ้งหนี้=INV-1", "ใบกำกับภาษี=T1 · T2", "ประเภทรายได้=ขายสินค้า"]);
  });
  it("สรุปยอดต่อกันลงมาได้เท่ายอดสุทธิ (ไม่คิดใหม่ — ใช้ค่าที่บันทึก)", () => {
    expect(orderMoneyRows(o, c.money).map((r) => `${r.k}=${r.v}`)).toEqual([
      "ยอดก่อน VAT=1000.00", "ส่วนลด (ก่อน VAT)=−100.00", "VAT=63.00", "ยอดรวม=963.00", "หัก ณ ที่จ่าย 3%=−27.00", "ยอดสุทธิ=936.00", "ค้างชำระ=400.00",
    ]);
    const plain = { ...o, subTotal: 900, subDiscount: 900, vatAmount: 0, grandTotal: 900, whtAmount: 0, netPayable: 900, outstandingBalance: 0 };
    expect(orderMoneyRows(plain, c.money).map((r) => r.k)).toEqual(["ยอดสุทธิ"]);
  });
});

describe("จอขาย (อ่านซอร์ส)", () => {
  const DIR = "app/(app)/sales/_components";
  const src = (f: string) => readFileSync(`${DIR}/${f}`, "utf8").replace(/\r\n/g, "\n");
  it("แถวจอคอมกับการ์ดมือถือวาดจากลิสต์เดียวกัน · ปุ่มเทาต้องมีประโยคบนจอ", () => {
    const t = src("OrdersTab.tsx");
    expect(t).toMatch(/orderRowActions\(o, \{ canWrite, canConfig: canCancel, isVat: boot\.isVat, creditNotes: cnNos\[o\.quNo\] \}\)/);
    expect(t).toMatch(/disabled=\{Boolean\(a\.reason\)\}/);
    expect(t).toMatch(/const note = orderManagerNote\(acts\)/);
    expect(t).toMatch(/actions=\{acts\}\s+swipe=\{orderSwipeKeys\(acts\)\}/);
    expect(src("MenuTab.tsx")).toMatch(/saleMenuRowActions\(canConfig\)/);
  });
  /** ตารางที่ไม่ใช่การ์ด — จอคอมอย่างเดียว (`phone ? การ์ด : ตาราง`) หรือตารางที่ต้องกรอก (รอบ 4) */
  const DESKTOP_ONLY: Record<string, number> = { "MenuTab.tsx": 1, "OrdersTab.tsx": 1 };
  const LATER: Record<string, number> = { "CancelOrderDialog.tsx": 1, "CreditNoteDialog.tsx": 2, "InstallmentEditor.tsx": 1 };
  /** ตาราง 2 ช่องที่พอดีจอ 320 อยู่แล้ว (รายการสินค้าในใบรอจัดส่ง) */
  const FITS: Record<string, number> = { "WarehouseTab.tsx": 1 };
  it("🪤 ตารางใหม่ในหน้าขายต้องเป็นการ์ดบนมือถือ (tbl-cards หรือ ListCard)", () => {
    const plain: Record<string, number> = {};
    for (const f of readdirSync(DIR).filter((x) => x.endsWith(".tsx"))) {
      const n = (src(f).match(/<table(?![^>]*tbl-cards)(?![^>]*max-md:block)/g) ?? []).length;
      if (n) plain[f] = n;
    }
    for (const f of Object.keys(DESKTOP_ONLY)) expect(src(f), f).toMatch(/usePhone\(\)/);
    expect(plain).toEqual({ ...DESKTOP_ONLY, ...LATER, ...FITS });
  });
});
