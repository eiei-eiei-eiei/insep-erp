// scripts/gen-0137.mjs — สร้าง migration 0137 (D232 · ยกเลิกใบลดหนี้ขาย · แผน docs/plans/D232_SALES_CN_VOID_PLAN.md)
//
// ส่วนหัว (คอลัมน์สถานะ · ตัวกลาง fn_sales_cn_void_row · RPC ใหม่ 2 ตัว) = scripts/gen/0137-header.sql
// ส่วนท้าย = ยกนิยามล่าสุดของฟังก์ชันเดิมมาแก้ทีละจุด — แต่ละจุดต้องเจอครั้งเดียวพอดี (D79/D85)
//   fn_sales_credit_note   → ยอดที่ลดได้/จำนวนที่คืนแล้ว นับเฉพาะใบปกติ + Q4 ห้ามลงวันที่ในเดือนที่ยื่น ภพ.30 แล้ว
//   fn_cancel_order        → ด่าน "มีใบบางส่วนแล้ว" นับเฉพาะใบปกติ + Q4
//   fn_sales_void_payment  → ด่าน 3 "มีใบลดหนี้แล้ว" นับเฉพาะใบปกติ
//   fn_system_tx_lock_text → ประโยคล็อกแถวใบลดหนี้ขายชี้ปุ่มใหม่ (ฝาแฝด SALES_CN_FIX)
// 🚨 0136 (บาร์ D231) ไม่ยกฟังก์ชันพวกนี้ (ผู้คุมยืนยัน) — แต่ก่อน --apply ให้ rebase บน main ที่มี 0136 แล้วรันใหม่ + diff
// ★ ลายเซ็นไม่เปลี่ยน (create or replace คงสิทธิ์เดิม) · ตั้ง revoke/grant ซ้ำ (D99)
// ★ ตรวจวงเล็บ/ $fn$ ให้สมดุล + ตัวแปรไม่ประกาศซ้ำ ก่อนเขียน (บทเรียน 0070 · D159)
//
// usage: node scripts/gen-0137.mjs   → เขียน supabase/migrations/20261224000137_sales_cn_void.sql
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "..");
const MIG = path.join(ROOT, "supabase", "migrations");
const STAMP = "20261224000137";
const OUT = path.join(MIG, `${STAMP}_sales_cn_void.sql`);
const HEADER = fs.readFileSync(path.join(ROOT, "scripts", "gen", "0137-header.sql"), "utf8").replace(/\r\n/g, "\n");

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

// Q4 — ฝาแฝด CN_DATE_FILED_TAIL ใน lib/sales/creditNote.ts
const Q4 = (dateVar, entityVar, tenantVar, indent) =>
  `${indent}-- ★ 0137 (D232 Q4): ใบลดหนี้ลงวันที่ในเดือนที่ยื่น ภพ.30 แล้ว = ห้าม\n` +
  `${indent}--   🔴 เดิมไม่เช็ค ⇒ เลือกวันย้อนไปเดือนที่ยื่นแล้ว = ภาษีขายของงวดที่ยื่นเปลี่ยนเงียบ ๆ · ฝาแฝด cnDateFiledText (lib/sales/creditNote.ts)\n` +
  `${indent}if exists (select 1 from tax_filings f\n` +
  `${indent}            where f.tenant_id = ${tenantVar} and f.entity_id = ${entityVar} and f.kind = 'vat'\n` +
  `${indent}              and f.period = to_char(${dateVar}, 'YYYY-MM') and f.reopened_at is null) then\n` +
  `${indent}  raise exception 'ภพ.30 เดือน % ยื่นแล้ว — ลงวันที่ใบลดหนี้ในเดือนปัจจุบันแทน', to_char(${dateVar}, 'MM/YYYY');\n` +
  `${indent}end if;\n`;
const LIVE = " and cn.status = 'ปกติ'"; // ★ 0137 (D232): ใบที่ยกเลิกไม่นับ

// ── fn_sales_credit_note ────────────────────────────────────────────────────
const scn = latestDef("fn_sales_credit_note");
let scnNext = sub(
  scn.text,
  "    from sales_credit_notes cn where cn.tenant_id = v_tenant and cn.qu_no = p_qu_no;\n",
  `    from sales_credit_notes cn where cn.tenant_id = v_tenant and cn.qu_no = p_qu_no${LIVE};  -- ★ 0137 (D232): ใบที่ยกเลิกไม่นับ\n`,
  "fn_sales_credit_note/remaining",
);
scnNext = sub(
  scnNext,
  "       where cn.tenant_id = v_tenant and cn.qu_no = p_qu_no and (x->>'id')::bigint = v_item.id;\n",
  `       where cn.tenant_id = v_tenant and cn.qu_no = p_qu_no${LIVE} and (x->>'id')::bigint = v_item.id;  -- ★ 0137 (D232)\n`,
  "fn_sales_credit_note/items",
);
scnNext = sub(
  scnNext,
  "  if v_date < v_max_date then raise exception 'วันที่ใบลดหนี้ต้องไม่ก่อนวันที่ใบกำกับเดิม (%)', v_max_date; end if;\n",
  "  if v_date < v_max_date then raise exception 'วันที่ใบลดหนี้ต้องไม่ก่อนวันที่ใบกำกับเดิม (%)', v_max_date; end if;\n" +
    Q4("v_date", "v_entity", "v_tenant", "  "),
  "fn_sales_credit_note/q4",
);

