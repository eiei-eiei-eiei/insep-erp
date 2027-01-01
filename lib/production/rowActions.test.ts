import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ROLES, can } from "@/lib/shared/roles";
import {
  FROM_REDISTILL, deleteOnlyActions, diluteRowActions, logRowActions, prodReadOnlyText, redistillRoundActions, reopenBatchState,
} from "./rowActions";

/** D244 รอบ 3 — ปุ่มต่อรายการของผลิต: ตัดสินที่เดียว ใช้ทั้งตารางจอคอม · ปัด · ⋮ */
const DIR = "app/(app)/production/_components";
const src = (f: string) => readFileSync(`${DIR}/${f}`, "utf8");
/** ตัดคอมเมนต์ก่อนตรวจ — คำในคอมเมนต์ไม่ใช่โค้ด (D92/D95) */
const code = (f: string) => src(f).replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

describe("สิทธิ์ของคนที่ล็อกอิน — ไล่ครบทุกบทบาท", () => {
  it.each([...ROLES])("%s", (role) => {
    const w = can(role, "prod.write");
    const m = can(role, "prod.config");
    for (const l of [logRowActions(w), diluteRowActions({}, w), diluteRowActions({ redistill_lot: "R1" }, w), deleteOnlyActions(w), redistillRoundActions(false, w)])
      expect(l.length > 0).toBe(w);
    expect(prodReadOnlyText(w) === null).toBe(w);
    const re = reopenBatchState(w, m);
    if (!w) expect(re).toBeNull();
    else expect(re!.reason === null).toBe(m);
  });
  it("มีครบทั้ง 3 ระดับจริง (เทสข้างบนไม่ผ่านลอย ๆ)", () => {
    const of = (r: (typeof ROLES)[number]) => `${can(r, "prod.write")}/${can(r, "prod.config")}`;
    expect([of("main"), of("general_staff"), of("viewer")]).toEqual(["true/true", "true/false", "false/false"]);
  });
  it("ประโยคบอกชื่อบทบาทจริง ไม่ใช่ชื่อในโค้ด", () => {
    expect(prodReadOnlyText(false)).toMatch(/^ดูได้อย่างเดียว — .*เจ้าของกิจการ/);
    expect(reopenBatchState(true, false)!.reason).toContain("เจ้าของกิจการ");
  });
});

describe("รายการที่ทำไม่ได้เพราะสถานะ", () => {
  it("แถวจากล็อตกลั่นซ้ำ = ปุ่มเทาทั้งคู่ + บอกแท็บที่ต้องไป · แถวปกติกดได้", () => {
    expect(diluteRowActions({ redistill_lot: "R1" }, true).map((a) => a.reason)).toEqual([FROM_REDISTILL, FROM_REDISTILL]);
    expect(diluteRowActions({ redistill_lot: null }, true).map((a) => a.reason)).toEqual([null, null]);
  });
  it("ล็อตที่ปิดแล้วไม่มีปุ่มแก้รอบ · ลบอยู่ท้ายและเป็นปุ่มอันตรายเสมอ", () => {
    expect(redistillRoundActions(true, true)).toEqual([]);
    expect(logRowActions(true).at(-1)).toMatchObject({ key: "delete", tone: "danger" });
  });
});

describe("จอใช้ตัวตัดสินนี้จริง", () => {
  const TABS = ["MaterialTab", "FermentTab", "MonitorTab", "DistillTab", "RedistillTab", "DiluteTab", "DrawTab", "ProductTab", "BoardTab"];
  it.each(TABS)("%s รับ canWrite จาก ProductionApp", (t) => {
    expect(code("ProductionApp.tsx")).toMatch(new RegExp(`<${t}[^>]*canWrite=\\{canWrite\\}`));
    expect(code(`${t}.tsx`)).toMatch(/canWrite/);
  });
  it("ปุ่มบันทึกทุกปุ่มอยู่หลังการเช็คสิทธิ์ — แท็บใหม่ที่มี <SaveButton ต้องรู้จัก canWrite", () => {
    const bad = readdirSync(DIR).filter((f) => f.endsWith(".tsx") && code(f).includes("<SaveButton") && !code(f).includes("canWrite"));
    expect(bad).toEqual([]);
  });
  it("ปุ่มลบ/แก้ต่อแถวมาจาก lib ไม่ใช่เขียนเองในแท็บ", () => {
    // D251 — ค่าติดตามหมักอยู่ในไฟล์ hook ที่แท็บเรียกใช้
    const at = (t: string) => (t === "MonitorTab" ? "useMonitor.tsx" : `${t}.tsx`);
    for (const t of TABS.filter((x) => x !== "BoardTab")) expect(code(at(t)), t).toMatch(/(logRowActions|diluteRowActions|deleteOnlyActions|redistillRoundActions)\(/);
    expect(code("MonitorTab.tsx")).toContain("useReadings(batch, canWrite)");
  });
  it("D251 — ไฟล์หน้าตามือถือ (*Phone.tsx) แค่วาง: ไม่เรียก action เอง · รู้จัก canWrite ถ้ามีปุ่มเขียน", () => {
    const phones = readdirSync(DIR).filter((f) => f.endsWith("Phone.tsx"));
    expect(phones.length).toBeGreaterThan(0);
    for (const f of phones) expect(code(f), f).not.toMatch(/from "\.\.\/(excise-)?actions"/);
    // หน้าที่ไม่มีการเขียนเลย (ประวัติ/เทียบ = เลือกมาดู) ไม่ต้องรู้จัก canWrite — พิสูจน์จากไม่มีตัวบันทึกในแท็บ
    const readOnly = phones.filter((f) => !/useSaver\(|useBoard\(|useReadings\(/.test(code(f.replace("Phone", "Tab"))));
    // รายงาน ภส.: ปุ่มเขียนมีแค่ปิดเดือน ตัดสินด้วย mayClose (prod.config) ไม่ใช่ canWrite
    expect(readOnly).toEqual(["ExcisePhone.tsx", "HistoryPhone.tsx"]);
    expect(code("ExcisePhone.tsx")).toContain("!f.mayClose ?");
    for (const f of phones.filter((x) => !readOnly.includes(x) && /tone="primary"/.test(code(x)))) expect(code(f), f).toContain("canWrite");
  });
});
