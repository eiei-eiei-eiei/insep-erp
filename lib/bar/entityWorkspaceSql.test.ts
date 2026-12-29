import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { ENTITY_SCOPED_MODULES } from "../shared/entityWorkspace";
import { BAR_SETTING_KINDS, ENTITY_SETTING_KINDS } from "../shared/entitySettings";

/**
 * D191 — ทาง Y เฟส 4 (บาร์ · migration 0120) · เทสอ่านซอร์สบังคับ (สเปก ENTITY_WORKSPACE_SPEC ส่วนที่ 4 ท้าย)
 *
 *   1. bar_guard (นิยามล่าสุด) เรียก entity_guard ⇒ definer บาร์ทุกตัวได้ด่าน "กิจการของจอ = กิจการที่เลือกอยู่"
 *   2. ทุกฟังก์ชันที่แตะตารางบาร์ เรียก bar_guard/entity_guard — หรืออยู่ในลิสต์ยกเว้นที่มีเหตุผล
 *   3. ฟังก์ชันที่อ่านค่าตั้งบาร์เอง ต้องกรองกิจการ (definer ข้าม RLS — ไม่กรอง = ค่าตั้งของกิจการอื่น)
 *   4. ตารางบาร์ทุกตัว: drop default · policy ใหม่มี my_current_entity() · drop policy เดิมจาก pg_policies (D85) · คง cap เดิม
 *   5. PK/unique/FK ของตารางบาร์ทุกตัวพ่วงกิจการ (กวาดทุกตัว ไม่ใช่ไล่ชื่อที่จำได้ — บทเรียน 0117)
 *   6. ค่าตั้งบาร์ต่อกิจการ: ENTITY_SETTING_KINDS = CHECK ล่าสุด · ย้ายค่าเดิมไปผูก bar_entity ก่อนใส่ CHECK · ไม่มีใครอ่าน bar_entity
 *   7. ฝั่งแอป: ทุก action รับ entityId · RPC ส่ง p_entity · เขียนตรงผ่าน writer() (guardScreenEntity) ก่อน · page ใช้ key
 *
 * 🪤 ตรวจโค้ดจริงหลังตัดคอมเมนต์ (D92/D95) · มี positive control กันเทสผ่านเพราะไม่เจออะไรเลย
 */

const MIG = path.resolve(__dirname, "../../supabase/migrations");
const FILES = fs.readdirSync(MIG).filter((f) => f.endsWith(".sql")).sort();
const F0120 = FILES.find((f) => f.includes("_entity_workspace_bar"))!;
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

/** ตารางบาร์ทุกตัว (ตรงกับ lib/shared/tenantTables.ts · สเปกส่วนที่ 3) */
const BAR_TABLES = [
  "bar_category", "bar_item", "bar_customer", "bar_menu", "bar_recipe", "bar_customer_fav",
  "bar_house_slot", "bar_recipe_slot", "bar_garnish", "bar_recipe_garnish",
  "bar_lab_category", "bar_lab_recipe", "bar_lab_use", "bar_lab_use_line",
  "bar_prep", "bar_prep_input", "bar_prep_batch", "bar_prep_batch_line",
  "bar_receive", "bar_sale", "bar_sale_item", "bar_move", "bar_post",
] as const;

/** ตารางที่เขียนผ่าน RPC definer เท่านั้น — ต้องไม่มี write policy (0064/0091/0092) */
const RPC_ONLY = [
  "bar_post", "bar_lab_category", "bar_lab_recipe", "bar_lab_use", "bar_lab_use_line",
  "bar_prep", "bar_prep_input", "bar_prep_batch", "bar_prep_batch_line",
] as const;

