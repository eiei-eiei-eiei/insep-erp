import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { TX_SOURCES, DB_LOCKED_SOURCES } from "./txLock";

/**
 * D230 แผนข้อ 4.3 — กันลืมตัดสิน "source ใหม่ล็อกไหม" + กันล็อกบล็อกเจ้าของเอง
 *
 * 1. ทุก literal source ที่ migration ใช้ `insert into transactions` ต้องอยู่ใน `TX_SOURCES`
 *    (เพิ่ม source ใหม่โดยไม่จัดกลุ่ม = แดง บังคับให้ตัดสินว่าล็อกไหม · ไม่หลุดเป็น "แก้ได้" เงียบ ๆ)
 * 2. ฟังก์ชัน (นิยามล่าสุด) ที่เขียน `transactions` / `transaction_items` ของ source ที่ล็อก ต้องเป็น `security definer`
 *    — trigger 0132/0135 ปล่อยเฉพาะ role ที่ไม่ใช่ authenticated/anon (เจ้าของฟังก์ชัน definer) ⇒ invoker = ล็อกบล็อกตัวเอง
 * 3. Q5 — `payment_date` อยู่ใน whitelist เพราะไม่มีรายงานภาษี/เงินอ่าน · รายงานเริ่มอ่าน = แดง ให้กลับมาตัดสินใหม่
 *
 * 🪤 ตรวจโค้ดจริง: ตัดคอมเมนต์ SQL/TS ทิ้งก่อน (D92/D95)
 */
