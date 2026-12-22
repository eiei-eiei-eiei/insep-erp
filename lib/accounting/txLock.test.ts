import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DB_LOCKED_SOURCES, systemTxLock } from "./txLock";
import { sourceFixText } from "./entityMove";

/**
 * D224 (Q11 ทาง ก) — ปุ่มแก้ไข/ยกเลิกของบิลที่ DB ล็อก ต้องเทา + บอกเหตุผลบนจอ
 * 🚨 จอบอกว่า "ล็อก" ได้เฉพาะ source ที่มี trigger รองรับจริง — ไม่งั้นจอโกหก (ทางอื่นยังแก้ได้)
 */
const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");
const SQL_0132 = read("supabase/migrations/20261222000132_bar_tax_invoice.sql");

describe("systemTxLock", () => {
  it("แถวสรุปยอดขายบาร์ → เหตุผล + ไปแก้ที่ไหน (ข้อความ SOURCE_FIX.bar เดิม)", () => {
    const t = systemTxLock({ source: "bar" });
    expect(t).toContain("แก้ยอด/ยกเลิกจากหน้านี้ไม่ได้");
    expect(t).toContain(sourceFixText("bar"));
    expect(t).toContain("บาร์ → แดชบอร์ด");
  });

  it("แถวที่คีย์เอง/ระบบอื่นที่ยังไม่มีด่าน DB → ไม่ล็อก (กติกาเดิมของจอ)", () => {
    for (const s of ["ui", "claude", "migration", "sales", "payroll", "tax", null, undefined, ""]) {
      expect(systemTxLock({ source: s }), String(s)).toBeNull();
    }
  });

  it("🚨 ฝาแฝด SQL: source ที่จอล็อก = เงื่อนไข WHEN ของ trg_bar_tx_guard (0132)", () => {
    const m = SQL_0132.match(/create trigger trg_bar_tx_guard[\s\S]*?when \(old\.source = '([a-z]+)'\)/);
    expect(m?.[1]).toBeDefined();
    expect([...DB_LOCKED_SOURCES]).toEqual([m![1]]);
  });

  it("จอค้นบิลใช้ตัวตัดสินนี้ (อ่านซอร์ส) — ปุ่มเทา ไม่ซ่อน + เหตุผลบนจอ", () => {
    const src = read("app/(app)/accounting/_components/BillsTab.tsx");
    expect(src).toContain("systemTxLock(r as BillRow)");
    expect(src).toMatch(/disabled=\{pending \|\| Boolean\(lock\)\}[^\n]*>แก้ไข</);
    expect(src).toMatch(/disabled=\{pending \|\| Boolean\(lock\)\}[^\n]*>ยกเลิก</);
    expect(src).toMatch(/lock && <span[^>]*>\{lock\}<\/span>/);
  });
});
