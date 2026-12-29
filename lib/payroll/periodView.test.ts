import { describe, it, expect } from "vitest";
import {
  shownLine, differsFromStored, round2, employeeForCalc, tableCaption,
  carriedValues, overStdEmpIds, rebaseNotice, periodDraftDirty, lockedBannerText, type PeriodDraftLine,
} from "./periodView";
import { readFileSync } from "node:fs";
import type { PayrollLine } from "./types";

const L = (net: number, gross = net): PayrollLine =>
  ({
    baseAmount: gross, items: [], ssoWageBase: 0, sso: 0, wht: 0,
    gross, taxableIncome: gross, deductions: 0, net, variables: {},
  }) as PayrollLine;

describe("shownLine — จะโชว์เลขเวอร์ชันไหน", () => {
  it("งวดร่าง → ค่าที่คิดสด (แก้ทะเบียนพนักงานแล้วต้องเห็นผลทันที)", () => {
    expect(shownLine(false, L(10000), L(12000))?.net).toBe(12000);
  });

  it("งวดที่ลงบัญชีแล้ว → ค่าที่แช่ไว้ (ต้องตรงกับที่ยื่น/ลงบัญชี)", () => {
    expect(shownLine(true, L(10000), L(12000))?.net).toBe(10000);
  });

  it("งวดร่างที่ยังไม่เคยบันทึก → ค่าที่คิดสด", () => {
    expect(shownLine(false, null, L(9000))?.net).toBe(9000);
  });

  it("ลงบัญชีแล้วแต่ไม่มีค่าแช่ไว้ (ไม่ควรเกิด) → ใช้ค่าสด ไม่ปล่อยหน้าว่าง", () => {
    expect(shownLine(true, null, L(9000))?.net).toBe(9000);
  });
});

describe("D152 — จำค่าจากงวดก่อน", () => {
  it("ยกเฉพาะช่องที่เปิดไว้", () => {
    expect(carriedValues(["pos_allow"], { pos_allow: 500, ot_h: 10 })).toEqual({ pos_allow: 500 });
  });

  it("คนที่ไม่มีงวดก่อน หรือค่าเป็น 0 ไม่ได้ค่าอะไร", () => {
    expect(carriedValues(["pos_allow"], undefined)).toEqual({});
    expect(carriedValues(["pos_allow"], { pos_allow: 0 })).toEqual({});
  });

  it("ไม่ได้เปิดช่องไหน = ไม่ยกอะไร", () => {
    expect(carriedValues([], { pos_allow: 500 })).toEqual({});
  });
});

describe("D151 — เปลี่ยนวันทำงานมาตรฐานของงวด", () => {
  it("เตือนเฉพาะ monthly_prorate ที่วันทำงานเกินตัวหาร", () => {
    expect(overStdEmpIds([
      { empId: "over", wageType: "monthly_prorate", workDays: 30 },
      { empId: "equal", wageType: "monthly_prorate", workDays: 23 },
      { empId: "daily", wageType: "daily", workDays: 30 },
      { empId: "monthly", wageType: "monthly", workDays: 30 },
      { empId: "gone", workDays: 30 },
    ], 23)).toEqual(["over"]);
  });

  it("ข้อความบอกทั้งจำนวนที่ปรับและที่คงไว้ · ไม่กระทบใคร = ไม่มีข้อความ", () => {
    expect(rebaseNotice(0, 0, 23)).toBeNull();
    expect(rebaseNotice(8, 0, 23)).toBe("เปลี่ยนวันทำงานมาตรฐานเป็น 23 วันแล้ว · ปรับวันทำงานตาม 8 คน");
    expect(rebaseNotice(6, 2, 23)).toContain("คงค่าที่กรอกไว้ 2 คน");
  });
});

