import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import {
  CN_VOIDED_TAIL, CN_NOT_LATEST_TAIL, CN_VOID_FILED_TAIL, CN_CANCEL_KIND_TEXT, CN_REPLACE_PARTIAL_TEXT, voidReasonError,
} from "./voidCreditNote";
import { CN_DATE_FILED_TAIL } from "./creditNote";

/**
 * D232 — ฝาแฝด SQL ของ "ยกเลิกใบลดหนี้ขาย" (0137 · ลำดับด่าน/ประโยค Q4 แก้ใน 0138)
 * ★ ด่านจริงอยู่ `fn_sales_cn_void_row` · จออ่านเหตุผลจาก `cnVoidBlockText()` — ชุดเดียวกัน ลำดับเดียวกัน ประโยคเดียวกัน
 * 🪤 ตรวจโค้ดหลังตัดคอมเมนต์ (D92/D95) · อ่านนิยามล่าสุดของแต่ละฟังก์ชัน (ไฟล์ท้ายสุด)
 */
const MIG_DIR = "supabase/migrations";
const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8").replace(/\r\n/g, "\n");
const stripSql = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/--[^\n]*/g, " ");
const files = readdirSync(join(process.cwd(), MIG_DIR)).filter((f) => f.endsWith(".sql")).sort();
const SRC = files.map((f) => stripSql(read(`${MIG_DIR}/${f}`)));
const ALL = SRC.join("\n");

function latestFn(name: string): string {
  const re = new RegExp(
    `create\\s+(?:or\\s+replace\\s+)?function\\s+(?:public\\.)?${name}\\s*\\([\\s\\S]*?\\$([a-z_]*)\\$[\\s\\S]*?\\$\\1\\$\\s*;`,
    "gi",
  );
  let last = "";
  for (const s of SRC) for (const m of s.matchAll(re)) last = m[0];
  return last;
}

const ROW = latestFn("fn_sales_cn_void_row");
const VOID = latestFn("fn_sales_void_credit_note");
const REPL = latestFn("fn_sales_replace_cancel_cn");

