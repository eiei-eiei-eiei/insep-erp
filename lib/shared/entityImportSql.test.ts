import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import {
  FORBIDDEN_COLUMNS, FORBIDDEN_TABLES, IMPORT_ACTION_LABEL, IMPORT_KIND_ORDER, IMPORT_KINDS,
  importKindsFor, importSources, importSummary, importTableLabel, type ImportKind,
} from "./entityImport";

/**
 * D194 — ทาง Y เฟส 7 "นำเข้าจากอีกกิจการ" (migration 0123) · ฝาแฝด TS ↔ SQL + ของต้องห้าม (สเปก 8.2)
 */
const MIG = path.join(process.cwd(), "supabase", "migrations");
const FILES = fs.readdirSync(MIG).filter((f) => f.endsWith(".sql") && f >= "20261203000123").sort();
const read = (f: string) => fs.readFileSync(path.join(MIG, f), "utf8").replace(/\r\n/g, "\n");
/** ข้อความดิบของทุกไฟล์ตั้งแต่ 0123 (ใช้ตรวจ revoke/grant) */
const raw = FILES.map(read).join("\n");
const sql = raw.replace(/--[^\n]*/g, "");

/** body ของนิยาม **ล่าสุด** (ไฟล์หลังสุดที่ create ฟังก์ชันนี้ · ตั้งแต่ create … จนจบ $fn$;) */
function body(name: string): string {
  for (const f of [...FILES].reverse()) {
    const s = read(f).replace(/--[^\n]*/g, "");
    const i = s.indexOf(`create or replace function ${name}(`);
    if (i < 0) continue;
    const end = s.indexOf("$fn$;", s.indexOf("$fn$", i) + 4);
    return s.slice(i, end);
  }
  throw new Error(`ไม่พบ ${name}`);
}
/** คำสั่ง insert ทั้งหมด: ตาราง → รายชื่อคอลัมน์ */
function inserts(b: string): { table: string; cols: string[] }[] {
  return [...b.matchAll(/insert into (\w+)\s*\(([^)]*)\)/g)].map((m) => ({
    table: m[1],
    cols: m[2].split(",").map((c) => c.trim()).filter(Boolean),
  }));
}

describe("① ทะเบียนหมวด ↔ บล็อกใน fn_import_from_entity", () => {
  const core = body("fn_import_from_entity");
  it("ทุกหมวดใน IMPORT_KINDS มี `when '<kind>'` เรียกฟังก์ชันหมวดของตัวเอง", () => {
    for (const k of IMPORT_KIND_ORDER) {
      expect(core, k).toContain(`when '${k}' then v_rows := ${IMPORT_KINDS[k].sqlFn}(v_tenant, v_from, p_to);`);
    }
  });
  it("และกลับกัน: ทุก `when` ใน SQL อยู่ใน IMPORT_KINDS", () => {
    const whens = [...core.matchAll(/when '([a-z_]+)' then/g)].map((m) => m[1]);
    expect(whens.length, "positive control").toBe(2);
    expect(whens.sort()).toEqual([...IMPORT_KIND_ORDER].sort());
    expect(Object.keys(IMPORT_KINDS).sort()).toEqual([...IMPORT_KIND_ORDER].sort());
  });
});

describe("② คอลัมน์ที่คัดลอก = whitelist ใน TS เป๊ะ", () => {
  it.each(IMPORT_KIND_ORDER)("%s — insert ทุกตาราง = tenant_id + entity_id + copies", (k: ImportKind) => {
    const ins = inserts(body(IMPORT_KINDS[k].sqlFn));
    const tables = new Set(ins.map((i) => i.table));
    expect([...tables].sort()).toEqual(IMPORT_KINDS[k].tables.map((t) => t.table).sort());
    for (const i of ins) {
      const def = IMPORT_KINDS[k].tables.find((t) => t.table === i.table)!;
      expect(i.cols, i.table).toEqual(["tenant_id", "entity_id", ...def.copies]);
    }
  });
});

describe("③ 🚫 ของต้องห้ามไม่ไปกับการนำเข้า (สเปก 8.1)", () => {
  const all = IMPORT_KIND_ORDER.flatMap((k) => inserts(body(IMPORT_KINDS[k].sqlFn)));
  it("ไม่มีคอลัมน์ต้องห้ามในคำสั่ง insert ใด (สต็อก · ทุน · ลำดับหน้าขาย · ผูกลูกค้า · บัญชีเงิน)", () => {
    for (const [table, cols] of Object.entries(FORBIDDEN_COLUMNS)) {
      const hit = all.filter((i) => i.table === table);
      expect(hit.length, `positive control: ${table} ถูกคัดลอกจริง`).toBeGreaterThan(0);
      for (const i of hit) for (const c of cols) expect(i.cols, `${table}.${c}`).not.toContain(c);
    }
  });
  it("ไม่มีตารางต้องห้ามถูกเขียน (ธุรกรรม/บิล/ล็อต/การใช้/งวด/พนักงาน/ตัวนับเลขเอกสาร)", () => {
    for (const k of IMPORT_KIND_ORDER) {
      const b = body(IMPORT_KINDS[k].sqlFn);
      for (const t of FORBIDDEN_TABLES) expect(b, `${k} → ${t}`).not.toMatch(new RegExp(`(insert into|update|delete from) ${t}\\b`));
    }
  });
  it("วัตถุดิบบาร์ใหม่เริ่มสต็อก 0 ทุน 0 (ไม่ส่งค่า = ค่าปริยาย 0 ของตาราง)", () => {
    const i = inserts(body("fn_import_bar")).find((x) => x.table === "bar_item")!;
    expect(i.cols).not.toContain("qty");
    expect(i.cols).not.toContain("cost_per_unit");
  });
});

