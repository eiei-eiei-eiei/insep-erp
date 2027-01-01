import { describe, expect, it } from "vitest";
import { coverageNote, frozenNets, legsLeft, legsResult, netDiffText, periodDock, periodSaved, periodStep, periodsToPost, prevNote } from "./periodSteps";

const row = (stored: boolean, differs = false) => ({ stored, differs });
const L = (code: string, amount: number, posted = false) => ({ code, name: code.toUpperCase(), amount, posted });

describe("งวดบันทึกครบหรือยัง (D251)", () => {
  it("ทุกคนบันทึกแล้ว ยอดตรง ไม่มีของแก้ค้าง = ครบ", () => {
    expect(periodSaved([row(true), row(true)], false)).toBe(true);
  });
  it("🚨 คนใดคนหนึ่งยังไม่เคยบันทึก · ยอดต่าง · แก้ค้าง · ไม่มีคน = ยังไม่ครบ", () => {
    expect(periodSaved([row(true), row(false)], false)).toBe(false);
    expect(periodSaved([row(true, true)], false)).toBe(false);
    expect(periodSaved([row(true)], true)).toBe(false);
    expect(periodSaved([], false)).toBe(false);
  });
});

describe("ขั้นของงวด", () => {
  it("กรอก → คำนวณ (ตรวจครบ) → ลงบัญชี → ยื่นเอกสาร", () => {
    expect(periodStep("draft", false, false)).toBe(0);
    expect(periodStep("draft", false, true)).toBe(1);
    expect(periodStep("draft", true, false)).toBe(2);
    expect(periodStep("partial", false, false)).toBe(2);
    expect(periodStep("posted", false, false)).toBe(3);
  });
});

describe("แถบขั้นถัดไป", () => {
  const legs = [L("net", 100), L("sso", 10), L("wht", 0)];
  const base = { status: "draft" as const, saved: false, people: 3, checked: 0, legs };
  it("ร่าง: ตรวจไล่ → ตรวจต่อ → คำนวณและบันทึก → ลงบัญชี", () => {
    expect(periodDock(base)).toMatchObject({ kind: "walk", button: "ตรวจไล่ทีละคน" });
    expect(periodDock({ ...base, checked: 1 })).toMatchObject({ kind: "walk", button: "ตรวจต่อ เหลือ 2 คน" });
    expect(periodDock({ ...base, checked: 3 })).toMatchObject({ kind: "save" });
    expect(periodDock({ ...base, saved: true })).toMatchObject({ kind: "post", button: "ลงบัญชี" });
  });
  it("ลงบางส่วน: บอกว่าเหลือขาไหน · ขายอดศูนย์ไม่นับเป็นงานเหลือ", () => {
    const some = [L("net", 100, true), L("sso", 10), L("wht", 0)];
    expect(periodDock({ ...base, status: "partial", legs: some })).toMatchObject({ kind: "rest", note: "เหลือ SSO" });
    expect(legsLeft([L("net", 100, true), L("wht", 0)])).toEqual([]);
    expect(periodDock({ ...base, status: "partial", legs: [L("net", 100, true), L("wht", 0)] })).toMatchObject({ kind: "slips" });
  });
  it("ลงครบ = สลิปทั้งงวด · ไม่มีคนในงวด = ไม่มีแถบ", () => {
    expect(periodDock({ ...base, status: "posted", legs: legs.map((l) => ({ ...l, posted: true })) })).toMatchObject({ kind: "slips" });
    expect(periodDock({ ...base, people: 0 })).toBeNull();
  });
});