describe("🚨 fn_sales_cn_void_row ↔ lib/sales/voidCreditNote", () => {
  it("มีครบ 3 ตัว · definer · RPC มีด่าน sales.config + entity_guard · ตัวกลางเรียกตรงไม่ได้", () => {
    for (const [n, f] of [["row", ROW], ["void", VOID], ["replace", REPL]]) {
      expect(f, n).not.toBe("");
      expect(f, n).toMatch(/security\s+definer/i);
    }
    for (const f of [VOID, REPL]) {
      expect(f).toContain("has_cap('sales.config')");
      expect(f).toContain("perform entity_guard(p_entity, 'sales.config')");
    }
    expect(ALL).toMatch(/revoke execute on function fn_sales_cn_void_row\(uuid, text, text, text, text\) from public, anon, authenticated;/);
    expect(ALL).not.toMatch(/grant execute on function fn_sales_cn_void_row\([^)]*\) to [^;]*authenticated/);
  });

  it("ประโยคด่าน = ของจอ ทุกตัวอักษร · เรียงตามลำดับ voided → ล่าสุด → ยื่นแล้ว → ชนิด → เหตุผล", () => {
    const at = [
      `'ใบลดหนี้เลขที่ % ${CN_VOIDED_TAIL}'`,
      `'ยกเลิกได้เฉพาะใบลดหนี้ใบล่าสุดของออเดอร์ (%) ${CN_NOT_LATEST_TAIL}'`,
      `'ภพ.30 เดือน % ${CN_VOID_FILED_TAIL}'`,
      `'${CN_CANCEL_KIND_TEXT}'`,
      `'${CN_REPLACE_PARTIAL_TEXT}'`,
      `'${voidReasonError("")}'`,
    ].map((s) => {
      const i = ROW.indexOf(s);
      expect(i, s).toBeGreaterThan(-1);
      return i;
    });
    expect([...at].sort((a, b) => a - b)).toEqual(at);
  });

  it("ใบล่าสุด = เรียง created_at แล้ว cn_no (ไม่ใช่เลขอย่างเดียว) · นับเฉพาะใบปกติ", () => {
    expect(ROW).toMatch(/cn\.status = 'ปกติ'\s+order by cn\.created_at desc, cn\.cn_no desc\s+limit 1/);
  });

  it("ไม่ลบแถว (เลขไม่ใช้ซ้ำ) · บิลยกเลิก + ปล่อยคีย์ #void- (D195)", () => {
    expect(ROW).not.toMatch(/delete\s+from\s+sales_credit_notes/i);
    expect(ROW).toMatch(/set status = 'ยกเลิก', voided_at = now\(\), voided_by = auth\.uid\(\), void_reason = v_reason/);
    expect(ROW).toMatch(/idempotency_key \|\| '#void-' \|\| tx_id/);
  });

  it("🚨 สุราหักกลับด้วย 'อื่นๆ' ไม่ใช่ 'จ่าย' (ฟอร์ม ภส. นับ 'จ่าย' เป็นจำหน่ายในประเทศ) · ซ่อนคู่ตาม D91", () => {
    expect(ROW).toMatch(/v_today, 'อื่นๆ', mv\.product_id/);
    expect(ROW).not.toMatch(/'จ่าย'/);
    expect(ROW).toMatch(/v_hide := fn_excise_months_open\(p_tenant, p_entity, p_cn_no\)/);
    expect(ROW).not.toMatch(/current_date/);
  });

  it("ออกใบใหม่แทน: ด่านใบเดิม (ตัวกลาง) ก่อนด่านใบใหม่ ก่อน insert (0138 · แผน D232) · คัดลอกยอดจากใบเดิม · เก็บเลขใบที่แทน", () => {
    // 0137 ตรวจใบใหม่ก่อน ⇒ ใบบางส่วนที่ส่งบัญชีผิดได้ "ไม่พบบัญชี" แทนประโยคชนิด (test:tenant แดง)
    // ใบเดิมยังไม่ถูกแตะเมื่อด่านใบใหม่ไม่ผ่าน เพราะ raise ถอยทั้งคำสั่ง (test:tenant คุม)
    const voidCall = REPL.indexOf("perform fn_sales_cn_void_row(v_tenant, p_entity, p_cn_no, p_reason, 'replace')");
    const newGates = ["'เลือกเหตุที่ออกใบลดหนี้'", `'ภพ.30 เดือน % ${CN_DATE_FILED_TAIL}'`, "'ไม่พบบัญชี % ที่ใช้คืนเงิน'"].map((s) => {
      const i = REPL.indexOf(s);
      expect(i, s).toBeGreaterThan(-1);
      return i;
    });
    const insert = REPL.indexOf("insert into transactions");
    expect(voidCall).toBeGreaterThan(-1);
    expect(REPL.split("perform fn_sales_cn_void_row").length, "เรียกตัวกลางครั้งเดียว").toBe(2);
    for (const g of newGates) expect(g).toBeGreaterThan(voidCall);
    expect(insert).toBeGreaterThan(Math.max(...newGates));
    expect(REPL).toMatch(/v_old\.original_value, v_old\.correct_value, v_old\.diff_value, v_old\.vat_amount, v_old\.total_amount/);
    expect(REPL).toMatch(/v_tx\.base_amount, v_tx\.discount, v_tx\.amount_after_discount, v_tx\.vat_amount/);
    expect(REPL).toMatch(/v_old\.restocked, p_cn_no\);/);
  });
});