const MIG = "supabase/migrations";
const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8").replace(/\r\n/g, "\n");
const stripSql = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/--[^\n]*/g, " ");
const stripTs = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/(^|[^:"'`])\/\/[^\n]*/g, "$1");
const files = readdirSync(join(process.cwd(), MIG)).filter((f) => f.endsWith(".sql")).sort();

/** อ่าน (...) แบบนับวงเล็บ ข้าม string literal */
function balanced(s: string, open: number): [string, number] {
  let depth = 0, q = false;
  for (let j = open; j < s.length; j++) {
    const c = s[j];
    if (q) { if (c === "'") { if (s[j + 1] === "'") j++; else q = false; } continue; }
    if (c === "'") q = true;
    else if (c === "(") depth++;
    else if (c === ")") { depth--; if (depth === 0) return [s.slice(open + 1, j), j + 1]; }
  }
  return ["", s.length];
}
/** แยกด้วย , ระดับบนสุด (ข้ามวงเล็บ/string) */
function splitTop(s: string): string[] {
  const out: string[] = []; let depth = 0, q = false, cur = "";
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) { cur += c; if (c === "'") { if (s[i + 1] === "'") cur += s[++i]; else q = false; } continue; }
    if (c === "'") { q = true; cur += c; continue; }
    if (c === "(") depth++;
    if (c === ")") depth--;
    if (c === "," && depth === 0) { out.push(cur.trim()); cur = ""; continue; }
    cur += c;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

/** ค่า source ของทุก `insert into transactions (...)` ใน migration (expression ดิบ) */
function sourceExprs(): { file: string; expr: string }[] {
  const out: { file: string; expr: string }[] = [];
  for (const f of files) {
    const s = stripSql(read(`${MIG}/${f}`));
    for (const m of s.matchAll(/insert\s+into\s+(?:public\.)?transactions\s*\(/gi)) {
      const [cols, after] = balanced(s, m.index! + m[0].length - 1);
      const idx = splitTop(cols).map((c) => c.toLowerCase()).indexOf("source");
      const rest = s.slice(after);
      const vm = rest.match(/^\s*values\s*\(/i);
      let expr = "(default)";
      if (vm) {
        const [vals] = balanced(rest, vm[0].length - 1);
        if (idx >= 0) expr = splitTop(vals)[idx] ?? "?";
      } else {
        const sm = rest.match(/^\s*select\s+([\s\S]*?)\s+from\s/i);
        if (idx >= 0) expr = sm ? splitTop(sm[1])[idx] ?? "?" : "?";
      }
      out.push({ file: f, expr });
    }
  }
  return out;
}

describe("D230 — source ทุกตัวที่เขียนเข้า transactions ถูกจัดกลุ่มใน TX_SOURCES", () => {
  const exprs = sourceExprs();
  const literals = [...new Set(exprs.flatMap((e) => [...e.expr.matchAll(/(?<!->>?\s*)'([a-z_]+)'/g)].map((m) => m[1])))].sort();

  it("ตัวสแกนเจอ insert จริง + source ที่รู้จักครบ (กันเทสผ่านเพราะ regex ไม่เจออะไร)", () => {
    expect(exprs.length).toBeGreaterThan(30);
    expect(literals).toEqual(expect.arrayContaining(["sales", "payroll", "tax", "bar", "ui", "advance"]));
  });

  it("ทุก insert มี source ที่อ่านออก (ไม่ใช่ '?') — default ของคอลัมน์คือ 'ui'", () => {
    expect(exprs.filter((e) => e.expr === "?").map((e) => e.file)).toEqual([]);
  });

  it("🚨 literal source ทุกตัวอยู่ใน TX_SOURCES", () => {
    expect(literals.filter((s) => !(s in TX_SOURCES))).toEqual([]);
  });
});

/** นิยามล่าสุดของทุกฟังก์ชัน: ชื่อ → {file, definer, body} */
function latestFunctions() {
  const last = new Map<string, { file: string; definer: boolean; body: string }>();
  const re = /create\s+(?:or\s+replace\s+)?function\s+(?:public\.)?([a-z_0-9]+)\s*\(([\s\S]*?)\$([a-z_]*)\$([\s\S]*?)\$\3\$\s*;/gi;
  for (const f of files) {
    const s = stripSql(read(`${MIG}/${f}`));
    for (const m of s.matchAll(re)) last.set(m[1].toLowerCase(), { file: f, definer: /security\s+definer/i.test(m[2]), body: m[4] });
  }
  return last;
}

/**
 * ฟังก์ชันที่แก้/ยกเลิกแถวของ source ที่ล็อกโดยไม่มี literal source ในตัว (อ่าน tx_id จากตารางต้นทาง)
 * — แผนข้อ 2 ตารางผู้เขียน · ต้อง definer ทั้งหมด
 */
const LOCKED_ROW_WRITERS = [
  "fn_sales_edit_payment", "fn_cancel_order", "fn_unpost_payroll", "fn_unpay_tax", "fn_bar_unpost_day",
  // D230 (0135) ยกเลิกการรับเงินรายครั้ง · D228 (0134) แก้แถว/รายการของใบลดหนี้-ใบกำกับบาร์ (ผ่านด่านรายการ Q4)
  "fn_sales_void_payment", "fn_bar_credit_note", "fn_bar_void_credit_note", "fn_bar_replace_tax_invoice",
];
/** invoker ที่แตะแถวล็อกได้ — ช่องที่เขียนอยู่ใน whitelist (`LOCK_FREE_FIELDS`/`LOCK_SETTLE_FIELDS`) */
const INVOKER_OK = new Set(["fn_settle_apar", "fn_issue_wht", "fn_edit_transaction", "fn_void_transaction"]);

describe("D230 — ฟังก์ชันที่เขียนแถวของ source ที่ล็อก ต้องเป็น security definer", () => {
  const fns = latestFunctions();
  const locked = DB_LOCKED_SOURCES.map((s) => `'${s}'`);
  const writesTx = (b: string) => /(insert\s+into|update|delete\s+from)\s+(?:public\.)?transactions\b/i.test(b);
  const writesItems = (b: string) => /(insert\s+into|update|delete\s+from)\s+(?:public\.)?transaction_items\b/i.test(b);

  it("ตัวอ่านเจอฟังก์ชันที่รู้จัก (กันเทสผ่านเพราะ regex พัง)", () => {
    for (const f of ["fn_apply_order_action", "fn_post_payroll", "fn_pay_tax", "fn_bar_post_day", "fn_settle_apar"]) expect(fns.has(f), f).toBe(true);
  });

  it("🚨 เขียน transactions/transaction_items + มี literal source ที่ล็อก ⇒ definer", () => {
    const bad = [...fns.entries()]
      .filter(([n, v]) => !INVOKER_OK.has(n) && (writesTx(v.body) || writesItems(v.body)) && locked.some((l) => v.body.includes(l)))
      .filter(([, v]) => !v.definer)
      .map(([n, v]) => `${n} (${v.file})`);
    expect(bad).toEqual([]);
  });

  it.each(LOCKED_ROW_WRITERS)("🚨 %s (แก้แถวที่ล็อกผ่าน tx_id ของต้นทาง) ⇒ definer", (n) => {
    const v = fns.get(n);
    expect(v, n).toBeDefined();
    expect(v!.definer, `${n} (${v!.file})`).toBe(true);
  });
});

describe("D230 Q5 — ไม่มีรายงานภาษี/เงินอ่าน payment_date (เงื่อนไขที่ทำให้ปล่อยช่องนี้ในแถวที่ล็อก)", () => {
  it.each(["lib/accounting/calc.ts", "lib/accounting/reportHtml.ts"])("%s ไม่อ่าน payment_date/paymentDate (นอกคอมเมนต์)", (p) => {
    expect(stripTs(read(p))).not.toMatch(/payment_date|paymentDate/);
  });
  it("reportLoaders.ts: payment_date มีแค่ในรายชื่อคอลัมน์ TX_COLS", () => {
    const code = stripTs(read("lib/accounting/reportLoaders.ts"));
    const withoutCols = code.replace(/export const TX_COLS =\s*"[^"]*";/, "");
    expect(code).toMatch(/TX_COLS =\s*"[^"]*payment_date/);
    expect(withoutCols).not.toMatch(/payment_date|paymentDate/);
  });
});
