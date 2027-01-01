import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { ENTITY_SCOPED_MODULES } from "../shared/entityWorkspace";

/**
 * D189 — ทาง Y เฟส 2 (ผลิต) · เทสอ่านซอร์สบังคับ (สเปก ENTITY_WORKSPACE_SPEC ส่วนที่ 4 ท้าย)
 *
 *   1. ทุก definer/invoker ผลิต+สรรพสามิต (นิยาม **ล่าสุด**) เรียก entity_guard — หรืออยู่ในลิสต์ยกเว้นที่มีเหตุผล
 *   2. ทุก policy ของตารางผลิตใน 0116 มี my_current_entity() · drop policy เดิมทั้งหมดก่อน (D85)
 *   3. ตารางผลิตทุกตัวไม่มีค่าปริยายของ entity_id (D187) · ไม่มี my_default_entity() ในฟังก์ชันผลิต
 *   4. ฝั่งแอป: ทุกคำสั่งเขียนตรงใน production/actions.ts ผ่านด่าน + RPC ผลิตทุกตัวส่ง p_entity
 *
 * 🪤 ตรวจโค้ดจริงหลังตัดคอมเมนต์ (D92/D95) · มี positive control กันเทสผ่านเพราะไม่เจออะไรเลย
 */

const MIG = path.resolve(__dirname, "../../supabase/migrations");
const FILES = fs.readdirSync(MIG).filter((f) => f.endsWith(".sql")).sort();
const F0116 = FILES.find((f) => f.includes("_entity_workspace_production"))!;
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

/** ตารางผลิตในสเปกส่วนที่ 3 */
const PROD_TABLES = [
  "materials", "containers", "products", "stock_product",
  "log_material", "log_ferment", "log_distill", "log_distill_run", "log_ferment_monitor",
  "log_dilute", "log_product", "log_ferment_draw", "log_redistill", "log_redistill_round",
  "excise_month_close",
] as const;

/** ฟังก์ชันผลิต + สรรพสามิตที่ต้องเรียก entity_guard (สเปกส่วนที่ 4) */
const GUARDED = [
  // definer
  "fn_receive_material", "fn_sell_product",
  "fn_excise_close_month", "fn_excise_reopen_month", "fn_excise_month_closed",
  "fn_excise_month_totals", "fn_excise_recompute_hidden",
  // D227 (0133) — ลบสินค้า + แถวสต็อกยอด 0 (stock_product ไม่มี policy เขียน)
  "fn_delete_product",
  // invoker ที่ค้นด้วยเลข batch/ล็อต
  "fn_save_ferment", "fn_close_batch", "fn_reopen_distill_batch", "fn_delete_ferment_batch", "fn_draw_fermented",
  "fn_open_redistill_lot", "fn_close_redistill_lot", "fn_reopen_redistill_lot", "fn_delete_redistill_lot",
  "fn_save_redistill_round", "fn_delete_redistill_round",
  // เลข batch/ล็อตนับต่อกิจการ
  "fn_doc_issue_guard",
] as const;

/**
 * ยกเว้น — แตะตารางผลิตแต่ไม่เรียก entity_guard โดยตั้งใจ (ต้องมีเหตุผลทุกตัว)
 */
