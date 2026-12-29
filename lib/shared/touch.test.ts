import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { touchTitleOf } from "./touchTitle";

/** จอสัมผัส (D173 เฟส 3) — ปุ่มใหญ่พอให้แตะ + ข้อความใน title มองเห็นได้ */

const read = (p: string) => fs.readFileSync(path.join(process.cwd(), p), "utf8");
const n = (tag: string, title: string | null = null, extra: { disabled?: boolean; role?: string } = {}) => ({ tag, title, ...extra });

describe("touchTitleOf — แตะแล้วควรโชว์ title ไหม", () => {
  it("ป้ายธรรมดาที่มี title → โชว์", () => {
    expect(touchTitleOf([n("SPAN", "ลบไม่ได้เพราะมีบิลใช้อยู่"), n("TD"), n("TR")])).toBe("ลบไม่ได้เพราะมีบิลใช้อยู่");
  });

  it("title อยู่ที่ตัวครอบ → โชว์ของตัวครอบ", () => {
    expect(touchTitleOf([n("B"), n("DIV", "เปลี่ยนหน่วยได้ที่ส่วนวัตถุดิบ")])).toBe("เปลี่ยนหน่วยได้ที่ส่วนวัตถุดิบ");
  });

  it("🚨 ปุ่มที่กดได้ ไม่ยุ่ง แม้ตัวมันหรือตัวครอบจะมี title", () => {
    expect(touchTitleOf([n("BUTTON", "แก้ไข")])).toBeNull();
    expect(touchTitleOf([n("SPAN"), n("BUTTON"), n("DIV", "คำอธิบายของกล่อง")])).toBeNull();
    expect(touchTitleOf([n("DIV", null, { role: "button" }), n("DIV", "x")])).toBeNull();
  });

  it("ลิงก์ · ช่องกรอก · label ไม่ยุ่ง", () => {
    for (const tag of ["A", "INPUT", "SELECT", "TEXTAREA", "LABEL", "SUMMARY"]) {
      expect(touchTitleOf([n(tag, "t")])).toBeNull();
    }
  });

  it("ปุ่ม disabled ที่มี title → โชว์ (ถ้าเบราว์เซอร์ส่ง click มา)", () => {
    expect(touchTitleOf([n("BUTTON", "ต้องเลือกลูกค้าก่อน", { disabled: true })])).toBe("ต้องเลือกลูกค้าก่อน");
  });

  it("ไม่มี title เลย / title ว่าง → ไม่โชว์", () => {
    expect(touchTitleOf([n("SPAN"), n("DIV", "  ")])).toBeNull();
    expect(touchTitleOf([])).toBeNull();
  });
});

