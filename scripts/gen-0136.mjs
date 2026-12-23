// scripts/gen-0136.mjs — สร้าง migration 0136 (D231 · เก็บตกบาร์หลัง D228 · แผน docs/plans/D231_BAR_CLEANUP_PLAN.md)
//
// ยกนิยามล่าสุดของฟังก์ชันเดิมมาแก้ทีละจุด — แต่ละจุดต้องเจอครั้งเดียวพอดี (D79/D85)
//   fn_bar_replace_tax_invoice → ★ ข้อ 1: description ของแถวบัญชีชี้เลขใบใหม่ "(ออกแทน <เลขเดิม>)"
//   fn_bar_void_credit_note    → ★ ข้อ 2: ยกเลิกได้เฉพาะใบลดหนี้ที่ออกล่าสุดของใบกำกับเดียวกัน
// 🚨 ไม่แตะ trg_bar_tx_guard / trg_system_tx_guard / fn_mig_truncate / fn_doc_* (ไม่มีตาราง/เลขชุดใหม่)
// ★ ลายเซ็นไม่เปลี่ยน (create or replace คงสิทธิ์เดิม) · ตั้ง revoke/grant ซ้ำ (D99)
//
// usage: node scripts/gen-0136.mjs   → เขียน supabase/migrations/20261224000136_bar_cleanup.sql
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "..");
const MIG = path.join(ROOT, "supabase", "migrations");
const STAMP = "20261224000136";
const OUT = path.join(MIG, `${STAMP}_bar_cleanup.sql`);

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

// ── ข้อ 1: fn_bar_replace_tax_invoice — description ──────────────────────────
const LABEL = "ใบกำกับภาษีเต็มรูป ";
const rep = latestDef("fn_bar_replace_tax_invoice");
let repNext = sub(
  rep.text,
  "  v_before  transactions%rowtype;\n  v_after   transactions%rowtype;\n",
  "  v_before  transactions%rowtype;\n  v_after   transactions%rowtype;\n" +
    "  v_desc    text;\n  v_pos     integer;\n  v_head    text;\n  v_tail    text;\n  v_prev    text;\n",
  "replace/declare",
);
repNext = sub(
  repNext,
  "  update transactions\n     set contact_id = v_contact, contact_name = v_new.buyer_name, tax_invoice_no = v_new.tax_no\n   where tenant_id = v_tenant and tx_id = v_tx;\n",
  "  -- ★ 0136 (D231 ข้อ 1): รายละเอียดของแถวบัญชีชี้เลขใบใหม่ — '… " + LABEL + "<ใหม่> (ออกแทน <เดิม>) (บิล …)'\n" +
    "  --   🚨 จับท่อนแบบตัวอักษรตรง (strpos/left/substr) ห้าม regex: รูปแบบเลขตั้งเองได้ (D100) มี . / ( + ได้\n" +
    "  --   · ต้องเจอ '" + LABEL + "<เลขเดิม>' ตามด้วยช่องว่างหรือจบข้อความ (กัน BT-1 ไปเจอใน BT-10)\n" +
    "  --   · ตัดท่อน ' (ออกแทน <ใบที่ใบเดิมออกแทน>)' ของรอบก่อน (เปลี่ยนซ้ำไม่พอกวงเล็บ) — ใช้ replaces_no ที่แช่ไว้ ไม่เดาจากวงเล็บ\n" +
    "  --   · ไม่เจอ (คนแก้ผ่านปุ่ม \"แก้หมวด\" ไปแล้ว) = คงข้อความที่คนเขียน (ผู้คุม Q-a)\n" +
    "  --   ฝาแฝด replacedDescription() ใน lib/bar/creditNote.ts\n" +
    "  v_desc := v_before.description;\n" +
    "  v_pos := coalesce(strpos(v_desc, '" + LABEL + "' || p_tax_no), 0);\n" +
    "  if v_pos > 0 then\n" +
    "    v_head := left(v_desc, v_pos - 1);\n" +
    "    v_tail := substr(v_desc, v_pos + length('" + LABEL + "' || p_tax_no));\n" +
    "    if v_tail = '' or left(v_tail, 1) = ' ' then\n" +
    "      v_prev := ' (ออกแทน ' || v_old.replaces_no || ')';\n" +
    "      if v_old.replaces_no is not null and left(v_tail, length(v_prev)) = v_prev then\n" +
    "        v_tail := substr(v_tail, length(v_prev) + 1);\n" +
    "      end if;\n" +
    "      v_desc := v_head || '" + LABEL + "' || v_new.tax_no || ' (ออกแทน ' || p_tax_no || ')' || v_tail;\n" +
    "    end if;\n" +
    "  end if;\n\n" +
    "  update transactions\n     set contact_id = v_contact, contact_name = v_new.buyer_name, tax_invoice_no = v_new.tax_no,\n" +
    "         description = v_desc\n   where tenant_id = v_tenant and tx_id = v_tx;\n",
  "replace/update",
);
repNext = sub(
  repNext,
  "  -- 🚨 ตรวจซ้ำ: นอกจากคู่ค้า/เลขใบ ห้ามมีช่องไหนในแถวบัญชีขยับ\n",
  "  -- 🚨 ตรวจซ้ำ: นอกจากคู่ค้า/เลขใบ (+ รายละเอียด · 0136) ห้ามมีช่องไหนในแถวบัญชีขยับ\n",
  "replace/check-comment",
);