const EXEMPT: Record<string, string> = {
  apply_stock_delta: "trigger ภายใน (ปิดจาก anon/authenticated · D99) — ใช้ entity ของแถวเสมอ",
  trg_update_stock_product: "trigger บน log_product — ส่ง entity ของแถวต่อ",
  recompute_stock_product: "ซ่อมสต็อกทั้ง tenant ทุกกิจการ (ด่าน tenant + prod.write ในตัว · 0074)",
  fn_stock_drift:
    "ตรวจสต็อกทั้ง tenant ทุกกิจการ อ่านอย่างเดียว · invoker + execute ให้ service_role เท่านั้น (cron D225 · 0131)",
  fn_excise_months_open:
    "อ่านอย่างเดียวคืน boolean · 🔁 D190 (0118): ปิดจาก authenticated + นับเฉพาะแถวของกิจการ — " +
    "ผู้เรียกมีแต่ definer ที่ผ่าน entity_guard แล้ว (fn_cancel_order = sales.config · fn_excise_recompute_hidden = prod.*)",
  fn_raw_spirit_remaining: "invoker อ่านอย่างเดียว (RLS คุม) · ผู้เรียกเดียวคือ fn_open_redistill_lot ที่ผ่านด่านแล้ว",
  fn_doc_nos: "invoker อ่านอย่างเดียว (RLS คุม) · ผู้เรียกคือตัวออกเลขที่ผ่าน fn_doc_issue_guard แล้ว",
  fn_mig_truncate: "service role เท่านั้น (D82)",
  fn_mig_set_triggers: "service role เท่านั้น (D82)",
  // 🔁 D190 (0118) — ฝั่งขายมีด่าน entity_guard แล้ว · ตรวจที่ lib/sales/entityWorkspaceSql.test.ts (เทสนี้คุมแค่ฝั่งผลิต)
  fn_confirm_fulfillment: "ฝั่งขาย — ด่านอยู่ใน 0118 (lib/sales/entityWorkspaceSql.test.ts)",
  fn_cancel_order: "ฝั่งขาย — ด่านอยู่ใน 0118 (lib/sales/entityWorkspaceSql.test.ts)",
  fn_sales_credit_note: "ฝั่งขาย — ด่านอยู่ใน 0118 (lib/sales/entityWorkspaceSql.test.ts)",
  fn_sales_cn_void_row:
    "ฝั่งขาย (D232 · 0137) — ตัวกลางเรียกตรงไม่ได้ · ผู้เรียก fn_sales_void_credit_note ผ่าน sales.config + entity_guard (lib/sales/entityWorkspaceSql.test.ts)",
  // D234 (0139) — ฟื้นออเดอร์: อ่าน/ลบแถว log_product ของ ref ออเดอร์ (ด่านขายอยู่ lib/sales/entityWorkspaceSql.test.ts)
  fn_sales_revive_order: "ฝั่งขาย (D234 · 0139) — sales.config + entity_guard · ลบเฉพาะแถว 'รับ' ที่การยกเลิกจดไว้ (id + ref + ข้อความ)",
  fn_sales_revive_facts: "ฝั่งขาย (D234 · 0139) — ตัวกลางอ่านอย่างเดียวเรียกตรงไม่ได้ · ผู้เรียกผ่าน sales.config + entity_guard แล้ว",
  fn_sales_cancel_backfill: "ฝั่งขาย (D234 · 0139) — service_role เท่านั้น (เติมย้อนหลังครั้งเดียว + test:tenant) · ไล่ทุก tenant โดยตั้งใจ",
};