describe("ฝาแฝดลำดับด่านฝั่ง action (app/(app)/sales/actions.ts)", () => {
  const src = read("app/(app)/sales/actions.ts");
  const body = (name: string) => {
    const i = src.indexOf(`export async function ${name}(`);
    expect(i, name).toBeGreaterThan(-1);
    return src.slice(i, src.indexOf("\n}\n", i));
  };
  it("ด่านใบเดิม (cnVoidGate = cnVoidBlockText → voidReasonError) ก่อนด่านใบใหม่ (cnInputError) ก่อน RPC", () => {
    const gate = src.slice(src.indexOf("async function cnVoidGate("), src.indexOf("export async function voidCreditNoteAction("));
    expect(gate.indexOf("cnVoidBlockText(")).toBeGreaterThan(-1);
    expect(gate.indexOf("voidReasonError(")).toBeGreaterThan(gate.indexOf("cnVoidBlockText("));
    const r = body("replaceCancelCreditNoteAction");
    const at = ["cnVoidGate(", "cnInputError(", "fn_sales_replace_cancel_cn"].map((s) => r.indexOf(s));
    expect(at.every((i) => i > -1), at.join()).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    const v = body("voidCreditNoteAction");
    expect(v.indexOf("cnVoidGate(")).toBeGreaterThan(-1);
    expect(v.indexOf("cnVoidGate(")).toBeLessThan(v.indexOf("fn_sales_void_credit_note"));
  });
});

describe("🚨 ผู้อ่านใบลดหนี้ข้ามใบที่ยกเลิก (นิยามล่าสุด)", () => {
  /** ฟังก์ชันที่แตะ sales_credit_notes → ต้องอยู่ในลิสต์ (ของใหม่ต้องเลือกฝั่ง) */
  const LIVE_READERS = ["fn_sales_credit_note", "fn_cancel_order", "fn_sales_void_payment", "fn_sales_revive_facts"];
  const OK_ALL_ROWS: Record<string, string> = {
    fn_doc_nos: "ทะเบียนเลข — ต้องรวมใบที่ยกเลิก (เลขไม่กลับมาใช้ซ้ำ · D180)",
    fn_mig_truncate: "ลบทั้ง tenant",
    fn_sales_cn_void_row: "หาใบด้วยเลข + ใบล่าสุด (กรองเอง)",
    fn_sales_replace_cancel_cn: "หาใบเดิมด้วยเลข · insert ใบใหม่",
    fn_sales_cancel_backfill: "เติมย้อนหลัง D234 — ต้องเห็นใบที่ยกเลิกด้วย (ใบของการยกเลิกที่ถูกแทนภายหลัง)",
  };
  it("ทุกฟังก์ชันที่แตะ sales_credit_notes อยู่ในลิสต์", () => {
    const names = new Set<string>();
    for (const s of SRC) for (const m of s.matchAll(/create\s+(?:or\s+replace\s+)?function\s+(?:public\.)?([a-z0-9_]+)\s*\(/gi)) names.add(m[1].toLowerCase());
    const touch = [...names].filter((n) => /sales_credit_notes/.test(latestFn(n)));
    expect(touch.length, "positive control").toBeGreaterThan(4);
    const unknown = touch.filter((n) => !LIVE_READERS.includes(n) && !(n in OK_ALL_ROWS));
    expect(unknown, `แตะ sales_credit_notes แต่ไม่อยู่ในลิสต์: ${unknown.join(", ")}`).toEqual([]);
  });
  it.each(LIVE_READERS)("%s — ทุกการอ่านกรอง status = 'ปกติ'", (fn) => {
    const body = latestFn(fn);
    const reads = [...body.matchAll(/from sales_credit_notes\s+(\w+)[\s\S]*?(?:;|\)\s*then|loop)/gi)];
    expect(reads.length, `${fn} positive control`).toBeGreaterThan(0);
    for (const m of reads) expect(m[0], fn).toMatch(new RegExp(`${m[1]}\\.status = 'ปกติ'`));
  });
});

describe("D232 Q4 — ห้ามลงวันที่ใบลดหนี้ในเดือนที่ยื่น ภพ.30 แล้ว (ฝั่ง DB)", () => {
  it.each(["fn_cancel_order", "fn_sales_credit_note", "fn_sales_replace_cancel_cn"])("%s มีด่าน + ประโยคเดียวกับจอ", (fn) => {
    const body = latestFn(fn);
    expect(body).toContain(`'ภพ.30 เดือน % ${CN_DATE_FILED_TAIL}'`);
    expect(body).toMatch(/f\.kind = 'vat'[\s\S]{0,120}f\.reopened_at is null/);
  });
});
