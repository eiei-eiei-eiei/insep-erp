import { describe, expect, it } from "vitest";
import {
  anchorLabel, canStep, inDateRange, initialPeriod, isCurrent, isoRangeError, lastDayOfMonth, monthsOf, periodError, periodRange,
  pickPeriod, rangeText, shiftDay, shiftMonthYM, singleMonthOf, stepPeriod, yearLabel,
} from "./periodRange";

const TODAY = "2026-12-04";
const f = { fmt: "d_mon_yy", date: (v?: string | null) => `D(${v})`, month: (p?: string | null) => `M(${p})` };

describe("D201 periodRange — ตัวเลือกช่วงเวลาแบบเดียวทั้งแอป", () => {
  it("ค่าเริ่มต้น = เดือนนี้ ทั้งเดือน", () => {
    const v = initialPeriod(TODAY);
    expect(v.kind).toBe("month");
    expect(periodRange(v)).toEqual({ from: "2026-12-01", to: "2026-12-31" });
    expect(isCurrent(v, TODAY)).toBe(true);
  });

  it("วันสุดท้ายของเดือน (ก.พ. ปีอธิกสุรทิน)", () => {
    expect(lastDayOfMonth("2028-02")).toBe("2028-02-29");
    expect(lastDayOfMonth("2026-02")).toBe("2026-02-28");
    expect(lastDayOfMonth("2026-11")).toBe("2026-11-30");
  });

  it("ปีนี้ / ทั้งหมด / วันนี้", () => {
    expect(periodRange(pickPeriod("year", TODAY))).toEqual({ from: "2026-01-01", to: "2026-12-31" });
    expect(periodRange(pickPeriod("all", TODAY))).toEqual({ from: null, to: null });
    expect(periodRange(pickPeriod("day", TODAY))).toEqual({ from: TODAY, to: TODAY });
  });

  it("ลูกศร ‹ › ข้ามปี", () => {
    const m = initialPeriod(TODAY);
    expect(stepPeriod(m, 1).anchor).toBe("2027-01");
    expect(stepPeriod(stepPeriod(m, 1), -2).anchor).toBe("2026-11");
    expect(shiftMonthYM("2026-01", -1)).toBe("2025-12");
    expect(shiftMonthYM("2026-01", -13)).toBe("2024-12");
    expect(stepPeriod(pickPeriod("year", TODAY), -1).anchor).toBe("2025");
    expect(stepPeriod(pickPeriod("day", "2026-03-01"), -1).anchor).toBe("2026-02-28");
    // เลื่อนแล้ว ป้าย "เดือนนี้" ต้องไม่ติดค้าง
    expect(isCurrent(stepPeriod(m, -1), TODAY)).toBe(false);
    expect(canStep(pickPeriod("all", TODAY))).toBe(false);
    expect(stepPeriod(pickPeriod("all", TODAY), 1)).toEqual(pickPeriod("all", TODAY));
  });

  it("กดเดือนนี้อีกครั้ง = กลับมาปัจจุบัน", () => {
    expect(pickPeriod("month", TODAY).anchor).toBe("2026-12");
  });

  it("เลือกเอง — ตั้งต้นจากช่วงที่ดูอยู่ · ทั้งหมด → เดือนนี้", () => {
    const fromYear = pickPeriod("custom", TODAY, pickPeriod("year", TODAY));
    expect(fromYear).toMatchObject({ kind: "custom", from: "2026-01-01", to: "2026-12-31" });
    const fromAll = pickPeriod("custom", TODAY, pickPeriod("all", TODAY));
    expect(fromAll).toMatchObject({ from: "2026-12-01", to: "2026-12-31" });
    // ช่องว่าง = ไม่จำกัดด้านนั้น
    expect(periodRange({ kind: "custom", anchor: "", from: "", to: "2026-05-31" })).toEqual({ from: null, to: "2026-05-31" });
  });

  it("เลือกเอง — วันเริ่มหลังวันสุดท้าย = ฟ้อง", () => {
    expect(periodError({ kind: "custom", anchor: "", from: "2026-05-02", to: "2026-05-01" })).not.toBe("");
    expect(periodError({ kind: "custom", anchor: "", from: "2026-05-01", to: "2026-05-01" })).toBe("");
    expect(periodError(initialPeriod(TODAY))).toBe("");
  });

  it("clampTo — บาร์ตัดปลายที่วันนี้เฉพาะช่วงที่คร่อมวันนี้", () => {
    expect(periodRange(initialPeriod(TODAY), TODAY)).toEqual({ from: "2026-12-01", to: TODAY });
    expect(periodRange(pickPeriod("year", TODAY), TODAY)).toEqual({ from: "2026-01-01", to: TODAY });
    // เดือนก่อน ไม่ตัด
    expect(periodRange(stepPeriod(initialPeriod(TODAY), -1), TODAY)).toEqual({ from: "2026-11-01", to: "2026-11-30" });
    // เดือนหน้า (อนาคตทั้งก้อน) ไม่ตัดจนกลับหัว
    expect(periodRange(stepPeriod(initialPeriod(TODAY), 1), TODAY)).toEqual({ from: "2027-01-01", to: "2027-01-31" });
    // เลือกเอง/ทั้งหมด ไม่ตัด
    expect(periodRange({ kind: "custom", anchor: "", from: "2026-12-01", to: "2026-12-20" }, TODAY).to).toBe("2026-12-20");
    expect(periodRange(pickPeriod("all", TODAY), TODAY)).toEqual({ from: null, to: null });
  });

  it("ป้าย — ปี พ.ศ./ค.ศ. ตามรูปแบบวันที่ (D161)", () => {
    expect(yearLabel("2026", "d_mon_yy")).toBe("ปี 2569");
    expect(yearLabel("2026", "dd_mm_yyyy_ce")).toBe("ปี 2026");
    expect(yearLabel("2026", "iso")).toBe("ปี 2026");
    expect(anchorLabel(initialPeriod(TODAY), f)).toBe("M(2026-12)");
    expect(anchorLabel(pickPeriod("day", TODAY), f)).toBe(`D(${TODAY})`);
    expect(rangeText({ from: null, to: null }, f)).toBe("ทั้งหมด");
    expect(rangeText({ from: "2026-01-01", to: null }, f)).toBe("ตั้งแต่ D(2026-01-01)");
    expect(rangeText({ from: null, to: "2026-01-31" }, f)).toBe("จนถึง D(2026-01-31)");
    expect(rangeText({ from: TODAY, to: TODAY }, f)).toBe(`D(${TODAY})`);
  });

  it("isoRangeError — ตัวตรวจช่วงฝั่ง server ที่เดียว (บัญชี + บาร์)", () => {
    expect(isoRangeError("2026-12-01", "2026-12-31")).toBe("");
    expect(isoRangeError(null, null)).toBe("");
    expect(isoRangeError("", "2026-12-31")).toBe("");
    expect(isoRangeError("2026-12", null)).not.toBe("");
    expect(isoRangeError("2026-12-02", "2026-12-01")).not.toBe("");
    // 🪤 ค่าจริงทุกแบบที่ PeriodPicker ส่งได้ ต้องผ่าน (บั๊กเจอในเบราว์เซอร์: regex เสียแล้วปฏิเสธทุกช่วง)
    for (const k of ["day", "month", "year", "all"] as const) {
      const r = periodRange(pickPeriod(k, TODAY), TODAY);
      expect(isoRangeError(r.from, r.to)).toBe("");
    }
  });

  it("ไม่มี server action ไหนเขียน regex ตรวจวันที่เอง (ใช้ isoRangeError)", async () => {
    const { readFileSync } = await import("node:fs");
    for (const f of ["app/(app)/bar/actions.ts", "lib/accounting/billSearch.ts"]) {
      const c = readFileSync(f, "utf8");
      expect(c, f).not.toMatch(/const ISO = /);
      expect(c, f).not.toMatch(/\/\^d\{4\}/); // regex ที่ \d หาย
    }
  });

  it("ตัวช่วยช่วง", () => {
    expect(singleMonthOf({ from: "2026-11-01", to: "2026-11-30" })).toBe("2026-11");
    expect(singleMonthOf({ from: "2026-11-01", to: "2026-11-29" })).toBeNull();
    expect(singleMonthOf({ from: null, to: null })).toBeNull();
    expect(monthsOf({ from: "2026-01-15", to: null })).toEqual({ from: "2026-01", to: null });
    expect(inDateRange("2026-11-30T23:00:00", { from: "2026-11-01", to: "2026-11-30" })).toBe(true);
    expect(inDateRange("2026-12-01", { from: "2026-11-01", to: "2026-11-30" })).toBe(false);
    expect(inDateRange("", { from: null, to: null })).toBe(false);
    expect(inDateRange("1999-01-01", { from: null, to: null })).toBe(true);
  });
});

it("D251 — ปุ่มลัดเมื่อวานบนมือถือ (DateChips) ข้ามเดือน/ปีถูก", () => {
  expect(shiftDay("2027-01-01", -1)).toBe("2026-12-31");
  expect(shiftDay("2028-03-01", -1)).toBe("2028-02-29");
});