describe("D189 · ฟังก์ชันผลิตเรียก entity_guard (นิยามล่าสุด)", () => {
  it("positive control: 0116 มีอยู่จริง และเป็นที่นิยามล่าสุดของฟังก์ชันผลิตส่วนใหญ่", () => {
    expect(F0116).toBeTruthy();
    expect(latest("fn_save_ferment").file).toBe(F0116);
  });

  it.each(GUARDED)("%s เรียก entity_guard(…)", (fn) => {
    expect(latest(fn).body).toMatch(/entity_guard\s*\(/);
  });

  it("ทุกฟังก์ชันที่แตะตารางผลิต (นิยามล่าสุด) อยู่ใน GUARDED หรือ EXEMPT — ของใหม่ต้องเลือกฝั่ง", () => {
    const names = new Set<string>();
    for (const f of FILES) {
      const s = SRC.get(f)!;
      for (const m of s.matchAll(/create\s+(?:or\s+replace\s+)?function\s+(?:public\.)?([a-z0-9_]+)\s*\(/gi)) names.add(m[1].toLowerCase());
    }
    const touch = [...names].filter((n) => {
      const b = latest(n).body;
      return PROD_TABLES.some((t) => new RegExp(`\\b(from|into|update|join)\\s+${t}\\b`, "i").test(b));
    });
    expect(touch.length, "positive control — ต้องเจอฟังก์ชันผลิตหลายตัว").toBeGreaterThan(15);
    const unknown = touch.filter((n) => !(GUARDED as readonly string[]).includes(n) && !(n in EXEMPT));
    expect(unknown, `ฟังก์ชันใหม่แตะตารางผลิตแต่ไม่อยู่ในลิสต์: ${unknown.join(", ")}`).toEqual([]);
  });

  it("🚫 ไม่มี my_default_entity() ในฟังก์ชันผลิต (ลืมส่งกิจการต้องล้มดัง ไม่ตกกิจการหลักเงียบ ๆ)", () => {
    for (const fn of GUARDED) expect(latest(fn).body, fn).not.toMatch(/my_default_entity\s*\(/);
  });

  it("invoker ที่ค้นด้วยเลข batch/ล็อต: ทุกคำสั่ง where ที่ใช้ batch/lot พ่วง entity_id = p_entity", () => {
    const KEYED = [
      "fn_reopen_distill_batch", "fn_delete_ferment_batch", "fn_close_redistill_lot", "fn_reopen_redistill_lot",
      "fn_delete_redistill_lot", "fn_save_redistill_round", "fn_delete_redistill_round", "fn_raw_spirit_remaining",
    ];
    for (const fn of KEYED) {
      const b = latest(fn).body;
      const wheres = [...b.matchAll(/where\s+([^;]*?)(?:;|\)|then|\n\s*(?:get|if|return|insert|update|delete|select))/gi)]
        .map((m) => m[1])
        .filter((w) => /\b(batch|lot_no|redistill_lot|doc_ref|product_name)\s*=/.test(w));
      expect(wheres.length, `${fn} — positive control`).toBeGreaterThan(0);
      for (const w of wheres) expect(w, `${fn}: ${w.trim().slice(0, 80)}`).toMatch(/entity_id\s*=\s*p_entity/);
    }
  });

  it("เลขล็อต/รอบนับต่อกิจการ: on conflict ของรอบกลั่นซ้ำพ่วง entity_id", () => {
    expect(latest("fn_save_redistill_round").body).toMatch(/on conflict \(tenant_id, entity_id, lot_no, round_no\)/);
  });

  it("เลข batch/ล็อต: fn_doc_entity_for เลิกบังคับ prod_* เป็นกิจการหลัก · fn_doc_nos กรองกิจการ", () => {
    expect(latest("fn_doc_entity_for").body).not.toMatch(/'prod_'/);
    const nos = latest("fn_doc_nos").body;
    for (const t of ["log_ferment", "log_distill", "log_ferment_draw", "log_redistill"]) {
      expect(nos, t).toMatch(new RegExp(`from ${t} where p_type = 'prod_(batch|lot)' and tenant_id = p_tenant and entity_id = p_entity`));
    }
  });
});

describe("D189 · unique ของตารางผลิตพ่วงกิจการทุกตัว (นิยามล่าสุด)", () => {
  // 🐞 0116 ตก `log_dilute_lot_leg` (unique บน log_dilute ไม่มี entity) → ล็อตเลขเดียวกันเปิดในโรงที่ 2 ไม่ได้
  //    (test:tenant จับได้หลังลง DB) ⇒ ตรวจแบบกวาดทุกไฟล์ ไม่ใช่ไล่ชื่อที่จำได้
  it("unique index / unique constraint ทุกตัวบนตารางผลิต (ที่ยังไม่ถูก drop) มี entity_id", () => {
    const last = new Map<string, { file: string; cols: string }>();
    for (const f of FILES) {
      const s = stripSql(SRC.get(f)!);
      for (const m of s.matchAll(/drop index if exists (\w+)/gi)) last.delete(m[1].toLowerCase());
      for (const m of s.matchAll(/drop constraint (?:if exists )?(\w+)/gi)) last.delete(m[1].toLowerCase());
      for (const m of s.matchAll(/create unique index (?:if not exists )?(\w+)\s+on (\w+)\s*\(([^)]*)\)/gi)) {
        if ((PROD_TABLES as readonly string[]).includes(m[2].toLowerCase())) last.set(m[1].toLowerCase(), { file: f, cols: m[3] });
      }
      // constraint ที่ประกาศในตาราง/alter table ของตารางผลิต
      for (const m of s.matchAll(/(?:create table (?:if not exists )?(\w+)|alter table (\w+))([\s\S]*?);/gi)) {
        const tb = (m[1] ?? m[2]).toLowerCase();
        if (!(PROD_TABLES as readonly string[]).includes(tb)) continue;
        for (const c of m[3].matchAll(/constraint (\w+)\s+unique\s*\(([^)]*)\)/gi)) last.set(c[1].toLowerCase(), { file: f, cols: c[2] });
      }
    }
    expect(last.size, "positive control — ต้องเจอหลายตัว").toBeGreaterThanOrEqual(5);
    const bad = [...last].filter(([, v]) => !/\bentity_id\b/.test(v.cols)).map(([k, v]) => `${k} (${v.file}): ${v.cols}`);
    expect(bad, `unique ที่ไม่พ่วงกิจการ: ${bad.join(" · ")}`).toEqual([]);
  });
});