describe("differsFromStored — ต้องโชว์คู่กันไหม", () => {
  it("ยอดสุทธิต่าง = ต้องเตือน", () => {
    expect(differsFromStored(L(10000), L(12000))).toBe(true);
  });

  it("สุทธิเท่ากันแต่รวมเงินได้ต่าง = ต้องเตือน (ข้างในขยับ)", () => {
    expect(differsFromStored(L(10000, 20000), L(10000, 21000))).toBe(true);
  });

  it("เท่ากันทุกตัว = ไม่เตือน", () => {
    expect(differsFromStored(L(10000, 20000), L(10000, 20000))).toBe(false);
  });

  it("🪤 เศษทศนิยมต่ำกว่าสตางค์ ต้องไม่ทำให้เตือนผิด ๆ", () => {
    expect(differsFromStored(L(10000), L(10000.0004))).toBe(false);
    expect(differsFromStored(L(10000), L(10000.01))).toBe(true);
  });

  it("ยังไม่เคยบันทึก / ยังไม่มีค่าแสดง = ไม่เตือน", () => {
    expect(differsFromStored(null, L(10000))).toBe(false);
    expect(differsFromStored(L(10000), undefined)).toBe(false);
  });
});

describe("round2", () => {
  it("ค่าที่ไม่ใช่ตัวเลขกลายเป็น 0 (ไม่ปล่อย NaN ไปเทียบ)", () => {
    expect(round2(Number.NaN)).toBe(0);
  });
});

describe("employeeForCalc — ตัวประกอบเดียวของทั้งพรีวิวและตอนบันทึก", () => {
  const master = {
    empId: "EMP-0001", name: "อำนวย", groupCode: "หัวหน้าช่าง",
    wageType: "monthly" as const, baseWage: 51980,
    ssoExempt: false, whtMode: "fixed" as const, whtFixed: 1585,
    taxAllowances: { "2569": { personal: 60000 } },
  };

  it("ใช้ค่าจากทะเบียนปัจจุบันครบทุกช่อง", () => {
    expect(employeeForCalc(master)).toEqual({
      empId: "EMP-0001", name: "อำนวย", groupCode: "หัวหน้าช่าง",
      wageType: "monthly", baseWage: 51980,
      ssoExempt: false, whtMode: "fixed", whtFixed: 1585,
      taxAllowances: { "2569": { personal: 60000 } },
    });
  });

  it("🚨 กลุ่มมาจากทะเบียนปัจจุบัน — ห้ามมีทางให้ส่งกลุ่มที่แช่ไว้ในแถวงวดเข้ามา", () => {
    // ถ้าวันหนึ่งมีคนเติมพารามิเตอร์ "กลุ่มที่แช่ไว้" กลับเข้ามา เทสนี้จะยังผ่าน
    // แต่ signature จะเปลี่ยน — เทสนี้จึงคู่กับคอมเมนต์ในฟังก์ชัน (อ่านก่อนแก้)
    expect(employeeForCalc({ ...master, groupCode: "ช่าง" }).groupCode).toBe("ช่าง");
  });

  it("ค่าที่ไม่ได้กรอกกลายเป็นค่าปลอดภัย ไม่ใช่ undefined หลุดเข้าสูตร", () => {
    const e = employeeForCalc({
      empId: "E", name: "n", wageType: "monthly", baseWage: 1, whtMode: "none",
    });
    expect(e.groupCode).toBeNull();
    expect(e.whtFixed).toBe(0);
    expect(e.taxAllowances).toEqual({});
  });

  it("baseWage/whtFixed ที่มาเป็นสตริงถูกแปลงเป็นตัวเลข (ค่าจาก DB numeric)", () => {
    const e = employeeForCalc({
      empId: "E", name: "n", wageType: "monthly",
      baseWage: "51980" as unknown as number, whtMode: "fixed",
      whtFixed: "1585" as unknown as number,
    });
    expect(e.baseWage).toBe(51980);
    expect(e.whtFixed).toBe(1585);
  });
});

