// scripts/gen-0139.mjs — สร้าง migration 0139 (D234 ฟื้นออเดอร์ที่ยกเลิกผิด · แผน docs/plans/D234_SALES_REVIVE_PLAN.md)
//
// ส่วนใหม่ทั้งหมดอยู่ scripts/gen/0139-header.sql (ตาราง sales_order_cancels · facts · plan · revive · backfill)
// ยกนิยามล่าสุดของฟังก์ชันเดิมมาแก้ทีละจุด — แต่ละจุดต้องเจอครั้งเดียวพอดี (D79/D85):
//   fn_cancel_order      → ★ จดการยกเลิก (ภาพก่อน/หลัง · บิลที่ยกเลิก · IN คลัง · 'รับ' สุรา) — พฤติกรรมยกเลิกไม่เปลี่ยน
//                          + ข้ามแถวคลังของรอบที่ฟื้นแล้ว (ออเดอร์ที่ไม่เคยฟื้น = ไม่มีแถวให้ข้าม = เหมือนเดิมทุกแถว)
//   fn_sales_cn_void_row → ★ p_mode 'revive' (เฉพาะใบ kind='cancel' · สต็อกไม่ขยับในตัวกลาง)
//   fn_mig_truncate      → ★ sales_order_cancels ก่อน sales_credit_notes (FK ไป sales_orders → ก่อน entities)
// ★ ลายเซ็นไม่เปลี่ยน (create or replace คงสิทธิ์เดิม) · ตั้ง revoke/grant ซ้ำ (D99)
//
// usage: node scripts/gen-0139.mjs   → เขียน supabase/migrations/20261224000139_sales_revive.sql
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "..");
const MIG = path.join(ROOT, "supabase", "migrations");
const STAMP = "20261224000139";
const OUT = path.join(MIG, `${STAMP}_sales_revive.sql`);
const HEADER = fs.readFileSync(path.join(ROOT, "scripts", "gen", "0139-header.sql"), "utf8").replace(/\r\n/g, "\n");

function latestDef(name) {
  const files = fs.readdirSync(MIG).filter((f) => f.endsWith(".sql") && f < STAMP).sort();
  const re = new RegExp(`create\\s+(or\\s+replace\\s+)?function\\s+(public\\.)?${name}\\s*\\(`, "ig");
  let last = null;
  for (const f of files) {
    const s = fs.readFileSync(path.join(MIG, f), "utf8").replace(/\r\n/g, "\n");
    let m;
    re.lastIndex = 0;
    while ((m = re.exec(s))) last = { f, s, idx: m.index };
  }
  if (!last) throw new Error(`ไม่พบฟังก์ชัน ${name}`);
  const after = last.s.slice(last.idx);
  const tag = after.match(/\$([a-z_]*)\$/i)[0];
  const st = after.indexOf(tag);
  const en = after.indexOf(tag, st + tag.length);
  const semi = after.indexOf(";", en);
  return { from: last.f, text: after.slice(0, semi + 1) };
}
function sub(text, find, repl, label) {
  const n = text.split(find).length - 1;
  if (n !== 1) throw new Error(`[${label}] เจอ ${n} ครั้ง (ต้อง 1): ${find.slice(0, 90)}`);
  return text.replace(find, () => repl);
}

// ── fn_cancel_order: จดการยกเลิก ───────────────────────────────────────────────
const co = latestDef("fn_cancel_order");
let c = co.text;
c = sub(c,
  "  v_min_date date; v_entity text; s record;\n",
  "  v_min_date date; v_entity text; s record;\n" +
    "  -- ★ 0139 (D234) — จดการยกเลิกครั้งนี้ (ฟื้นออเดอร์อ่านจาก sales_order_cancels เท่านั้น)\n" +
    "  v_snap jsonb; v_tx_ids text[] := '{}'; v_in_ids bigint[] := '{}'; v_lp_ids bigint[] := '{}'; v_mid bigint;\n",
  "cancel/declare");
c = sub(c,
  "  v_ref := coalesce(v_order.order_no, p_qu_no);\n",
  "  v_ref := coalesce(v_order.order_no, p_qu_no);\n" +
    "  v_snap := fn_sales_order_snapshot(v_tenant, p_qu_no);  -- ★ 0139: ภาพก่อนแตะอะไร (ล็อกออเดอร์แล้ว = ไม่มีใครแทรก)\n",
  "cancel/snapshot");
// ทาง A: void บิล — เปลี่ยนเป็น CTE เพื่อจด tx_id ที่เปลี่ยน (เงื่อนไขเดิมทุกตัวอักษร)
c = sub(c,
  "  update transactions set status = 'ยกเลิก'\n    where tenant_id = v_tenant\n",
  "  with u as (update transactions set status = 'ยกเลิก'\n    where tenant_id = v_tenant\n",
  "cancel/voidA-open");
