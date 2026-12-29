import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { ENTITY_SCOPED_MODULES } from "../shared/entityWorkspace";
import { ENTITY_SETTING_KINDS, PAYROLL_SETTING_KINDS } from "../shared/entitySettings";

/**
 * D192 — ทาง Y เฟส 5 (เงินเดือน · migration 0121) · เทสอ่านซอร์สบังคับ (สเปก ENTITY_WORKSPACE_SPEC ส่วนที่ 4 ท้าย)
 *
 *   1. fn_post_payroll / fn_unpost_payroll (นิยามล่าสุด) รับ p_entity + entity_guard · ทุกคำสั่งที่แตะงวด/บรรทัด/ขา กรองกิจการ
 *      · บิลเข้ากิจการของงวด (ไม่ใช่ payload.entityId) · คีย์กันซ้ำพ่วงกิจการ · ถอนหาคีย์เดิมได้เฉพาะของกิจการนั้น
 *   2. ทุกฟังก์ชันที่แตะตารางเงินเดือน เรียก entity_guard — หรืออยู่ในลิสต์ยกเว้นที่มีเหตุผล
 *   3. ตารางเงินเดือน 7 ตัว: drop default · policy ใหม่มี my_current_entity() · drop policy เดิมจาก pg_policies (D85) · คง cap เดิม
 *      · pay_rates ไม่แตะ (ใช้ร่วมทั้ง tenant · Q6)
 *   4. คีย์: งวด PK พ่วงกิจการ (Q7) · บรรทัดงวด PK/FK พ่วงกิจการ · กติกา PK (tenant, entity, code) (Q6) · unique สูตรวันทำงาน
 *   5. ค่าตั้งเงินเดือนต่อกิจการ: ENTITY_SETTING_KINDS = CHECK ล่าสุด · ปลด CHECK → ย้ายค่าเดิม → ใส่ CHECK · แอปเลิกอ่าน payroll_entity
 *   6. ฝั่งแอป: ทุก action รับ entityId · เขียนตรงผ่าน writer() ก่อน · RPC ส่ง p_entity · ตัวอ่านกรองกิจการของจอ · page ใช้ key
 *
 * 🪤 ตรวจโค้ดจริงหลังตัดคอมเมนต์ (D92/D95) · มี positive control กันเทสผ่านเพราะไม่เจออะไรเลย
 */

const MIG = path.resolve(__dirname, "../../supabase/migrations");
const FILES = fs.readdirSync(MIG).filter((f) => f.endsWith(".sql")).sort();
const F0121 = FILES.find((f) => f.includes("_entity_workspace_payroll"))!;
const F0125 = FILES.find((f) => f.includes("_payroll_repost_fix"))!;
const stripSql = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/--[^\n]*/g, " ");
const SRC = new Map(FILES.map((f) => [f, fs.readFileSync(path.join(MIG, f), "utf8").replace(/\r\n/g, "\n")]));

/** นิยามล่าสุดของฟังก์ชัน (ตัดคอมเมนต์แล้ว) */
function latest(name: string): { file: string; body: string } {
  const re = new RegExp(`create\\s+(or\\s+replace\\s+)?function\\s+(public\\.)?${name}\\s*\\(`, "ig");
  let last: { file: string; s: string; idx: number } | null = null;
  for (const f of FILES) {
    const s = SRC.get(f)!;
    let m: RegExpExecArray | null;
    re.lastIndex = 0;
    while ((m = re.exec(s))) last = { file: f, s, idx: m.index };
  }
  if (!last) throw new Error(`ไม่พบ ${name}`);
  const after = last.s.slice(last.idx);
  const tag = after.match(/\$([a-z_]*)\$/i)![0];
  const st = after.indexOf(tag);
  const en = after.indexOf(tag, st + tag.length);
  return { file: last.file, body: stripSql(after.slice(0, en + tag.length)) };
}

/** ตารางเงินเดือนที่ทำตามกิจการ (สเปกส่วนที่ 3) — pay_rates ไม่อยู่ (ใช้ร่วมทั้ง tenant · Q6) */
const PAY_TABLES = [
  "employees", "payroll_periods", "payroll_items",
  "pay_inputs", "pay_components", "pay_variables", "pay_post_legs",
] as const;
const RULES = ["pay_inputs", "pay_components", "pay_variables", "pay_post_legs"] as const;

