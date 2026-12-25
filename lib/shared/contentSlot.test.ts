import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";

const ROOT = path.resolve(__dirname, "../..");
const read = (p: string) => readFileSync(path.join(ROOT, p), "utf8").replace(/\r\n/g, "\n").replace(/\/\*[\s\S]*?\*\//g, " ");

/** D241 — build/lint จับไม่ได้ และโหมด dev ไม่เกิด ⇒ ล็อกที่ซอร์ส */
describe("เนื้อหาหน้าไม่เป็นลูกตรงของ <main> (React error #418)", () => {
  it.each(["app/(app)/layout.tsx", "app/(platform)/layout.tsx"])("%s ผ่าน ContentSlot", (f) => {
    const s = read(f);
    expect(s).toMatch(/<main[^>]*><ContentSlot>\{children\}<\/ContentSlot><\/main>/);
    expect(s).not.toMatch(/<main[^>]*>\s*\{children\}/);
  });
  it("ตัวคั่นต้องเป็น client component — server component หายไปก่อนถึงเบราว์เซอร์ = ไม่คั่นอะไร", () => {
    expect(read("lib/shared/contentSlot.tsx").trimStart().startsWith('"use client";')).toBe(true);
  });
});

it("หัวหน้าจอ: กลุ่มขวาหดได้ — ป้ายกิจการชื่อยาวไม่ดันจอ 320px ล้น", () => {
  expect(read("lib/shared/page.tsx")).toContain('className="ml-auto flex min-w-0 flex-wrap items-center gap-2 text-sm"');
});
