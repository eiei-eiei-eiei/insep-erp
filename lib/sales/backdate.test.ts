import { describe, it, expect } from "vitest";
import {
  isRealISODate, docDateError, shipDateError, saleDateError, docDateNote, shipDateNote, saleDateNote,
  manualNoFields, manualNoError, actionPostsRevenue, revenueAccountBlock, revenueAccountMissingText,
} from "./backdate";
import { neededSerials, type OrderAction, type OrderState } from "./orders";
import { formatDate } from "../shared/dateFormat";

/** D161: รูปแบบเดิมของคำเตือน (dd/MM/yyyy พ.ศ.) — ผู้เรียกจริงส่ง useDateFmt().date */
const F = (x: string) => formatDate(x, "dd_mm_yyyy_be");

const TODAY = "2026-09-28";
const order = (o: Partial<OrderState> = {}): OrderState => ({
  quNo: "QU1", orderNo: "ORD1", status: "รอคอนเฟิร์ม", deposit: 0, outstandingBalance: 100,
  subTotal: 100, discount: 0, whtPercent: 0, category: "", customerName: "",
  invNo: "", taxNo1: "", taxNo2: "", ...o,
});
const ACTIONS: OrderAction[] = [
  "DEPOSIT_AND_SEND", "FULL_PAYMENT_AND_SEND", "SEND_TO_WH", "ISSUE_INVOICE_FULL",
  "ISSUE_INVOICE_DEPOSIT", "PAY_BALANCE", "FULL_PAYMENT_LATER",
];

describe("วันที่ (D100 เฟส 3)", () => {
  it("วันที่จริงเท่านั้น", () => {
    expect(isRealISODate("2026-02-28")).toBe(true);
    expect(isRealISODate("2026-02-30")).toBe(false);
    expect(isRealISODate("28/09/2026")).toBe(false);
    expect(isRealISODate("")).toBe(false);
  });

  it("วันที่เอกสาร: ไม่ส่ง = วันนี้ (ผ่าน) · ล่วงหน้าได้ (ใบแจ้งหนี้วางบิลล่วงหน้า — ของเดิม) · รูปแบบผิด = error", () => {
    expect(docDateError(undefined)).toBeNull();
    expect(docDateError("")).toBeNull();
    expect(docDateError("2026-10-05")).toBeNull();
    expect(docDateError("2026-13-01")).toMatch(/ไม่ถูกต้อง/);
  });

  it("🚨 วันที่ส่งของ (ฟอร์ม ภส.) ห้ามล่วงหน้า · วันนี้และย้อนหลังได้", () => {
    expect(shipDateError(TODAY, TODAY)).toBeNull();
    expect(shipDateError("2026-09-25", TODAY)).toBeNull();
    expect(shipDateError("2026-09-29", TODAY)).toMatch(/เลยวันนี้ไม่ได้/);
    expect(shipDateError(undefined, TODAY)).toBeNull();
    expect(saleDateError("2026-09-29", TODAY)).toMatch(/^วันที่ขายเลยวันนี้ไม่ได้/);
    expect(saleDateError("2026-09-25", TODAY)).toBeNull();
  });

  it("วันนี้ = ไม่มีคำเตือน · ย้อนหลังบอกว่าอะไรจะเป็นของวันนั้น + เรื่องยื่นแบบเพิ่มเติม", () => {
    expect(docDateNote(TODAY, TODAY, F)).toBeNull();
    expect(docDateNote("2026-09-25", TODAY, F)).toMatch(/ย้อนหลัง.*25\/09\/2569.*ยื่นเพิ่มเติม/);
    expect(docDateNote("2026-10-05", TODAY, F)).toMatch(/ล่วงหน้า/);
    expect(shipDateNote(TODAY, TODAY, F)).toBeNull();
    expect(shipDateNote("2026-09-25", TODAY, F)).toMatch(/ภส\..*ปิดเดือน/);
    expect(shipDateNote("2026-09-29", TODAY, F)).toBeNull(); // ล่วงหน้าเป็น error ไม่ใช่คำเตือน
    // ขายหน้าร้าน = ใบเดียวครบ 3 อย่าง ต้องบอกครบทั้ง 3
    expect(saleDateNote("2026-09-25", TODAY, F)).toMatch(/ใบเสร็จ.*ภพ\.30.*ภส\./);
    expect(saleDateNote(TODAY, TODAY, F)).toBeNull();
  });

  it("D161 — วันที่ในคำเตือนตามรูปแบบที่ลูกค้าเลือก", () => {
    const th = (x: string) => formatDate(x, "d_mon_yy");
    expect(docDateNote("2026-09-25", TODAY, th)).toContain("ย้อนหลังเป็นวันที่ 25 ก.ย. 69");
    expect(shipDateNote("2026-09-25", TODAY, th)).toContain("วันที่ 25 ก.ย. 69");
    expect(saleDateNote("2026-09-25", TODAY, (x) => formatDate(x, "iso"))).toContain("วันที่ 2026-09-25");
  });
});

