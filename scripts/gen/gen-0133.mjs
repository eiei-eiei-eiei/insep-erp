/**
 * สร้าง migration 0133 (D227) — ยก recompute_stock_product จาก migration ล่าสุดที่นิยาม (0074) มาทั้งดุ้น
 * แล้วสลับเฉพาะ 3 ท่อนที่ตั้งใจ:
 *   1. หัว `returns void` → `returns jsonb` (ปุ่มบอกก่อน/หลัง)
 *   2. declare เติมตัวแปรนับ
 *   3. ท่อนคำนวณ "รีเซ็ตทุกแถวเป็น 0 แล้วเติม" → "เขียนเฉพาะแถวที่ยอดไม่ตรง" + นับก่อน/หลังด้วย fn_stock_drift
 *
 * 🚨 ห้ามพิมพ์มือ (D79/D91) · สคริปต์ assert:
 *   · ด่าน D99 ทั้งบล็อกอยู่ครบในตัวใหม่ (ไม่ได้แตะ)
 *   · บรรทัดสูตร P2 อยู่ทั้งตัวเดิมและตัวใหม่ครั้งเดียวพอดี (ตัวอักษรเดียวกัน)
 *   · สลับ 3 ท่อนกลับแล้วได้ต้นฉบับเป๊ะ
 *   ⇒ ต้นฉบับขยับ / หาท่อนไม่เจอ = throw ไม่เขียนไฟล์
 *
 * รัน:  node scripts/gen/gen-0133.mjs
 */
import fs from "node:fs";
import path from "node:path";

const OUT_NAME = "20261223000133_stock_delete_quiet_recompute.sql";
const HEADER = "scripts/gen/0133-header.sql";
const FOOTER = "scripts/gen/0133-footer.sql";
const OUT = `supabase/migrations/${OUT_NAME}`;
const DIR = "supabase/migrations";

const norm = (s) => s.replace(/\r\n/g, "\n");

/** migration ล่าสุดที่ **นิยาม** ฟังก์ชันนี้ (ไม่นับไฟล์ที่สคริปต์นี้สร้างเอง) — จับ `create … function` ไม่ใช่บรรทัด revoke */
function latestDefining(name) {
  const re = new RegExp(`create\\s+or\\s+replace\\s+function\\s+(public\\.)?${name}\\s*\\(`, "i");
  const hit = fs
    .readdirSync(DIR)
    .filter((f) => f.endsWith(".sql") && f !== OUT_NAME)
    .sort()
    .reverse()
    .find((f) => re.test(fs.readFileSync(path.join(DIR, f), "utf8")));
  if (!hit) throw new Error("ไม่พบ migration ที่นิยาม " + name);
  return hit;
}

function lift(text, decl) {
  const start = text.indexOf(`create or replace function ${decl}(`);
  if (start < 0) throw new Error("ไม่พบ " + decl);
  const tag = text.slice(start).match(/\bas (\$[A-Za-z_]*\$)/)?.[1];
  if (!tag) throw new Error("อ่าน dollar-quote tag ของ " + decl + " ไม่ได้");
  const stop = `\nend ${tag};\n`;
  const end = text.indexOf(stop, start);
  if (end < 0) throw new Error("ไม่พบจุดจบของ " + decl);
  return text.slice(start, end + stop.length);
}

function mustOnce(text, needle, what) {
  const n = text.split(needle).length - 1;
  if (n !== 1) throw new Error(`${what}: ต้องเจอ 1 ครั้งพอดี แต่เจอ ${n}`);
}

const recSrc = latestDefining("recompute_stock_product");
const recOrig = lift(norm(fs.readFileSync(path.join(DIR, recSrc), "utf8")), "recompute_stock_product");

