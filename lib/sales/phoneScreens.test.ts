import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const DIR = "app/(app)/sales/_components";
const code = (f: string) => readFileSync(`${DIR}/${f}`, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

describe("D251 แอปขายบนมือถือ: สมองเดียว สองหน้าตา", () => {
  const phones = readdirSync(DIR).filter((f) => f.endsWith("Phone.tsx"));
  it("ไฟล์หน้าตามือถือห้ามเรียก action เอง — ไม่งั้นส่งไปบันทึกไม่เหมือนจอคอม", () => {
    expect(phones.length).toBeGreaterThanOrEqual(6);
    for (const f of phones) expect(code(f), f).not.toMatch(/import (?!type)[^;]*from "\.\.\/actions"/);
  });
  it("จอคอมกับมือถือใช้ตัวคิด/บันทึกตัวเดียวกัน", () => {
    for (const [f, hook] of [["PosTab.tsx", "usePosSale"], ["QuotationTab.tsx", "useQuotation"]] as const) {
      expect(code(f).match(new RegExp(`\\b${hook}\\(`, "g")), f).toHaveLength(1);
      expect(code(f), f).not.toMatch(/from "\.\.\/actions"/);
    }
  });
  it("🚨 กล่องถามของหน้าขายอยู่หลังแผ่นรับเงิน — อยู่ก่อน = ถูกแผ่นบัง กดไม่ได้", () => {
    const s = code("PosTab.tsx");
    expect(s.indexOf("<PosPhone")).toBeGreaterThan(0);
    expect(s).toMatch(/<PosPhone[^>]*\/>\{active && p\.confirmNode\}/);
  });
});
