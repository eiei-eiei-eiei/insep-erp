// scripts/gen-0124.mjs — สร้าง migration 0124 (ทาง Y เฟส 7 แก้หลังเทสเบราว์เซอร์ · D194)
//
// ★ ยกนิยามล่าสุดของ fn_import_payroll_rules (0123) มาแก้จุดเดียว — แทนที่ต้องเจอครั้งเดียวพอดี (D79/D85)
// 🐞 ที่แก้: ต้นทางที่มีแค่ "สูตรวันทำงานตั้งต้น" ของ provision (ผลเท่ากับไม่มีกติกา) ถูกนับว่ามีกติกา
//    ⇒ พรีวิวขึ้น "จะนำเข้า 2 รายการ" ทุกครั้ง แม้นำเข้าไปแล้ว (เจอตอนเทสเบราว์เซอร์ siamdist)
//    ⇒ นับต้นทางด้วยกติกาเดียวกับปลายทาง: ไม่นับแถวตั้งต้น
//
// usage: node scripts/gen-0124.mjs   → เขียน supabase/migrations/20261203000124_entity_import_fix.sql
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "..");
const MIG = path.join(ROOT, "supabase", "migrations");
const OUT = path.join(MIG, "20261203000124_entity_import_fix.sql");

function latestDef(name) {
  const files = fs.readdirSync(MIG).filter((f) => f.endsWith(".sql") && f < "20261203000124").sort();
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

const { from, text } = latestDef("fn_import_payroll_rules");
const next = sub(
  text,
  "       + (select count(*) from pay_variables where tenant_id = p_tenant and entity_id = p_from)\n",
  "       -- ★ 0124: แถว \"สูตรวันทำงานตั้งต้น\" ไม่นับ (กติกาเดียวกับฝั่งปลายทาง) — มีแค่นั้น = ยังไม่มีกติกาให้นำเข้า\n" +
    "       + (select count(*) from pay_variables v\n" +
    "           where v.tenant_id = p_tenant and v.entity_id = p_from\n" +
    "             and not (v.work_days_for is not null and v.source = 'work_days_std'\n" +
    "                      and coalesce(v.steps, '[]'::jsonb) = '[]'::jsonb))\n",
  "fn_import_payroll_rules",
);

const sql = `-- ============================================================================
-- 0124 ทาง Y เฟส 7 — แก้หลังเทสเบราว์เซอร์ (D194)
--
-- 🔧 สร้างด้วย \`node scripts/gen-0124.mjs\` — ยก fn_import_payroll_rules จาก ${from} (นิยามล่าสุด) แก้จุดเดียว (★ 0124)
-- 🐞 ต้นทางที่มีแค่ "สูตรวันทำงานตั้งต้น" ของ provision (D152 · ผลเท่ากับไม่มีกติกา) ถูกนับว่ามีกติกา
--    ⇒ พรีวิวขึ้น "จะนำเข้า 2 รายการ" ทุกครั้งแม้นำเข้าไปแล้ว · แก้ให้นับต้นทางด้วยกติกาเดียวกับปลายทาง
-- ★ ลายเซ็นไม่เปลี่ยน (create or replace) · สิทธิ์เดิมคงอยู่ — revoke/grant ซ้ำไว้กันพลาด (D99)
-- ============================================================================

${next}
revoke execute on function fn_import_payroll_rules(uuid, text, text) from public, anon, authenticated;
grant execute on function fn_import_payroll_rules(uuid, text, text) to service_role;

notify pgrst, 'reload schema';
`;
fs.writeFileSync(OUT, sql);
console.log(`เขียน ${path.relative(ROOT, OUT)} (ยกจาก ${from})`);