const ALL_FNS = (() => {
  const names = new Set<string>();
  for (const f of FILES) {
    for (const m of SRC.get(f)!.matchAll(/create\s+(?:or\s+replace\s+)?function\s+(?:public\.)?([a-z0-9_]+)\s*\(/gi)) names.add(m[1].toLowerCase());
  }
  return [...names];
})();
const touchesPay = (b: string) => PAY_TABLES.some((t) => new RegExp(`\\b(from|into|update|join)\\s+${t}\\b`, "i").test(b));

/**
 * แตะตารางเงินเดือนแต่ไม่เรียก entity_guard โดยตั้งใจ (ต้องมีเหตุผลทุกตัว)
 */
const EXEMPT: Record<string, string> = {
  fn_mig_truncate: "service role เท่านั้น (ห้ามเรียกบนระบบที่มีคนใช้ · D82)",
  fn_payroll_data_entities: "definer อ่านอย่างเดียว · คืนแค่รหัสกิจการในสิทธิ์ (my_tenant + my_entities + has_cap pay.read)",
  // D194 (0123) — นำเข้าจากอีกกิจการ: ด่านอยู่ที่แกน fn_import_from_entity (entity_guard(p_to, 'admin') + ต้นทางในสิทธิ์)
  fn_import_from_entity: "แกนนำเข้า (definer) — entity_guard(p_to, 'admin') ด้วยชื่อพารามิเตอร์ p_to (ปลายทาง) ไม่ใช่ p_entity · ต้นทาง tenant เดียวกัน + my_entities (entityImportSql.test)",
  fn_import_payroll_rules: "ฟังก์ชันหมวดของแกนนำเข้า · ปิดจาก authenticated · ผู้เรียกคือ fn_import_from_entity ที่ผ่านด่านแล้วเท่านั้น",
  fn_bank_account_usage: "นับการอ้างชื่อบัญชีเงินทั้ง tenant (บัญชีเงินใช้ร่วมได้หลายกิจการ) · acct.config · อ่านอย่างเดียว",
  fn_rename_bank_account: "เปลี่ยนชื่อบัญชีเงินต้องตามแก้ขาลงบัญชีทุกกิจการ (ไม่งั้นขาของอีกกิจการชี้ชื่อเก่า) · acct.config · ผู้ใช้ถูกจำกัดทำไม่ได้",
  fn_delete_bank_account: "ลบบัญชีเงินต้องเช็คขาลงบัญชีทุกกิจการก่อน · acct.config · ผู้ใช้ถูกจำกัดทำไม่ได้",
};

describe("D192 · fn_post_payroll / fn_unpost_payroll (นิยามล่าสุด)", () => {
  it("positive control: 0121 มีอยู่จริง · นิยามล่าสุดของทั้งคู่ = 0125 (D195 ยกจาก 0121 แก้จุดเดียว)", () => {
    expect(F0121).toBeTruthy();
    expect(F0125).toBeTruthy();
    expect(latest("fn_post_payroll").file).toBe(F0125);
    expect(latest("fn_unpost_payroll").file).toBe(F0125);
  });

  it("รับ p_entity เป็นพารามิเตอร์แรก + entity_guard(p_entity, 'pay.write') · เลิกด่าน my_entities ของ D120", () => {
    for (const fn of ["fn_post_payroll", "fn_unpost_payroll"]) {
      const b = latest(fn).body;
      expect(b, fn).toMatch(new RegExp(`function ${fn}\\(\\s*p_entity\\s+text,`));
      expect(b, fn).toMatch(/perform entity_guard\(p_entity, 'pay\.write'\);/);
      expect(b, fn).not.toMatch(/my_entities\(\)/);
      expect(b, fn).not.toMatch(/my_default_entity\(\)/);
    }
  });

  it("🚨 ทุกคำสั่งที่แตะงวด/บรรทัดงวด/ขาลงบัญชี กรอง entity_id = p_entity (definer ข้าม RLS — ไม่กรอง = แตะงวดเดือนเดียวกันของอีกกิจการ)", () => {
    let n = 0;
    for (const fn of ["fn_post_payroll", "fn_unpost_payroll"]) {
      const b = latest(fn).body;
      for (const m of b.matchAll(/\b(?:from|update)\s+(payroll_periods|payroll_items|pay_post_legs)\b([\s\S]*?);/g)) {
        n++;
        expect(m[2], `${fn}: ${m[0].slice(0, 120)}`).toMatch(/entity_id = p_entity/);
      }
    }
    // post: อ่านงวด · ผูก tx กับบรรทัด · นับขา · อัปเดตงวด = 4 · unpost: อ่านงวด · ล้าง tx บรรทัด · อัปเดตงวด = 3
    expect(n, "positive control").toBe(7);
  });

  it("บิลเข้ากิจการของงวด (p_entity) — เลิก payload.entityId ที่เดิมมาจาก payroll_entity (ปิด 2 นิยาม R1)", () => {
    const b = latest("fn_post_payroll").body;
    expect(b).not.toMatch(/p_payload->>'entityId'/);
    expect((b.match(/'ปกติ', p_entity, p_date,/g) ?? []).length).toBe(2);
  });

  it("คีย์กันซ้ำพ่วงกิจการ (2 กิจการลงงวดเดือนเดียวกันได้ไม่ชน unique ต่อ tenant)", () => {
    const b = latest("fn_post_payroll").body;
    expect(b).toMatch(/'POST_PAYROLL', p_entity \|\| ':' \|\| p_period_id \|\| '-' \|\| p_kind, 'ok'/);
    expect(b).toMatch(/p_entity \|\| ':' \|\| p_period_id \|\| '-' \|\| p_kind \|\| '-' \|\| \(ln->>'empId'\), 'payroll'/);
    expect(b).toMatch(/p_entity \|\| ':' \|\| p_period_id \|\| '-' \|\| p_kind, 'payroll'/);
  });

  it("ถอน: หาบันทึกได้ทั้งคีย์ใหม่ และคีย์เดิมก่อน 0121 — คีย์เดิมเฉพาะแถวที่ลงไว้ให้กิจการนี้", () => {
    const b = latest("fn_unpost_payroll").body;
    expect(b).toMatch(/idempotency_key = p_entity \|\| ':' \|\| p_period_id \|\| '-' \|\| p_kind/);
    expect(b).toMatch(/idempotency_key = p_period_id \|\| '-' \|\| p_kind\s+and coalesce\(nullif\(payload->>'entityId', ''\), p_entity\) = p_entity/);
  });

  it("D195 (0125): ถอนแล้วปล่อยคีย์กันซ้ำของบิลที่ยกเลิก (<คีย์>#void-<tx_id>) — ลงขาเดิมซ้ำไม่ชน tx_idem", () => {
    const u = latest("fn_unpost_payroll").body;
    expect(u).toMatch(/update transactions set status = 'ยกเลิก',\s+idempotency_key = case/);
    expect(u).toMatch(/else idempotency_key \|\| '#void-' \|\| tx_id end/);
    // ยังกรอง tenant + เฉพาะบิลของขานี้ (tx ids จาก post_state) — ไม่แตะบิลอื่น
    expect(u).toMatch(/'#void-' \|\| tx_id end\s+where tenant_id = v_tenant\s+and tx_id in \(select jsonb_array_elements_text/);
  });

  it("D195 (0125): ลง — ซ่อมบิลที่ยกเลิกก่อน 0125 (คีย์ค้าง) เฉพาะแถว 'ยกเลิก' ของ tenant ที่คีย์เป็นของขานี้ · ก่อนสร้างบิลใหม่", () => {
    const b = latest("fn_post_payroll").body;
    const heal = b.match(/update transactions\s+set idempotency_key = idempotency_key \|\| '#void-' \|\| tx_id([\s\S]*?);/);
    expect(heal, "positive control").toBeTruthy();
    expect(heal![1]).toMatch(/where tenant_id = v_tenant/);
    expect(heal![1]).toMatch(/and status = 'ยกเลิก'/);
    expect(heal![1]).toMatch(/position\('#void-' in idempotency_key\) = 0/);
    expect(heal![1]).toMatch(/idempotency_key = p_entity \|\| ':' \|\| p_period_id \|\| '-' \|\| p_kind/);
    // อยู่หลังด่านกันซ้ำ (v_dup) และก่อน insert บิลแรก
    expect(b.indexOf(heal![0])).toBeGreaterThan(b.indexOf("if not v_dup then"));
    expect(b.indexOf(heal![0])).toBeLessThan(b.indexOf("insert into transactions"));
  });

  it("ลายเซ็นใหม่: drop ตัวเดิมก่อน + ตั้งสิทธิ์ใหม่ (D69/D99)", () => {
    const raw = SRC.get(F0121)!;
    expect(raw).toMatch(/drop function if exists fn_post_payroll\(text, text, date, jsonb\);/);
    expect(raw).toMatch(/drop function if exists fn_unpost_payroll\(text, text\);/);
    expect(raw).toMatch(/revoke execute on function fn_post_payroll\(text, text, text, date, jsonb\) from public, anon;/);
    expect(raw).toMatch(/grant execute on function fn_post_payroll\(text, text, text, date, jsonb\) to authenticated, service_role;/);
    expect(raw).toMatch(/revoke execute on function fn_unpost_payroll\(text, text, text\) from public, anon;/);
    expect(raw).toMatch(/grant execute on function fn_unpost_payroll\(text, text, text\) to authenticated, service_role;/);
  });

  it("ทุกฟังก์ชันที่แตะตารางเงินเดือน (นิยามล่าสุด) เรียก entity_guard หรืออยู่ใน EXEMPT — ของใหม่ต้องเลือกฝั่ง", () => {
    const touch = ALL_FNS.filter((n) => touchesPay(latest(n).body));
    expect(touch.length, "positive control").toBeGreaterThanOrEqual(5);
    const bad = touch.filter((n) => !(n in EXEMPT) && !/\bentity_guard\s*\(\s*p_entity\s*,/.test(latest(n).body));
    expect(bad, `แตะตารางเงินเดือนแต่ไม่มีด่าน: ${bad.join(", ")}`).toEqual([]);
    for (const n of Object.keys(EXEMPT)) expect(ALL_FNS, n).toContain(n);
  });

  it("fn_payroll_data_entities: definer ที่มีด่าน tenant + สิทธิ์ + cap · ปิด anon (D99)", () => {
    const b = latest("fn_payroll_data_entities").body;
    expect(b).toMatch(/security definer/);
    expect(b).toMatch(/my_tenant\(\)/);
    expect(b).toMatch(/my_entities\(\)/);
    expect(b).toMatch(/has_cap\('pay\.read'\)/);
    expect(SRC.get(F0121)!).toMatch(/revoke execute on function fn_payroll_data_entities\(\) from public, anon;/);
  });
});

describe("D192 · DDL ของ 0121", () => {
  const sql = stripSql(SRC.get(F0121)!);

  it.each(PAY_TABLES)("%s: drop default ของ entity_id", (t) => {
    expect(sql).toMatch(new RegExp(`alter table ${t}\\s+alter column entity_id drop default;`));
  });

  it("ล้าง policy เดิมของตารางเงินเดือนทุกตัวจาก pg_policies ก่อนสร้างใหม่ (D85) · ไม่แตะ pay_rates", () => {
    const i = sql.indexOf("from pg_policies");
    expect(i).toBeGreaterThan(0);
    const block = sql.slice(i, sql.indexOf("loop", i));
    for (const t of PAY_TABLES) expect(block, t).toContain(`'${t}'`);
    expect(block).not.toContain("'pay_rates'");
    expect(i).toBeLessThan(sql.indexOf("create policy"));
    expect(sql).not.toMatch(/on pay_rates\b/);
  });

  const pols = [...sql.matchAll(/create policy (\w+) on (\w+) for (\w+)[\s\S]*?;/g)];

  it("ทุก policy กรอง tenant + (select my_current_entity()) ทั้ง using และ with check · ครบทุกตาราง (อ่าน + เขียน)", () => {
    expect(pols.length, "positive control").toBe(14);
    for (const m of pols) {
      const uses = m[0].match(/entity_id = \(select my_current_entity\(\)\)/g) ?? [];
      const clauses = (m[0].match(/\busing\b/g) ?? []).length + (m[0].match(/with check/g) ?? []).length;
      expect(uses.length, m[1]).toBe(clauses);
      expect((m[0].match(/tenant_id = \(select my_tenant\(\)\)/g) ?? []).length, m[1]).toBe(clauses);
      expect(m[0], m[1]).not.toMatch(/my_entities\(\)/);
    }
    for (const t of PAY_TABLES) {
      expect(pols.filter((m) => m[2] === t).map((m) => m[3]).sort(), t).toEqual(["all", "select"]);
    }
  });

  it("คง cap เดิม: อ่าน pay.read · พนักงาน/งวด/บรรทัด เขียน pay.write · กติกา เขียน pay.config (0051)", () => {
    for (const m of pols) {
      if (m[3] === "select") expect(m[0], m[1]).toMatch(/has_cap\('pay\.read'\)/);
      else if ((RULES as readonly string[]).includes(m[2])) expect(m[0], m[1]).toMatch(/has_cap\('pay\.config'\)/);
      else expect(m[0], m[1]).toMatch(/has_cap\('pay\.write'\)/);
    }
  });

  it("🪤 format(): % ทุกตัวใน SQL ที่ประกอบสดต้องเป็น %I/%L/%s/%% (บทเรียน 0120)", () => {
    const raw = SRC.get(F0121)!;
    const blocks = [...raw.matchAll(/format\(\$f\$([\s\S]*?)\$f\$/g)].map((m) => m[1]);
    expect(blocks.length, "positive control").toBeGreaterThanOrEqual(1);
    for (const b of blocks) {
      const bad = [...b.replace(/%%/g, "").matchAll(/%(?![IsL])/g)];
      expect(bad.length, b.trim().slice(0, 80)).toBe(0);
    }
    // format แบบสตริงธรรมดาก็ต้องไม่มี % ลอย
    for (const m of raw.matchAll(/format\('([^']*)'/g)) {
      expect(m[1].replace(/%%/g, "").match(/%(?![IsL])/g), m[1]).toBeNull();
    }
  });

  it("ด่านก่อนลง 5 ข้อ (ล้มทั้งไฟล์ถ้าข้อมูลเดิมไม่ตรง) + ตารางชั่วคราวถูกลบท้ายไฟล์", () => {
    const pre = sql.slice(0, sql.indexOf("drop constraint if exists app_settings_entity_scope_check"));
    expect(pre.match(/raise exception 'หยุด 0121/g)?.length).toBe(5);
    expect(sql).toMatch(/create temp table _mig0121_pay as/);
    expect(sql.trimEnd()).toMatch(/drop table if exists _mig0121_pay;\s+notify pgrst, 'reload schema';$/);
  });

  it("B0: ลบเฉพาะสูตรวันทำงานตั้งต้นของ tenant ที่ไม่มีกิจการ (เงื่อนไขแคบเท่ากับข้อยกเว้นของด่าน 0.5) · ก่อนเติม entity_id", () => {
    const i = sql.indexOf("delete from pay_variables x");
    expect(i).toBeGreaterThan(0);
    const del = sql.slice(i, sql.indexOf(";", i));
    expect(del).toMatch(/m\.entity_id is null/);
    expect(del).toMatch(/x\.work_days_for is not null and x\.source = 'work_days_std'/);
    expect(del).toMatch(/coalesce\(x\.steps, '\[\]'::jsonb\) = '\[\]'::jsonb/);
    // ด่าน 0.5 ยกเว้นแถวแบบเดียวกันเป๊ะ (ไม่ใช่กว้างกว่า)
    expect(sql).toMatch(/and not \(x\.work_days_for is not null and x\.source = 'work_days_std'\s+and coalesce\(x\.steps, '\[\]'::jsonb\) = '\[\]'::jsonb\)\)/);
    expect(i).toBeLessThan(sql.indexOf("tables text[] := array['pay_inputs'"));
    // ปิด audit trigger รอบการลบ (0026)
    expect(sql.slice(i - 80, i)).toMatch(/alter table pay_variables disable trigger user;/);
  });

  it("ปิด user trigger ระหว่าง backfill แล้วเปิดคืน (audit trigger · 0026) — บรรทัดงวด + กติกา", () => {
    expect(sql).toMatch(/alter table payroll_items disable trigger user;[\s\S]*?alter table payroll_items enable trigger user;/);
    expect(SRC.get(F0121)!).toMatch(/'alter table %I disable trigger user'[\s\S]*?'alter table %I enable trigger user'/);
  });
});

describe("D192 · คีย์ (สเปกส่วนที่ 5 · Q6 · Q7)", () => {
  const sql = stripSql(SRC.get(F0121)!);

  it("งวด PK → (tenant, entity, period_id)", () => {
    expect(sql).toMatch(/alter table payroll_periods drop constraint payroll_periods_pkey,\s+add primary key \(tenant_id, entity_id, period_id\);/);
  });

  it("บรรทัดงวด: PK + FK ชี้งวด/พนักงาน พ่วงกิจการ (ลูกอยู่กิจการเดียวกับแม่) · ไม่มี on delete set null (D137)", () => {
    expect(sql).toMatch(/alter table payroll_items drop constraint payroll_items_pkey,\s+add primary key \(tenant_id, entity_id, period_id, emp_id\);/);
    expect(sql).toMatch(/foreign key \(tenant_id, entity_id, period_id\) references payroll_periods \(tenant_id, entity_id, period_id\) on delete cascade;/);
    expect(sql).toMatch(/foreign key \(tenant_id, entity_id, emp_id\) references employees \(tenant_id, entity_id, emp_id\);/);
    expect(sql).toMatch(/add constraint employees_entity_emp_key unique \(tenant_id, entity_id, emp_id\);/);
    expect(sql).not.toMatch(/on delete set null/);
    // FK เดิมถูกปลดก่อนผ่าตัด PK ของแม่
    expect(sql.indexOf("drop constraint if exists payroll_items_period_fkey")).toBeLessThan(sql.indexOf("drop constraint payroll_periods_pkey"));
  });

  it("กติกา 4 ตาราง: entity_id + FK ไปกิจการ + PK (tenant, entity, code) — ในลูปเดียวครบทุกตัว", () => {
    const raw = SRC.get(F0121)!;
    const i = raw.indexOf("tables text[] := array['pay_inputs'");
    expect(i).toBeGreaterThan(0);
    const loop = raw.slice(i, raw.indexOf("end $$;", i));
    for (const t of RULES) expect(loop.split("\n")[0], t).toContain(`'${t}'`);
    expect(loop).toMatch(/add primary key \(tenant_id, entity_id, code\)/);
    expect(loop).toMatch(/foreign key \(tenant_id, entity_id\) references entities \(tenant_id, entity_id\)/);
    expect(loop).toMatch(/alter column entity_id set not null/);
  });

  it("unique ทุกตัวของตารางเงินเดือน (นิยามล่าสุดต่อชื่อ index) พ่วงกิจการ — กวาดทุกไฟล์ (บทเรียน 0117)", () => {
    const last = new Map<string, { file: string; table: string; cols: string }>();
    for (const f of FILES) {
      const s = stripSql(SRC.get(f)!);
      for (const m of s.matchAll(/create unique index (?:if not exists )?(\w+)\s+on (\w+)\s*\(([^)]*)\)/gi)) {
        if ((PAY_TABLES as readonly string[]).includes(m[2].toLowerCase())) last.set(m[1], { file: f, table: m[2], cols: m[3] });
      }
    }
    expect(last.size, "positive control (pay_variables_work_days_for_uq)").toBeGreaterThanOrEqual(1);
    for (const [name, d] of last) expect(d.cols, `${name} (${d.file})`).toMatch(/\bentity_id\b/);
  });
});

describe("D192 · ค่าตั้งเงินเดือนต่อกิจการ", () => {
  const sql = stripSql(SRC.get(F0121)!);

  function latestScopeCheck(): string[] {
    let kinds: string[] | null = null;
    for (const f of FILES) {
      const m = stripSql(SRC.get(f)!).match(/app_settings_entity_scope_check check \(\s*\(kind in \(([^)]*)\)\) = \(entity_id is not null\)/);
      if (m) kinds = [...m[1].matchAll(/'([a-z_]+)'/g)].map((x) => x[1]);
    }
    return kinds ?? [];
  }

  it("ENTITY_SETTING_KINDS ตรงกับ CHECK ล่าสุดทุกตัว (ฝาแฝด) และ CHECK ล่าสุดอยู่ใน 0121", () => {
    expect(latestScopeCheck().sort()).toEqual([...ENTITY_SETTING_KINDS].sort());
    expect(sql).toMatch(/add constraint app_settings_entity_scope_check/);
  });

  it("ค่าตั้งเงินเดือนทุกตัวใน whitelist (ยกเว้น payroll_entity ที่ยุบแล้ว) เป็นต่อกิจการ — ไม่ตกตัวไหน", () => {
    let whitelist: string[] = [];
    for (const f of FILES) {
      const m = stripSql(SRC.get(f)!).match(/add constraint app_settings_kind_check\s+check \(kind in \(([\s\S]*?)\)\)/);
      if (m) whitelist = [...m[1].matchAll(/'([a-z_]+)'/g)].map((x) => x[1]);
    }
    const pay = whitelist.filter((k) => (k.startsWith("payroll_") || k === "pay_group") && k !== "payroll_entity").sort();
    expect(pay.length, "positive control").toBe(6);
    expect(pay).toEqual([...PAYROLL_SETTING_KINDS].sort());
  });

  it("🚨 ปลด CHECK เดิม → ย้ายค่าเดิมไปผูกกิจการเงินเดือนเดิม → ใส่ CHECK ใหม่ (ลำดับห้ามสลับ · บทเรียน 0120 23514)", () => {
    const drop = sql.indexOf("drop constraint if exists app_settings_entity_scope_check");
    const upd = sql.indexOf("update app_settings s");
    const add = sql.indexOf("add constraint app_settings_entity_scope_check");
    expect(drop).toBeGreaterThan(0);
    expect(drop).toBeLessThan(upd);
    expect(upd).toBeLessThan(add);
    const block = sql.slice(upd, sql.indexOf(";", upd));
    expect(block).toMatch(/from _mig0121_pay m/);
    const kinds = [...block.slice(block.indexOf("s.kind in")).matchAll(/'([a-z_]+)'/g)].map((x) => x[1]).sort();
    expect(kinds).toEqual([...PAYROLL_SETTING_KINDS].sort());
  });

  it("กิจการเงินเดือนเดิม = payroll_entity → งวด → พนักงาน → กิจการหลัก → กิจการแรก (ตรงกับ scripts/payroll-snapshot.ts)", () => {
    const i = sql.indexOf("create temp table _mig0121_pay");
    const t = sql.slice(i, sql.indexOf(";", i));
    const order = ["'payroll_entity'", "from payroll_periods", "from employees", "e.is_default", "order by e.entity_id limit 1)"];
    let at = 0;
    for (const o of order) {
      const k = t.indexOf(o, at);
      expect(k, o).toBeGreaterThan(at - 1);
      at = k;
    }
    const snap = fs.readFileSync("scripts/payroll-snapshot.ts", "utf8");
    expect(snap).toMatch(/r\.kind === "payroll_entity"/);
    for (const k of PAYROLL_SETTING_KINDS) expect(snap, k).toContain(`"${k}"`);
  });

  it("🚫 แอปเลิกอ่าน/เขียน payroll_entity (Q9 — kind คงไว้ใน CHECK แต่ไม่มีใครใช้)", () => {
    for (const f of ["app/(app)/payroll/actions.ts", "app/(app)/payroll/data.ts", "app/(app)/payroll/_components/ConfigTab.tsx"]) {
      const code = fs.readFileSync(f, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
      expect(code, f).not.toMatch(/payroll_entity/);
    }
  });
});

describe("D192 · ฝั่งแอป", () => {
  const strip = (s: string) => s.replace(/\r\n/g, "\n").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  const actions = strip(fs.readFileSync("app/(app)/payroll/actions.ts", "utf8"));
  const fns = actions.split(/\nexport async function /).slice(1);
  const nameOf = (f: string) => f.slice(0, f.indexOf("("));
  /** ชุดอัตราตามกฎหมาย ใช้ร่วมทั้ง tenant (Q6) — ไม่ผูกกิจการ */
  const SHARED = ["savePayRatesAction", "deletePayRatesAction"];

  it("เงินเดือนอยู่ใน ENTITY_SCOPED_MODULES (ตัวสลับบนแถบบน: มีผลกับ … · เงินเดือน)", () => {
    expect(ENTITY_SCOPED_MODULES).toContain("payroll");
  });

  it("ทุก action รับ entityId (กิจการของจอ) เป็นพารามิเตอร์แรก — ยกเว้นชุดอัตราที่ใช้ร่วม", () => {
    expect(fns.length, "positive control").toBeGreaterThanOrEqual(23);
    for (const f of fns.filter((x) => !SHARED.includes(nameOf(x)))) {
      expect(f.slice(0, 120), nameOf(f)).toMatch(/^\w+\(\s*entityId: string/);
    }
    for (const n of SHARED) expect(fns.map(nameOf), n).toContain(n);
  });

  // ★ D245: ตารางที่มีรหัส (ช่องกรอก/รายการ/ตัวแปร/ขาลงบัญชี) เขียนผ่าน saveCodedRow()
  const WRITE = /\.(insert|update|delete|upsert)\(|saveEntitySetting\(|saveCodedRow\(/;

  it("เขียนตรงเข้าตาราง (insert/update/delete/upsert/ค่าตั้ง) ผ่าน writer() → guardScreenEntity ก่อนเสมอ", () => {
    const writers = fns.filter((f) => !SHARED.includes(nameOf(f)) && WRITE.test(f));
    expect(writers.length, "positive control").toBeGreaterThanOrEqual(17);
    for (const f of writers) {
      const name = nameOf(f);
      expect(f, name).toMatch(/await writer\(entityId, "pay\.(write|config)"\)/);
      expect(f.indexOf("await writer("), name).toBeLessThan(f.search(WRITE));
    }
    expect(actions).toMatch(/await guardScreenEntity\(supabase, entity, cap\)/);
  });

  it("เขียนตรง: ทุก insert/upsert ใส่ entity_id ของจอ · ทุก update/delete กรอง entity_id (ยกเว้นชุดอัตรา)", () => {
    // D245 — ตัวกลางใส่ entity_id ให้ (พฤติกรรมอยู่ใน codedRow.test.ts) · ผู้เรียกต้องส่งกิจการที่ผ่านด่านแล้ว
    const coded = [...actions.matchAll(/saveCodedRow\(([^,]*, \{[^,]*,)/g)];
    expect(coded.length).toBe(4);
    for (const m of coded) expect(m[1]).toBe("supabase, { entity,");
    for (const f of fns.filter((x) => !SHARED.includes(nameOf(x)))) {
      for (const m of f.matchAll(/\.from\("(\w+)"\)\s*\.(insert|upsert)\(([\s\S]{0,200})/g)) {
        expect(m[3], `${nameOf(f)} ${m[1]}.${m[2]}`).toMatch(/entity_id: entity|\.\.\.row, emp_id: empId, entity_id: entity/);
      }
      for (const m of f.matchAll(/\.from\("(\w+)"\)\s*\.(update|delete)\(([\s\S]*?)\);/g)) {
        // ★ วงเล็บปิดตัวท้ายถูก `\);` กินไปแล้ว — จับแค่ entity\b
        expect(m[3], `${nameOf(f)} ${m[1]}.${m[2]}`).toMatch(/\.eq\("entity_id", entity\b/);
      }
    }
  });

  it("RPC ลงบัญชี/ถอน ส่ง p_entity ที่มาจากจอ · บิลไม่อ้าง payroll_entity", () => {
    expect(actions).toMatch(/rpc\("fn_post_payroll", \{\s*p_entity: entity,/);
    expect(actions).toMatch(/rpc\("fn_unpost_payroll", \{ p_entity: entity,/);
    expect(actions).toMatch(/entityId: entity,/);
    expect(actions).not.toMatch(/cfg\.entityId/);
  });

  it("data.ts: ทุกการอ่านตารางเงินเดือนกรอง entity_id ของจอ (แท็บค้าง = ว่าง ไม่ใช่ข้อมูลอีกกิจการ) · ค่าตั้งผ่าน settings_for()", () => {
    const data = strip(fs.readFileSync("app/(app)/payroll/data.ts", "utf8"));
    const reads = [...data.matchAll(/\.from\("(employees|payroll_periods|payroll_items|pay_inputs|pay_components|pay_variables|pay_post_legs)"\)([\s\S]*?)(?=,\n|;\n|\n\s*\]\))/g)];
    expect(reads.length, "positive control").toBeGreaterThanOrEqual(14);
    for (const m of reads) expect(m[2], `${m[1]}: ${m[2].slice(0, 80)}`).toMatch(/\.eq\("entity_id", entityId\)/);
    expect(data).toMatch(/readSettings\(supabase, \[\.\.\.PAYROLL_SETTING_KINDS, "expense_cat"\], entityId\)/);
    expect(data).not.toMatch(/from\("app_settings"\)/);
    // 50ทวิ พนักงานที่ออกแล้ว = ของกิจการนี้ (หัวเอกสาร/เลขชุดต่อกิจการ)
    expect(data).toMatch(/from\("wht_certificates"\)[\s\S]*?\.eq\("entity_id", entityId\)/);
    // หัวเอกสารยื่นไม่ตกไปกิจการหลักเงียบ ๆ
    expect(data).not.toMatch(/is_default/);
  });

  it("page.tsx: readScreenEntity → PayrollApp key={entity.entityId} · PayrollApp ห่อ ScreenEntityProvider + ป้ายกิจการ + ป้ายงวดอยู่ที่อื่น", () => {
    const page = strip(fs.readFileSync("app/(app)/payroll/page.tsx", "utf8"));
    expect(page).toMatch(/readScreenEntity\(/);
    expect(page).toMatch(/<PayrollApp[\s\S]*key=\{entity\.entityId\}/);
    for (const r of ["getPayrollConfig", "getEmployees", "getPeriods", "getPayrollElsewhere"]) {
      expect(page, r).toMatch(new RegExp(`${r}\\(entity\\.entityId\\)`));
    }
    const app = strip(fs.readFileSync("app/(app)/payroll/_components/PayrollApp.tsx", "utf8"));
    expect(app).toMatch(/<ScreenEntityProvider value=\{entity\}>/);
    expect(app).toMatch(/<ScreenEntityBadge entity=\{entity\} \/>/);
    expect(app).toMatch(/payrollElsewhereHint\(/);
    expect(app).toMatch(/switchEntityAction\(id\)/);
  });

  it("คอมโพเนนต์: ทุกการเรียก action/read-action ของเงินเดือนส่ง entityId เป็นอาร์กิวเมนต์แรก", () => {
    const dir = "app/(app)/payroll/_components";
    const reads = strip(fs.readFileSync("app/(app)/payroll/read-actions.ts", "utf8"))
      .split(/\nexport async function /).slice(1).map(nameOf);
    const names = [...fns.map(nameOf).filter((n) => !SHARED.includes(n)), ...reads];
    let n = 0;
    for (const f of fs.readdirSync(dir).filter((x) => x.endsWith(".tsx"))) {
      const src = strip(fs.readFileSync(path.join(dir, f), "utf8"));
      for (const name of names) {
        for (const m of src.matchAll(new RegExp(`\\b${name}\\(([^)]{0,40})`, "g"))) {
          n++;
          expect(m[1], `${f}: ${m[0].slice(0, 60)}`).toMatch(/^\s*entityId\b/);
        }
      }
      // ผู้เรียก action ต้องได้ entityId จาก Provider (PayrollApp คือตัวห่อ Provider เอง ไม่เรียก action)
      if (names.some((x) => new RegExp(`\\b${x}\\(entityId`).test(src))) expect(src, f).toMatch(/useScreenEntity\(\)/);
    }
    expect(n, "positive control").toBeGreaterThanOrEqual(25);
  });
});
