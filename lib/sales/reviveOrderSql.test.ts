import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import {
  REVIVE_NO_CAP, REVIVE_NOT_CANCELLED, REVIVE_NO_SNAPSHOT, REVIVE_CHANGED, REVIVE_TRAIL, REVIVE_NO_CN,
  REVIVE_CN_FILED_TAIL, REVIVE_REFUNDED, REVIVE_TX_FILED_TAIL, REVIVE_EXCISE_TAIL, REVIVE_REASON,
} from "./reviveOrder";
import { SNAPSHOT_MATCH_FIELDS, SNAPSHOT_ORDER_COLS } from "./voidPayment";

/**
 * D234 — ฝาแฝด SQL ของ "ฟื้นออเดอร์ที่ยกเลิกผิด" (0139)
 * ★ ด่านจริงอยู่ `fn_sales_revive_order` · จออ่านเหตุผลจาก `reviveBlockText()` — ชุดเดียวกัน ลำดับเดียวกัน ประโยคเดียวกัน
 * 🪤 ตรวจโค้ดหลังตัดคอมเมนต์ (D92/D95) · อ่านนิยามล่าสุดของแต่ละฟังก์ชัน
 */
const MIG_DIR = "supabase/migrations";
const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8").replace(/\r\n/g, "\n");
const stripSql = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/--[^\n]*/g, " ");
const files = readdirSync(join(process.cwd(), MIG_DIR)).filter((f) => f.endsWith(".sql")).sort();
const RAW = files.map((f) => read(`${MIG_DIR}/${f}`));
const SRC = RAW.map(stripSql);
const ALL = SRC.join("\n");

function latestFn(name: string, src = SRC): string {
  const re = new RegExp(
    `create\\s+(?:or\\s+replace\\s+)?function\\s+(?:public\\.)?${name}\\s*\\([\\s\\S]*?\\$([a-z_]*)\\$[\\s\\S]*?\\$\\1\\$\\s*;`,
    "gi",
  );
  let last = "";
  for (const s of src) for (const m of s.matchAll(re)) last = m[0];
  return last;
}
/** นิยามล่าสุดก่อนไฟล์ 0139 (เทียบว่าการยกเปลี่ยนแค่จุดที่ตั้งใจ) */
const before0139 = (name: string) => latestFn(name, SRC.slice(0, files.findIndex((f) => f.includes("000139_"))));

const REVIVE = latestFn("fn_sales_revive_order");
const FACTS = latestFn("fn_sales_revive_facts");
const PLAN = latestFn("fn_sales_revive_plan");
const BACKFILL = latestFn("fn_sales_cancel_backfill");
const CANCEL = latestFn("fn_cancel_order");
const ROW = latestFn("fn_sales_cn_void_row");