/** ชื่อฟังก์ชันทั้งหมดที่เคยประกาศ */
const ALL_FNS = (() => {
  const names = new Set<string>();
  for (const f of FILES) {
    for (const m of SRC.get(f)!.matchAll(/create\s+(?:or\s+replace\s+)?function\s+(?:public\.)?([a-z0-9_]+)\s*\(/gi)) names.add(m[1].toLowerCase());
  }
  return [...names];
})();
const touchesBar = (b: string) => BAR_TABLES.some((t) => new RegExp(`\\b(from|into|update|join)\\s+${t}\\b`, "i").test(b));

/**
 * แตะตารางบาร์แต่ไม่เรียก bar_guard/entity_guard โดยตั้งใจ (ต้องมีเหตุผลทุกตัว)
 * ★ invoker ทุกตัวในนี้ RLS 0120 กรอง "กิจการที่เลือกอยู่" ให้อีกชั้นเสมอ
 */
const EXEMPT: Record<string, string> = {
  bar_apply_move: "internal (ปิดจาก authenticated · D99) · ผู้เรียกคือ fn_bar_* ที่ผ่าน bar_guard แล้ว",
  bar_count_move: "internal (ปิดจาก authenticated · 0145) · ผู้เรียกคือ fn_bar_count / fn_bar_adjust / fn_bar_count_card ที่ผ่าน bar_guard แล้ว",
  fn_bar_count_plan: "invoker อ่านอย่างเดียว (RLS กรองกิจการ) · action ถาม reader() ก่อนเรียก (0145)",
  bar_house_slot_unit_guard: "trigger ตรวจหน่วย · ทำงานในจังหวะเขียนที่ผ่านด่านแล้ว",
  bar_lab_cut_garnish: "helper ของ fn_bar_lab_* ที่ผ่าน bar_guard แล้ว",
  bar_lab_cut_line: "helper ของ fn_bar_lab_* ที่ผ่าน bar_guard แล้ว",
  bar_lab_ensure_categories: "helper ของ fn_bar_lab_* ที่ผ่าน bar_guard แล้ว",
  bar_lab_next_id: "helper ของ fn_bar_lab_* ที่ผ่าน bar_guard แล้ว",
  bar_menu_has_recipe: "invoker อ่านอย่างเดียว (RLS กรองกิจการ)",
  bar_menu_lines: "invoker อ่านอย่างเดียว (RLS กรองกิจการ)",
  bar_menu_used_ids: "invoker อ่านอย่างเดียว (RLS กรองกิจการ) · ตัวตัดสินจริงคือ fn_bar_delete_menu",
  bar_prep_finish_batch: "helper ของ fn_bar_prep_finish/fn_bar_quick_sale ที่ผ่าน bar_guard แล้ว",
  fn_bar_receive_batch: "invoker ส่งต่อทีละแถวให้ fn_bar_receive (มี bar_guard) — ไม่เขียนตารางเอง",
  fn_bar_adjust_batch: "invoker ส่งต่อทีละแถวให้ fn_bar_adjust (มี bar_guard) — ไม่เขียนตารางเอง",
  fn_bar_data_entities: "definer อ่านอย่างเดียว · คืนแค่รหัสกิจการในสิทธิ์ (my_tenant + my_entities + has_cap bar.read)",
  // D194 (0123) — นำเข้าจากอีกกิจการ: ด่านอยู่ที่แกน fn_import_from_entity (entity_guard(p_to, 'admin') + ต้นทางในสิทธิ์)
  fn_import_from_entity: "แกนนำเข้า (definer) — entity_guard(p_to, 'admin') ด้วยชื่อพารามิเตอร์ p_to (ปลายทาง) ไม่ใช่ p_entity · ต้นทาง tenant เดียวกัน + my_entities (entityImportSql.test)",
  fn_import_bar: "ฟังก์ชันหมวดของแกนนำเข้า · ปิดจาก authenticated · ผู้เรียกคือ fn_import_from_entity ที่ผ่านด่านแล้วเท่านั้น",
  fn_doc_nos: "invoker อ่านเลขที่ใช้แล้ว · ผู้เรียกคือตัวออกเลขที่ผ่าน fn_doc_issue_guard (bar_* → bar_guard) แล้ว",
  fn_mig_truncate: "service role เท่านั้น (ห้ามเรียกบนระบบที่มีคนใช้ · D82)",
};

describe("D191 · bar_guard → entity_guard (นิยามล่าสุด)", () => {
  it("positive control: 0120 มีอยู่จริง และเป็นนิยามล่าสุดของ bar_guard", () => {
    expect(F0120).toBeTruthy();
    expect(latest("bar_guard").file).toBe(F0120);
  });

  it("bar_guard เรียก entity_guard(p_entity, p_cap) ก่อนคืน tenant", () => {
    const b = latest("bar_guard").body;
    expect(b).toMatch(/perform entity_guard\(p_entity, p_cap\);\s*return v_tenant;/);
    // ข้อความเดิม "ไปตั้งที่ ตั้งค่าบาร์" ชี้ผิดทางแล้ว (ยุบ bar_entity) — ต้องบอกให้รีเฟรช
    expect(b).not.toMatch(/ยังไม่ได้ตั้งกิจการของบาร์/);
  });

  it("ด่านออกเลขบิลบาร์ยังผ่าน bar_guard (จึงได้ด่านกิจการไปด้วย)", () => {
    expect(latest("fn_doc_issue_guard").body).toMatch(/left\(p_type, 4\) = 'bar_' then\s+perform bar_guard\(p_entity, 'bar\.write'\)/);
  });

  it("ทุกฟังก์ชันที่แตะตารางบาร์ (นิยามล่าสุด) เรียก bar_guard/entity_guard หรืออยู่ใน EXEMPT — ของใหม่ต้องเลือกฝั่ง", () => {
    const touch = ALL_FNS.filter((n) => touchesBar(latest(n).body));
    expect(touch.length, "positive control — ต้องเจอฟังก์ชันบาร์หลายตัว").toBeGreaterThan(30);
    const bad = touch.filter((n) => !(n in EXEMPT) && !/\b(bar_guard|entity_guard)\s*\(\s*p_entity\s*,/.test(latest(n).body));
    expect(bad, `แตะตารางบาร์แต่ไม่มีด่าน: ${bad.join(", ")}`).toEqual([]);
    // EXEMPT ต้องไม่ค้างชื่อที่ไม่มีอยู่จริง (ลิสต์เก่าเน่า = ใส่อะไรก็ผ่าน)
    for (const n of Object.keys(EXEMPT)) expect(ALL_FNS, n).toContain(n);
  });

  it("ค่าตั้งบาร์ที่ definer อ่านเอง กรองกิจการทุกจุด (ข้าม RLS — ไม่กรอง = ปัดเศษ/บัญชีเงินสดของกิจการอื่น)", () => {
    let n = 0;
    for (const fn of ALL_FNS) {
      // ตัวนี้ "ตั้งใจ" ไล่ทุกกิจการ (หาว่ากิจการไหนมีบาร์) — คืนแค่รหัสกิจการ ไม่ได้ใช้ค่าตั้ง
      if (fn === "fn_bar_data_entities") continue;
      const b = latest(fn).body;
      for (const m of b.matchAll(/from app_settings\b([\s\S]*?)(?:;|\)\s*into|\binto\b)/gi)) {
        if (!/'bar_(?!entity')/.test(m[1])) continue;
        n++;
        expect(m[1], `${fn}: ${m[1].trim().slice(0, 100)}`).toMatch(/entity_id = p_entity/);
      }
    }
    expect(n, "positive control (fn_bar_void_line · fn_bar_post_day)").toBeGreaterThanOrEqual(2);
  });

  it("🚫 ไม่มี my_default_entity() ในฟังก์ชันที่แตะตารางบาร์", () => {
    for (const fn of ALL_FNS.filter((n) => touchesBar(latest(n).body))) {
      expect(latest(fn).body, fn).not.toMatch(/my_default_entity\s*\(/);
    }
  });

  it("fn_bar_data_entities: definer ที่มีด่าน tenant + สิทธิ์ + cap · ปิด anon (D99)", () => {
    const b = latest("fn_bar_data_entities").body;
    expect(b).toMatch(/security definer/);
    expect(b).toMatch(/my_tenant\(\)/);
    expect(b).toMatch(/my_entities\(\)/);
    expect(b).toMatch(/has_cap\('bar\.read'\)/);
    expect(SRC.get(F0120)!).toMatch(/revoke execute on function fn_bar_data_entities\(\) from public, anon;/);
  });
});

describe("D191 · DDL ของ 0120", () => {
  const sql = stripSql(SRC.get(F0120)!);

  it.each(BAR_TABLES)("%s: drop default ของ entity_id", (t) => {
    expect(sql).toMatch(new RegExp(`alter table ${t}\\s+alter column entity_id drop default;`));
  });

  it("ล้าง policy เดิมของตารางบาร์ทุกตัวจาก pg_policies ก่อนสร้างใหม่ (D85)", () => {
    const i = sql.indexOf("from pg_policies");
    expect(i).toBeGreaterThan(0);
    const block = sql.slice(i, sql.indexOf("loop", i));
    for (const t of BAR_TABLES) expect(block, t).toContain(`'${t}'`);
    // ลบก่อนสร้าง
    expect(i).toBeLessThan(sql.indexOf("create policy"));
  });

  const pols = [...sql.matchAll(/create policy (\w+) on (\w+) for (\w+)[\s\S]*?;/g)];

  it("ทุก policy ของตารางบาร์กรอง tenant + (select my_current_entity()) ทั้ง using และ with check", () => {
    expect(pols.length, "positive control").toBeGreaterThanOrEqual(36);
    for (const m of pols) {
      const uses = m[0].match(/entity_id = \(select my_current_entity\(\)\)/g) ?? [];
      const clauses = (m[0].match(/\busing\b/g) ?? []).length + (m[0].match(/with check/g) ?? []).length;
      expect(uses.length, m[1]).toBe(clauses);
      expect((m[0].match(/tenant_id = \(select my_tenant\(\)\)/g) ?? []).length, m[1]).toBe(clauses);
    }
    const covered = new Set(pols.map((m) => m[2]));
    for (const t of BAR_TABLES) expect(covered.has(t), `${t} ไม่มี policy ใหม่`).toBe(true);
  });

  it("คง cap เดิม: อ่าน bar.read ทุกตัว · ชุดตกแต่ง/เหล้าประจำบ้าน เขียนด้วย bar.config · ที่เหลือ bar.write", () => {
    for (const m of pols) {
      if (m[3] === "select") expect(m[0], m[1]).toMatch(/has_cap\('bar\.read'\)/);
      else if (["bar_house_slot", "bar_garnish"].includes(m[2])) expect(m[0], m[1]).toMatch(/has_cap\('bar\.config'\)/);
      else expect(m[0], m[1]).toMatch(/has_cap\('bar\.write'\)/);
    }
  });

  it("ตารางที่เขียนผ่าน RPC เท่านั้นไม่มี write policy · เมนูไม่มี policy delete (ลบผ่าน fn_bar_delete_menu · 0096)", () => {
    for (const t of RPC_ONLY) expect(pols.filter((m) => m[2] === t && m[3] !== "select"), t).toEqual([]);
    const menu = pols.filter((m) => m[2] === "bar_menu").map((m) => m[3]).sort();
    expect(menu).toEqual(["insert", "select", "update"]);
  });

  it("🪤 format(): % ทุกตัวใน SQL ที่ประกอบสดต้องเป็น %I/%L/%s/%% (เจอจริงตอนลง: like 'zz-test-%' → error 22023)", () => {
    const raw = SRC.get(F0120)!;
    const blocks = [...raw.matchAll(/format\(\$f\$([\s\S]*?)\$f\$/g)].map((m) => m[1]);
    expect(blocks.length, "positive control").toBeGreaterThanOrEqual(1);
    for (const b of blocks) {
      const bad = [...b.replace(/%%/g, "").matchAll(/%(?![IsL])/g)];
      expect(bad.length, b.trim().slice(0, 80)).toBe(0);
    }
  });

  it("ด่านก่อนลง: bar_entity ต้องมีจริง · แถวเดียว · ข้อมูลบาร์ทุกแถวอยู่กิจการ bar_entity (ไม่งั้นหยุดทั้งไฟล์)", () => {
    const pre = sql.slice(0, sql.indexOf("update app_settings s"));
    expect(pre.match(/raise exception 'หยุด 0120/g)?.length).toBe(3);
    for (const t of BAR_TABLES) expect(pre, t).toContain(`'${t}'`);
  });
});

describe("D191 · คีย์ของตารางบาร์ (นิยามล่าสุด · กวาดทุกตัว)", () => {
  /** PK/unique/FK ในทุกไฟล์ที่สร้าง/แก้ตารางบาร์ */
  const defs: { file: string; table: string; kind: string; cols: string }[] = [];
  for (const f of FILES) {
    const s = stripSql(SRC.get(f)!);
    for (const m of s.matchAll(/create unique index (?:if not exists )?(\w+)\s+on (\w+)\s*\(([^)]*)\)/gi)) {
      if ((BAR_TABLES as readonly string[]).includes(m[2].toLowerCase())) defs.push({ file: f, table: m[2], kind: `unique index ${m[1]}`, cols: m[3] });
    }
    for (const m of s.matchAll(/(?:create table (?:if not exists )?(\w+)\s*\(|alter table (\w+)\s)([\s\S]*?);/gi)) {
      const tb = (m[1] ?? m[2]).toLowerCase();
      if (!(BAR_TABLES as readonly string[]).includes(tb)) continue;
      for (const c of m[3].matchAll(/(primary key|unique)\s*\(([^)]*)\)/gi)) defs.push({ file: f, table: tb, kind: c[1], cols: c[2] });
      for (const c of m[3].matchAll(/foreign key\s*\(([^)]*)\)\s*references (bar_\w+)/gi)) defs.push({ file: f, table: tb, kind: `fk→${c[2]}`, cols: c[1] });
    }
  }

  it("positive control: เจอ PK ครบทุกตาราง + unique + FK ระหว่างตารางบาร์", () => {
    for (const t of BAR_TABLES) expect(defs.some((d) => d.table === t && d.kind === "primary key"), t).toBe(true);
    expect(defs.filter((d) => d.kind.startsWith("fk→")).length).toBeGreaterThan(15);
    expect(defs.filter((d) => /unique/.test(d.kind)).length).toBeGreaterThanOrEqual(3);
  });

  it("PK · unique · FK ระหว่างตารางบาร์ ทุกตัวมี entity_id (ลูกอยู่กิจการเดียวกับแม่เสมอ)", () => {
    const bad = defs.filter((d) => !/\bentity_id\b/.test(d.cols)).map((d) => `${d.table} ${d.kind} (${d.file}): ${d.cols}`);
    expect(bad, `คีย์ที่ไม่พ่วงกิจการ: ${bad.join(" · ")}`).toEqual([]);
  });
});

describe("D191 · ค่าตั้งบาร์ต่อกิจการ", () => {
  const sql = stripSql(SRC.get(F0120)!);

  /** CHECK app_settings_entity_scope_check ฉบับล่าสุด */
  function latestScopeCheck(): string[] {
    let kinds: string[] | null = null;
    for (const f of FILES) {
      const m = stripSql(SRC.get(f)!).match(/app_settings_entity_scope_check check \(\s*\(kind in \(([^)]*)\)\) = \(entity_id is not null\)/);
      if (m) kinds = [...m[1].matchAll(/'([a-z_]+)'/g)].map((x) => x[1]);
    }
    return kinds ?? [];
  }

  it("ENTITY_SETTING_KINDS ตรงกับ CHECK ล่าสุดทุกตัว (ฝาแฝด) และ CHECK ล่าสุดอยู่ใน 0120", () => {
    expect(latestScopeCheck().sort()).toEqual([...ENTITY_SETTING_KINDS].sort());
    expect(sql).toMatch(/add constraint app_settings_entity_scope_check/);
  });

  it("ค่าตั้ง bar_* ทุกตัวใน whitelist (ยกเว้น bar_entity ที่ยุบแล้ว) เป็นต่อกิจการ — ไม่ตกตัวไหน", () => {
    let whitelist: string[] = [];
    for (const f of FILES) {
      const m = stripSql(SRC.get(f)!).match(/add constraint app_settings_kind_check\s+check \(kind in \(([\s\S]*?)\)\)/);
      if (m) whitelist = [...m[1].matchAll(/'([a-z_]+)'/g)].map((x) => x[1]);
    }
    const bar = whitelist.filter((k) => k.startsWith("bar_") && k !== "bar_entity").sort();
    expect(bar.length, "positive control").toBeGreaterThanOrEqual(12);
    expect(bar).toEqual([...BAR_SETTING_KINDS].sort());
  });

  it("🚨 ค่าเดิมย้ายไปผูกกิจการตาม bar_entity (สเปกส่วนที่ 11) ก่อนใส่ CHECK · ครบทุก kind", () => {
    const upd = sql.indexOf("update app_settings s");
    expect(upd).toBeGreaterThan(0);
    expect(upd).toBeLessThan(sql.indexOf("add constraint app_settings_entity_scope_check"));
    // 🪤 CHECK เดิม (0118) ห้าม bar_* มี entity_id — ต้องปลดก่อนย้าย ไม่งั้นล้ม 23514 (เจอจริงตอนลงครั้งแรก)
    const drop = sql.indexOf("drop constraint if exists app_settings_entity_scope_check");
    expect(drop).toBeGreaterThan(0);
    expect(drop).toBeLessThan(upd);
    const block = sql.slice(upd, sql.indexOf(";", upd));
    expect(block).toMatch(/b\.kind = 'bar_entity'/);
    const kinds = [...block.slice(block.indexOf("s.kind in")).matchAll(/'([a-z_]+)'/g)].map((x) => x[1]).sort();
    expect(kinds).toEqual([...BAR_SETTING_KINDS].sort());
  });

  it("🚫 แอปเลิกอ่าน/เขียน bar_entity (Q9 — kind คงไว้ใน CHECK แต่ไม่มีใครใช้)", () => {
    const files = [
      "app/(app)/bar/actions.ts", "app/(app)/bar/data.ts", "app/(app)/bar/_components/BarSettingsTab.tsx",
      "app/(app)/settings/settings-data.ts", "app/api/cron/tax-reminder/route.ts",
    ];
    for (const f of files) {
      const code = fs.readFileSync(f, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
      expect(code, f).not.toMatch(/"bar_entity"/);
    }
  });
});

describe("D191 · ฝั่งแอป", () => {
  const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  const actions = strip(fs.readFileSync("app/(app)/bar/actions.ts", "utf8"));
  const fns = actions.split(/\nexport async function /).slice(1);

  it("บาร์อยู่ใน ENTITY_SCOPED_MODULES (ตัวสลับบนแถบบน: มีผลกับ ผลิต · ขาย · บาร์)", () => {
    expect(ENTITY_SCOPED_MODULES).toContain("bar");
  });

  it("ทุก action รับ entityId (กิจการของจอ) เป็นพารามิเตอร์แรก", () => {
    expect(fns.length, "positive control").toBeGreaterThan(50);
    for (const f of fns) expect(f.slice(0, 120), f.slice(0, 30)).toMatch(/^\w+\(\s*entityId: string/);
  });

  it("RPC ทุกตัวส่ง p_entity ที่มาจากจอ (ไม่ใช่ค่าที่ server คิดเอง)", () => {
    const calls = [...actions.matchAll(/rpc\("((?:fn_|bar_)[a-z_]+)",\s*\{([\s\S]*?)\}\)/g)];
    expect(calls.length, "positive control").toBeGreaterThanOrEqual(30);
    for (const [, fn, args] of calls) expect(args, fn).toMatch(/p_entity:\s*entity\b/);
    expect(actions).toMatch(/const entity = screenEntity\(entityId\);/);
    expect(actions).not.toMatch(/barEntity\(/);
  });

  it("เขียนตรงเข้าตาราง (insert/update/delete/upsert/ค่าตั้ง) ผ่าน writer() → guardScreenEntity ก่อนเสมอ", () => {
    const writers = fns.filter((f) => /\.(insert|update|delete|upsert)\(|saveEntitySetting(List)?\(/.test(f));
    expect(writers.length, "positive control").toBeGreaterThanOrEqual(11);
    for (const f of writers) {
      const name = f.slice(0, f.indexOf("("));
      expect(f, name).toMatch(/await writer\(entityId, "bar\.(write|config)"\)/);
      expect(f.indexOf("await writer("), name).toBeLessThan(f.search(/\.(insert|update|delete|upsert)\(|saveEntitySetting(List)?\(/));
    }
    expect(actions).toMatch(/await guardScreenEntity\(supabase, entity, cap\)/);
  });

  it("D233 · อ่านเพื่อเตรียมเขียน (อ่านก่อนยิง RPC) ต้องผ่าน reader() → entity_guard ก่อนอ่าน — จอค้างกิจการเก่าได้ประโยค 'สลับในอีกแท็บ' ไม่ใช่ 'ไม่พบ…'", () => {
    const READ = /\.from\(|cnTotalsFromDb\(/;
    const readFirst = fns.filter((f) => {
      const r = f.search(READ), w = f.search(/\brpc\(/);
      return r >= 0 && w >= 0 && r < w;
    });
    const names = readFirst.map((f) => f.slice(0, f.indexOf("(")));
    // positive control: 4 ตัวที่เจอตอน D233 (editLine · closeSale · issueTaxInvoice · creditNote) ต้องยังถูกจับ
    expect(names).toEqual(expect.arrayContaining(["editLineAction", "closeSaleAction", "issueTaxInvoiceAction", "creditNoteAction"]));
    for (const f of readFirst) {
      const name = f.slice(0, f.indexOf("("));
      const g = f.indexOf("await reader(");
      expect(g, `${name}: ต้องเรียก reader() ก่อนอ่าน`).toBeGreaterThan(-1);
      expect(g, name).toBeLessThan(f.search(READ));
    }
    // reader = ตัวกลางเดียวกับด่านเขียน (ประโยคมาจาก entity_guard ที่เดียว) · cap แค่ bar.read (สิทธิ์งานจริงตรวจใน RPC)
    expect(actions).toMatch(/async function reader\([^)]*\) \{[\s\S]{0,200}await guardScreenEntity\(supabase, entity, "bar\.read"\)/);
    expect(actions).toMatch(/if \(err\) return \{ ok: false, error: err \}/);
  });

  it("D233 · ตัวจับทำงานจริง — action แบบเดิม (อ่านก่อน ไม่มี reader) ถูกจับ", () => {
    const old = 'creditNoteAction(entityId: string) { const entity = screenEntity(entityId); const calc = await cnTotalsFromDb(entity); return rpc("fn_bar_credit_note", { p_entity: entity }); }';
    const r = old.search(/\.from\(|cnTotalsFromDb\(/), w = old.search(/\brpc\(/);
    expect(r).toBeGreaterThan(-1);
    expect(r).toBeLessThan(w);
    expect(old.indexOf("await reader(")).toBe(-1);
  });

  it("โหลดใหม่ของกิจการของจอ · ค่าตั้งอ่านผ่าน settings_for() ของกิจการ", () => {
    // D247 — ถามด่านกิจการก่อนโหลด: จอค้างกิจการเก่าต้องได้ประโยค ไม่ใช่จอว่าง
    expect(actions).toMatch(/function reloadBarAction\(entityId: string\)[\s\S]{0,200}const \{ err \} = await reader\(entityId\);\s*if \(err\) return \{ ok: false, error: err \};[\s\S]{0,80}data: await getBarBootstrap\(entityId\)/);
    expect(actions).toMatch(/readSettings\(supabase, \["bar_revenue_account", "bar_income_cat"\], entity\)/);
    const data = strip(fs.readFileSync("app/(app)/bar/data.ts", "utf8"));
    expect(data).toMatch(/readSettings\(supabase, BAR_SETTING_KINDS, entityId\)/);
    expect(data).not.toMatch(/from\("app_settings"\)/);
  });

  it("page.tsx: readScreenEntity → BarApp key={entity.entityId} · BarApp ห่อ ScreenEntityProvider + ป้ายกิจการ", () => {
    const page = strip(fs.readFileSync("app/(app)/bar/page.tsx", "utf8"));
    expect(page).toMatch(/readScreenEntity\(/);
    expect(page).toMatch(/<BarApp[\s\S]*key=\{entity\.entityId\}/);
    expect(page).toMatch(/getBarBootstrap\(entity\.entityId\)/);
    const app = strip(fs.readFileSync("app/(app)/bar/_components/BarApp.tsx", "utf8"));
    expect(app).toMatch(/<ScreenEntityProvider value=\{entity\}>/);
    expect(app).toMatch(/<ScreenEntityBadge entity=\{entity\} \/>/);
    expect(app).toMatch(/reloadBarAction\(entity\.entityId\)/);
    expect(app).toMatch(/barElsewhereHint\(/);
    expect(app).toMatch(/switchEntityAction\(id\)/);
  });

  it("คอมโพเนนต์: ทุกการเรียก action ของบาร์ส่ง entityId เป็นอาร์กิวเมนต์แรก", () => {
    const dir = "app/(app)/bar/_components";
    const names = fns.map((f) => f.slice(0, f.indexOf("(")));
    let n = 0;
    for (const f of fs.readdirSync(dir).filter((x) => x.endsWith(".tsx"))) {
      const src = strip(fs.readFileSync(path.join(dir, f), "utf8"));
      for (const name of names) {
        for (const m of src.matchAll(new RegExp(`\\b${name}\\(([^)]{0,40})`, "g"))) {
          n++;
          expect(m[1], `${f}: ${m[0].slice(0, 60)}`).toMatch(/^\s*(entityId|boot\.entityId|entity\.entityId)\b/);
        }
      }
    }
    expect(n, "positive control").toBeGreaterThanOrEqual(60);
  });
});