describe("ช่องกรอกเลขเอง — ต้องตรงกับเลขที่ server จะออกจริง (neededSerials)", () => {
  it("🚨 ทุก action × ทั้งสองโลก (จด/ไม่จด VAT): ช่องที่โชว์ = เลขที่จะถูกออก", () => {
    const states: Partial<OrderState>[] = [
      {}, { invNo: "INV1" }, { taxNo1: "TAX1" }, { rcptNo1: "RC1" }, { depInvNo: "INV2" },
      { invNo: "INV1", taxNo1: "TAX1" }, { invNo: "INV1", rcptNo1: "RC1" },
    ];
    for (const a of ACTIONS) {
      for (const s of states) {
        const o = order(s);
        const f = manualNoFields(a, o);
        // กิจการจริงอยู่โลกเดียว — ถ้าออเดอร์มีเลขของโลกนั้น ช่องต้องไม่โชว์ ไม่งั้นกรอกแล้ว server ปฏิเสธ
        const isVatWorld = !!(s.taxNo1 || s.taxNo2) || !(s.rcptNo1 || s.rcptNo2);
        const need = neededSerials(a, o, isVatWorld);
        const payNeed = !!(need.tax1 || need.tax2 || need.rcpt1 || need.rcpt2);
        expect(f.inv, `${a} ${JSON.stringify(s)} inv`).toBe(need.inv);
        expect(f.pay, `${a} ${JSON.stringify(s)} pay`).toBe(payNeed);
      }
    }
  });

  it("ส่งของเครดิต = มีแต่ใบแจ้งหนี้ · จ่ายเต็มส่งของ = มีแต่ใบกำกับ/ใบเสร็จ · มัดจำ = ทั้งคู่", () => {
    expect(manualNoFields("SEND_TO_WH", order())).toEqual({ inv: true, pay: false });
    expect(manualNoFields("FULL_PAYMENT_AND_SEND", order())).toEqual({ inv: false, pay: true });
    expect(manualNoFields("DEPOSIT_AND_SEND", order())).toEqual({ inv: true, pay: true });
  });

  it("เลขที่กรอกเอง: ห้ามว่าง · ห้ามเว้นวรรค · ≤ 30 ตัว", () => {
    expect(manualNoError("TAX260925-004")).toBeNull();
    expect(manualNoError("  ")).toMatch(/ยังไม่ได้กรอก/);
    expect(manualNoError("TAX 001")).toMatch(/ห้ามเว้นวรรค/);
    expect(manualNoError("X".repeat(31))).toMatch(/30/);
  });
});

describe("ประโยคลงย้อนหลังต้องตรงกับสิ่งที่ขั้นนั้นทำจริง (เจอจากเทสเบราว์เซอร์)", () => {
  it("action ที่ลงบัญชี = 4 ตัวที่รับเงิน · ออกใบแจ้งหนี้/ส่งเครดิตไม่ลงบัญชี", () => {
    const posts = ACTIONS.filter((a) => actionPostsRevenue(a));
    expect(posts.sort()).toEqual(["DEPOSIT_AND_SEND", "FULL_PAYMENT_AND_SEND", "FULL_PAYMENT_LATER", "PAY_BALANCE"].sort());
  });

  it("🚨 ขั้นที่ไม่ลงบัญชี ห้ามบอกว่าบัญชี/ภพ.30 จะเป็นของวันนั้น", () => {
    const n = docDateNote("2026-09-25", TODAY, F, false)!;
    expect(n).not.toMatch(/ภพ\.30/);
    expect(n).toMatch(/ยังไม่ลงบัญชี/);
    expect(docDateNote("2026-10-05", TODAY, F, false)).toMatch(/ยังไม่ลงบัญชี/);
  });

  it("ขั้นที่ลงบัญชี ยังบอกครบเหมือนเดิม (ค่าปริยาย = ลงบัญชี)", () => {
    expect(docDateNote("2026-09-25", TODAY, F, true)).toMatch(/บัญชี และ ภพ\.30/);
    expect(docDateNote("2026-09-25", TODAY, F)).toBe(docDateNote("2026-09-25", TODAY, F, true));
  });
});

describe("D196 — ป๊อปอัพรับเงินบอกตั้งแต่เปิดเมื่อกิจการยังไม่ตั้งบัญชีรับรายได้", () => {
  it("action ที่ลงรายรับ + ยังไม่ตั้ง = เตือนพร้อมชื่อกิจการและที่ตั้ง + บอกให้รีเฟรช", () => {
    const t = revenueAccountBlock("FULL_PAYMENT_AND_SEND", false, "EID02")!;
    expect(t).toContain(revenueAccountMissingText("EID02"));
    expect(t).toContain("ตั้งค่า → กิจการ");
    expect(t).toContain("รีเฟรช");
    expect(revenueAccountBlock("RECEIVE_INSTALLMENT", false, "EID02")).not.toBeNull();
  });
  it("ตั้งแล้ว = ไม่เตือน", () => {
    expect(revenueAccountBlock("FULL_PAYMENT_AND_SEND", true, "EID02")).toBeNull();
  });
  it("ใบแจ้งหนี้/ส่งคลังเครดิต (ยังไม่ลงบัญชี) = ไม่ต้องมีบัญชี ไม่เตือน", () => {
    expect(revenueAccountBlock("ISSUE_INVOICE_FULL", false, "EID02")).toBeNull();
    expect(revenueAccountBlock("SEND_TO_WH", false, "EID02")).toBeNull();
  });
});