describe("D189 · DDL ของ 0116", () => {
  const sql = stripSql(fs.readFileSync(path.join(MIG, F0116), "utf8"));

  it.each(PROD_TABLES)("%s: drop default ของ entity_id", (t) => {
    expect(sql).toMatch(new RegExp(`alter table ${t}\\s+alter column entity_id drop default;`));
  });

  it("ล้าง policy เดิมของตารางผลิตทุกตัวจาก pg_policies ก่อนสร้างใหม่ (D85)", () => {
    const block = sql.slice(sql.indexOf("from pg_policies"), sql.indexOf("loop", sql.indexOf("from pg_policies")));
    for (const t of PROD_TABLES) expect(block, t).toContain(`'${t}'`);
  });

  it("ทุก policy ที่สร้างใน 0116 กรอง (select my_current_entity()) ทั้ง using และ with check", () => {
    const direct = [...sql.matchAll(/create policy (\w+) on (\w+)[\s\S]*?;/g)];
    const loop = sql.slice(sql.indexOf("tables text[] := array["), sql.indexOf("end $$;", sql.indexOf("tables text[] := array[")));
    expect(direct.length, "positive control").toBeGreaterThanOrEqual(6);
    for (const m of direct) {
      expect(PROD_TABLES as readonly string[], m[2]).toContain(m[2]);
      const uses = m[0].match(/\(select my_current_entity\(\)\)/g) ?? [];
      const need = /with check/.test(m[0]) ? 2 : 1;
      expect(uses.length, m[1]).toBeGreaterThanOrEqual(need);
    }
    // ตารางที่สร้างผ่านลูป
    expect((loop.match(/\(select my_current_entity\(\)\)/g) ?? []).length).toBe(3);
    const covered = new Set([...direct.map((m) => m[2]), ...[...loop.matchAll(/'([a-z_]+)'/g)].map((m) => m[1])]);
    for (const t of PROD_TABLES) expect(covered.has(t), `${t} ไม่มี policy ใหม่`).toBe(true);
  });

  it("ทะเบียน PK/FK พ่วงกิจการ (Q1) + ล็อตกลั่นซ้ำ (Q5)", () => {
    for (const t of ["materials", "containers", "products"]) {
      expect(sql).toMatch(new RegExp(`alter table ${t}\\s+drop constraint ${t}_pkey,\\s*add primary key \\(tenant_id, entity_id, \\w+\\)`));
    }
    expect(sql).toMatch(/materials_name_key unique \(tenant_id, entity_id, name\)/);
    for (const fk of ["log_material_material_id_fkey", "log_ferment_container_id_fkey", "log_product_product_id_fkey",
      "stock_product_product_id_fkey", "sale_menu_product_id_fkey"]) {
      expect(sql, fk).toMatch(new RegExp(`add constraint ${fk}\\s+foreign key \\(tenant_id, entity_id, \\w+\\)`));
    }
    expect(sql).toMatch(/lr_lot_key unique \(tenant_id, entity_id, lot_no\)/);
    expect(sql).toMatch(/lrr_lot_fk\s+foreign key \(tenant_id, entity_id, lot_no\)/);
    // D137 — FK composite ห้าม on delete set null เปล่า
    expect(sql).not.toMatch(/on delete set null/i);
  });
});

