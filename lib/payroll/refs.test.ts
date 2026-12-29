import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { calcPayrollLine } from "./calc";
import { legAmount } from "./legs";
import { componentUsers, deleteBlockedText, inputUsers, methodUsesInputs, variableUsers } from "./refs";
import type { PayComponent, PayMethod, PayPostLeg, PayRates, PayVariable } from "./types";

const comp = (o: Partial<PayComponent>): PayComponent => ({ code: "c", name: "รายการ", kind: "earning", method: "fixed", ...o });
const pv = (o: Partial<PayVariable>): PayVariable => ({ code: "v", name: "ตัวแปร", source: "constant", ...o });
const leg = (o: Partial<PayPostLeg>): PayPostLeg => ({ code: "l", name: "ขา", amountSource: "net", category: "เงินเดือน", ...o }) as PayPostLeg;
const none = { components: [], variables: [], workDayRules: [] };

describe("ใครใช้ช่องกรอกนี้อยู่", () => {
  it("ครบทั้ง 3 ที่: รายการ · ตัวแปร (ตัวตั้ง + ขั้นคำนวณ) · สูตรวันทำงาน", () => {
    expect(inputUsers("in1", {
      components: [comp({ name: "โอที", method: "per_unit", inputKeys: ["in2", "in1"] }), comp({ name: "อื่น", method: "per_unit", inputKeys: ["in2"] })],
      variables: [
        pv({ name: "ตัวตั้ง", source: "input", inputKey: "in1" }),
        pv({ name: "ตัวหาร", source: "base_wage", steps: [{ op: "div", kind: "input", inputKey: "in1" }] }),
        pv({ name: "ไม่เกี่ยว", source: "base_wage", steps: [{ op: "div", kind: "work_days_std" }] }),
      ],
      workDayRules: [pv({ name: "วันทำงาน (รายวัน)", source: "work_days_std", steps: [{ op: "sub", kind: "input", inputKey: "in1" }], workDaysFor: "daily" })],
    })).toEqual(['รายการ "โอที"', 'ตัวแปร "ตัวตั้ง"', 'ตัวแปร "ตัวหาร"', "สูตรวันทำงาน (รายวัน)"]);
  });

  it("รหัสเก่าที่ค้างในแถวแต่วิธีคิดไม่ใช้แล้ว = ไม่นับ (ช่องเลือกถูกซ่อน ผู้ใช้แก้ออกเองไม่ได้)", () => {
    expect(inputUsers("in1", { ...none, components: [comp({ method: "fixed", inputKeys: ["in1"] })], variables: [pv({ source: "base_wage", inputKey: "in1" })] })).toEqual([]);
    expect(variableUsers("var1", { components: [comp({ method: "manual", variableCode: "var1" })] })).toEqual([]);
    expect(componentUsers("item1", { legs: [leg({ amountSource: "net", componentCode: "item1" })] })).toEqual([]);
  });

  it("ของที่ปิดใช้อยู่ก็นับ — เปิดกลับมาแล้วจะคิดได้ 0", () => {
    expect(inputUsers("in1", { ...none, components: [comp({ name: "โอที", method: "tier_table", inputKeys: ["in1"], active: false })] })).toEqual(['รายการ "โอที" (ปิดอยู่)']);
  });
});

describe("🚨 methodUsesInputs ต้องตรงกับตัวคำนวณจริง", () => {
  const rates: PayRates = { effectiveFrom: "2020-01-01", ssoRate: 5, ssoWageMin: 1650, ssoWageMax: 15000, pitBrackets: [{ upTo: null, rate: 0 }], personalAllowance: 0, expenseRate: 0, expenseCap: 0 } as unknown as PayRates;
  const amount = (method: PayMethod, value: number) =>
    calcPayrollLine(
      { empId: "E1", name: "ทดสอบ", wageType: "monthly", baseWage: 10000 } as unknown as Parameters<typeof calcPayrollLine>[0],
      { workDays: 26, values: { in1: value }, manual: {} } as unknown as Parameters<typeof calcPayrollLine>[1],
      [comp({ method, amount: 10, rate: 5, multiplier: 1, variableCode: "v1", inputKeys: ["in1"], tiers: [{ upTo: 1, amount: 100 }, { upTo: 9, amount: 200 }] })],
      rates, { hoursPerDay: 8, rounding: "satang" } as Parameters<typeof calcPayrollLine>[4],
      { workDaysStd: 26, periodsPerYear: 12 } as unknown as Parameters<typeof calcPayrollLine>[5],
      [pv({ code: "v1", constValue: 7 })],
    ).items[0]?.amount;

  it.each<PayMethod>(["fixed", "per_unit", "percent_base", "variable", "tier_table", "manual"])("%s", (m) => {
    expect(amount(m, 1) !== amount(m, 2)).toBe(methodUsesInputs(m));
  });

  it("ขาลงบัญชีที่อ้างรายการที่ไม่มีแล้ว = 0 (เหตุที่ต้องกันลบ)", () => {
    expect(legAmount(leg({ amountSource: "component", componentCode: "gone" }), { items: [] } as unknown as Parameters<typeof legAmount>[1])).toBe(0);
  });
});

describe("ประโยคบนจอ", () => {
  it("ไม่มีใครใช้ = null (ลบได้) · มี = บอกชื่อ + ต้องทำอะไร", () => {
    expect(deleteBlockedText([])).toBeNull();
    expect(deleteBlockedText(['รายการ "โอที"'])).toBe('ลบไม่ได้ — ยังใช้อยู่ใน รายการ "โอที" · เอาออกจากตรงนั้นก่อน ไม่งั้นยอดจะคิดเป็น 0');
  });
  it("ใช้หลายที่ = บอก 4 ชื่อแรก + จำนวนที่เหลือ", () => {
    expect(deleteBlockedText(["ก", "ข", "ค", "ง", "จ", "ฉ"])).toContain("ก · ข · ค · ง และอีก 2 ที่");
  });
});

describe("จอกับ server ตัดสินด้วยไฟล์เดียวกัน", () => {
  const read = (f: string) => readFileSync(path.resolve(__dirname, "../..", f), "utf8").replace(/\r\n/g, "\n").replace(/\/\*[\s\S]*?\*\//g, "");
  it.each([["deletePayInputAction", "inputUsers"], ["deletePayVariableAction", "variableUsers"], ["deletePayComponentAction", "componentUsers"]])("%s", (action, users) => {
    const body = read("app/(app)/payroll/actions.ts").split(`export async function ${action}(`)[1].split("\n}\n")[0];
    expect(body.indexOf(users)).toBeGreaterThan(0);
    expect(body.indexOf(users)).toBeLessThan(body.indexOf(".delete()"));
    expect(read("app/(app)/payroll/_components/ConfigTab.tsx")).toMatch(new RegExp(`${action}\\(entityId, \\w\\.code\\)[^\\n]*deleteBlockedText\\(${users}\\(\\w\\.code, config\\)\\)`));
  });
});
