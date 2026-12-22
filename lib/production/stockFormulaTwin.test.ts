import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * D225 — สูตรสต็อก P2 มี "แฝด" 3 ตัวใน SQL ที่ต้องคิดเหมือนกันเป๊ะ:
 *   trg_update_stock_product (ตัวนับตอนเขียน) · recompute_stock_product (ตัวซ่อม) · fn_stock_drift (ตัวตรวจ · 0131)
 * ถ้าวันหนึ่งใครแก้ตัวเดียว (เช่นเลิกนับ 'อื่นๆ' เป็นขาออก) ตัวตรวจจะฟ้อง "เพี้ยน" ทุกสัปดาห์ หรือแย่กว่า — ซ่อมผิดทาง
 * ⇒ อ่านนิยาม **ล่าสุด** ของแต่ละตัวจากไฟล์ migration แล้วเทียบนิพจน์ `case when trans_type …` ทุกตัว
 *
 * plpgsql build/lint/test มองไม่เห็น (D79) — เทสนี้อ่านซอร์ส ส่วนพฤติกรรมจริงอยู่ที่ tests/tenant/stock-drift.test.ts
 */

const DIR = join(process.cwd(), "supabase", "migrations");
const files = readdirSync(DIR).filter((f) => f.endsWith(".sql")).sort();

/** ตัดคอมเมนต์ `--` ทิ้ง (คำในคอมเมนต์ห้ามทำให้เทสผ่าน · D92/D95) */
const stripComments = (sql: string) => sql.replace(/--[^\n]*/g, "");

/** นิยามล่าสุดของฟังก์ชัน (ไฟล์ท้ายสุดที่ `create [or replace] function <name>(`) ตั้งแต่หัวถึง `$$;` ปิด */
function latestBody(name: string): { file: string; body: string } {
  const re = new RegExp(`create\\s+(or\\s+replace\\s+)?function\\s+(public\\.)?${name}\\s*\\(`, "i");
  for (const f of [...files].reverse()) {
    const sql = stripComments(readFileSync(join(DIR, f), "utf8"));
    const m = re.exec(sql);
    if (!m) continue;
    const rest = sql.slice(m.index);
    const end = rest.search(/\$\$\s*;/);
    if (end < 0) throw new Error(`${f}: หา $$; ปิดของ ${name} ไม่เจอ`);
    return { file: f, body: rest.slice(0, end) };
  }
  throw new Error(`ไม่เจอนิยามของ ${name} ใน supabase/migrations`);
}

/** นิพจน์ case ของ trans_type ทั้งหมดในเนื้อฟังก์ชัน — ตัดชื่อแถว/alias (new. old. lp.) + บีบช่องว่าง + ตัวพิมพ์เล็ก */
export function stockCases(body: string): string[] {
  const out: string[] = [];
  const re = /case\s+when\s+(?:\w+\.)?trans_type[\s\S]*?\bend\b/gi;
  for (const m of body.matchAll(re)) {
    out.push(
      m[0]
        .replace(/\b(new|old|lp|l)\./gi, "")
        .replace(/\s+/g, " ")
        .toLowerCase()
        .trim(),
    );
  }
  return out;
}

const P2 = "case when trans_type = 'รับ' then amount else -amount end";

