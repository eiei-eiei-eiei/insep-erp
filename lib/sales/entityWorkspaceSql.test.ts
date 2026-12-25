import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { ENTITY_SCOPED_MODULES } from "../shared/entityWorkspace";
import { ENTITY_SETTING_KINDS } from "../shared/entitySettings";

/**
 * D190 — ทาง Y เฟส 3 (ขาย · migration 0118) · เทสอ่านซอร์สบังคับ (สเปก ENTITY_WORKSPACE_SPEC ส่วนที่ 4 ท้าย)
 *
 *   1. ทุกฟังก์ชันที่แตะตารางขาย (นิยาม **ล่าสุด**) เรียก entity_guard — หรืออยู่ในลิสต์ยกเว้นที่มีเหตุผล
 *   2. 🚨 ทุกที่ที่ค้น/แก้ sales_orders ในฟังก์ชันที่มีด่าน พ่วง `entity_id = p_entity` (ค้นออเดอร์ด้วย tenant+entity+qu_no)
 *   3. ตารางขายทุกตัว: drop default · policy ใหม่มี my_current_entity() · drop policy เดิมจาก pg_policies (D85)
 *   4. ตารางลูก FK 3 คอลัมน์ชี้แม่ · unique ทุกตัวพ่วงกิจการ ยกเว้นเลขเอกสารที่ Q4 ตั้งใจให้ไม่ซ้ำทั้ง tenant
 *   5. เลขขายนับต่อกิจการ + ด่านตัวนำหน้าไม่ซ้ำ (ตอนบันทึกรูปแบบ + ตอนออกเลข)
 *   6. ค่าตั้งต่อกิจการ: ENTITY_SETTING_KINDS ตรงกับ CHECK ใน SQL · เลิก sales_doc_entity / sales_revenue_entity
 *   7. ฝั่งแอป: ทุก action เขียนขายส่ง entityId · เขียนตรงผ่าน guardScreenEntity · page ใช้ key={entityId}
 *
 * 🪤 ตรวจโค้ดจริงหลังตัดคอมเมนต์ (D92/D95) · มี positive control กันเทสผ่านเพราะไม่เจออะไรเลย
 */

const MIG = path.resolve(__dirname, "../../supabase/migrations");
const FILES = fs.readdirSync(MIG).filter((f) => f.endsWith(".sql")).sort();
const F0118 = FILES.find((f) => f.includes("_entity_workspace_sales"))!;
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

/** ตารางขายในสเปกส่วนที่ 3 */
const SALES_TABLES = [
  "sales_orders", "sales_order_items", "sales_payments", "sales_installments", "sales_credit_notes",
  "sale_menu", "warehouse_stock", "stock_moves",
] as const;
const CHILD_TABLES = ["sales_order_items", "sales_payments", "sales_installments", "sales_credit_notes"] as const;

/** ฟังก์ชันขายที่ต้องเรียก entity_guard (สเปกส่วนที่ 4) */
const GUARDED = [
  // definer
  "fn_confirm_fulfillment", "fn_cancel_order", "fn_sales_credit_note", "fn_apply_order_action",
  "fn_sales_edit_payment", "fn_sales_set_plan", "fn_sales_installment_invoice",
  "fn_sales_void_installment_invoice", "fn_void_deposit_invoice",
  // invoker
  "fn_save_quotation", "fn_update_quotation", "fn_quotation_close_revision", "fn_manual_stock_move",
  // เดิมผลิต (0116) — แตะ sales_orders ตอนหาออเดอร์ที่ยกเลิก
  "fn_excise_recompute_hidden",
  // D227 (0133) — ลบสินค้า: นับ sale_menu ที่ผูกอยู่ก่อนลบ (อ่านอย่างเดียว)
  "fn_delete_product",
  // D230 (0135) — ยกเลิกการรับเงินครั้งล่าสุด (sales.config)
  "fn_sales_void_payment",
  // D232 (0137) — ยกเลิกใบลดหนี้ขาย · ออกใบใหม่แทน (sales.config)
  "fn_sales_void_credit_note", "fn_sales_replace_cancel_cn",
  // D234 (0139) — ฟื้นออเดอร์ที่ยกเลิกผิด + ข้อมูลป๊อปอัพ (sales.config)
  "fn_sales_revive_order", "fn_sales_revive_plan",
] as const;

