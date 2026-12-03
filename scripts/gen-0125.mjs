// scripts/gen-0125.mjs — สร้าง migration 0125 (ทาง Y เฟส 8 · D195)
//
// 🐞 บั๊กเดิมตั้งแต่ D66/0040 (ทำซ้ำได้ในเบราว์เซอร์ 2026-12-03): เงินเดือน → ลงบัญชีขา → ถอน → ลงขาเดิมซ้ำไม่ได้
//    "duplicate key value violates unique constraint tx_idem"
//    ⇐ fn_unpost_payroll เปลี่ยนบิลเป็น "ยกเลิก" แต่ idempotency_key ยังอยู่ · tx_idem unique ต่อ tenant ไม่สนสถานะ
// ✅ ผู้ใช้เลือก (2026-12-03): ตอนถอน เปลี่ยนคีย์ของบิลที่ยกเลิกเป็น `<คีย์เดิม>#void-<tx_id>`
//    (บิลยังอยู่เป็น "ยกเลิก" ให้ตรวจย้อนได้ · tx_id ไม่ซ้ำ ⇒ ถอนกี่รอบก็ไม่ชนกันเอง)
//    + ตอนลง ซ่อมบิลที่ "ยกเลิก" ไปก่อนแก้นี้ (ยังถือคีย์อยู่) ด้วยกติกาเดียวกัน — ไม่ต้องรันสคริปต์ซ่อมข้อมูลแยก
//
// ★ ยกนิยามล่าสุดของ fn_post_payroll / fn_unpost_payroll มาแก้ทีละจุด — แทนที่ต้องเจอครั้งเดียวพอดี (D79/D85)
// ★ ไม่แตะสูตรเงิน · ลายเซ็นไม่เปลี่ยน (create or replace)
//
// usage: node scripts/gen-0125.mjs   → เขียน supabase/migrations/20261203000125_payroll_repost_fix.sql
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "..");
const MIG = path.join(ROOT, "supabase", "migrations");
const OUT = path.join(MIG, "20261203000125_payroll_repost_fix.sql");

function latestDef(name) {
  const files = fs.readdirSync(MIG).filter((f) => f.endsWith(".sql") && f < "20261203000125").sort();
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

// ── fn_post_payroll: ก่อนสร้างบิล ซ่อมบิลที่ยกเลิกไปแล้วแต่ยังถือคีย์ของขานี้ (ถอนก่อน 0125)
const post = latestDef("fn_post_payroll");
const postNext = sub(
  post.text,
  "  if not v_dup then\n",
  "  if not v_dup then\n" +
    "    -- ★ 0125 (D195): บิลของขานี้ที่ \"ยกเลิก\" ไปแล้ว (ถอนก่อน 0125 — คีย์ยังค้าง) ปล่อยคีย์คืน ไม่งั้นชน tx_idem\n" +
    "    --   คีย์ใหม่ = <คีย์เดิม>#void-<tx_id> (กติกาเดียวกับ fn_unpost_payroll) · แตะเฉพาะแถว \"ยกเลิก\" ของ tenant นี้\n" +
    "    --   ที่คีย์ตรงขานี้ (ก้อนเดียว) หรือขึ้นต้นด้วยคีย์ขานี้ + '-' (แยกรายคน) และยังไม่เคยถูกเปลี่ยน\n" +
    "    update transactions\n" +
    "       set idempotency_key = idempotency_key || '#void-' || tx_id\n" +
    "     where tenant_id = v_tenant\n" +
    "       and status = 'ยกเลิก'\n" +
    "       and idempotency_key is not null\n" +
    "       and position('#void-' in idempotency_key) = 0\n" +
    "       and (idempotency_key = p_entity || ':' || p_period_id || '-' || p_kind\n" +
    "            or left(idempotency_key, length(p_entity || ':' || p_period_id || '-' || p_kind) + 1)\n" +
    "               = p_entity || ':' || p_period_id || '-' || p_kind || '-');\n\n",
  "fn_post_payroll",
);

// ── fn_unpost_payroll: ตอนเปลี่ยนบิลเป็น "ยกเลิก" ปล่อยคีย์คืนด้วย
const unpost = latestDef("fn_unpost_payroll");
const unpostNext = sub(
  unpost.text,
  "  update transactions set status = 'ยกเลิก'\n   where tenant_id = v_tenant\n",
  "  -- ★ 0125 (D195): ยกเลิกแล้วปล่อยคีย์กันซ้ำคืน (<คีย์เดิม>#void-<tx_id>) — ไม่งั้นลงขาเดิมซ้ำชน tx_idem\n" +
    "  update transactions set status = 'ยกเลิก',\n" +
    "         idempotency_key = case\n" +
    "           when idempotency_key is null or position('#void-' in idempotency_key) > 0 then idempotency_key\n" +
    "           else idempotency_key || '#void-' || tx_id end\n" +
    "   where tenant_id = v_tenant\n",
  "fn_unpost_payroll",
);

const sql = `-- ============================================================================
-- 0125 ทาง Y เฟส 8 — ถอนการลงบัญชีเงินเดือนแล้วลงขาเดิมซ้ำได้ (D195)
--
-- 🔧 สร้างด้วย \`node scripts/gen-0125.mjs\` — ยก fn_post_payroll จาก ${post.from}
--    และ fn_unpost_payroll จาก ${unpost.from} (นิยามล่าสุด) แก้จุดที่มี ★ 0125
-- 🐞 บั๊กเดิมตั้งแต่ D66/0040: ถอน → ลงซ้ำ ชน unique tx_idem (บิลที่ยกเลิกยังถือ idempotency_key)
-- ✅ บิลที่ยกเลิกได้คีย์ใหม่ <คีย์เดิม>#void-<tx_id> · บิลยังอยู่เป็น "ยกเลิก" ตรวจย้อนได้
--    · ลงครั้งถัดไปซ่อมบิลที่ยกเลิกก่อน 0125 ให้เอง (ไม่มีขั้นซ่อมข้อมูลแยก)
-- ★ ไม่แตะสูตรเงิน · ลายเซ็นไม่เปลี่ยน · สิทธิ์ตั้งซ้ำเหมือน 0121 (D99)
-- ============================================================================

${postNext}
revoke execute on function fn_post_payroll(text, text, text, date, jsonb) from public, anon;
grant execute on function fn_post_payroll(text, text, text, date, jsonb) to authenticated, service_role;

${unpostNext}
revoke execute on function fn_unpost_payroll(text, text, text) from public, anon;
grant execute on function fn_unpost_payroll(text, text, text) to authenticated, service_role;

notify pgrst, 'reload schema';
`;
fs.writeFileSync(OUT, sql);
console.log(`เขียน ${path.relative(ROOT, OUT)} (post ยกจาก ${post.from} · unpost ยกจาก ${unpost.from})`);