describe("D225 สูตรสต็อก P2 — แฝด 3 ตัวใน SQL คิดเหมือนกัน", () => {
  const twins = ["trg_update_stock_product", "recompute_stock_product", "fn_stock_drift"];

  for (const name of twins) {
    it(`${name}: ทุกนิพจน์ case ของ trans_type = P2 (บวกเฉพาะ 'รับ' ที่เหลือลบหมด)`, () => {
      const { file, body } = latestBody(name);
      const cases = stockCases(body);
      expect(cases.length, `${file}: ไม่เจอนิพจน์ case ของ trans_type ใน ${name}`).toBeGreaterThan(0);
      for (const c of cases) expect(c, `${file} · ${name}`).toBe(P2);
    });
  }

  it("fn_stock_drift อยู่ใน 0131 และอ่านเฉพาะ tenant ที่ส่งมา (ห้ามตรวจทั้งฐาน)", () => {
    const { file, body } = latestBody("fn_stock_drift");
    expect(file).toMatch(/_0131_|000131_/);
    expect(body).toMatch(/p_tenant\s+is\s+null[\s\S]*raise\s+exception/i);
    expect(body).toMatch(/lp\.tenant_id\s*=\s*p_tenant/i);
    expect(body).toMatch(/s\.tenant_id\s*=\s*p_tenant/i);
    expect(body).toMatch(/security\s+invoker/i);
  });

  // ── พิสูจน์ว่าเทสแดงได้จริง (เทสที่ผ่านด้วยเหตุผลผิดอันตรายพอกัน · D92) ──
  it("ตัวสกัดจับสูตรที่เพี้ยนได้ (ลืมลบ · เปลี่ยนคำ · แยกกรณี 'อื่นๆ')", () => {
    const bad = [
      "sum(case when trans_type = 'รับ' then amount else amount end)",
      "sum(case when trans_type = 'จ่าย' then -amount else amount end)",
      "sum(case when lp.trans_type in ('รับ','อื่นๆ') then lp.amount else -lp.amount end)",
    ];
    for (const b of bad) {
      const c = stockCases(b);
      expect(c).toHaveLength(1);
      expect(c[0]).not.toBe(P2);
    }
    // ตัวที่ถูกแต่เขียนต่างกัน (alias · ขึ้นบรรทัด) ต้องผ่าน
    expect(stockCases("case when new.trans_type = 'รับ'\n   then new.amount else -new.amount END")).toEqual([P2]);
  });

  it("คอมเมนต์ที่มีสูตรไม่นับ", () => {
    expect(stockCases(stripComments("-- case when trans_type = 'รับ' then amount else -amount end\nselect 1"))).toEqual([]);
  });
});

describe("D225 route cron — ด่านที่อ่านจากซอร์ส", () => {
  const src = stripTsComments(readFileSync(join(process.cwd(), "app", "api", "cron", "stock-recompute", "route.ts"), "utf8"));

  it("ไม่มี CRON_SECRET = 503 ปิดตาย · header ผิด = 401", () => {
    expect(src).toMatch(/process\.env\.CRON_SECRET/);
    expect(src).toMatch(/status:\s*503/);
    expect(src).toMatch(/`Bearer \$\{secret\}`/);
    expect(src).toMatch(/status:\s*401/);
  });

  it("recompute/fn_stock_drift ทุกจุดส่ง p_tenant (ไม่ส่ง = ซ่อม/ตรวจทั้งฐานทุกลูกค้า)", () => {
    const calls = [...src.matchAll(/rpc\(\s*"(recompute_stock_product|fn_stock_drift)"\s*(,\s*\{[^}]*\})?\s*\)/g)];
    expect(calls.length).toBeGreaterThanOrEqual(2);
    for (const c of calls) expect(c[2] ?? "", c[0]).toMatch(/p_tenant:\s*tenantId/);
  });

  it("tenant มาจากตาราง tenants เท่านั้น — พารามิเตอร์คำขอที่อ่านมีแค่ dry", () => {
    const gets = [...src.matchAll(/searchParams\.get\(\s*"([^"]+)"\s*\)/g)].map((m) => m[1]);
    expect(gets).toEqual(["dry"]);
    expect(src).not.toMatch(/req\.json\(|formData\(/);
  });

  it("จดหลักฐาน STOCK_DRIFT ก่อนเรียก recompute (ซ่อมก่อน = ค่าเดิมหายพร้อมเบาะแส)", () => {
    const ev = src.indexOf("STOCK_DRIFT_ACTION,");
    const fix = src.indexOf('rpc("recompute_stock_product"');
    expect(ev).toBeGreaterThan(0);
    expect(fix).toBeGreaterThan(ev);
    // จดหลักฐานพลาด = return ก่อนถึง recompute
    expect(src.slice(ev, fix)).toMatch(/if \(evidence\.error\) return fail\(/);
  });

  it("ข้าม tenant ระบบ + tenant ที่ไม่ได้ซื้อโมดูลผลิต · ไม่ส่ง LINE ให้ tenant ที่ถูกระงับ", () => {
    expect(src).toMatch(/!t\.is_platform && hasModule\([^)]*"production"\)/);
    expect(src).toMatch(/active \? await notify\(/);
  });
});

/** ตัดคอมเมนต์ TS ทิ้งก่อนตรวจ — ห้ามให้คำในคอมเมนต์ทำให้เทสผ่าน */
function stripTsComments(s: string): string {
  return s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/[^\n]*/g, "$1");
}
