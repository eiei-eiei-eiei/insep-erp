import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

/** D237 — ช่องพิมพ์ค้นทุกช่องมี × ล้างข้อความ (มาจากตัวกลาง) · เทสอ่านซอร์ส: ตัดคอมเมนต์ก่อนตรวจ (D92/D95) */
const read = (p: string) => fs.readFileSync(path.join(process.cwd(), p), "utf8");
const code = (p: string) =>
  read(p)
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:"'`])\/\/.*$/gm, "$1");
const walk = (dir: string): string[] =>
  fs.readdirSync(path.join(process.cwd(), dir), { withFileTypes: true }).flatMap((e) => {
    const p = `${dir}/${e.name}`;
    if (e.isDirectory()) return walk(p);
    return /\.tsx$/.test(e.name) && !/\.test\.tsx$/.test(e.name) ? [p] : [];
  });
const files = [...walk("app"), ...walk("lib")];
const ui = code("lib/shared/ui.tsx");
const fn = (name: string, next: string) => ui.slice(ui.indexOf(`export function ${name}(`), ui.indexOf(next, ui.indexOf(`export function ${name}(`)));

describe("D237 — ปุ่ม × ล้างข้อความ", () => {
  it("ตัวกลางทั้ง 3 (Combobox · SuggestInput · SearchInput) วาด × เฉพาะตอนมีข้อความ และเว้นที่ให้ ×", () => {
    for (const s of [fn("Combobox", "export type SuggestOption"), fn("SuggestInput", "export function SaveButton"), fn("SearchInput", "export function Combobox")]) {
      expect(s).toContain("{showClear && <ClearBtn");
      expect(s).toContain("showClear ? CLEAR_PAD");
      expect(s).toContain("group/clr relative");
    }
  });

  it("× ไม่แย่งลำดับ Tab · ไม่ส่งฟอร์ม · ไม่ดึงโฟกัสออกจากช่อง (รายการจะปิดก่อน click)", () => {
    const b = ui.slice(ui.indexOf("function ClearBtn("), ui.indexOf("export function SearchInput("));
    expect(b).toContain('type="button"');
    expect(b).toContain("tabIndex={-1}");
    expect(b).toContain("onMouseDown={(e) => e.preventDefault()}");
    expect(b).toContain("pointer-coarse:h-11 pointer-coarse:w-11");
  });

  it("🚨 Combobox: ล้างแล้วค่าที่เลือกต้องว่างจริง ไม่ใช่แค่ข้อความบนจอหาย", () => {
    const s = fn("Combobox", "export type SuggestOption");
    const from = s.indexOf("function clear()");
    const clear = s.slice(from, s.indexOf("return (", from));
    expect(clear).toContain('onChange("")');
    // โฟกัสก่อนตั้งสถานะ — onFocus เรียก openList ที่ไฮไลต์ค่าเก่า
    expect(clear.indexOf("focus()")).toBeLessThan(clear.indexOf("setHi(0)"));
  });

  it("ไม่มี <datalist> ของเบราว์เซอร์เหลือ (ไม่มี × · หน้าตาไม่ตามธีม) — ใช้ SuggestInput", () => {
    expect(files.filter((f) => code(f).includes("<datalist"))).toEqual([]);
  });

  it("ช่องค้น (placeholder/aria-label ขึ้นต้น 'ค้น') ใช้ SearchInput ไม่ใช่ TextInput/<input> เปล่า", () => {
    const bad = files.filter((f) => /<(TextInput|input)\b(?:(?!\/>)[\s\S])*?(placeholder|aria-label)="ค้น/.test(code(f)));
    expect(bad).toEqual([]);
  });

  it("ล้างวัตถุดิบด้วย × แล้วเหลือจำนวนไว้ = บันทึกไม่ได้ (เดิมแถวนั้นถูกข้ามเงียบ ๆ)", () => {
    const ferment = code("app/(app)/production/_components/FermentTab.tsx");
    expect(ferment).toContain("rows.some((r) => !r.material_id && r.amount)");
    expect(ferment).toContain("validRows.length === 0 || noMaterial}");
    expect(code("app/(app)/production/_components/RedistillTab.tsx")).toMatch(/onClick=\{saveRound\} disabled=\{noMaterial\}/);
  });
});