c = sub(c,
  "      and status <> 'ยกเลิก';\n  else\n",
  "      and status <> 'ยกเลิก'\n" +
    "    returning tx_id)  -- ★ 0139: จดบิลที่การยกเลิกครั้งนี้เปลี่ยน (ไม่รวมบิลที่ยกเลิกอยู่ก่อน เช่น D230)\n" +
    "  select coalesce(array_agg(tx_id order by tx_id), '{}') into v_tx_ids from u;\n  else\n",
  "cancel/voidA-close");
// คลัง: ข้ามรอบที่ฟื้นแล้ว
c = sub(c,
  "                        and r.item_code = stock_moves.item_code)\n  loop\n",
  "                        and r.item_code = stock_moves.item_code\n" +
    "                        -- ★ 0139 (D234): IN ของรอบที่ฟื้นไปแล้วไม่นับ (ของถูกตัดออกไปใหม่ตอนฟื้น)\n" +
    "                        and not exists (select 1 from sales_order_cancels c\n" +
    "                                         where c.tenant_id = r.tenant_id and c.revived_at is not null\n" +
    "                                           and r.id = any(c.stock_in_move_ids)))\n" +
    "      -- ★ 0139 (D234): OUT ของการฟื้นไม่ใช่ของที่ส่งเพิ่ม — คืนเฉพาะ OUT ของการขายเดิม\n" +
    "      and not exists (select 1 from sales_order_cancels c\n" +
    "                       where c.tenant_id = stock_moves.tenant_id and stock_moves.id = any(c.revive_out_move_ids))\n" +
    "  loop\n",
  "cancel/stock-select");
c = sub(c,
  "              'IN', mv.qty, v_ref, v_after, 'system', 'คืนสต็อก: ยกเลิกออเดอร์');\n",
  "              'IN', mv.qty, v_ref, v_after, 'system', 'คืนสต็อก: ยกเลิกออเดอร์')\n" +
    "      returning id into v_mid;\n" +
    "      v_in_ids := v_in_ids || v_mid;  -- ★ 0139\n",
  "cancel/stock-insert");
// สุรา: insert 'รับ' เป็น CTE เพื่อจด id (select เดิมทุกตัวอักษร)
c = sub(c,
  "    insert into log_product(tenant_id, entity_id, doc_date, trans_type, product_id, amount, note, ref_no)\n    select v_tenant, v_order.entity_id, v_today, 'รับ',",
  "    with ins as (insert into log_product(tenant_id, entity_id, doc_date, trans_type, product_id, amount, note, ref_no)\n    select v_tenant, v_order.entity_id, v_today, 'รับ',",
  "cancel/liquor-open");
c = sub(c,
  "      and idempotency_key = v_ref and status='ok';\n\n    /*",
  "      and idempotency_key = v_ref and status='ok'\n" +
    "    returning id)  -- ★ 0139: จดแถวคืนสุราของการยกเลิกครั้งนี้ (ฟื้นลบตาม id นี้ · Q4)\n" +
    "    select coalesce(array_agg(id order by id), '{}') into v_lp_ids from ins;\n\n    /*",
  "cancel/liquor-close");
c = sub(c,
  "  update sales_orders set status = 'ยกเลิก', outstanding_balance = 0\n    where qu_no = p_qu_no and tenant_id = v_tenant and entity_id = p_entity;\n",
  "  update sales_orders set status = 'ยกเลิก', outstanding_balance = 0\n    where qu_no = p_qu_no and tenant_id = v_tenant and entity_id = p_entity;\n\n" +
    "  -- ★ 0139 (D234): จดการยกเลิกครั้งนี้ (ภาพก่อน/หลัง + ทุกแถวที่สร้าง/เปลี่ยน) — ฟื้นอ่านจากที่นี่เท่านั้น\n" +
    "  insert into sales_order_cancels(tenant_id, entity_id, qu_no, cancelled_at, cancelled_by, order_before, order_after,\n" +
    "                                  cn_no, voided_tx_ids, stock_in_move_ids, log_product_ids, excise_hidden, source)\n" +
    "  values (v_tenant, p_entity, p_qu_no, now(), auth.uid(), v_snap, fn_sales_order_snapshot(v_tenant, p_qu_no),\n" +
    "          v_cn_no, v_tx_ids, v_in_ids, v_lp_ids, coalesce(v_hide, false), 'cancel');\n",
  "cancel/record");

