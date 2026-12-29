import { describe, it, expect } from "vitest";
import {
  allowanceError, allowanceRows, allowanceYearsMissing, capsOf, copyAllowance, DEFAULT_ALLOWANCE_CAPS, hasOwnCaps, normalizeAllowance, overCapRows, previousAllowanceYear,
} from "./allowance";
import type { PayRates, TaxAllowance } from "./types";

const RATES: PayRates = {
  effectiveFrom: "2026-01-01", ssoRate: 5, ssoWageMin: 1650, ssoWageMax: 17500, pitBrackets: [{ upTo: 1e15, rate: 0 }],
  personalAllowance: 60000, expenseRate: 50, expenseCap: 100000,
};
const caps = DEFAULT_ALLOWANCE_CAPS;
const used = (a: TaxAllowance | undefined, income = 1_000_000, sso = 0) =>
  Object.fromEntries(allowanceRows(a, RATES, income, 100000, sso).map((r) => [r.key, r.used]));
const total = (a: TaxAllowance | undefined) => Object.values(used(a)).reduce((s, x) => s + x, 0);

describe("normalizeAllowance — ข้อมูลเดิมที่เก็บเป็นยอดเงิน", () => {
  it("คู่สมรส 60,000 · พ่อแม่ 30,000 → 1 คน · otherIncome → โบนัสที่คาดไว้", () => {
    const a = normalizeAllowance({ personal: 60000, spouse: 60000, parent: 30000, other: 10500, otherIncome: 51980 }, caps);
    expect(a).toMatchObject({ v: 2, personal: 60000, spouseNoIncome: true, parents: 1, children: 0, other: 10500, expectedBonus: 51980 });
  });
  it("★ ยอดลดหย่อนรวมเท่าเดิมเสมอ แม้หารเป็นคนไม่ลงตัว (เศษไปอื่น ๆ)", () => {
    for (const a of [
      { personal: 60000, spouse: 60000, child: 60000, parent: 60000, insLife: 20000, insHealth: 5000, other: 1000 },
      { personal: 60000, spouse: 45000, child: 40000, parent: 35000 },
      { personal: 60000, parent: 150000 },
    ]) {
      expect(total(a), JSON.stringify(a)).toBe(Object.values(a).reduce((s, x) => s + x, 0));
    }
  });
  it("รูปแบบใหม่ / ไม่ได้กรอก ไม่ถูกแตะ", () => {
    const a: TaxAllowance = { v: 2, children: 2 };
    expect(normalizeAllowance(a, caps)).toBe(a);
    expect(normalizeAllowance(undefined, caps)).toBeUndefined();
  });
});