describe("🚨 fn_sales_revive_order ↔ lib/sales/reviveOrder", () => {
  it("มีครบ · definer · RPC มีด่าน sales.config + entity_guard · ตัวกลาง/ย้อนหลังเรียกตรงไม่ได้", () => {
    for (const [n, f] of [["revive", REVIVE], ["facts", FACTS], ["plan", PLAN], ["backfill", BACKFILL]]) {
      expect(f, n).not.toBe("");
      expect(f, n).toMatch(/security\s+definer/i);
    }
    for (const f of [REVIVE, PLAN]) {
      expect(f).toContain(`if not has_cap('sales.config') then raise exception '${REVIVE_NO_CAP}'`);
      expect(f).toContain("perform entity_guard(p_entity, 'sales.config')");
    }
    for (const sig of ["fn_sales_revive_facts\\(uuid, text, text\\)", "fn_sales_cancel_backfill\\(uuid, boolean\\)"]) {
      expect(ALL).toMatch(new RegExp(`revoke execute on function ${sig} from public, anon, authenticated;`));
      expect(ALL).not.toMatch(new RegExp(`grant execute on function ${sig} to [^;]*authenticated`));
    }
  });

  it("ประโยคด่าน = ของจอ ทุกตัวอักษร · เรียงตามลำดับ reviveBlock()", () => {
    const at = [
      `'${REVIVE_NO_CAP}'`,
      `'${REVIVE_NOT_CANCELLED}'`,
      `'${REVIVE_NO_SNAPSHOT}'`,
      `'${REVIVE_CHANGED}'`,
      `'${REVIVE_TRAIL}'`,
      `'${REVIVE_NO_CN}'`,
      `'ภพ.30 เดือน % ${REVIVE_CN_FILED_TAIL}'`,
      `'${REVIVE_REFUNDED}'`,
      `'ภพ.30 เดือน % ${REVIVE_TX_FILED_TAIL}'`,
      `'เดือนสรรพสามิต % ${REVIVE_EXCISE_TAIL}'`,
      `'${REVIVE_REASON}'`,
    ].map((s) => {
      const i = REVIVE.indexOf(s);
      expect(i, s).toBeGreaterThan(-1);
      return i;
    });
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    // ทุกด่านอยู่ก่อนการเขียนแรก
    const firstWrite = REVIVE.indexOf("perform fn_sales_cn_void_row");
    expect(Math.max(...at)).toBeLessThan(firstWrite);
    expect(REVIVE.indexOf("update transactions")).toBeGreaterThan(firstWrite);
  });

  it("เดือนในประโยคใช้ MM/YYYY (= mmYyyy ค่าปริยายของจอ) · หลายเดือนคั่น ', '", () => {
    expect(REVIVE).toMatch(/to_char\(\(v_f -> 'cn' ->> 'cn_date'\)::date, 'MM\/YYYY'\)/);
    expect(REVIVE.match(/string_agg\(to_char\(to_date\(m, 'YYYY-MM'\), 'MM\/YYYY'\), ', ' order by m\)/g)).toHaveLength(2);
  });

  it("ช่องที่เทียบ 'แก้หลังยกเลิก' = SNAPSHOT_MATCH_FIELDS ตามลำดับ (ตัวเดียวกับ D230) · ย้อนหลังเทียบช่องออเดอร์ (แผนงวดดูจาก edit_log)", () => {
    const arr = (src: string, v: string) =>
      [...(src.match(new RegExp(`${v}\\s+text\\[\\] := array\\[([^\\]]*)\\]`))?.[1] ?? "").matchAll(/'([a-z_0-9]+)'/g)].map((m) => m[1]);
    expect(arr(FACTS, "v_match")).toEqual([...SNAPSHOT_MATCH_FIELDS]);
    expect(arr(BACKFILL, "v_cols")).toEqual([...SNAPSHOT_ORDER_COLS]);
  });

  it("ออเดอร์คืนแค่ status + outstanding_balance จากภาพก่อนยกเลิก (fn_cancel_order แตะแค่ 2 ช่องนี้)", () => {
    expect(REVIVE).toMatch(/set status = v_c\.order_before ->> 'status',\s+outstanding_balance = \(v_c\.order_before ->> 'outstanding_balance'\)::numeric/);
    expect(REVIVE.match(/update sales_orders/g)).toHaveLength(1);
  });

  it("Q4 สุรา: ลบตาม id ที่จด + ตรวจซ้ำว่าเป็นแถวของการยกเลิก (ref · 'รับ' · ข้อความตรงตัว · จำนวนครบ) · 🪤 ห้าม like/regex", () => {
    expect(REVIVE).toMatch(/delete from log_product lp\s+where lp\.tenant_id = v_tenant and lp\.entity_id = p_entity and lp\.id = any\(v_c\.log_product_ids\)\s+and lp\.ref_no = v_ref and lp\.trans_type = 'รับ' and lp\.note = 'คืนสต็อก: ยกเลิกออเดอร์ ' \|\| v_ref;/);
    expect(REVIVE).toMatch(/if v_n <> cardinality\(v_c\.log_product_ids\) then/);
    for (const f of [REVIVE, FACTS, BACKFILL]) {
      expect(f).not.toMatch(/\blike\b|~\*?\s*'|similar to/i);
      expect(f).not.toMatch(/current_date/);
    }
  });

  it("ทาง B ผ่านตัวกลาง D232 (mode 'revive') · ทาง A คืนเฉพาะบิลที่จด", () => {
    expect(REVIVE).toContain("perform fn_sales_cn_void_row(v_tenant, p_entity, v_f -> 'cn' ->> 'cn_no', 'ฟื้นออเดอร์ — ' || v_reason, 'revive')");
    expect(REVIVE).toMatch(/update transactions set status = 'ปกติ'\s+where tenant_id = v_tenant and tx_id = any\(v_c\.voided_tx_ids\) and status = 'ยกเลิก'/);
    expect(ROW).toContain("if p_mode = 'revive' and v_cn.kind <> 'cancel' then");
    expect(ROW).toContain("if p_mode not in ('void', 'replace', 'revive') then");
    // สต็อกในตัวกลางขยับเฉพาะ void (revive ตัดเองในตัวฟื้น)
    expect(ROW).toMatch(/if p_mode = 'void' and v_cn\.restocked then/);
  });

  it("คืนเงินแล้ว (Q6) = ฝาแฝด cnRefundOf: บิลไม่ยกเลิก · ไม่ค้าง · มีบัญชี", () => {
    expect(FACTS).toMatch(/'refunded', coalesce\(v_cn_tx\.status <> 'ยกเลิก' and nullif\(v_cn_tx\.ap_ar_status, ''\) is null\s+and nullif\(v_cn_tx\.account_name, ''\) is not null, false\)/);
  });
});

describe("fn_cancel_order (ยก 0139) — เพิ่มการจด ไม่เปลี่ยนพฤติกรรมยกเลิก", () => {
  const OLD = before0139("fn_cancel_order");
  it("positive control: มีนิยามเดิม", () => expect(OLD).toContain("update sales_orders set status = 'ยกเลิก', outstanding_balance = 0"));

  it("ตัดส่วนที่เพิ่ม/ห่อออกแล้ว = เหมือนเดิมทุกตัวอักษร", () => {
    const norm = (s: string) => s.replace(/\s+/g, " ").trim();
    let x = CANCEL;
    const drop = (from: string, to: string) => {
      const n = x.split(from).length - 1;
      expect(n, from).toBe(1);
      x = x.replace(from, to);
    };
    drop("v_snap jsonb; v_tx_ids text[] := '{}'; v_in_ids bigint[] := '{}'; v_lp_ids bigint[] := '{}'; v_mid bigint;", "");
    drop("v_snap := fn_sales_order_snapshot(v_tenant, p_qu_no);", "");
    drop("with u as (update transactions", "update transactions");
    x = x.replace(/and status <> 'ยกเลิก'\s+returning tx_id\)\s+select coalesce\(array_agg\(tx_id order by tx_id\), '\{\}'\) into v_tx_ids from u;/, "and status <> 'ยกเลิก';");
    x = x.replace(/\s+and not exists \(select 1 from sales_order_cancels c\s+where c\.tenant_id = r\.tenant_id and c\.revived_at is not null\s+and r\.id = any\(c\.stock_in_move_ids\)\)\)/, ")");
    x = x.replace(/\s+and not exists \(select 1 from sales_order_cancels c\s+where c\.tenant_id = stock_moves\.tenant_id and stock_moves\.id = any\(c\.revive_out_move_ids\)\)/, "");
    x = x.replace(/'คืนสต็อก: ยกเลิกออเดอร์'\)\s+returning id into v_mid;\s+v_in_ids := v_in_ids \|\| v_mid;/, "'คืนสต็อก: ยกเลิกออเดอร์');");
    drop("with ins as (insert into log_product", "insert into log_product");
    x = x.replace(/and status='ok'\s+returning id\)\s+select coalesce\(array_agg\(id order by id\), '\{\}'\) into v_lp_ids from ins;/, "and status='ok';");
    x = x.replace(/insert into sales_order_cancels\([\s\S]*?'cancel'\);/, "");
    expect(norm(x)).toBe(norm(OLD));
  });

  it("จดหลัง update ออเดอร์ ก่อน return · ภาพก่อนจับหลังล็อกออเดอร์ ก่อนแตะอะไร", () => {
    const iLock = CANCEL.indexOf("for update;");
    const iSnap = CANCEL.indexOf("v_snap := fn_sales_order_snapshot");
    const iFirstWrite = CANCEL.indexOf("update transactions");
    expect(iLock).toBeGreaterThan(-1);
    expect(iSnap).toBeGreaterThan(iLock);
    expect(iSnap).toBeLessThan(iFirstWrite);
    const iUpd = CANCEL.indexOf("update sales_orders set status = 'ยกเลิก'");
    const iRec = CANCEL.indexOf("insert into sales_order_cancels");
    expect(iRec).toBeGreaterThan(iUpd);
    expect(iRec).toBeLessThan(CANCEL.lastIndexOf("return jsonb_build_object("));
  });
});