describe("④ ด่านของแกน (definer) + สิทธิ์ฟังก์ชัน (D99)", () => {
  const core = body("fn_import_from_entity");
  it("main เท่านั้น + ปลายทาง = กิจการที่เลือกอยู่ (entity_guard cap admin) · ต้นทาง tenant เดียวกัน + ในสิทธิ์ + ไม่ใช่ปลายทาง", () => {
    expect(core).toMatch(/security definer/);
    expect(core).toMatch(/v_tenant := entity_guard\(p_to, 'admin'\);/);
    expect(core).toMatch(/where tenant_id = v_tenant and entity_id = v_from/);
    expect(core).toMatch(/my_entities\(\) is not null and not \(v_from = any \(my_entities\(\)\)\)/);
    expect(core).toMatch(/if v_from = p_to then raise exception/);
  });
  it("พรีวิว = ทางเดียวกับของจริง แล้วถอยด้วย exception (ไม่มีตรรกะพรีวิวแยก)", () => {
    expect(core).toMatch(/if not coalesce\(p_apply, false\) then\s*raise exception using errcode = 'IMPDR'/);
    expect(core).toMatch(/exception when sqlstate 'IMPDR' then\s*null;/);
  });
  it("ฟังก์ชันหมวดไม่ใช่ definer และปิดจาก authenticated (ผู้เรียกคือแกนที่ผ่านด่านแล้วเท่านั้น)", () => {
    for (const k of IMPORT_KIND_ORDER) {
      const fn = IMPORT_KINDS[k].sqlFn;
      expect(body(fn), fn).not.toMatch(/security definer/);
      expect(raw).toContain(`revoke execute on function ${fn}(uuid, text, text) from public, anon, authenticated;`);
    }
    expect(raw).toContain("revoke execute on function fn_import_from_entity(text, text, text, boolean) from public, anon;");
  });
  it("ทุก action ที่ SQL รายงาน มีป้ายใน IMPORT_ACTION_LABEL", () => {
    const acts = new Set([...sql.matchAll(/'action', '([a-z_]+)'/g)].map((m) => m[1]));
    expect(acts.size, "positive control").toBeGreaterThanOrEqual(3);
    for (const a of acts) expect(Object.keys(IMPORT_ACTION_LABEL), a).toContain(a);
  });
  it("🚨 กติกาเงินเดือน: ปลายทางมีกติกาแล้ว = หยุด (ผู้ใช้ตัดสิน — ห้ามผสม 2 ชุด) · สูตรวันทำงานตั้งต้นไม่นับ", () => {
    const b = body("fn_import_payroll_rules");
    expect(b).toMatch(/if v_have > 0 then\s*raise exception/);
    expect(b).toMatch(/not \(v\.work_days_for is not null and v\.source = 'work_days_std'/);
  });
  it("🐞 0124: ต้นทางที่มีแค่สูตรวันทำงานตั้งต้น = ยังไม่มีกติกาให้นำเข้า (นับด้วยกติกาเดียวกับปลายทาง · เจอตอนเทสเบราว์เซอร์)", () => {
    const b = body("fn_import_payroll_rules");
    const n = (b.match(/not \(v\.work_days_for is not null and v\.source = 'work_days_std'/g) ?? []).length;
    expect(n, "นับปลายทาง + นับต้นทาง ใช้เงื่อนไขเดียวกัน").toBe(2);
    expect(b).toMatch(/where v\.tenant_id = p_tenant and v\.entity_id = p_from\s+and not \(v\.work_days_for/);
    expect(FILES).toContain("20261203000124_entity_import_fix.sql");
  });
});

describe("⑤ ตัวช่วยบนจอ", () => {
  it("หมวดตามโมดูลที่ซื้อ (ไม่รู้ = เห็นครบ)", () => {
    expect(importKindsFor(null)).toEqual(["bar", "payroll_rules"]);
    expect(importKindsFor(["accounting", "payroll"])).toEqual(["payroll_rules"]);
    expect(importKindsFor(["bar"])).toEqual(["bar"]);
  });
  it("สรุปผล + ป้ายตาราง + ต้นทางไม่รวมปลายทาง", () => {
    expect(importSummary({ applied: false, counts: { new: 3, skip_dup: 2 } })).toBe("จะนำเข้า 3 รายการ · ข้าม 2 รายการ");
    expect(importSummary({ applied: true, counts: { new: 1 } })).toBe("นำเข้าแล้ว 1 รายการ");
    expect(importSummary({ applied: false, counts: {} })).toBe("ต้นทางไม่มีอะไรให้นำเข้า");
    expect(importTableLabel("bar", "bar_menu")).toBe("เมนู");
    expect(importTableLabel("bar", "x")).toBe("x");
    expect(importSources([{ entity_id: "EID01" }, { entity_id: "EID02" }], "EID01")).toEqual([{ entity_id: "EID02" }]);
  });
});
