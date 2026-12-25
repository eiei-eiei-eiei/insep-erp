import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { numText } from "./numText";
import { isAmountField } from "./pageGuards";

/** D238 — ช่องตัวเลข: วางเลขมีลูกน้ำได้ · เข้าช่องแล้วพิมพ์ทับได้เลย */
const read = (p: string) => fs.readFileSync(path.join(process.cwd(), p), "utf8").replace(/\r\n/g, "\n");

describe("numText — ข้อความในช่องตัวเลข", () => {
  it("เลขที่ก๊อปมาจากแอปธนาคาร/Excel", () => {
    expect(numText("1,234.50")).toBe("1234.50");
    expect(numText(" 12,345,678 ")).toBe("12345678");
    expect(numText("฿ 1,050.00")).toBe("1050.00");
    expect(numText("1,050.00 บาท")).toBe("1050.00");
    expect(numText("-1,000")).toBe("-1000");
    expect(numText("1234.50\n")).toBe("1234.50");
  });
  it("ระหว่างพิมพ์ต้องไม่สะดุด (จุด/ลบ/ว่าง/ศูนย์นำ)", () => {
    for (const s of ["", "-", ".", "-.", "0", "0.", "0.03", "12."]) expect(numText(s), s).toBe(s);
  });
  it("🚨 ลูกน้ำผิดตำแหน่งต้องไม่กลายเป็นเลขอื่นเงียบ ๆ", () => {
    for (const s of ["1,5", "1,23", "12,34", "1,2345", "1.234,50", ",123", "1,", "abc", "1 2", "1.2.3"]) expect(numText(s), s).toBeNull();
  });
  it("NumBox ใช้ตัวนี้ตัดสิน", () => {
    const ui = read("lib/shared/ui.tsx");
    const i = ui.indexOf("export function NumBox(");
    expect(ui.slice(i, ui.indexOf("\n}\n", i))).toContain("numText(typed)");
  });
});

describe("เข้าช่องตัวเลข = เลือกเลขเดิมทั้งช่อง", () => {
  it("เฉพาะช่องจำนวน/เงินที่แก้ได้", () => {
    expect(isAmountField({ type: "number" })).toBe(true); // NumInput + ช่องที่เขียน type=number เอง
    expect(isAmountField({ type: "text", inputMode: "decimal" })).toBe(true); // NumBox
    expect(isAmountField({ type: "text", inputMode: "numeric" })).toBe(false); // เลขภาษี
    expect(isAmountField({ type: "tel", inputMode: "tel" })).toBe(false);
    expect(isAmountField({ type: "text", inputMode: "" })).toBe(false);
    expect(isAmountField({ type: "number", readOnly: true })).toBe(false);
    expect(isAmountField({ type: "number", disabled: true })).toBe(false);
  });
  it("สลับหน้าต่างแล้วกลับมาต้องไม่เลือกทับของที่พิมพ์ค้าง · คลิกซ้ำช่องเดิมไม่เลือก", () => {
    const src = read("lib/shared/pageGuardHost.tsx");
    const body = src.slice(src.indexOf("let away"), src.indexOf("return <>{confirmNode}"));
    expect(body).toContain("if (el && !back) el.select()");
    expect(body).toContain("fresh = document.activeElement === e.target ? null : e.target");
    for (const ev of ["focusin", "focusout", "pointerdown", "click"]) {
      expect(body, ev).toContain(`document.addEventListener("${ev}"`);
      expect(body, ev).toContain(`document.removeEventListener("${ev}"`);
    }
  });
});

describe("คำบนจอไม่มีชื่อภายในระบบ (D238)", () => {
  // ตัดคอมเมนต์ก่อน (D92/D95) แล้วดูเฉพาะข้อความที่มีภาษาไทยอยู่ด้วย = ข้อความที่ผู้ใช้อ่าน
  const strip = (s: string) =>
    s.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " ")).replace(/(^|[^:"'`])\/\/.*$/gm, "$1");
  const JARGON = /\b(log_[a-z_]+|sale_menu|stock_product|stock_moves|warehouse_stock|tax_summaries|app_settings|integration_log|edit_log|multiplier)\b|\((products|materials|containers)\)/i;
  const hits: string[] = [];
  const walk = (dir: string) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith(".tsx")) {
        strip(fs.readFileSync(p, "utf8").replace(/\r\n/g, "\n")).split("\n").forEach((l, i) => {
          for (const m of l.matchAll(/"[^"]*"|`[^`]*`|>[^<>{}]+/g)) {
            const t = m[0].replace(/\$\{[^}]*\}/g, "");
            const shown = /[ก-๙]/.test(t) || /^"\([a-z_]+\)"$/.test(t);
            if (shown && JARGON.test(t)) hits.push(`${p}:${i + 1} ${t.trim().slice(0, 80)}`);
          }
        });
      }
    }
  };
  walk(path.join(process.cwd(), "app", "(app)"));
  it("ไม่มีชื่อตาราง/คอลัมน์ในข้อความ", () => expect(hits).toEqual([]));
});

describe("ช่องที่แก้ใน D238", () => {
  const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");
  it("เบอร์โทร/พร้อมเพย์/เลขภาษี เปิดแป้นตัวเลขบนมือถือ", () => {
    const want: [string, string, string][] = [
      ["bar/_components/CustomerModal.tsx", 'inputMode="tel"', "value={phone}"],
      ["bar/_components/CustomerModal.tsx", 'inputMode="numeric"', "value={taxId}"],
      ["bar/_components/BarSettingsTab.tsx", 'inputMode="tel"', "value={ppId}"],
      ["sales/_components/CustomerFields.tsx", 'inputMode="tel"', "value={phone}"],
      ["sales/_components/CustomerFields.tsx", 'inputMode="numeric"', "value={taxId}"],
      ["settings/_components/CompanyCard.tsx", 'inputMode="tel"', "value={form.phone}"],
      ["settings/_components/CompanyCard.tsx", 'inputMode="numeric"', "value={form.taxId}"],
      ["settings/_components/PromptPayCard.tsx", 'inputMode="tel"', "value={id}"],
    ];
    for (const [file, mode, value] of want) {
      const src = strip(read(`app/(app)/${file}`));
      const tag = src.split("<TextInput").slice(1).map((t) => t.slice(0, t.indexOf("/>"))).find((t) => t.includes(value));
      expect(tag, `${file} ${value}`).toContain(mode);
    }
  });
  it("บาร์ → ประวัติบิล: Enter = ค้น · ล้างช่อง = ค้นใหม่ด้วยค่าว่าง · ผลที่ตอบช้ากว่าถูกทิ้ง", () => {
    const src = strip(read("app/(app)/bar/_components/HistoryTab.tsx"));
    expect(src).toContain('void search(SALE_STEP, "")');
    expect(src).toMatch(/e\.key === "Enter"\) \{ e\.preventDefault\(\); void search\(\); \}/);
    expect(src).toContain("if (seq !== searchSeq.current) return;");
  });
});