/** แตะตารางขายแต่ไม่เรียก entity_guard โดยตั้งใจ (ต้องมีเหตุผลทุกตัว) */
const EXEMPT: Record<string, string> = {
  fn_doc_nos:
    "invoker อ่านอย่างเดียว · ผู้เรียกคือตัวออกเลขที่ผ่าน fn_doc_issue_guard แล้ว · เลขขายตรวจซ้ำทั้ง tenant โดยตั้งใจ " +
    "(PK sales_orders คง (tenant, qu_no) — Q4)",
  fn_quotation_fingerprint: "invoker อ่านอย่างเดียว · ผู้เรียกเดียวคือ fn_update_quotation / fn_quotation_close_revision ที่ผ่านด่านแล้ว",
  sales_installment_paid: "invoker อ่านอย่างเดียว (helper ของ definer ขายที่ผ่านด่านแล้ว) · qu_no ไม่ซ้ำทั้ง tenant",
  fn_sales_cn_void_row:
    "definer ตัวกลาง · authenticated เรียกตรงไม่ได้ (revoke) · ผู้เรียกคือ fn_sales_void_credit_note / fn_sales_replace_cancel_cn " +
    "ที่ผ่าน has_cap + entity_guard แล้ว · ค้นทุกตารางด้วย p_entity ที่ผ่านด่านมา",
  fn_sales_revive_facts:
    "definer ตัวกลาง อ่านอย่างเดียว · authenticated เรียกตรงไม่ได้ (revoke) · ผู้เรียกคือ fn_sales_revive_plan / fn_sales_revive_order " +
    "ที่ผ่าน has_cap + entity_guard แล้ว · ค้นทุกตารางด้วย p_entity ที่ผ่านด่านมา",
  fn_sales_cancel_backfill:
    "service_role เท่านั้น (เติมย้อนหลังครั้งเดียวใน 0139 + test:tenant) · ไล่ทุก tenant/กิจการโดยตั้งใจ — ไม่มีผู้ใช้/กิจการที่เลือก",
  fn_sales_order_snapshot:
    "invoker อ่านอย่างเดียว · authenticated เรียกตรงไม่ได้ (revoke) · ผู้เรียกคือ fn_apply_order_action / fn_sales_void_payment ที่ผ่านด่านแล้ว",
};