// ── ของที่ต้องไม่ขยับ ──────────────────────────────────────────────────────────
const FORMULA = "           sum(case when trans_type = 'รับ' then amount else -amount end) as bal\n";
mustOnce(recOrig, FORMULA, "บรรทัดสูตร P2 ในต้นฉบับ");
const guardStart = recOrig.indexOf("  /*\n   * 🔐 ด่าน (D99 · 0074)");
const guardEnd = recOrig.indexOf("  end if;\n\n", guardStart);
if (guardStart < 0 || guardEnd < 0) throw new Error("หาบล็อกด่าน D99 ในต้นฉบับไม่เจอ");
const GUARD = recOrig.slice(guardStart, guardEnd + "  end if;\n".length);

// ── 1. หัว ────────────────────────────────────────────────────────────────────
const SIG_OLD = "create or replace function recompute_stock_product(p_tenant uuid default null) returns void\n";
const SIG_NEW = "create or replace function recompute_stock_product(p_tenant uuid default null) returns jsonb\n";

// ── 2. declare ────────────────────────────────────────────────────────────────
const DECL_OLD = "declare v_t uuid := coalesce(p_tenant, my_tenant());\nbegin\n";
const DECL_NEW = [
  "declare v_t uuid := coalesce(p_tenant, my_tenant());",
  "  v_by_entity jsonb := '{}'::jsonb;",
  "  v_before integer := 0;",
  "  v_fixed integer := 0;",
  "  v_n integer;",
  "  v_after integer;",
  "begin",
  "",
].join("\n");

// ── 3. ท่อนคำนวณ ──────────────────────────────────────────────────────────────
const CALC_FROM = "  insert into stock_product (tenant_id, entity_id, product_id, balance, last_updated)\n  select tenant_id, entity_id, product_id, 0, now() from products\n";
const CALC_TO = "    and (v_t is null or s.tenant_id = v_t);\n";
const cs = recOrig.indexOf(CALC_FROM);
const ce = recOrig.indexOf(CALC_TO, cs);
if (cs < 0 || ce < 0) throw new Error("หาท่อนคำนวณเดิมไม่เจอ");
const CALC_OLD = recOrig.slice(cs, ce + CALC_TO.length);
mustOnce(CALC_OLD, FORMULA, "บรรทัดสูตรในท่อนคำนวณเดิม");

const CALC_NEW = [
  "  /*",
  "   * D227 (0133) — เขียนเฉพาะแถวที่ยอดไม่ตรง (ชุดเดียวกับที่ fn_stock_drift รายงาน)",
  "   *   เดิม: รีเซ็ตทุกแถวเป็น 0 แล้วเติม ⇒ last_updated ของทุกสินค้าขยับ + สร้างแถว 0",
  "   *   ให้สินค้าที่ไม่เคยมีประวัติ (ลบสินค้าไม่ได้เพราะ FK)",
  "   *   v_t null (ไม่มี JWT · ทั้งฐาน) = ซ่อมเหมือนกันแต่ไม่นับ (fn_stock_drift ต้องมี tenant)",
  "   */",
  "  if v_t is not null then",
  "    select coalesce(jsonb_object_agg(d.entity_id, d.n), '{}'::jsonb), coalesce(sum(d.n), 0)",
  "      into v_by_entity, v_before",
  "    from (select entity_id, count(*)::integer as n from fn_stock_drift(v_t) group by entity_id) d;",
  "  end if;",
  "",
  "  /* (ก) ยอดจาก log: ยอดตรงอยู่แล้ว = ไม่เขียน · ไม่มีแถว + ยอด 0 = ไม่สร้าง */",
  "  insert into stock_product (tenant_id, entity_id, product_id, balance, last_updated)",
  "  select agg.tenant_id, agg.entity_id, agg.product_id, agg.bal, now()",
  "  from (",
  "    select tenant_id, entity_id, product_id,",
  FORMULA.replace(/\n$/, ""),
  "    from log_product",
  "    where (v_t is null or tenant_id = v_t)",
  "    group by tenant_id, entity_id, product_id",
  "  ) agg",
  "  where agg.bal <> 0",
  "     or exists (select 1 from stock_product s",
  "                where s.tenant_id = agg.tenant_id",
  "                  and s.entity_id = agg.entity_id",
  "                  and s.product_id = agg.product_id)",
  "  on conflict (tenant_id, entity_id, product_id)",
  "    do update set balance = excluded.balance, last_updated = now()",
  "    where stock_product.balance is distinct from excluded.balance;",
  "  get diagnostics v_n = row_count;",
  "  v_fixed := v_n;",
  "",
  "  /* (ข) แถวที่ไม่มีประวัติเหลือแล้วแต่ยอด ≠ 0 → 0 (แถวยอด 0 อยู่แล้วไม่แตะ) */",
  "  update stock_product s",
  "    set balance = 0, last_updated = now()",
  "  where (v_t is null or s.tenant_id = v_t)",
  "    and s.balance <> 0",
  "    and not exists (select 1 from log_product l",
  "                    where l.tenant_id = s.tenant_id",
  "                      and l.entity_id = s.entity_id",
  "                      and l.product_id = s.product_id);",
  "  get diagnostics v_n = row_count;",
  "  v_fixed := v_fixed + v_n;",
  "",
  "  if v_t is null then",
  "    return null;",
  "  end if;",
  "  select count(*)::integer into v_after from fn_stock_drift(v_t);",
  "  return jsonb_build_object('before', v_before, 'fixed', v_fixed, 'after', v_after, 'by_entity', v_by_entity);",
  "",
].join("\n");
mustOnce(CALC_NEW, FORMULA, "บรรทัดสูตรในท่อนคำนวณใหม่");