// ── คำกำกับใต้ตาราง ต้องพูดตรงกับตัวเลขที่ `shownLine()` เลือกมาแสดง ─────────────
//
// 🚩 เจอตอนเทสในเบราว์เซอร์ (2026-09-05): ประโยค "ผลคำนวณสด" ถูกแสดงทุกกรณี
//    แม้บนงวดที่ลงบัญชีแล้วซึ่งโชว์ค่าที่แช่ไว้ → คนที่แก้เกณฑ์แล้วมาเปิดงวดที่ยื่นไปแล้ว
//    จะสรุปผิดว่า "เกณฑ์ใหม่ให้ผลเท่าเดิม" ทั้งที่ตัวเลขถูกแช่ไว้ต่างหาก
describe("tableCaption — ประโยคต้องตรงกับเลขเวอร์ชันที่โชว์อยู่", () => {
  it("งวดร่าง = บอกว่าคิดสด", () => {
    const c = tableCaption(false);
    expect(c).toContain("ผลคำนวณสด");
    expect(c).not.toContain("ค่าที่บันทึกไว้");
  });

  it("งวดที่ลงบัญชีแล้ว = บอกว่าเป็นค่าที่บันทึกไว้ ไม่ใช่ค่าสด", () => {
    const c = tableCaption(true);
    expect(c).toContain("ค่าที่บันทึกไว้");
    expect(c).toContain("ไม่ใช่ผลคำนวณสด");
  });

  // 🚨 ข้อที่จับบั๊กตัวจริง: ประโยคกับ `shownLine()` ต้องตัดสินด้วยธงเดียวกัน
  //    หลุดจากกันเมื่อไหร่ = ตัวเลขถูกแต่คำอธิบายผิด ซึ่ง TypeScript มองไม่เห็นเลย
  it("🚩 locked ที่ทำให้โชว์ค่าที่แช่ไว้ ต้องเป็น locked ตัวเดียวกับที่เปลี่ยนประโยค", () => {
    const stored = L(10000);
    const live = L(12000);
    for (const locked of [true, false]) {
      const usesStored = shownLine(locked, stored, live)?.net === stored.net;
      const saysStored = tableCaption(locked).includes("ค่าที่บันทึกไว้");
      expect(saysStored).toBe(usesStored);
    }
  });
});