// ── fn_cancel_order ─────────────────────────────────────────────────────────
const co = latestDef("fn_cancel_order");
let coNext = sub(
  co.text,
  "cn.qu_no = p_qu_no and cn.kind <> 'cancel') then",
  `cn.qu_no = p_qu_no and cn.kind <> 'cancel'${LIVE}) then  -- ★ 0137 (D232): ใบที่ยกเลิกไม่นับ`,
  "fn_cancel_order/partial",
);
coNext = sub(
  coNext,
  "    if v_cn_date < v_min_date then raise exception 'วันที่ใบลดหนี้ต้องไม่ก่อนวันที่ใบกำกับเดิม (%)', v_min_date; end if;\n",
  "    if v_cn_date < v_min_date then raise exception 'วันที่ใบลดหนี้ต้องไม่ก่อนวันที่ใบกำกับเดิม (%)', v_min_date; end if;\n" +
    Q4("v_cn_date", "v_entity", "v_tenant", "    "),
  "fn_cancel_order/q4",
);

// ── fn_sales_void_payment ───────────────────────────────────────────────────
const vp = latestDef("fn_sales_void_payment");
const vpNext = sub(
  vp.text,
  "  if exists (select 1 from sales_credit_notes c where c.tenant_id = v_tenant and c.qu_no = p_qu_no) then\n",
  "  -- ★ 0137 (D232): ใบลดหนี้ที่ยกเลิกแล้วไม่นับ (ยกเลิกใบลดหนี้ครบทุกใบ = ยกเลิกการรับเงินรายครั้งได้อีก)\n" +
    "  if exists (select 1 from sales_credit_notes c where c.tenant_id = v_tenant and c.qu_no = p_qu_no and c.status = 'ปกติ') then\n",
  "fn_sales_void_payment/cn",
);

// ── fn_system_tx_lock_text ──────────────────────────────────────────────────
const lt = latestDef("fn_system_tx_lock_text");
const ltNext = sub(
  lt.text,
  "'ใบลดหนี้จากแอปขาย — ยกเลิกใบลดหนี้ที่ออกแล้วยังทำในแอปไม่ได้ (แจ้งผู้ดูแลระบบ) · ยังไม่คืนเงิน: กดชำระที่ บัญชี → ลูกหนี้-เจ้าหนี้'",
  "'ใบลดหนี้จากแอปขาย — ยกเลิก/ออกใบใหม่แทนที่ ขาย → จัดการออเดอร์ → ใบลดหนี้ · ยังไม่คืนเงิน: กดชำระที่ บัญชี → ลูกหนี้-เจ้าหนี้'",
  "fn_system_tx_lock_text",
);

// ── ตรวจก่อนเขียน (บทเรียน 0070 · D159) ───────────────────────────────────────
function check(label, text) {
  const code = text.replace(/--[^\n]*/g, "").replace(/'(?:[^']|'')*'/g, "''");
  const open = (code.match(/\(/g) || []).length;
  const close = (code.match(/\)/g) || []).length;
  if (open !== close) throw new Error(`[${label}] วงเล็บไม่สมดุล ( ${open} ) ${close}`);
  const tags = text.match(/\$[a-z_]*\$/gi) || [];
  if (tags.length % 2) throw new Error(`[${label}] dollar-quote ไม่ครบคู่`);
}
function checkDeclares(label, text) {
  const re = /create or replace function [\s\S]*?\bdeclare\b([\s\S]*?)\nbegin\n/g;
  let m;
  while ((m = re.exec(text))) {
    const names = m[1]
      .replace(/--[^\n]*/g, "")
      .split(";")
      .map((l) => l.trim().split(/\s+/)[0])
      .filter(Boolean)
      .flatMap((n) => n.split(","));
    const seen = new Set();
    for (const n of names) {
      const k = n.toLowerCase();
      if (seen.has(k)) throw new Error(`[${label}] ตัวแปร ${n} ประกาศซ้ำ`);
      seen.add(k);
    }
  }
}
const parts = [
  ["header", HEADER],
  ["fn_sales_credit_note", scnNext],
  ["fn_cancel_order", coNext],
  ["fn_sales_void_payment", vpNext],
  ["fn_system_tx_lock_text", ltNext],
];
for (const [l, t] of parts) {
  check(l, t);
  checkDeclares(l, t);
}

const sql = `${HEADER}
-- ============================================================================
-- ส่วนที่ยกจากนิยามล่าสุด (สคริปต์ · แก้เฉพาะจุดที่มี ★ 0137)
--   fn_sales_credit_note   ← ${scn.from}
--   fn_cancel_order        ← ${co.from}
--   fn_sales_void_payment  ← ${vp.from}
--   fn_system_tx_lock_text ← ${lt.from}
-- ============================================================================

-- ── 5. ผู้อ่านใบลดหนี้ข้ามใบที่ยกเลิก + Q4 ─────────────────────────────────────────
${scnNext}
revoke execute on function fn_sales_credit_note(text, text, jsonb) from public, anon, authenticated;
grant execute on function fn_sales_credit_note(text, text, jsonb) to authenticated, service_role;

${coNext}
revoke execute on function fn_cancel_order(text, text, jsonb) from public, anon, authenticated;
grant execute on function fn_cancel_order(text, text, jsonb) to authenticated, service_role;

${vpNext}
revoke execute on function fn_sales_void_payment(text, text, integer, text) from public, anon, authenticated;
grant execute on function fn_sales_void_payment(text, text, integer, text) to authenticated, service_role;

-- ── 6. ประโยคล็อกแถวใบลดหนี้ขาย (ฝาแฝด SALES_CN_FIX ใน lib/accounting/txLock.ts) ─────────
${ltNext}

notify pgrst, 'reload schema';
`;
fs.writeFileSync(OUT, sql);
console.log(`เขียน ${path.relative(ROOT, OUT)}`);
for (const [l, t] of parts) console.log(`  ${l}: ${t.split("\n").length} บรรทัด`);