// ── ข้อ 2: fn_bar_void_credit_note — ยกเลิกได้เฉพาะใบล่าสุด ──────────────────────
const vcn = latestDef("fn_bar_void_credit_note");
let vcnNext = sub(
  vcn.text,
  "  v_rec    record;\n",
  "  v_rec    record;\n  v_later  text;\n",
  "void-cn/declare",
);
vcnNext = sub(
  vcnNext,
  "  update transactions set status = 'ยกเลิก'\n   where tenant_id = v_tenant and tx_id = v_cn.tx_id and status = 'ปกติ';\n",
  "  -- ★ 0136 (D231 ข้อ 2): ยกเลิกได้เฉพาะใบลดหนี้ที่ออกล่าสุดของใบกำกับเดียวกัน\n" +
    "  --   ใบที่ออกทีหลังพิมพ์ \"หัก ลดหนี้ครั้งก่อน\" ด้วยยอดของใบนี้ไว้แล้ว — ยกเลิกใบนี้ก่อน = ใบหลังพิมพ์ยอดที่ไม่มีอยู่จริง\n" +
    "  --   \"ล่าสุด\" = id มากสุด: id เป็น bigserial = ลำดับที่ออกจริง\n" +
    "  --   🚨 ห้ามเปลี่ยนเป็นเรียง cn_no — เลขรันตามวันที่ใบ (cn_date เลือกย้อนได้) ⇒ ลำดับเลข ≠ ลำดับที่ออก\n" +
    "  --   ฝาแฝด laterLiveCnNos() + cnVoidBlockReason() ใน lib/bar/creditNote.ts (เรียงใบล่าสุดก่อน = ลำดับที่ต้องยกเลิก)\n" +
    "  select string_agg(cn_no, ', ' order by id desc) into v_later from bar_credit_note\n" +
    "   where tenant_id = v_tenant and entity_id = p_entity and tax_no = v_cn.tax_no\n" +
    "     and status = 'ปกติ' and id > v_cn.id;\n" +
    "  if v_later is not null then\n" +
    "    raise exception 'ยกเลิกใบลดหนี้เลขที่ % ก่อน — ใบนั้นหักยอดของใบนี้ไว้แล้ว (ยกเลิกจากใบล่าสุดย้อนลงมา)', v_later;\n" +
    "  end if;\n\n" +
    "  update transactions set status = 'ยกเลิก'\n   where tenant_id = v_tenant and tx_id = v_cn.tx_id and status = 'ปกติ';\n",
  "void-cn/later",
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
  ["fn_bar_replace_tax_invoice", repNext],
  ["fn_bar_void_credit_note", vcnNext],
];
for (const [l, t] of parts) {
  check(l, t);
  checkDeclares(l, t);
}

const sql = `-- ============================================================================
-- 0136 บาร์ — เก็บตกหลัง D228 (D231)
--
-- 🔧 สร้างด้วย \`node scripts/gen-0136.mjs\` — ห้ามแก้ไฟล์ migration มือ
-- แผน: docs/plans/D231_BAR_CLEANUP_PLAN.md (ผู้คุมอนุมัติ 2026-12-24)
--
-- ทำอะไร
--   1. fn_bar_replace_tax_invoice — เปลี่ยนใบกำกับแล้ว transactions.description ชี้เลขใบใหม่
--      ('… ใบกำกับภาษีเต็มรูป <ใหม่> (ออกแทน <เดิม>) …') · ยอด/VAT/วันที่ไม่ขยับ (ตรวจซ้ำเดิม)
--      ไม่ซ่อมย้อนหลัง (มีแต่ข้อมูลเทส)
--   2. fn_bar_void_credit_note — ยกเลิกได้เฉพาะใบลดหนี้ที่ออกล่าสุดของใบกำกับเดียวกัน
--
-- 🚨 ไม่แตะ trg_bar_tx_guard / trg_system_tx_guard (0135) — RPC definer ของบาร์ข้ามล็อกด้วยกลไกเดิม
-- 🚨 ฝาแฝด TS: lib/bar/creditNote.ts (golden B33) — creditNote.test.ts อ่านไฟล์นี้มาเทียบข้อความ/เงื่อนไข
--
-- ส่วนที่ยกจากนิยามล่าสุด (แก้เฉพาะจุดที่มี ★ 0136)
--   fn_bar_replace_tax_invoice ← ${rep.from}
--   fn_bar_void_credit_note    ← ${vcn.from}
-- ============================================================================

-- ── 1. เปลี่ยนใบกำกับภาษีเต็มรูป: description ชี้เลขใบใหม่ ─────────────────────────
${repNext}
revoke execute on function fn_bar_replace_tax_invoice(text, text, jsonb, text, boolean) from public, anon, authenticated;
grant execute on function fn_bar_replace_tax_invoice(text, text, jsonb, text, boolean) to authenticated;

-- ── 2. ยกเลิกใบลดหนี้ได้เฉพาะใบล่าสุดของใบกำกับ ────────────────────────────────
${vcnNext}
revoke execute on function fn_bar_void_credit_note(text, text, text) from public, anon, authenticated;
grant execute on function fn_bar_void_credit_note(text, text, text) to authenticated;

notify pgrst, 'reload schema';
`;
fs.writeFileSync(OUT, sql);
console.log(`เขียน ${path.relative(ROOT, OUT)}`);
for (const [l, t] of parts) console.log(`  ${l}: ${t.split("\n").length} บรรทัด`);