describe("D190 · ฟังก์ชันขายเรียก entity_guard (นิยามล่าสุด)", () => {
  it("positive control: 0118 มีอยู่จริง และเป็นนิยามล่าสุดของฟังก์ชันขาย", () => {
    expect(F0118).toBeTruthy();
    expect(latest("fn_confirm_fulfillment").file).toBe(F0118);
  });

  it.each(GUARDED)("%s เรียก entity_guard(…)", (fn) => {
    expect(latest(fn).body).toMatch(/entity_guard\s*\(\s*p_entity\s*,/);
  });

  it("ทุกฟังก์ชันที่แตะตารางขาย (นิยามล่าสุด) อยู่ใน GUARDED หรือ EXEMPT — ของใหม่ต้องเลือกฝั่ง", () => {
    const names = new Set<string>();
    for (const f of FILES) {
      for (const m of SRC.get(f)!.matchAll(/create\s+(?:or\s+replace\s+)?function\s+(?:public\.)?([a-z0-9_]+)\s*\(/gi)) names.add(m[1].toLowerCase());
    }
    const touch = [...names].filter((n) => {
      const b = latest(n).body;
      return SALES_TABLES.some((t) => new RegExp(`\\b(from|into|update|join)\\s+${t}\\b`, "i").test(b));
    });
    expect(touch.length, "positive control — ต้องเจอฟังก์ชันขายหลายตัว").toBeGreaterThan(12);
    const unknown = touch.filter((n) => !(GUARDED as readonly string[]).includes(n) && !(n in EXEMPT));
    expect(unknown, `ฟังก์ชันใหม่แตะตารางขายแต่ไม่อยู่ในลิสต์: ${unknown.join(", ")}`).toEqual([]);
  });

  it("🚫 ไม่มี my_default_entity() ในฟังก์ชันขาย (ลืมส่งกิจการต้องล้มดัง ไม่ตกกิจการหลักเงียบ ๆ)", () => {
    for (const fn of [...GUARDED, ...Object.keys(EXEMPT)]) expect(latest(fn).body, fn).not.toMatch(/my_default_entity\s*\(/);
  });

  it("🚨 ค้น/แก้ sales_orders ทุกจุดในฟังก์ชันที่มีด่าน พ่วงกิจการ (ไม่ใช่ qu_no อย่างเดียว · สเปกส่วนที่ 4)", () => {
    let n = 0;
    for (const fn of GUARDED) {
      const b = latest(fn).body;
      // select … from sales_orders … where … / update sales_orders … where … (ถึง ; หรือ for update)
      for (const m of b.matchAll(/(?:from|update)\s+sales_orders\b(?:\s+(?!where\b|set\b)\w+)?[\s\S]*?where\s+([\s\S]*?)(?:;|for update|\)\s*(?:then|loop))/gi)) {
        n++;
        expect(m[1], `${fn}: ${m[1].trim().slice(0, 90)}`).toMatch(/entity_id\s*=\s*(p_entity|lp\.entity_id)/);
      }
      // join sales_orders ต้องจับคู่กิจการด้วย
      for (const m of b.matchAll(/join\s+sales_orders\s+(\w+)\s+on\s+([\s\S]*?)\bwhere\b/gi)) {
        n++;
        expect(m[2], `${fn}: join`).toMatch(new RegExp(`${m[1]}\\.entity_id\\s*=`));
      }
    }
    expect(n, "positive control").toBeGreaterThan(15);
  });

  it("บิลรายรับลงกิจการของออเดอร์ (เลิกรับกิจการจาก payload — sales_revenue_entity ยุบแล้ว)", () => {
    const b = latest("fn_apply_order_action").body;
    expect(b).not.toMatch(/p_revenue->>'entityId'/);
    expect(b).toMatch(/'ปกติ', p_entity, p_revenue->>'idempotencyKey', 'sales'/);
  });

  it("insert ลงตารางลูก/ออเดอร์ ระบุ entity_id เอง (ไม่มีค่าปริยายแล้ว)", () => {
    const cases: [string, RegExp][] = [
      ["fn_save_quotation", /insert into sales_orders\(\s*entity_id,/],
      ["fn_save_quotation", /insert into sales_order_items\(entity_id,/],
      ["fn_update_quotation", /insert into sales_order_items\(entity_id,/],
      ["fn_apply_order_action", /insert into sales_payments\(tenant_id, entity_id,/],
      ["fn_sales_set_plan", /insert into sales_installments\(tenant_id, entity_id,/],
    ];
    for (const [fn, re] of cases) expect(latest(fn).body, fn).toMatch(re);
  });

  it("fn_excise_months_open: นับเฉพาะแถวของกิจการ + ปิดจาก authenticated (ผู้เรียกเป็น definer ที่ผ่านด่านแล้ว)", () => {
    expect(latest("fn_excise_months_open").body).toMatch(/lp\.entity_id = p_entity/);
    const sql = SRC.get(F0118)!;
    expect(sql).toMatch(/revoke execute on function fn_excise_months_open\(uuid, text, text\) from public, anon, authenticated;/);
  });
});

describe("D190 · เลขขายนับต่อกิจการ (Q4)", () => {
  it("fn_doc_entity_for เลิกอ่าน sales_doc_entity / sales_revenue_entity — ทุกชนิดใช้กิจการที่ส่งมา", () => {
    const b = latest("fn_doc_entity_for").body;
    expect(b).not.toMatch(/sales_doc_entity|sales_revenue_entity|'sales_'/);
    expect(b).toMatch(/select nullif\(p_entity, ''\)/);
  });
  it("ด่านออกเลข sales_* = entity_guard (ต้องเป็นกิจการที่เลือกอยู่)", () => {
    expect(latest("fn_doc_issue_guard").body).toMatch(/perform entity_guard\(p_entity, 'sales\.write'\)/);
  });
  it("ด่านตัวนำหน้าซ้ำข้ามกิจการ: ตอนบันทึกรูปแบบ + ตอนออกเลข + พรีวิว", () => {
    expect(latest("fn_next_doc_no").body).toMatch(/fn_doc_sales_prefix_clash\(v_tenant, p_type, v_entity, v_cfg\)[\s\S]*raise exception '%', v_clash/);
    expect(latest("fn_doc_numbering_save").body).toMatch(/fn_doc_sales_prefix_clash\(v_tenant, p_type, v_entity, v_cfg\)[\s\S]*raise exception '%', v_err/);
    expect(latest("fn_doc_numbering_preview").body).toMatch(/fn_doc_sales_prefix_clash\(/);
    const clash = latest("fn_doc_sales_prefix_clash").body;
    expect(clash).toMatch(/entity_id <> p_entity/);
    expect(clash).toMatch(/upper\(/); // ไม่สนตัวพิมพ์เล็ก/ใหญ่
  });
  it("รูปแบบปริยายของกิจการที่ไม่ใช่กิจการหลักมีรหัสกิจการ · กิจการหลักได้ค่าเดิม", () => {
    const b = latest("fn_doc_cfg_get").body;
    expect(b).toMatch(/p_entity <> fn_doc_main_entity\(p_tenant\)/);
    expect(b).toMatch(/'-' \|\| p_entity \|\| '-'/);
    expect(b).toMatch(/else fn_doc_default\(p_type\) end/);
  });
  it("ใบลดหนี้ / ใบเสนอราคา ขอเลขของกิจการออเดอร์ (ไม่ส่ง null)", () => {
    for (const fn of ["fn_cancel_order", "fn_sales_credit_note"]) {
      expect(latest(fn).body, fn).toMatch(/fn_next_doc_no\('sales_cn', p_entity,/);
      expect(latest(fn).body, fn).not.toMatch(/fn_next_doc_no\('sales_cn', null/);
    }
    const q = latest("fn_save_quotation").body;
    expect(q).toMatch(/fn_next_doc_no\('sales_qu', p_entity\)/);
    expect(q).toMatch(/fn_next_doc_no\('sales_ord', p_entity\)/);
    // ★ ออกเลขหลังผ่านด่าน (ไม่ใช่ตอนประกาศตัวแปร)
    expect(q.indexOf("entity_guard(")).toBeLessThan(q.indexOf("fn_next_doc_no('sales_qu'"));
  });
});

describe("D190 · DDL ของ 0118", () => {
  const sql = stripSql(SRC.get(F0118)!);

  it.each(SALES_TABLES)("%s: drop default ของ entity_id", (t) => {
    const direct = new RegExp(`alter table ${t}\\s+alter column entity_id drop default;`).test(sql);
    const loop = (CHILD_TABLES as readonly string[]).includes(t) && /alter column entity_id drop default', t\)/.test(sql);
    expect(direct || loop, t).toBe(true);
  });

  it("ล้าง policy เดิมของตารางขายทุกตัวจาก pg_policies ก่อนสร้างใหม่ (D85)", () => {
    const i = sql.indexOf("from pg_policies", sql.indexOf("'sales_orders','sales_order_items'") - 400);
    const block = sql.slice(i, sql.indexOf("loop", i));
    for (const t of SALES_TABLES) expect(block, t).toContain(`'${t}'`);
  });

  it("ทุก policy ของตารางขายใน 0118 กรอง (select my_current_entity()) ทั้ง using และ with check", () => {
    const pols = [...sql.matchAll(/create policy (\w+) on (\w+)[\s\S]*?;/g)].filter((m) => (SALES_TABLES as readonly string[]).includes(m[2]));
    expect(pols.length, "positive control").toBeGreaterThanOrEqual(13);
    for (const m of pols) {
      const uses = m[0].match(/\(select my_current_entity\(\)\)/g) ?? [];
      expect(uses.length, m[1]).toBeGreaterThanOrEqual(/with check/.test(m[0]) ? 2 : 1);
    }
    const covered = new Set(pols.map((m) => m[2]));
    for (const t of SALES_TABLES) expect(covered.has(t), `${t} ไม่มี policy ใหม่`).toBe(true);
    // ตารางที่เขียนผ่าน RPC เท่านั้น ต้องไม่มี write policy (0099/0101/0106)
    for (const t of ["sales_payments", "sales_installments", "sales_credit_notes"]) {
      expect(pols.filter((m) => m[2] === t && /for all|for insert|for update|for delete/.test(m[0])), t).toEqual([]);
    }
  });

  it("ตารางลูก: backfill จากแม่ + FK (tenant, entity, qu_no) ชี้ sales_orders · ไม่มี on delete set null (D137)", () => {
    expect(sql).toMatch(/sales_orders_entity_qu_key unique \(tenant_id, entity_id, qu_no\)/);
    for (const t of CHILD_TABLES) {
      expect(sql, t).toMatch(new RegExp(`alter table ${t} add constraint \\w+\\s+foreign key \\(tenant_id, entity_id, qu_no\\) references sales_orders \\(tenant_id, entity_id, qu_no\\)`));
    }
    expect(sql).toMatch(/disable trigger user[\s\S]*update %I x set entity_id = o\.entity_id[\s\S]*enable trigger user/);
    expect(sql).not.toMatch(/on delete set null/i);
  });

  it("ด่านก่อนลง: ค่าตั้งกิจการของขายต้องเป็นกิจการหลัก · ใบลดหนี้อยู่กิจการเดียวกับออเดอร์ · ตัวนำหน้าไม่ซ้ำ", () => {
    expect(sql).toMatch(/kind in \('sales_doc_entity', 'sales_revenue_entity'\)[\s\S]*raise exception 'หยุด 0118/);
    expect(sql).toMatch(/from sales_credit_notes cn[\s\S]*raise exception 'หยุด 0118/);
    expect(sql).toMatch(/from doc_numbering a[\s\S]*raise exception 'หยุด 0118/);
  });
});

describe("D190 · unique ของตารางขาย (นิยามล่าสุด)", () => {
  /**
   * Q4 — เลขเอกสารขายไม่ซ้ำทั้ง tenant **โดยตั้งใจ** (คง PK (tenant, qu_no) · ตัวนำหน้าต่อกิจการห้ามซ้ำ)
   * ลูกที่คีย์ด้วย qu_no/cn_no ก็ไม่ซ้ำทั้ง tenant ตามไปด้วย
   */
  const TENANT_WIDE: Record<string, string> = {
    sales_orders_order_no_key: "เลขออเดอร์ไม่ซ้ำทั้ง tenant (Q4)",
  };
  it("unique ทุกตัวบนตารางขาย มี entity_id — ยกเว้นเลขเอกสาร Q4", () => {
    const last = new Map<string, { file: string; cols: string }>();
    for (const f of FILES) {
      const s = stripSql(SRC.get(f)!);
      for (const m of s.matchAll(/drop index if exists (\w+)/gi)) last.delete(m[1].toLowerCase());
      for (const m of s.matchAll(/drop constraint (?:if exists )?(\w+)/gi)) last.delete(m[1].toLowerCase());
      for (const m of s.matchAll(/create unique index (?:if not exists )?(\w+)\s+on (\w+)\s*\(([^)]*)\)/gi)) {
        if ((SALES_TABLES as readonly string[]).includes(m[2].toLowerCase())) last.set(m[1].toLowerCase(), { file: f, cols: m[3] });
      }
      for (const m of s.matchAll(/(?:create table (?:if not exists )?(\w+)|alter table (\w+))([\s\S]*?);/gi)) {
        const tb = (m[1] ?? m[2]).toLowerCase();
        if (!(SALES_TABLES as readonly string[]).includes(tb)) continue;
        for (const c of m[3].matchAll(/constraint (\w+)\s+unique\s*\(([^)]*)\)/gi)) last.set(c[1].toLowerCase(), { file: f, cols: c[2] });
      }
    }
    expect(last.size, "positive control").toBeGreaterThanOrEqual(3);
    const bad = [...last].filter(([k, v]) => !/\bentity_id\b/.test(v.cols) && !(k in TENANT_WIDE)).map(([k, v]) => `${k} (${v.file}): ${v.cols}`);
    expect(bad, `unique ที่ไม่พ่วงกิจการ: ${bad.join(" · ")}`).toEqual([]);
  });
});

describe("D190 · ค่าตั้งต่อกิจการ (app_settings.entity_id)", () => {
  const sql = stripSql(SRC.get(F0118)!);
  it("CHECK app_settings_entity_scope_check ของ 0118 = ค่าตั้งขาย 3 ตัว · ทุกตัวยังอยู่ใน ENTITY_SETTING_KINDS (ฝาแฝด)", () => {
    // 🔁 D191: เฟส 4 (0120) เติมค่าตั้งบาร์ — ตัวเทียบ "เท่ากันทุกตัว" กับ CHECK ล่าสุดอยู่ที่ lib/bar/entityWorkspaceSql.test.ts
    const m = sql.match(/app_settings_entity_scope_check check \(\s*\(kind in \(([^)]*)\)\) = \(entity_id is not null\)/);
    expect(m, "ไม่พบ CHECK").toBeTruthy();
    const kinds = [...m![1].matchAll(/'([a-z_]+)'/g)].map((x) => x[1]).sort();
    expect(kinds).toEqual(["pos_walkin_contact", "sales_cash_account", "sales_revenue_account"]);
    for (const k of kinds) expect(ENTITY_SETTING_KINDS as readonly string[], k).toContain(k);
  });
  it("ค่าเดิมของ kind ต่อกิจการย้ายไปผูกกิจการหลักก่อนใส่ CHECK", () => {
    const upd = sql.indexOf("update app_settings s");
    expect(upd).toBeGreaterThan(0);
    expect(upd).toBeLessThan(sql.indexOf("add constraint app_settings_entity_scope_check"));
  });
  it("unique (tenant, kind, value) → พ่วงกิจการ · RLS เห็นแค่ค่ากลาง + กิจการที่เลือก (คงกติกา LINE เฉพาะ admin)", () => {
    expect(sql).toMatch(/on app_settings \(tenant_id, coalesce\(entity_id, ''\), kind, value\)/);
    const sel = sql.slice(sql.indexOf("create policy app_settings_sel"), sql.indexOf(";", sql.indexOf("create policy app_settings_sel")));
    expect(sel).toMatch(/entity_id is null or entity_id = \(select my_current_entity\(\)\)/);
    expect(sel).toMatch(/has_cap\('admin'\) or kind not in \('line_channel_token','line_group_id'\)/);
  });
  it("🚫 แอปเลิกอ่าน/เขียน sales_doc_entity · sales_revenue_entity (Q9 — kind คงไว้ใน CHECK แต่ไม่มีใครใช้)", () => {
    const files = [
      "lib/sales/orderCore.ts", "app/(app)/sales/data.ts", "app/(app)/sales/actions.ts",
      "app/(app)/settings/actions.ts", "app/(app)/settings/settings-data.ts", "lib/connector/salesTools.ts",
    ];
    for (const f of files) {
      const code = fs.readFileSync(f, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
      expect(code, f).not.toMatch(/"sales_doc_entity"|"sales_revenue_entity"/);
    }
  });
});

describe("D190 · ฝั่งแอป", () => {
  const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  const actions = strip(fs.readFileSync("app/(app)/sales/actions.ts", "utf8"));
  const core = strip(fs.readFileSync("lib/sales/orderCore.ts", "utf8"));

  it("ขายอยู่ใน ENTITY_SCOPED_MODULES (ตัวสลับบนแถบบน: มีผลกับ ผลิต · ขาย)", () => {
    expect(ENTITY_SCOPED_MODULES).toContain("sales");
  });

  it("RPC ขายทุกตัว (หน้าเว็บ + แกน) ส่ง p_entity", () => {
    const calls = [...actions.matchAll(/rpc\("(fn_[a-z_]+)",\s*\{([\s\S]*?)\}\)/g), ...core.matchAll(/rpc\("(fn_[a-z_]+)",\s*\{([\s\S]*?)\}\)/g)];
    expect(calls.length, "positive control").toBeGreaterThanOrEqual(14);
    for (const [, fn, args] of calls) expect(args, fn).toMatch(/p_entity:\s*(input\.)?entityId/);
  });

  it("เขียน sale_menu / ค่าตั้งตรง ๆ ผ่าน guardScreenEntity ก่อน + กรอง/ใส่ entity_id", () => {
    const fns = actions.split(/\nexport async function /).slice(1);
    const writers = fns.filter((f) => /\.(insert|update|delete)\(|saveEntitySetting\(/.test(f) && !/^saveCustomerAction/.test(f));
    expect(writers.length, "positive control").toBeGreaterThanOrEqual(3);
    for (const f of writers) {
      const name = f.slice(0, f.indexOf("("));
      expect(f, name).toMatch(/await guardScreenEntity\(supabase, (input\.)?entityId, "sales\.config"\)/);
      expect(f.indexOf("guardScreenEntity("), name).toBeLessThan(f.search(/\.(insert|update|delete)\(|saveEntitySetting\(/));
    }
    expect(actions).toContain('.update(row).eq("id", input.id).eq("entity_id", input.entityId)');
    expect(actions).toContain('.delete().eq("id", id).eq("entity_id", entityId)');
  });

  it("page.tsx: readScreenEntity → SalesApp key={entity.entityId} (ไม่ใส่ key = สลับแล้วจอค้างข้อมูลกิจการเก่า · D189)", () => {
    const page = strip(fs.readFileSync("app/(app)/sales/page.tsx", "utf8"));
    expect(page).toMatch(/readScreenEntity\(/);
    expect(page).toMatch(/<SalesApp[\s\S]*key=\{entity\.entityId\}/);
    const app = strip(fs.readFileSync("app/(app)/sales/_components/SalesApp.tsx", "utf8"));
    expect(app).toMatch(/<ScreenEntityProvider value=\{entity\}>/);
    expect(app).toMatch(/<ScreenEntityBadge entity=\{entity\} \/>/);
  });

  it("คอมโพเนนต์ที่เรียก action บันทึก ใช้ useScreenEntity() แล้วส่ง entityId", () => {
    const dir = "app/(app)/sales/_components";
    const SAVE = /(saveSaleMenu|deleteSaleMenu|saveQuotation|updateQuotation|processOrderAction|editPaymentMethod|setOrderPlan|issueInstallmentInvoice|voidInstallmentInvoice|voidDepositInvoice|confirmFulfillment|posSale|savePosWalkinContact|manualStockMove|issueCreditNote|cancelOrder)Action\(([^)]*)/g;
    let n = 0;
    for (const f of fs.readdirSync(dir).filter((x) => x.endsWith(".tsx"))) {
      const src = strip(fs.readFileSync(path.join(dir, f), "utf8"));
      const calls = [...src.matchAll(SAVE)].filter((m) => !/^\s*\{?\s*$/.test(m[2]) || true);
      if (!calls.length) continue;
      expect(src, f).toMatch(/const \{ entityId \} = useScreenEntity\(\);/);
      for (const m of calls) {
        n++;
        expect(m[0], `${f}: ${m[0].slice(0, 60)}`).toMatch(/entityId/);
      }
    }
    expect(n, "positive control").toBeGreaterThanOrEqual(16);
  });

  // 🔁 D193 (เฟส 6 · Q14): ตัวหากิจการย้ายไป lib/connector/entityDb.ts (ใช้ร่วมบัญชี+ขาย · สั่งกิจการอื่นในแชทได้)
  //    การ์ดขายผูกกิจการที่เปิด — pos_sell ใช้ client ที่แนบ header กิจการของการ์ด (ไม่ใช่กิจการล่าสุดในแอปตอนกดขาย)
  it("connector: กิจการ = my_current_entity() (กิจการล่าสุดในแอป หรือที่สั่งในแชท) · pos_sell ขายเข้ากิจการของการ์ด", () => {
    const t = strip(fs.readFileSync("lib/connector/salesTools.ts", "utf8"));
    const ed = strip(fs.readFileSync("lib/connector/entityDb.ts", "utf8"));
    expect(ed).toMatch(/rpc\("my_current_entity"\)/);
    expect(t).toMatch(/entityDbFor\(ctx, entityId, "sales"\)/);
    expect(t).toMatch(/a\.entity_id && a\.entity_id !== card\.entity_id/);
    expect(t).toMatch(/posSaleCore\(\s*db,\s*card\.entity_id,/);
    const card = strip(fs.readFileSync("lib/connector/card/billCard.ts", "utf8"));
    expect(card).toMatch(/entity_id: pdata\.entity_id/);
  });
});

// D235 — ฝาแฝด D233 ของบาร์: จอขายค้างกิจการเก่า (อีกแท็บสลับแล้ว) ต้องได้ประโยค entity_guard "สลับในอีกแท็บ"
//   ไม่ใช่ "ไม่พบออเดอร์นี้ในระบบ" — action ที่อ่านก่อนยิง RPC ต้องถาม entity_guard ก่อนอ่าน
describe("D235 · action ขายที่อ่านก่อนเขียน ผ่าน reader() → entity_guard ก่อนอ่าน", () => {
  const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  const actions = strip(fs.readFileSync("app/(app)/sales/actions.ts", "utf8"));
  const core = strip(fs.readFileSync("lib/sales/orderCore.ts", "utf8"));
  // ตัดแต่ละ action ที่ฟังก์ชันระดับบนถัดไป (ตัวช่วยที่ไม่ export เช่น currentUserName ไม่ปนเข้า action ก่อนหน้า)
  const fns = actions.split(/\nexport async function /).slice(1).map((f) => f.split(/\n(?:async )?function /)[0]);
  /** สิ่งที่ "อ่านเพื่อเตรียมเขียน" — อ่านตารางตรง · ตัวอ่านของ data.ts · ค่าตั้ง · แกนที่อ่านก่อนยิง RPC */
  const READ = /\.from\(|\bget(OrderState|CancelPlan|PartialCreditPlan|RevivePlan|CreditNoteVoidPlan)\(|\bcnVoidGate\(|\bloadRevenueConfig\(|\bresolveSalesVat\(|\b(applyOrderActionCore|saveQuotationCore|posSaleCore)\(|\bcurrentUserName\(/;
  const GUARD = /await (reader|guardScreenEntity)\(/;
  /** action อ่านอย่างเดียว (get…) ไม่อยู่ในขอบเขต · ลูกค้า = ทะเบียนทั้ง tenant ไม่มีกิจการของจอ */
  const writers = fns.filter((f) => !/^get\w*Action\(/.test(f) && !/^saveCustomerAction\(/.test(f) && READ.test(f));
  const nameOf = (f: string) => f.slice(0, f.indexOf("("));

  it("ทุก action ที่อ่านก่อนเขียน เรียก reader()/guardScreenEntity ก่อนอ่านครั้งแรก", () => {
    // positive control: ตัวที่เคยได้ "ไม่พบ…"/ประโยคชี้ผิดทาง ต้องยังถูกจับ
    expect(writers.map(nameOf)).toEqual(expect.arrayContaining([
      "setOrderPlanAction", "processOrderActionAction", "updateQuotationAction", "saveQuotationAction",
      "editPaymentMethodAction", "posSaleAction", "issueCreditNoteAction", "voidCreditNoteAction",
      "replaceCancelCreditNoteAction", "reviveOrderAction", "cancelOrderAction",
    ]));
    for (const f of writers) {
      const g = f.search(GUARD);
      expect(g, `${nameOf(f)}: ต้องเรียก reader() ก่อนอ่าน`).toBeGreaterThan(-1);
      expect(g, nameOf(f)).toBeLessThan(f.search(READ));
    }
  });

  it("reader = ตัวกลางเดียวกับด่านเขียน (ประโยคจาก entity_guard) · cap sales.read (สิทธิ์งานจริงตรวจใน RPC)", () => {
    expect(actions).toMatch(/async function reader\(entityId: string\) \{[\s\S]{0,200}await guardScreenEntity\(supabase, entityId, "sales\.read"\)/);
    // ไม่ผ่าน = หยุดก่อนอ่าน (ไม่ใช่จดไว้แล้วอ่านต่อ)
    for (const f of writers.filter((x) => /await reader\(/.test(x))) {
      expect(f, nameOf(f)).toMatch(/await reader\((input\.)?entityId\);\s*if \((err|gErr)\) return fail\((err|gErr)\);/);
    }
  });

  it("guard อยู่ที่ action ของจอ ไม่อยู่ในแกน — connector ใช้ applyOrderActionCore/posSaleCore ร่วม (ไม่มีจอ)", () => {
    expect(core).not.toMatch(/guardScreenEntity|entity_guard|\breader\(/);
    const tools = strip(fs.readFileSync("lib/connector/salesTools.ts", "utf8"));
    expect(tools).not.toMatch(/app\/\(app\)\/sales\/actions|guardScreenEntity/);
  });

  it("ตัวจับทำงานจริง — action แบบเดิม (อ่านก่อน ไม่มี reader) ถูกจับ", () => {
    const old = 'setOrderPlanAction(entityId: string, quNo: string) { const supabase = await db(); const order = await getOrderState(quNo); if (!order) return fail("ไม่พบออเดอร์นี้ในระบบ"); return supabase.rpc("fn_sales_set_plan", {}); }';
    expect(READ.test(old)).toBe(true);
    expect(old.search(GUARD)).toBe(-1);
  });
});