describe("periodDraftDirty — เตือนยังไม่บันทึกในตารางงวด (D173 งานค้าง ข้อ 1)", () => {
  const L = (p: Partial<PeriodDraftLine> = {}): PeriodDraftLine => ({ workDaysOverride: null, values: {}, manual: {}, whtOverride: null, ...p });
  const base = { E1: L({ values: { OT: 5 } }), E2: L() };

  it("เพิ่งโหลดมา (draft = baseline) = ไม่เตือน", () => {
    expect(periodDraftDirty(false, structuredClone(base), base)).toBe(false);
  });
  it("🪤 NumBox เติม key เป็น 0 ทั้งที่ไม่ได้แก้ = ไม่เตือน", () => {
    expect(periodDraftDirty(false, { ...base, E2: L({ values: { OT: 0 }, manual: { BONUS: 0 } }) }, base)).toBe(false);
  });
  it("แก้ช่องตัวเลข / วันทำงาน / ภาษีที่กรอกเอง = เตือน", () => {
    expect(periodDraftDirty(false, { ...base, E1: L({ values: { OT: 6 } }) }, base)).toBe(true);
    expect(periodDraftDirty(false, { ...base, E2: L({ manual: { BONUS: 100 } }) }, base)).toBe(true);
    expect(periodDraftDirty(false, { ...base, E2: L({ workDaysOverride: 20 }) }, base)).toBe(true);
    expect(periodDraftDirty(false, { ...base, E2: L({ whtOverride: 0 }) }, base)).toBe(true);
  });
  it("แก้แล้วแก้กลับเป็นค่าเดิม = ไม่เตือน", () => {
    expect(periodDraftDirty(false, { ...base, E1: L({ values: { OT: 5 } }) }, base)).toBe(false);
  });
  it("งวดที่ลงบัญชีแล้ว = ไม่เตือนเสมอ", () => {
    expect(periodDraftDirty(true, { ...base, E1: L({ values: { OT: 99 } }) }, base)).toBe(false);
  });
  it("🪤 หน้างวดต้องเรียก useUnsaved ด้วยตัวนี้ และตั้ง baseline ใน load() (อ่านซอร์ส)", () => {
    const src = readFileSync("app/(app)/payroll/_components/PeriodTab.tsx", "utf8")
      .split("\n").filter((l) => !l.trim().startsWith("//")).join("\n");
    expect(src).toMatch(/useUnsaved\(periodDraftDirty\(locked, draft, baseline\),/);
    const load = src.slice(src.indexOf("const load = useCallback"), src.indexOf("}, []);", src.indexOf("const load = useCallback")));
    expect(load).toContain("setBaseline(");
  });
});

describe("D197 — หน้างวดจ่าย: อ่านไม่ได้ ≠ งวดว่าง (D89 · อ่านซอร์ส)", () => {
  const code = (path: string) =>
    readFileSync(path, "utf8").split(/\r?\n/).filter((l) => !l.trim().startsWith("//")).join("\n");

  it("getPeriodDetail ใช้ mustRead ทั้งงวดและรายการ · ไม่ทิ้ง error ด้วย `.data ?? []`", () => {
    const src = code("app/(app)/payroll/data.ts");
    const start = src.indexOf("export async function getPeriodDetail(");
    const fn = src.slice(start, src.indexOf("\n}\n", start));
    expect(fn).toMatch(/mustRead\(p, "งวดเงินเดือน"\)/);
    expect(fn).toMatch(/mustRead\(it, "รายการเงินเดือนของงวด"\)/);
    expect(fn).not.toMatch(/\.data \?\?/);
    expect(fn).not.toMatch(/p\.data/);
  });

  it("PeriodTab: load() มี .catch → LoadError · โหลดงวดเดิมพลาดไม่ล้างตารางที่กรอกค้าง", () => {
    const src = code("app/(app)/payroll/_components/PeriodTab.tsx");
    const start = src.indexOf("const load = useCallback");
    const load = src.slice(start, src.indexOf("}, [entityId]);", start));
    expect(load).toContain(".catch(");
    expect(load).toContain("setLoadErr(true)");
    // ล้างเฉพาะเมื่อพลาดตอนเปลี่ยนไปงวดอื่น
    expect(load).toMatch(/if \(shownId\.current !== id\) \{[^}]*setDraft\(\{\}\)/);
    expect(src).toMatch(/<LoadError err=\{loadErr\}/);
  });

  it("ตัวบันทึก/ลงบัญชีฝั่ง server จับ throw เป็นข้อความ (ไม่ลงยอด 0 จากรายการที่อ่านไม่ได้)", () => {
    const src = code("app/(app)/payroll/actions.ts");
    const calls = src.split("getPeriodDetail(entity, periodId)").length - 1;
    expect(calls).toBe(2);
    for (const fn of ["savePeriodLinesAction", "postPayrollAction"]) {
      const s = src.indexOf(`export async function ${fn}(`);
      const body = src.slice(s, src.indexOf("\n}\n", s));
      expect(body).toMatch(/try \{[\s\S]*getPeriodDetail\(entity, periodId\)[\s\S]*\} catch \(e\) \{\s*return fail\(/);
    }
  });
});

describe("D226 B8 แถบเหลืองงวดที่ล็อก บอกสถานะจริง", () => {
  it("ลงครบ ≠ บางส่วน · ร่างไม่มีแถบ", () => {
    expect(lockedBannerText("draft")).toBeNull();
    expect(lockedBannerText("partial")).toContain("ลงบัญชีไปแล้วบางส่วน");
    expect(lockedBannerText("posted")).toContain("ลงบัญชีครบทุกขาแล้ว");
    expect(lockedBannerText("posted")).not.toContain("บางส่วน");
  });
  it("จอใช้ตัวตัดสินนี้ ไม่เขียนประโยคเอง", () => {
    const src = readFileSync("app/(app)/payroll/_components/PeriodTab.tsx", "utf8");
    expect(src).toContain("lockedBannerText(period.status)");
    expect(src).not.toMatch(/>\s*งวดนี้ลงบัญชีไปแล้วบางส่วน/);
  });
});

describe("D226 B7 เปิดงวดแล้วไม่แวบ \"ยังไม่มีพนักงาน\" ก่อนอ่านเสร็จ", () => {
  const src = readFileSync("app/(app)/payroll/_components/PeriodTab.tsx", "utf8");
  it("มีงวดให้เปิด = กำลังอ่านตั้งแต่ render แรก · ฟอร์มเริ่มจากงวดนั้น", () => {
    expect(src).toContain("useState(Boolean(periods[0]?.periodId))");
    expect(src).toContain("useState(periods[0]?.month ?? now.getMonth() + 1)");
  });
  it("ระหว่างอ่าน ปุ่มคำนวณ & บันทึก / พิมพ์ กดไม่ได้", () => {
    expect(src).toContain("disabled={loading || locked || !rates || items.length === 0}");
    expect(src).toContain("disabled={loading || items.length === 0}");
  });
});
