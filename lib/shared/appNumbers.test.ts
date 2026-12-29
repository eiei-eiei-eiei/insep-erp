import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { accountingNumber, barNumber, fermentingCount, payrollNumber, productionNumber, salesNumber } from "./appNumbers";

/** D246 — ตัวเลขบนวิดเจ็ตของหน้ารวมแอป */
describe("ประโยคบนวิดเจ็ต", () => {
  it("บาร์: ยอด + บิลที่เปิดอยู่ · มีเศษสตางค์ต้องโชว์ครบ ไม่ปัด", () => {
    expect(barNumber(12500, 3, true)).toEqual({ big: "12,500", note: "ยอดคืนนี้ · เปิดอยู่ 3 บิล" });
    expect(barNumber(1250.5, 0, false)).toEqual({ big: "1,250.50", note: "ยอดวันนี้ · เปิดอยู่ 0 บิล" });
  });
  it("แอปอื่น", () => {
    expect(accountingNumber(4)).toEqual({ big: "4 ใบ", note: "รอออก 50ทวิ เดือนนี้" });
    expect(salesNumber(2)).toEqual({ big: "2 ออเดอร์", note: "รอส่งของ" });
    expect(productionNumber(1)).toEqual({ big: "1 batch", note: "กำลังหมัก" });
  });
  it("เงินเดือน: งวดล่าสุด + ลงบัญชีหรือยัง · ไม่มีงวด ≠ อ่านไม่ได้", () => {
    expect(payrollNumber({ month: 12, status: "draft" })).toEqual({ big: "งวด ธ.ค.", note: "ยังไม่ลงบัญชี" });
    expect(payrollNumber({ month: 1, status: "posted" })).toEqual({ big: "งวด ม.ค.", note: "ลงบัญชีแล้ว" });
    expect(payrollNumber(null)).toEqual({ big: "ยังไม่มีงวด", note: "กดเพื่อเริ่มงวดแรก" });
  });
});

describe("fermentingCount — batch ที่ยังอยู่ในถัง", () => {
  it("ลงหมักหลายครั้งใน batch เดียว = นับ 1 · ปิด/รินแล้ว และเริ่มกลั่นแล้ว ไม่นับ", () => {
    expect(fermentingCount(["A", "A", "B", "C", "D"], ["B"], ["C"])).toBe(2);
    expect(fermentingCount([], [], [])).toBe(0);
  });
});

describe("🚨 อ่านไม่ได้ ≠ 0 (D89)", () => {
  const route = readFileSync("app/api/app-numbers/route.ts", "utf8");
  it("route อ่านด้วยสิทธิ์ผู้ใช้ และแอปที่อ่านพลาดได้ failed ไม่ใช่เลข 0", () => {
    expect(route).not.toMatch(/SERVICE_ROLE|createServiceClient|createAdmin/);
    expect(route).toMatch(/return \{ failed: true \}/);
    expect(route).not.toMatch(/count \?\? 0/);
  });
  it("จอบอกว่าอ่านไม่ได้", () => {
    expect(readFileSync("app/(app)/_components/AppGrid.tsx", "utf8")).toContain("อ่านตัวเลขไม่ได้");
  });
});