// ── ประกอบ + assert ───────────────────────────────────────────────────────────
mustOnce(recOrig, SIG_OLD, "หัวฟังก์ชันเดิม");
mustOnce(recOrig, DECL_OLD, "declare เดิม");
const recNew = recOrig.replace(SIG_OLD, SIG_NEW).replace(DECL_OLD, DECL_NEW).replace(CALC_OLD, CALC_NEW);

mustOnce(recNew, GUARD, "บล็อกด่าน D99 ในตัวใหม่ (ต้องไม่ถูกแตะ)");
mustOnce(recNew, FORMULA, "บรรทัดสูตร P2 ในตัวใหม่");
const back = recNew.replace(CALC_NEW, CALC_OLD).replace(DECL_NEW, DECL_OLD).replace(SIG_NEW, SIG_OLD);
if (back !== recOrig) throw new Error("สลับ 3 ท่อนกลับแล้วไม่ได้ต้นฉบับ — มีอะไรขยับนอกท่อนที่ตั้งใจ");

fs.writeFileSync(
  OUT,
  [
    norm(fs.readFileSync(HEADER, "utf8")).trimEnd(),
    "",
    "-- ── 1. recompute_stock_product ─────────────────────────────────────────────────",
    `-- ยกจาก ${recSrc} · สลับเฉพาะ หัว (void → jsonb) · declare · ท่อนคำนวณ (ดู gen-0133.mjs)`,
    "-- เปลี่ยนชนิดค่าที่คืน ⇒ create or replace ไม่ได้ ต้อง drop ก่อน (D69)",
    "drop function if exists recompute_stock_product(uuid);",
    "",
    recNew,
    "",
    "comment on function recompute_stock_product(uuid) is",
    "  'ซ่อมสต็อกขวดจาก log_product · D227: เขียนเฉพาะแถวที่ยอดไม่ตรง · คืน {before, fixed, after, by_entity} (null เมื่อซ่อมทั้งฐาน)';",
    "",
    "-- drop แล้วสิทธิ์กลับเป็นค่าปริยาย ⇒ ครอบ 3 role ก่อน แล้วแจกคืนเท่าเดิม (ปุ่ม = authenticated · cron/restore = service_role · D99)",
    "revoke execute on function recompute_stock_product(uuid) from public, anon, authenticated;",
    "grant  execute on function recompute_stock_product(uuid) to authenticated, service_role;",
    "",
    norm(fs.readFileSync(FOOTER, "utf8")).trimEnd(),
    "",
  ].join("\n"),
);
console.log(`เขียน ${OUT} แล้ว (recompute จาก ${recSrc})`);
