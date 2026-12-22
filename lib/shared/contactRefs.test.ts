import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { CONTACT_REF_TABLES, contactDeleteVerdict, contactDeleteErrorText } from "./contactRefs";

/**
 * D226 B9 — ลิสต์ตารางที่อ้างคู่ค้า ต้องครอบ FK ทุกตัวที่ชี้ `contacts` ใน migration
 * ★ อ่าน migration ทั้งโฟลเดอร์: inline `references contacts(…)` · `add column … references contacts`
 *   · composite `alter table … add constraint … foreign key (…) references contacts (…)`
 */
function contactFkTables(sql: string): string[] {
  const out = new Set<string>();
  const stmts = sql.replace(/--[^\n]*/g, "").split(";");
  for (const s of stmts) {
    if (!/references\s+(?:public\.)?contacts\s*\(/i.test(s)) continue;
    const m = /(?:create\s+table\s+(?:if\s+not\s+exists\s+)?|alter\s+table\s+(?:only\s+)?(?:if\s+exists\s+)?)(?:public\.)?([a-z_][a-z0-9_]*)/i.exec(s);
    if (m) out.add(m[1].toLowerCase());
    else out.add("<หาชื่อตารางไม่เจอ>");
  }
  return [...out];
}

const DIR = "supabase/migrations";
const scanned = new Set(readdirSync(DIR).filter((f) => f.endsWith(".sql"))
  .flatMap((f) => contactFkTables(readFileSync(`${DIR}/${f}`, "utf8"))));
const listed = new Set<string>(CONTACT_REF_TABLES.map((t) => t.table));

describe("D226 B9 ลิสต์ตารางที่อ้างคู่ค้า ครอบ FK ทุกตัวใน migration", () => {
  it("ตัวอ่านเจอทั้ง 3 รูปแบบ (พิสูจน์ว่าแดงได้จริง)", () => {
    expect(contactFkTables(`create table if not exists foo (\n  id int,\n  c text references contacts(contact_id) -- x\n);`)).toEqual(["foo"]);
    expect(contactFkTables(`alter table bar add column if not exists contact_id text references contacts(contact_id);`)).toEqual(["bar"]);
    expect(contactFkTables(`alter table public.baz add constraint baz_c_fkey\n  foreign key (tenant_id, contact_id) references contacts (tenant_id, contact_id);`)).toEqual(["baz"]);
    expect(contactFkTables(`alter table q add constraint q_fk foreign key (tenant_id, x) references contacts_extra (tenant_id, x);`)).toEqual([]);
    // ตารางใหม่ที่ไม่อยู่ในลิสต์ ⇒ เงื่อนไขของเทสข้างล่างจับได้
    expect(contactFkTables(`alter table baz add constraint f foreign key (tenant_id, contact_id) references contacts (tenant_id, contact_id);`)
      .filter((t) => !listed.has(t))).toEqual(["baz"]);
  });
  it("migration ที่มีอยู่ เจอ FK ชี้ contacts จริง (ตัวอ่านไม่ได้เงียบ)", () => {
    expect([...scanned].sort()).toEqual(expect.arrayContaining(["sales_orders", "transactions", "wht_certificates"]));
  });
  it("ทุกตารางที่มี FK ชี้ contacts อยู่ใน CONTACT_REF_TABLES", () => {
    expect([...scanned].filter((t) => !listed.has(t))).toEqual([]);
  });
});

describe("D226 B9 ถ้อยคำกล่องลบคู่ค้า", () => {
  it("มีรายการอ้าง = ลบไม่ได้ + บอกจำนวน + ทางเลือก · ไม่สัญญาว่าบิลเก่าอยู่ครบ", () => {
    const v = contactDeleteVerdict("ร้าน ก", [
      { table: "transactions", count: 3 }, { table: "wht_certificates", count: 0 },
      { table: "sales_orders", count: 1 }, { table: "bar_tax_invoice", count: 0 },
    ]);
    expect(v.kind).toBe("blocked");
    expect(v.detail).toContain("บิลในบัญชี 3 รายการ");
    expect(v.detail).toContain("ใบเสนอราคา/ออเดอร์ฝั่งขาย 1 รายการ");
    expect(v.detail).not.toContain("50ทวิ) 0");
    expect(v.detail).toContain("แก้ชื่อ/ข้อมูลแทน");
    expect(v.detail).not.toContain("ยังอยู่ครบ");
  });
  it("นับไม่สำเร็จ ≠ 0 (D89)", () => {
    const v = contactDeleteVerdict("ร้าน ก", null);
    expect(v.kind).toBe("unknown");
    expect(v.title).toContain("เช็คไม่ได้");
    expect(v.detail).not.toContain("ไม่พบรายการ");
  });
  it("0 ทุกตาราง = ลบได้ แต่บอกว่าเห็นแค่ในสิทธิ์ตัวเอง", () => {
    const v = contactDeleteVerdict("ร้าน ก", CONTACT_REF_TABLES.map((t) => ({ table: t.table, count: 0 })));
    expect(v.kind).toBe("free");
    expect(v.detail).toContain("ในส่วนที่บัญชีนี้มองเห็น");
  });
  it("DB ฟ้อง 23503 ตอนลบ → ชื่อตารางเป็นคำไทย + 'บัญชีนี้มองไม่เห็น'", () => {
    const t = contactDeleteErrorText({ code: "23503", message: 'update or delete on table "contacts" violates foreign key constraint "bar_tax_invoice_tenant_id_contact_id_fkey" on table "bar_tax_invoice"' });
    expect(t).toContain("ใบกำกับภาษีเต็มรูปของบาร์");
    expect(t).toContain("บัญชีนี้มองไม่เห็น");
    expect(contactDeleteErrorText({ code: "23503", message: 'update or delete on table "contacts" violates foreign key constraint "x" on table "new_tbl"' })).toContain("ตาราง new_tbl");
    expect(contactDeleteErrorText({ code: "23503", message: 'insert or update on table "transactions" violates foreign key constraint "x"' })).toBeNull();
    expect(contactDeleteErrorText({ code: "42501", message: "x" })).toBeNull();
  });
  it("จอใช้ตัวตัดสินนี้ — ไม่มีคำสัญญาเดิม 'บิลเก่าที่ใช้ชื่อนี้ยังอยู่ครบ'", () => {
    const src = readFileSync("app/(app)/accounting/_components/SettingsTab.tsx", "utf8");
    expect(src).toContain("contactDeleteVerdict(c.name, counts)");
    expect(src).not.toContain("บิลเก่าที่ใช้ชื่อนี้ยังอยู่ครบ");
    const act = readFileSync("app/(app)/accounting/actions.ts", "utf8");
    expect(act).toContain("contactDeleteErrorText(error) ?? mapDbError(error)");
  });
});