describe("กติกาจอสัมผัสที่ล็อกจากซอร์ส", () => {
  const css = read("app/globals.css");
  const block = css.slice(css.indexOf("@media (pointer: coarse)"));

  it("ปุ่มบนจอสัมผัสสูง/กว้างอย่างน้อย 32px — เฉพาะ pointer: coarse", () => {
    const rule = block.slice(0, block.indexOf("}") + 1);
    expect(rule).toContain("button:not([data-help])");
    expect(rule).toContain("min-height: 2rem");
    expect(rule).toContain("min-width: 2rem");
  });

  it("กฎอยู่ใน @layer base (คลาส Tailwind ต้องทับได้ — นอก layer จะชนะ min-h-[44px] ของ RowBtn)", () => {
    const before = css.slice(0, css.indexOf("@media (pointer: coarse)"));
    const lastLayer = before.lastIndexOf("@layer base");
    expect(lastLayer).toBeGreaterThan(-1);
    // ระหว่าง @layer base กับ @media ต้องไม่มีปีกกาปิดของ layer
    expect(before.slice(lastLayer)).not.toContain("}");
  });

  it("ไม่ขยายพื้นที่แตะด้วย ::after แบบ global (ล้นกรอบ overflow-x-auto → เลื่อนขึ้นลงได้)", () => {
    expect(css).not.toMatch(/button[^{]*::after\s*\{/);
  });

  it("TouchTitles ทำงานเฉพาะ pointer: coarse และถูกติดตั้งใน layout ของแอป", () => {
    const src = read("lib/shared/touchTitle.tsx");
    expect(src).toContain('matchMedia?.("(pointer: coarse)")');
    expect(read("app/(app)/layout.tsx")).toContain("<TouchTitles />");
  });
});

// ── D229: จุดกดบนจอสัมผัส 44×44 ผ่านตัวกลาง (pointer-coarse:) ──────────────────
/** ตัดคอมเมนต์ทิ้งก่อนตรวจ — เทสต้องดูโค้ดจริง ไม่ใช่คำในคอมเมนต์ (D92/D95) */
const code = (p: string) =>
  read(p)
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:"'`])\/\/.*$/gm, "$1");
/** เนื้อของแท็ก `<tag …>` ทุกตัว (ถึง `>` ตัวแรกนอกวงเล็บปีกกา — ข้าม => ใน onChange) */
const tagsOf = (src: string, open: string) => {
  const out: string[] = [];
  let i = src.indexOf(open);
  while (i >= 0) {
    let j = i + open.length;
    let depth = 0;
    for (; j < src.length; j++) {
      const ch = src[j];
      if (ch === "{") depth++;
      else if (ch === "}") depth--;
      else if (ch === ">" && depth === 0) break;
    }
    out.push(src.slice(i, j + 1));
    i = src.indexOf(open, j);
  }
  return out;
};
/** คลาส 44 ที่ไม่มี prefix = จอคอมบวมด้วย */
const BARE_44 = /(^|[\s"`])min-h-\[44px\]/;

describe("D229 — ตัวกลางได้ 44px เฉพาะจอสัมผัส (จอคอมไม่เปลี่ยน)", () => {
  const page = code("lib/shared/page.tsx");
  const ui = code("lib/shared/ui.tsx");
  const sizeOf = (k: "md" | "sm") => page.match(new RegExp(`\\n\\s*${k}: "([^"]*)"`))?.[1] ?? "";

  it("Button md/sm: 44 ผ่าน pointer-coarse: · ไม่มี 44 เปล่า · ไม่ตามความกว้างจอ (sm:min-h-0)", () => {
    for (const k of ["md", "sm"] as const) {
      const cls = sizeOf(k);
      expect(cls, k).toContain("pointer-coarse:min-h-[44px]");
      expect(cls, k).not.toMatch(BARE_44);
      expect(cls, k).not.toContain("sm:min-h-0");
    }
    expect(sizeOf("sm")).toContain("pointer-coarse:min-w-[44px]");
    // จอคอม: md ยังเป็น py-2 ทุกความกว้าง (เดิม sm:py-2)
    expect(sizeOf("md")).toMatch(/(^|\s)py-2(\s|$)/);
  });

  it("RowBtn ได้ 44 จาก BTN_SIZE.sm ไม่เขียนเอง · IconBtn 44×44 บนจอสัมผัส", () => {
    const row = ui.slice(ui.indexOf("export function RowBtn"), ui.indexOf("export function IconBtn"));
    expect(row).toContain("${BTN_SIZE.sm}");
    expect(row).not.toMatch(BARE_44);
    expect(row).not.toContain("sm:min-h-0");
    const icon = ui.slice(ui.indexOf("export function IconBtn"), ui.indexOf("export const TOUCH_44"));
    expect(icon).toContain("pointer-coarse:h-11 pointer-coarse:w-11");
  });

  it("TOUCH_44 = min-h/min-w 44 เฉพาะ pointer-coarse และ TextBtn/ปุ่มสลับใช้ตัวนี้", () => {
    expect(ui).toContain('export const TOUCH_44 = "pointer-coarse:min-h-[44px] pointer-coarse:min-w-[44px]"');
    const text = ui.slice(ui.indexOf("export function TextBtn"), ui.indexOf("export type TextBtnTone"));
    expect(text).toContain("${TOUCH_44}");
    expect(ui).toMatch(/export const toggleCls = [\s\S]{0,200}\$\{TOUCH_44\}/);
  });

  it("ช่องพิมพ์/select (inputCls) สูง 44 บนจอสัมผัส · ตัวเลือกใน SuggestInput/Select ลอยตามนิ้ว", () => {
    const input = ui.match(/const inputCls =\s*"([^"]*)"/)?.[1] ?? "";
    expect(input).toContain("pointer-coarse:min-h-[44px]");
    expect(input).not.toMatch(BARE_44);
    expect(ui).not.toContain("sm:min-h-0");
  });

  it("แท็บโมดูล · ปุ่ม ✕ ป๊อปอัพ · ปุ่มยกเลิกป๊อปอัพ · ลบในการ์ดตั้งค่า · ⓘ · ตัวเลือกช่วงเวลา", () => {
    const tabs = page.slice(page.indexOf("export function ModuleTabs"), page.indexOf("export function Button"));
    expect(tabs).toContain("pointer-coarse:min-h-[44px]");
    const modal = code("lib/shared/modal.tsx");
    expect(modal).toContain("pointer-coarse:h-11 pointer-coarse:w-11");
    expect(modal).not.toContain("sm:min-h-0");
    expect(code("lib/shared/settings.tsx")).toContain("pointer-coarse:h-11 pointer-coarse:w-11");
    // ⓘ ตัวเล็ก 20px · พื้นที่แตะ ::before -inset-3 = 44 (::before ของตัวเอง ไม่ใช่ ::after global — D173)
    expect(code("lib/shared/help.tsx")).toContain("pointer-coarse:before:-inset-3");
    const period = code("lib/shared/periodPicker.tsx");
    expect(period).toContain('toggleCls("chip", on)');
    expect(period.match(/const arrow = `[^`]*\$\{TOUCH_44\}`/g)?.length).toBe(2);
  });

  it("แถบบน: ปุ่มโหมด/ออกจากระบบ/ตัวเลือกกิจการ สูง 44 บนจอสัมผัส", () => {
    expect(code("app/(app)/_components/ModeToggle.tsx")).toContain("pointer-coarse:h-11 pointer-coarse:w-11");
    expect(code("app/(app)/_components/nav.tsx")).toMatch(/aria-label="ออกจากระบบ"[\s\S]{0,80}pointer-coarse:h-11 pointer-coarse:w-11/);
    expect(code("app/(app)/_components/EntitySwitcher.tsx")).toContain("pointer-coarse:h-11");
  });

  it("แท็บ /platform: 44 บนจอสัมผัส · จอคอม py-1.5 ทุกความกว้าง (เลิก 44 ตามความกว้าง < sm)", () => {
    const tabs = code("app/(platform)/_components/platform-tabs.tsx");
    expect(tabs).toContain("pointer-coarse:min-h-[44px]");
    expect(tabs).toMatch(/className=\{`rounded px-3 py-1\.5 /);
    expect(tabs).not.toMatch(BARE_44);
    expect(tabs).not.toContain("leading-[44px]");
  });

  it("globals.css: ช่องติ๊ก/radio 20px + label ที่ครอบสูง ≥ 44 — อยู่ใน @media (pointer: coarse) ของ layer base", () => {
    const css = read("app/globals.css");
    const block = css.slice(css.indexOf("@media (pointer: coarse)"));
    const end = block.indexOf("\n  }\n}") > 0 ? block.indexOf("\n  }\n}") : block.indexOf("\r\n  }\r\n}");
    const media = block.slice(0, end);
    expect(media).toMatch(/input\[type="checkbox"\],\s*input\[type="radio"\]\s*\{\s*width: 1\.25rem;\s*height: 1\.25rem;/);
    expect(media).toMatch(/label:has\(> input\[type="checkbox"\]\),\s*label:has\(> input\[type="radio"\]\)\s*\{[^}]*min-height: 44px;/);
  });

  it("ช่องติ๊กในตาราง = CellCheck (label ไม่มีคลาสจอคอม + กว้าง 44 บนจอสัมผัส) · ไม่มี <td><input checkbox> เปล่า", () => {
    const cell = ui.slice(ui.indexOf("export function CellCheck"), ui.indexOf("export function TextBtn"));
    expect(cell).toContain('<label className="pointer-coarse:min-w-[44px] pointer-coarse:justify-center">');
    expect(cell).toContain('type = "checkbox",'); // ค่าตั้งต้น = ช่องติ๊ก · radio ต้องส่งเอง
    expect(cell).toContain('<input type={type} {...props} />');
    for (const f of ["app/(app)/accounting/_components/HistoryTab.tsx", "app/(app)/accounting/_components/AdvanceCard.tsx"]) {
      const src = code(f);
      expect(src, f).not.toMatch(/<t[dh][^>]*>\s*<input type="checkbox"/);
      expect(src.match(/<CellCheck /g)?.length, f).toBe(2);
    }
  });

  it("ช่องพิมพ์ที่เขียนคลาสเอง (ไม่ผ่าน inputCls) ก็สูง 44 บนจอสัมผัส", () => {
    // ★ เมนูข้างของหน้าตั้งค่า (แท็บเล็ต) — ดร็อปดาวน์จอเล็กไม่มีแล้ว ใช้แถบล่าง (D246) · inputCls ของการ์ดตั้งค่า · ช่องหมวดบิล · ช่องจำนวนขาย · หน้าล็อกอิน
    const tabs = code("app/(app)/settings/_components/settings-tabs.tsx");
    expect(tabs.match(/pointer-coarse:min-h-\[44px\]/g)?.length).toBe(1);
    expect(tabs).not.toContain("<select");
    const st = code("lib/shared/settings.tsx");
    expect(st.match(/const inputCls =\s*"([^"]*)"/)?.[1]).toContain("pointer-coarse:min-h-[44px]");
    expect(st).toMatch(/text-left text-sm transition pointer-coarse:min-h-\[44px\]/);
    // D237 — ช่องหมวดของหน้าบันทึกบิล + ช่องรหัสสินค้าของเมนูขาย ย้ายไป SuggestInput (inputCls) แล้ว จึงออกจากลิสต์นี้
    for (const f of [
      "app/(app)/sales/_components/PosTab.tsx",
      "app/(app)/sales/_components/QuotationTab.tsx",
      "app/(auth)/login/LoginForm.tsx",
      "app/(auth)/change-password/page.tsx",
    ]) {
      const raw = tagsOf(code(f), "<input").filter((t) => /className=/.test(t) && !/type="(checkbox|radio|file|hidden)"/.test(t));
      expect(raw.length, f).toBeGreaterThan(0);
      for (const t of raw) expect(t, f).toContain("pointer-coarse:min-h-[44px]");
    }
  });
});

describe("D229 — ไม่มีปุ่ม 44 แบบ 'ตามความกว้างจอ' (sm:min-h-0) หลงเหลือ นอกไฟล์ที่รอรอบตาม", () => {
  /**
   * 🍸 บาร์รอ D231 (เซสชันบาร์ย้ายเอง) · /platform ย้ายแล้ว (รอบตาม D229) — ย้ายแล้วลบออกจากลิสต์ (ลิสต์ยาวขึ้น = แดง)
   * ★ ห้ามเติมไฟล์ใหม่เข้าลิสต์ — ปุ่มใหม่ใช้ Button/RowBtn/TextBtn/ToggleChip ที่ได้ 44 บนจอสัมผัสเอง
   */
  const PENDING = new Set<string>([]); // ว่าง = ย้ายครบ (D231 + รอบตาม D229 · 2026-12-24)
  const walk = (dir: string): string[] =>
    fs.readdirSync(path.join(process.cwd(), dir), { withFileTypes: true }).flatMap((e) => {
      const p = `${dir}/${e.name}`;
      if (e.isDirectory()) return e.name === "node_modules" ? [] : walk(p);
      return /\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) ? [p] : [];
    });

  it("ไฟล์ที่ยังใช้ sm:min-h-0 ในโค้ด = เฉพาะลิสต์รอรอบตาม", () => {
    const hits = [...walk("app"), ...walk("lib")].filter((f) => code(f).includes("sm:min-h-0"));
    expect(hits.filter((f) => !PENDING.has(f))).toEqual([]);
  });
});

describe("D229 — ปุ่มเขียนเองนอกบาร์ย้ายไปตัวกลางแล้ว (ไม่กลับไปเขียนคลาสสีเอง)", () => {
  const MIGRATED = [
    "app/(app)/accounting/_components/EntryTab.tsx",
    "app/(app)/accounting/_components/WhtBaseField.tsx",
    "app/(app)/accounting/_components/VatModeCard.tsx",
    "app/(app)/accounting/_components/AccountingApp.tsx",
    // D230 — ค้นบิล + ลูกหนี้-เจ้าหนี้ (หน้าที่ปุ่มล็อกบิลระบบอยู่)
    "app/(app)/accounting/_components/BillsTab.tsx",
    "app/(app)/accounting/_components/ApArTab.tsx",
    "app/(app)/sales/_components/PosTab.tsx",
    "app/(app)/sales/_components/OrdersTab.tsx",
    "app/(app)/sales/_components/WarehouseTab.tsx",
    "app/(app)/sales/_components/QuotationTab.tsx",
    "app/(app)/production/_components/MaterialTab.tsx",
    "app/(app)/production/_components/DiluteTab.tsx",
    "app/(app)/production/_components/DrawTab.tsx",
    "app/(app)/production/_components/MonitorTab.tsx",
    "app/(app)/production/_components/FermentTab.tsx",
    "app/(app)/production/_components/DistillTab.tsx",
    "app/(app)/production/_components/HistoryTab.tsx",
    "app/(app)/payroll/_components/ConfigTab.tsx",
    "app/(app)/payroll/_components/PeriodTab.tsx",
    "app/(app)/settings/_components/AppDisplayCard.tsx",
    // D231 — บาร์ 11 ไฟล์ (ปุ่มเขียนเองทั้งหมด → TextBtn tone="inherit" คงคลาสเดิม ⇒ จอคอมไม่เปลี่ยน · จอสัมผัสได้ 44)
    "app/(app)/bar/_components/PosTab.tsx",
    "app/(app)/bar/_components/PosParts.tsx",
    "app/(app)/bar/_components/PosPhone.tsx",
    "app/(app)/bar/_components/PosSheets.tsx",
    "app/(app)/bar/_components/PosNotes.tsx",
    "app/(app)/bar/_components/PosDialogs.tsx",
    "app/(app)/bar/_components/StockTab.tsx",
    "app/(app)/bar/_components/MenuTab.tsx",
    "app/(app)/bar/_components/HistoryTab.tsx",
    "app/(app)/bar/_components/CustomerTab.tsx",
    "app/(app)/bar/_components/DashboardTab.tsx",
    "app/(app)/bar/_components/LabTab.tsx",
    "app/(app)/bar/_components/BilledLines.tsx",
    "app/(app)/bar/_components/MenuOrderEditor.tsx",
    "app/(app)/bar/_components/QuickPickSettings.tsx",
    "app/(app)/bar/_components/RecipeEditor.tsx",
    // รอบตาม D229 (2026-12-23) — ค้นบิล/ลูกหนี้ย้ายใน D230 แล้ว · /platform · ปุ่มตัวหนังสือที่หลงเหลือ
    "app/(app)/accounting/_components/BillsTab.tsx",
    "app/(app)/accounting/_components/ApArTab.tsx",
    "app/(app)/accounting/_components/AdvanceCard.tsx",
    "app/(app)/payroll/_components/EmployeesTab.tsx",
    "app/(platform)/_components/platform-tabs.tsx",
    "app/(platform)/platform/_components/platform-manager.tsx",
    "app/(platform)/platform/billing/_components/billing-manager.tsx",
    "app/(platform)/platform/connector/_components/connector-manager.tsx",
    "app/(app)/sales/_components/InstallmentEditor.tsx",
  ];
  const buttonTags = (src: string) => tagsOf(src, "<button");

  it.each(MIGRATED.filter((f) => f.includes("/bar/")))("D231 %s — ไม่มี <button> เขียนเองเหลือเลย (ทุกปุ่มผ่าน TextBtn/ตัวกลาง)", (f) => {
    expect(buttonTags(code(f))).toEqual([]);
  });

  it.each(MIGRATED)("%s — ไม่มี <button> ที่เป็นปุ่มตัวหนังสือ/ปุ่มสลับเขียนเอง", (f) => {
    const bad = buttonTags(code(f)).filter((t) =>
      /hover:underline|text-crit hover:text-crit|text-muted hover:text-ink|aria-pressed|bg-brand-soft text-brand|bg-warn-bg text-warn/.test(t),
    );
    expect(bad).toEqual([]);
  });
});

describe("D229 รอบตาม — ปุ่มเล็กเขียนเอง (h-6/7/8 · py-0.5 · hover:text-crit) ต้องมี pointer-coarse: ทั้ง repo", () => {
  /**
   * ลิสต์ห้ามของ MIGRATED ดูแค่คลาสสี/ขีดเส้นใต้ — ปุ่มแถวตัวแก้งวดขาย ("รวม" · ✕ · "ปรับงวดสุดท้ายให้ครบ") หลุดไปเพราะเป็น
   * `text-faint hover:text-ink` + `px-1.5 py-0.5` · ตัวนี้จับจาก "ขนาดเล็ก" แทน: ปุ่มที่ตั้งสูงเล็กเอง ต้องบอกขนาดจอสัมผัสเอง
   * (`pointer-coarse:`) หรือย้ายไป TextBtn/IconBtn/ToggleChip
   * 🍸 WAIT = ไฟล์ที่ยังรอย้าย (จำนวนปุ่มตอนนี้) — ย้ายแล้วลด/ลบออก · ห้ามเติมไฟล์ใหม่ · จำนวนห้ามเพิ่ม
   */
  // ★ ว่างแล้ว (D233 ย้ายการ์ดผังบิลบาร์ตัวสุดท้าย) — คงชนิด Record ไว้ ไม่งั้น {} ว่างทำให้ WAIT[f] เป็น never (tsc ฟ้อง)
  const WAIT: Record<string, number> = {};
  const SMALL = /\bh-[678]\b|\bpy-0\.5\b|hover:text-crit/;
  const walk = (dir: string): string[] =>
    fs.readdirSync(path.join(process.cwd(), dir), { withFileTypes: true }).flatMap((e) => {
      const p = `${dir}/${e.name}`;
      if (e.isDirectory()) return e.name === "node_modules" ? [] : walk(p);
      return /\.tsx$/.test(e.name) && !/\.test\.tsx$/.test(e.name) ? [p] : [];
    });
  const smallOf = (src: string) => tagsOf(src, "<button").filter((t) => SMALL.test(t) && !/pointer-coarse:/.test(t));

  it("นอกลิสต์รอ = 0 ปุ่ม · ในลิสต์รอ ไม่เกินจำนวนเดิม", () => {
    const over: string[] = [];
    for (const f of [...walk("app"), ...walk("lib")]) {
      const n = smallOf(code(f)).length;
      if (n > (WAIT[f] ?? 0)) over.push(`${f}: ${n}`);
    }
    expect(over).toEqual([]);
  });

  it("ตัวจับทำงานจริง — ปุ่มแถวตัวแก้งวดแบบเดิม (ก่อนรอบตาม) ถูกจับ · แบบที่มี pointer-coarse: ไม่ถูกจับ", () => {
    const oldRow = '<button type="button" onClick={() => remove(i)} className="rounded border border-line px-1.5 py-0.5 text-faint hover:text-crit">✕</button>';
    const iconBtn = '<button className="grid h-8 w-8 place-items-center rounded pointer-coarse:h-11 pointer-coarse:w-11">x</button>';
    expect(smallOf(oldRow)).toHaveLength(1);
    expect(smallOf(iconBtn)).toHaveLength(0);
  });

  it("ตัวแก้งวดขาย: ปุ่มแถวเป็น TextBtn · วงกลมส่งของเป็น CellCheck type=radio (ไม่มี <button>/<input radio> เขียนเอง)", () => {
    const src = code("app/(app)/sales/_components/InstallmentEditor.tsx");
    expect(src).not.toContain("<button");
    expect(src).toMatch(/<CellCheck\s+type="radio"/);
    expect(tagsOf(src, "<input").filter((t) => /type="radio"/.test(t))).toEqual([]);
  });
});