describe("ตาราง sales_order_cancels — grant/RLS/ลบทั้ง tenant", () => {
  const MIG = RAW[files.findIndex((f) => f.includes("000139_"))];
  it("grant ในไฟล์เดียวกัน (D118) · RLS อ่านอย่างเดียว ห่อ (select …) (D199) · ไม่มี policy เขียน", () => {
    expect(MIG).toMatch(/create table if not exists sales_order_cancels/);
    expect(MIG).toMatch(/grant select, insert, update, delete on table public\.sales_order_cancels to authenticated, service_role;/);
    expect(MIG).toMatch(/grant usage, select on sequence public\.sales_order_cancels_id_seq to authenticated, service_role;/);
    expect(MIG).toMatch(/alter table sales_order_cancels enable row level security;/);
    expect(MIG).toMatch(/create policy sales_order_cancels_sel on sales_order_cancels for select/);
    expect(MIG).not.toMatch(/create policy \w+ on sales_order_cancels for (all|insert|update|delete)/);
    expect(MIG).toMatch(/\(select has_cap\('sales\.read'\)\)/);
    expect(stripSql(MIG)).not.toMatch(/on delete set null/);
  });
  it("fn_mig_truncate ลบก่อน sales_orders / entities", () => {
    const t = latestFn("fn_mig_truncate");
    const i = t.indexOf("'sales_order_cancels'");
    expect(i).toBeGreaterThan(-1);
    expect(i).toBeLessThan(t.indexOf("'sales_orders'"));
    expect(i).toBeLessThan(t.indexOf("'entities'"));
  });
});