// ── fn_sales_cn_void_row: mode 'revive' ───────────────────────────────────────
const vr = latestDef("fn_sales_cn_void_row");
let v = vr.text;
v = sub(v,
  "  if p_mode not in ('void', 'replace') then raise exception 'p_mode ไม่ถูกต้อง: %', p_mode; end if;\n",
  "  -- ★ 0139 (D234): 'revive' = ฟื้นออเดอร์ที่ยกเลิกผิด — ยกเลิกใบยกเลิกทั้งออเดอร์ (สต็อกไม่ขยับในตัวกลาง · ตัวฟื้นตัดคลัง/สุราเอง)\n" +
    "  if p_mode = 'revive' and v_cn.kind <> 'cancel' then\n" +
    "    raise exception 'ฟื้นออเดอร์ได้เฉพาะใบลดหนี้จากการยกเลิกทั้งออเดอร์';\n" +
    "  end if;\n" +
    "  if p_mode not in ('void', 'replace', 'revive') then raise exception 'p_mode ไม่ถูกต้อง: %', p_mode; end if;\n",
  "void_row/mode");

// ── fn_mig_truncate ─────────────────────────────────────────────────────────
const mt = latestDef("fn_mig_truncate");
let t = sub(mt.text,
  "    'sales_credit_notes','sales_payments',",
  "    -- ★ 0139 (D234) — ประวัติการยกเลิกมี FK ไปออเดอร์ → ต้องมาก่อน sales_orders (และ entities)\n" +
    "    'sales_order_cancels','sales_credit_notes','sales_payments',",
  "mig_truncate");

// ── ตรวจก่อนเขียน (บทเรียน 0070 · D159) ───────────────────────────────────────
function check(label, text) {
  const code = text.replace(/--[^\n]*/g, "").replace(/'(?:[^']|'')*'/g, "''");
  const open = (code.match(/\(/g) || []).length;
  const close = (code.match(/\)/g) || []).length;
  if (open !== close) throw new Error(`[${label}] วงเล็บไม่สมดุล ( ${open} ) ${close}`);
  const tags = text.match(/\$[a-z_]*\$/gi) || [];
  if (tags.length % 2) throw new Error(`[${label}] dollar-quote ไม่ครบคู่`);
}
for (const [l, x] of [["header", HEADER], ["fn_cancel_order", c], ["fn_sales_cn_void_row", v], ["fn_mig_truncate", t]]) check(l, x);
if (/current_date/.test(HEADER.replace(/--[^\n]*/g, ""))) throw new Error("header ใช้ current_date (UTC) — ใช้ fn_today_th()");
// การจดต้องอยู่หลัง update ออเดอร์ และก่อน return
const iUpd = c.indexOf("update sales_orders set status = 'ยกเลิก'");
const iRec = c.indexOf("insert into sales_order_cancels");
const iRet = c.lastIndexOf("return jsonb_build_object(");
if (!(iUpd > 0 && iUpd < iRec && iRec < iRet)) throw new Error("ลำดับการจดใน fn_cancel_order ผิด");

const BACKFILL = `
-- ── 6. เติมย้อนหลังครั้งเดียว + รายงานต่อ tenant (เติม / ไม่เติม + เหตุ) ──────────────
do $bf$
declare r record;
begin
  for r in
    select b.tenant_id, count(*) filter (where b.ok) as n_ok, count(*) filter (where not b.ok) as n_no,
           string_agg(case when not b.ok then b.reason end, ',' order by b.reason) as why
      from fn_sales_cancel_backfill(null, true) b
     group by b.tenant_id
     order by b.tenant_id
  loop
    raise notice 'D234 backfill tenant %: เติม % · ไม่เติม % (%)', r.tenant_id, r.n_ok, r.n_no, coalesce(r.why, '-');
  end loop;
end $bf$;
`;

const sql = `-- 0139 — D234 ฟื้นออเดอร์ที่ยกเลิกผิด (สคริปต์ scripts/gen-0139.mjs · ส่วนใหม่ใน scripts/gen/0139-header.sql)
--   fn_cancel_order      ← ${co.from}  (แก้เฉพาะจุดที่มี ★ 0139)
--   fn_sales_cn_void_row ← ${vr.from}  (แก้เฉพาะจุดที่มี ★ 0139)
--   fn_mig_truncate      ← ${mt.from}  (แก้เฉพาะจุดที่มี ★ 0139)

${HEADER}
-- ── 7. ยกฟังก์ชันเดิม (scripts/gen-0139.mjs) ──────────────────────────────────────
${c}
revoke execute on function fn_cancel_order(text, text, jsonb) from public, anon, authenticated;
grant execute on function fn_cancel_order(text, text, jsonb) to authenticated, service_role;

${v}
revoke execute on function fn_sales_cn_void_row(uuid, text, text, text, text) from public, anon, authenticated;
grant execute on function fn_sales_cn_void_row(uuid, text, text, text, text) to service_role;

${t}
revoke execute on function fn_mig_truncate(uuid) from public, anon, authenticated;
grant execute on function fn_mig_truncate(uuid) to service_role;
${BACKFILL}
notify pgrst, 'reload schema';
`;
fs.writeFileSync(OUT, sql);
console.log(`เขียน ${path.relative(ROOT, OUT)} (${sql.split("\n").length} บรรทัด)`);