describe("D189 · ฝั่งแอป", () => {
  const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  const actions = strip(fs.readFileSync("app/(app)/production/actions.ts", "utf8"));

  it("ผลิตอยู่ใน ENTITY_SCOPED_MODULES (ตัวสลับบนแถบบนขึ้น + ป้าย มีผลกับ: ผลิต)", () => {
    expect(ENTITY_SCOPED_MODULES).toContain("production");
  });

  it("ทุกคำสั่งเขียนตรง (insert/update/delete) ใน production/actions.ts อยู่ใน action ที่ผ่าน writer() ก่อน", () => {
    const fns = actions.split(/\nexport async function /).slice(1);
    const writers = fns.filter((f) => /\.(insert|update|delete)\(/.test(f));
    expect(writers.length, "positive control").toBeGreaterThanOrEqual(12);
    for (const f of writers) {
      const name = f.slice(0, f.indexOf("("));
      expect(f, name).toMatch(/await writer\((input\.)?entityId\)/);
      expect(f.indexOf("writer("), name).toBeLessThan(f.search(/\.(insert|update|delete)\(/));
      if (/\.(update|delete)\(/.test(f)) expect(f, name).toContain('.eq("entity_id", entityId)');
      if (/\.insert\(/.test(f)) expect(f, name).toContain("entity_id: input.entityId");
    }
  });

  it("RPC ผลิตทุกตัวส่ง p_entity", () => {
    const calls = [...actions.matchAll(/rpc\("(fn_[a-z_]+)",\s*\{([\s\S]*?)\}\)/g)];
    expect(calls.length, "positive control").toBeGreaterThanOrEqual(10);
    for (const [, fn, args] of calls) expect(args, fn).toMatch(/p_entity:\s*(input\.)?entityId/);
  });

  it("ทะเบียน (จัดการข้อมูล) ผ่านด่าน + ใส่ entity_id ของจอเองเสมอ", () => {
    const m = strip(fs.readFileSync("app/(app)/production/master-actions.ts", "utf8"));
    expect(m.match(/guardScreenEntity\(supabase, entityId, "prod\.write"\)/g)?.length).toBe(2);
    expect(m).toContain("saveMasterRow(supabase, { entity: entityId, table, row, isNew })");
    const save = strip(fs.readFileSync("lib/production/masterSave.ts", "utf8"));
    expect(save, "กิจการของจอทับค่าที่มากับ row เสมอ").toContain("{ ...o.row, entity_id: o.entity }");
    expect(m).toContain('.eq(pk, id).eq("entity_id", entityId)');
  });

  it("เลข batch/ล็อตที่เสนอส่งกิจการของจอ (ไม่ใช่ null)", () => {
    const d = strip(fs.readFileSync("app/(app)/production/data.ts", "utf8"));
    expect(d).toContain('rpc("fn_suggest_doc_no", { p_type: type, p_entity: entityId, p_date: dateISO })');
  });
});