describe("เทียบเดือนก่อน — จากค่าที่แช่ไว้เท่านั้น", () => {
  it("แถวที่ยังไม่เคยบันทึก (computed ว่าง) ไม่มีตัวเลขให้เทียบ — ไม่ใช่ 0", () => {
    expect(frozenNets([{ empId: "A", computed: { net: 500 } }, { empId: "B", computed: {} }])).toEqual({ A: 500 });
  });
  it("บอกส่วนต่างพร้อมเครื่องหมาย · เท่าเดิม/ไม่มีของเดิม = ไม่ขึ้น", () => {
    expect(netDiffText(1700, 500)).toBe("+1,200 จากเดือนก่อน");
    expect(netDiffText(499.5, 500)).toBe("−0.5 จากเดือนก่อน");
    expect(netDiffText(500, 500)).toBeNull();
    expect(netDiffText(500, undefined)).toBeNull();
  });
  it("🚨 ไม่มีงวดก่อน กับ อ่านไม่ได้ เป็นคนละประโยค · เทียบได้ = ไม่มีประโยค", () => {
    const n = {};
    expect(prevNote({ state: "none", nets: n })).toMatch(/ไม่มียอด/);
    expect(prevNote({ state: "fail", nets: n })).toMatch(/ไม่สำเร็จ/);
    expect(prevNote({ state: "ok", nets: n })).toBeNull();
    expect(prevNote({ state: "loading", nets: n })).toBeNull();
  });
});

describe("ลงบัญชีหลายขาในปุ่มเดียว", () => {
  it("ครบ = เขียว · บางส่วน = เหลืองพร้อมบอกว่าหยุดที่ไหน · ไม่ได้เลย = แดง", () => {
    expect(legsResult("ลงบัญชี", ["a", "b"], null)).toEqual({ ok: true, text: "ลงบัญชีแล้ว 2 รายการ" });
    expect(legsResult("ลงบัญชี", ["a"], { name: "b", error: "พัง" })).toMatchObject({ ok: true, warn: true });
    expect(legsResult("ลงบัญชี", ["a"], { name: "b", error: "พัง" }).text).toMatch(/เฉพาะ a — หยุดที่ b: พัง/);
    expect(legsResult("ถอน", [], { name: "b", error: "พัง" })).toEqual({ ok: false, text: "พัง" });
  });
  it("ตัวเลขคุม: ตรง · เกิน (ลงซ้ำ) · ขาด", () => {
    const m = (x: number) => String(x);
    expect(coverageNote({ ok: true, diff: 0 }, m)).toBe(" — ตรงกันพอดี");
    expect(coverageNote({ ok: false, diff: 5 }, m)).toMatch(/เกิน 5 .*ลงรายจ่ายซ้ำ/);
    expect(coverageNote({ ok: false, diff: -5 }, m)).toMatch(/ขาด 5 /);
  });
});

describe("เลขแดงหน้างวดจ่าย — งวดที่บันทึกแล้วแต่ยังลงบัญชีไม่ครบ", () => {
  const legs = [
    { code: "net", name: "สุทธิ", amountSource: "net" as const, category: "เงินเดือน" },
    { code: "wht", name: "ภาษี", amountSource: "wht" as const, category: "ภาษี" },
    { code: "old", name: "เลิกใช้", amountSource: "gross" as const, category: "x", active: false },
  ];
  const P = (status: "draft" | "partial" | "posted", ...posted: string[]) => ({ periodId: "A", status, postState: Object.fromEntries(posted.map((c) => [c, { tx: "T" }])) });
  const line = (wht: number) => [{ periodId: "A", gross: 100, net: 100 - wht, sso: 0, ssoEmployer: 0, wht, items: [] }];
  it("ร่างที่บันทึกแล้ว · ลงไปบางส่วน = นับ", () => {
    expect(periodsToPost([P("draft")], line(5), legs)).toBe(1);
    expect(periodsToPost([P("partial", "net")], line(5), legs)).toBe(1);
  });
  it("🚨 ลงครบ · ยังไม่เคยบันทึกยอด · เหลือแต่ขายอดศูนย์ · เหลือแต่ขาที่ปิดใช้ = ไม่นับ (เลขต้องหายได้)", () => {
    expect(periodsToPost([P("posted", "net", "wht")], line(5), legs)).toBe(0);
    expect(periodsToPost([P("draft")], [], legs)).toBe(0);
    expect(periodsToPost([P("partial", "net")], line(0), legs)).toBe(0);
    expect(periodsToPost([P("partial", "net", "wht")], line(5), legs)).toBe(0);
  });
  it("ยอดของงวดอื่นไม่ปนกัน", () => {
    expect(periodsToPost([P("draft"), { ...P("draft"), periodId: "B" }], line(5), legs)).toBe(1);
  });
});
