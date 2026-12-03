import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";

/**
 * D201 — กันถอยหลัง: ทุกหน้าที่ "ดูข้อมูลตามช่วงเวลา" ใช้ตัวเลือกกลางตัวเดียว
 * ★ อ่านโค้ดจริง (ตัดคอมเมนต์ทิ้งก่อน) ไม่ใช่คำในคอมเมนต์ (บทเรียน D92/D95)
 */
const code = (p: string) =>
  readFileSync(p, "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:])\/\/.*$/gm, "$1")
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, "");

const PAGES = [
  "app/(app)/accounting/_components/BillsTab.tsx",
  "app/(app)/accounting/_components/HistoryTab.tsx",
  "app/(app)/accounting/_components/AccountsTab.tsx",
  "app/(app)/accounting/_components/DashboardTab.tsx",
  "app/(app)/bar/_components/DashboardTab.tsx",
  "app/(app)/bar/_components/HistoryTab.tsx",
  "app/(app)/bar/_components/LabTab.tsx",
  "app/(app)/sales/_components/OrdersTab.tsx",
];

describe("D201 — ตัวเลือกช่วงเวลาแบบเดียวทั้งแอป", () => {
  it.each(PAGES)("%s ใช้ PeriodPicker + usePeriod", (f) => {
    const c = code(f);
    expect(c).toContain("<PeriodPicker");
    expect(c).toContain("usePeriod(");
  });

  it("ไม่มีปุ่ม '3 เดือน' / ปุ่มช่วงสำเร็จรูปชุดเก่า ในหน้าจอ", () => {
    const bad: string[] = [];
    const walk = (d: string) => {
      for (const e of readdirSync(d, { withFileTypes: true })) {
        const q = `${d}/${e.name}`;
        if (e.isDirectory()) walk(q);
        else if (/\.tsx?$/.test(q) && !q.includes(".test.")) {
          const c = code(q);
          if (/["'>]3 เดือน/.test(c) || c.includes("ต้นปีถึงเดือนนี้") || c.includes("STATEMENT_PRESETS") || c.includes("RANGE_LABEL")) bad.push(q);
        }
      }
    };
    walk("app");
    walk("lib");
    expect(bad).toEqual([]);
  });

  it("หัวหน้าบัญชีไม่มีตัวเลือกเดือนที่คุมทุกแท็บแล้ว (ย้ายเข้าแท็บเอกสารสรรพากร)", () => {
    expect(code("app/(app)/accounting/_components/AccountingApp.tsx")).not.toContain('type="month"');
    expect(code("app/(app)/accounting/_components/TaxDocsTab.tsx")).toContain("<MonthStepper");
  });

  it("บาร์มีปุ่ม 'วันนี้' (ผู้ใช้เลือกข้อ 3ข) · หน้าบัญชีไม่มี", () => {
    expect(code("app/(app)/bar/_components/DashboardTab.tsx")).toMatch(/<PeriodPicker[^>]*withDay/);
    expect(code("app/(app)/accounting/_components/BillsTab.tsx")).not.toMatch(/<PeriodPicker[^>]*withDay/);
  });

  it("ค้นบิลบัญชี: ยอดรวมมาจาก server ไม่ได้รวมแถวที่โหลดมาในเบราว์เซอร์", () => {
    const c = code("app/(app)/accounting/_components/BillsTab.tsx");
    expect(c).toContain("data?.totals");
    expect(c).not.toMatch(/billTotals\(shown\)|billTotals\(rows\)/);
  });
});