describe("allowanceRows — ตัดตามเพดาน", () => {
  it("ไม่กรอกอะไร = ส่วนตัว + ประกันสังคม", () => {
    expect(used(undefined, 480000, 10500)).toEqual({ personal: 60000, sso: 10500 });
    expect(used({ v: 2 }, 480000, 10500)).toEqual({ personal: 60000, sso: 10500 });
  });
  it("จำนวนคน", () => {
    expect(used({ v: 2, spouseNoIncome: true, children: 2, childrenPlus: 1, parents: 5, disabled: 1 })).toEqual({
      personal: 60000, spouse: 60000, children: 60000, childrenPlus: 60000, parents: 120000, disabled: 60000,
    });
  });
  it("สุขภาพตนเอง ≤ 25,000 และรวมประกันชีวิต ≤ 100,000", () => {
    expect(used({ v: 2, insLife: 90000, insHealth: 30000 })).toMatchObject({ insLife: 90000, insHealth: 10000 });
    expect(used({ v: 2, insLife: 10000, insHealth: 30000 })).toMatchObject({ insLife: 10000, insHealth: 25000 });
    expect(used({ v: 2, insLife: 150000, insHealth: 5000 })).toMatchObject({ insLife: 100000, insHealth: 0 });
  });
  it("กลุ่มเกษียณ: เพดาน % · เพดานบาท · รวมกัน ≤ 500,000", () => {
    expect(used({ v: 2, pvd: 200000, rmf: 400000, pension: 200000 }, 1_000_000)).toMatchObject({ pvd: 150000, rmf: 300000, pension: 50000 });
    expect(used({ v: 2, rmf: 200000 }, 300000)).toMatchObject({ rmf: 90000 });
  });
  it("บริจาคคิดท้ายสุด ≤ 10% ของเงินได้หลังหักทุกอย่าง · 2 เท่าคิดก่อน", () => {
    // 1,000,000 − 100,000 − 60,000 = 840,000 → 10% = 84,000
    expect(used({ v: 2, donation: 100000 })).toMatchObject({ donation: 84000 });
    // 2 เท่า: 10,000 → 20,000 · เหลือฐาน 820,000 → 82,000
    expect(used({ v: 2, donation: 100000, donation2x: 10000 })).toMatchObject({ donation2x: 20000, donation: 82000 });
  });
  it("บอกรายการที่เกินเพดาน และไม่บอกตัวที่ไม่เกิน", () => {
    const over = overCapRows(allowanceRows({ v: 2, homeLoan: 120000, esg: 1000 }, RATES, 1_000_000, 100000, 0));
    expect(over).toEqual([{ key: "homeLoan", label: "ดอกเบี้ยบ้าน", entered: 120000, used: 100000 }]);
  });
  it("ไม่รู้เงินได้ (หน้ากรอก) = ใช้แต่เพดานที่เป็นบาท ไม่ฟ้องเพดาน % มั่ว", () => {
    const rows = allowanceRows({ v: 2, rmf: 400000, donation: 5000, homeLoan: 120000 }, RATES, Infinity, 0, 0);
    expect(overCapRows(rows).map((r) => r.key)).toEqual(["homeLoan"]);
    expect(rows.every((r) => Number.isFinite(r.used))).toBe(true);
  });
  it("เพดานมาจากชุดอัตรา ช่องที่ไม่ตั้งใช้ค่ามาตรฐาน", () => {
    const r = { ...RATES, allowanceCaps: { homeLoan: 50000 } };
    expect(capsOf(r)).toEqual({ ...caps, homeLoan: 50000 });
    expect(hasOwnCaps(r)).toBe(true);
    expect(hasOwnCaps(RATES)).toBe(false);
    expect(hasOwnCaps({ allowanceCaps: {} })).toBe(false);
  });
});

describe("คัดลอกปี + ด่านบันทึก", () => {
  it("ปีล่าสุดก่อนหน้า · ไม่พาบริจาคและยอดนอกระบบไปปีใหม่", () => {
    const all = { "2567": { v: 2 as const }, "2569": { v: 2 as const, children: 1, donation: 500, outside: { income: 1, sso: 0, wht: 0 } } };
    expect(previousAllowanceYear(all, "2570")).toBe("2569");
    expect(previousAllowanceYear(all, "2567")).toBeNull();
    expect(copyAllowance(all["2569"], caps)).toEqual({ v: 2, children: 1 });
    expect(all["2569"].donation).toBe(500); // ไม่แก้ของเดิม
  });
  it("allowanceYearsMissing — ปีนี้ · ธ.ค. เตือนปีหน้าด้วย · เฉพาะคนที่ให้ระบบคิดภาษี", () => {
    const e = { whtMode: "auto", taxAllowances: { "2569": { v: 2 as const } } };
    expect(allowanceYearsMissing(e, "2026-11-30")).toEqual([]);
    expect(allowanceYearsMissing(e, "2026-12-01")).toEqual(["2570"]);
    expect(allowanceYearsMissing({ whtMode: "auto" }, "2026-06-01")).toEqual(["2569"]);
    expect(allowanceYearsMissing({ whtMode: "fixed" }, "2026-06-01")).toEqual([]);
  });
  it("allowanceError — 2 ทิศ", () => {
    expect(allowanceError({})).toBeNull();
    expect(allowanceError(undefined)).toBeNull();
    expect(allowanceError({ "2569": { v: 2, children: 1, rmf: 100.5 } })).toBeNull();
    expect(allowanceError({ "2569": { personal: 60000, spouse: 60000 } })).toBeNull();
    expect(allowanceError({ "2569": { v: 2, rmf: -1 } })).toContain("ตั้งแต่ 0");
    expect(allowanceError({ "2569": { v: 2, rmf: NaN } })).toContain("ตั้งแต่ 0");
    expect(allowanceError({ "2569": { v: 2, children: 1.5 } })).toContain("จำนวนเต็ม");
    expect(allowanceError({ "2569": { v: 2, outside: { income: -5, sso: 0, wht: 0 } } })).toContain("ตั้งแต่ 0");
    expect(allowanceError({ "2026": { v: 2 } })).toContain("ปี");
    expect(allowanceError([])).toContain("ไม่ถูกต้อง");
  });
});
