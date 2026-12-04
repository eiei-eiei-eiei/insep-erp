// scripts/gen-0129.mjs — สร้าง migration 0129 (D213 · บาร์รับของไม่กรอกราคา = ทุนเดิม)
//
// 🐞 เดิม (golden B3 · D96): ช่องราคาว่าง = 0 บาท ⇒ ทุนเฉลี่ยถูกดึงลง กำไรบาร์ดูดีเกินจริง
//    · พนักงานที่มองไม่เห็นต้นทุน (ไม่มีปุ่ม "ใช้ราคาล็อตก่อน") เว้นว่างโดยไม่รู้ผล
// ✅ ผู้ใช้เลือก (2026-12-05): ว่าง = ไม่รู้ราคา ≠ ฟรี ⇒ ทุนต่อหน่วยคงเดิม · พิมพ์ 0 = ของฟรีจริง (ถัวตามเดิม)
//    · ของที่ไม่เคยมีทุน (cost_per_unit 0) ว่างแล้วก็ยัง 0 — จอเตือนให้กรอก
//    · bar_receive.cost_total ยังเก็บ 0 (not null เดิม · ประวัติราคา D126 แสดง 0 เป็น "ไม่ได้กรอกราคา" อยู่แล้ว)
//
// ★ ยกนิยามล่าสุดของ fn_bar_receive / fn_bar_receive_batch มาแก้ทีละจุด — แต่ละจุดต้องเจอครั้งเดียวพอดี (D79/D85)
// ★ ลายเซ็นไม่เปลี่ยน (create or replace) · ผู้เรียกอื่น (fn_bar_prep_* ส่งทุนที่คิดแล้ว ไม่ null) ไม่กระทบ
//
// usage: node scripts/gen-0129.mjs   → เขียน supabase/migrations/20261205000129_bar_receive_blank_cost.sql
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "..");
const MIG = path.join(ROOT, "supabase", "migrations");
const OUT = path.join(MIG, "20261205000129_bar_receive_blank_cost.sql");

function latestDef(name) {
  const files = fs.readdirSync(MIG).filter((f) => f.endsWith(".sql") && f < "20261205000129").sort();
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

// ── fn_bar_receive: ราคาว่าง (null) = ทุนต่อหน่วยคงเดิม
const rcv = latestDef("fn_bar_receive");
const rcvNext = sub(
  rcv.text,
  "  if v_prev.qty > 0 then\n    v_new_cost := round((v_prev.qty * v_prev.cost_per_unit + coalesce(p_cost_total, 0))\n",
  "  -- ★ 0129 (D213): ราคาว่าง (null) = ไม่รู้ราคา ≠ ฟรี ⇒ ทุนต่อหน่วยคงเดิม (ไม่ถัวกับ 0)\n" +
    "  --   พิมพ์ 0 มา = ของฟรีจริง → ถัวตามสูตรเดิม (golden B3) · ฝาแฝด: receiveCost() ใน lib/bar/cost.ts\n" +
    "  if p_cost_total is null then\n" +
    "    v_new_cost := v_prev.cost_per_unit;\n" +
    "  elsif v_prev.qty > 0 then\n    v_new_cost := round((v_prev.qty * v_prev.cost_per_unit + coalesce(p_cost_total, 0))\n",
  "fn_bar_receive",
);

// ── fn_bar_receive_batch: ส่ง null ต่อ (เลิก coalesce เป็น 0)
const batch = latestDef("fn_bar_receive_batch");
const batchNext = sub(
  batch.text,
  "        coalesce((v_row->>'cost_total')::numeric, 0),\n",
  "        -- ★ 0129 (D213): ว่าง = null ส่งต่อ (fn_bar_receive คงทุนเดิม) · เดิม coalesce เป็น 0 = ของฟรี\n" +
    "        nullif(v_row->>'cost_total', '')::numeric,\n",
  "fn_bar_receive_batch",
);

const sql = `-- ============================================================================
-- 0129 บาร์ — รับของไม่กรอกราคา = ทุนต่อหน่วยคงเดิม (D213)
--
-- 🔧 สร้างด้วย \`node scripts/gen-0129.mjs\` — ยก fn_bar_receive จาก ${rcv.from}
--    และ fn_bar_receive_batch จาก ${batch.from} (นิยามล่าสุด) แก้จุดที่มี ★ 0129
-- 🐞 เดิม: ช่องราคาว่าง = 0 บาท ⇒ ทุนเฉลี่ยลดลง กำไรบาร์ดูดีเกินจริง (พนักงานที่มองไม่เห็นต้นทุนเว้นว่างโดยไม่รู้ผล)
-- ✅ ว่าง = ไม่รู้ราคา ≠ ฟรี ⇒ ทุนคงเดิม · พิมพ์ 0 = ของฟรีจริง (ถัวตามเดิม)
--    · bar_receive.cost_total ยังเก็บ 0 (ไม่แตะตาราง · ประวัติราคาแสดง "ไม่ได้กรอกราคา" อยู่แล้ว)
-- ★ ลายเซ็นไม่เปลี่ยน · สิทธิ์ตั้งซ้ำแบบเดิม (D99)
-- ============================================================================

${rcvNext}
revoke execute on function fn_bar_receive(text, text, numeric, numeric, numeric, date, text, text) from public, anon;
grant execute on function fn_bar_receive(text, text, numeric, numeric, numeric, date, text, text) to authenticated;

${batchNext}
revoke execute on function fn_bar_receive_batch(text, jsonb, date, text, text) from public, anon;
grant execute on function fn_bar_receive_batch(text, jsonb, date, text, text) to authenticated;

notify pgrst, 'reload schema';
`;
fs.writeFileSync(OUT, sql);
console.log(`เขียน ${path.relative(ROOT, OUT)} (receive ยกจาก ${rcv.from} · batch ยกจาก ${batch.from})`);
