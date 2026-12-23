/**
 * สร้าง migration 0135 (D230) — ล็อกบิลที่ระบบขาย/เงินเดือน/ภาษีสร้าง + ยกเลิกการรับเงินครั้งล่าสุด
 *
 * ส่วนที่เขียนใหม่ทั้งตัว (ด่าน · ฟังก์ชันยกเลิก) อยู่ใน scripts/gen/0135-header.sql
 * ส่วนที่ยกของเดิม: fn_apply_order_action จาก migration ล่าสุดที่นิยาม (0118) แล้วเติมเฉพาะ 3 ท่อน ★ 0135
 *   1. declare + v_before jsonb
 *   2. ก่อน update sales_orders: v_before := fn_sales_order_snapshot(...)
 *   3. ก่อน return: เขียน order_before/order_after ลงแถว sales_payments ของครั้งนี้
 *
 * 🚨 ห้ามพิมพ์มือ (D79/D91) · สคริปต์ assert:
 *   · ด่านสิทธิ์ (has_cap + entity_guard) และบรรทัด insert บิล/แถวรับเงินอยู่ครบ ตัวอักษรเดิม
 *   · ถอด 3 ท่อนออกแล้วได้ต้นฉบับเป๊ะ
 *   ⇒ ต้นฉบับขยับ / หาท่อนไม่เจอ = throw ไม่เขียนไฟล์
 *
 * รัน:  node scripts/gen/gen-0135.mjs
 */
import fs from "node:fs";
import path from "node:path";

const OUT_NAME = "20261223000135_system_tx_lock.sql";
const HEADER = "scripts/gen/0135-header.sql";
const OUT = `supabase/migrations/${OUT_NAME}`;
const DIR = "supabase/migrations";

const norm = (s) => s.replace(/\r\n/g, "\n");

/** migration ล่าสุดที่ **นิยาม** ฟังก์ชันนี้ (ไม่นับไฟล์ที่สคริปต์นี้สร้างเอง) */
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

const src = latestDefining("fn_apply_order_action");
const orig = lift(norm(fs.readFileSync(path.join(DIR, src), "utf8")), "fn_apply_order_action");

// ── ของที่ต้องไม่ขยับ ──────────────────────────────────────────────────────────
const KEEP = [
  "  if not has_cap('sales.write') then raise exception 'ไม่มีสิทธิ์บันทึกการขาย'; end if;\n",
  "  perform entity_guard(p_entity, 'sales.write');\n",
  "        'ปกติ', p_entity, p_revenue->>'idempotencyKey', 'sales'\n",
  "      insert into sales_payments(tenant_id, entity_id, qu_no, seq, label, amount, method, cheque_detail,\n",
];
for (const k of KEEP) mustOnce(orig, k, "บรรทัดที่ต้องคงไว้ในต้นฉบับ");

// ── 1. declare ────────────────────────────────────────────────────────────────
const DECL_OLD = "  v_inst_seq int; v_next int; v_last int; v_planned numeric; v_net numeric; v_last_amt numeric;\nbegin\n";
const DECL_NEW = [
  "  v_inst_seq int; v_next int; v_last int; v_planned numeric; v_net numeric; v_last_amt numeric;",
  "  -- ★ 0135 (D230) — ภาพออเดอร์ก่อนรับเงินครั้งนี้ (ยกเลิกรายครั้งคืนค่านี้)",
  "  v_before jsonb;",
  "begin",
  "",
].join("\n");

// ── 2. ก่อน update ออเดอร์ ────────────────────────────────────────────────────
const SNAP_AT = "  update sales_orders set\n    status              = coalesce(p_update->>'status', status),\n";
const SNAP_NEW = [
  "  -- ★ 0135 (D230) — แช่ภาพก่อนแตะออเดอร์ (อ่านในฟังก์ชันเดียวกัน = ไม่มีใครแทรกได้ระหว่างนี้)",
  "  v_before := fn_sales_order_snapshot(v_tenant, p_qu_no);",
  "",
  "",
].join("\n");

// ── 3. ก่อน return ────────────────────────────────────────────────────────────
const RET = "\n  return jsonb_build_object('ok', true, 'duplicate', v_dup, 'tx_id', v_tx_id);\n";
const RET_NEW = [
  "",
  "  -- ★ 0135 (D230) — การรับเงินครั้งนี้ลงจริง (ไม่ใช่ duplicate) ⇒ แช่ภาพก่อน/หลังไว้ที่แถวการรับเงิน",
  "  --   fn_sales_void_payment ยกเลิกได้เฉพาะเมื่อภาพตอนนี้ยังเท่า order_after (ไม่มีอะไรเกิดหลังจากนั้น)",
  "  if v_tx_id is not null then",
  "    update sales_payments",
  "       set order_before = v_before, order_after = fn_sales_order_snapshot(v_tenant, p_qu_no)",
  "     where tenant_id = v_tenant and qu_no = p_qu_no and tx_id = v_tx_id;",
  "  end if;",
  "",
].join("\n");

mustOnce(orig, DECL_OLD, "declare เดิม");
mustOnce(orig, SNAP_AT, "จุด update sales_orders เดิม");
mustOnce(orig, RET, "return เดิม");
const next = orig
  .replace(DECL_OLD, DECL_NEW)
  .replace(SNAP_AT, SNAP_NEW + SNAP_AT)
  .replace(RET, RET_NEW + RET);

for (const k of KEEP) mustOnce(next, k, "บรรทัดที่ต้องคงไว้ในตัวใหม่");
const back = next.replace(RET_NEW + RET, RET).replace(SNAP_NEW + SNAP_AT, SNAP_AT).replace(DECL_NEW, DECL_OLD);
if (back !== orig) throw new Error("ถอด 3 ท่อนกลับแล้วไม่ได้ต้นฉบับ — มีอะไรขยับนอกท่อนที่ตั้งใจ");

fs.writeFileSync(
  OUT,
  [
    norm(fs.readFileSync(HEADER, "utf8")).trimEnd(),
    `-- ยกจาก ${src} · เติมเฉพาะ 3 ท่อน ★ 0135 (ดู scripts/gen/gen-0135.mjs)`,
    "",
    next,
    "revoke execute on function fn_apply_order_action(text, text, jsonb, jsonb) from public, anon;",
    "grant execute on function fn_apply_order_action(text, text, jsonb, jsonb) to authenticated, service_role;",
    "",
  ].join("\n"),
);
console.log(`เขียน ${OUT} แล้ว (fn_apply_order_action จาก ${src})`);
