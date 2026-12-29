// scripts/gen-0143.mjs — สร้าง migration 0143 (ภาษีเงินเดือน ป.96/2543 + ลดหย่อนรายคน · D242)
//
// ★ ยกนิยามล่าสุดของ fn_import_payroll_rules มาเติมคอลัมน์ regular — แทนที่ต้องเจอตามจำนวนที่คาด (D79/D85)
//
// usage: node scripts/gen-0143.mjs   → เขียน supabase/migrations/20261228000143_payroll_tax_allowance.sql
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "..");
const MIG = path.join(ROOT, "supabase", "migrations");
const OUT = path.join(MIG, "20261228000143_payroll_tax_allowance.sql");

function latestDef(name) {
  const files = fs.readdirSync(MIG).filter((f) => f.endsWith(".sql") && f < "20261228000143").sort();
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

const { from, text } = latestDef("fn_import_payroll_rules");
// ★ 0143 — ทั้งรายชื่อ insert และ select (ลำดับเดียวกับ whitelist ใน lib/shared/entityImport)
const col = "ot_base, prorate_base,\n";
if (text.split(col).length - 1 !== 2) throw new Error("fn_import_payroll_rules: ต้องเจอ prorate_base 2 ครั้ง");
const next = text.replaceAll(col, "ot_base, prorate_base, regular,\n");

const sql = `-- ============================================================================
-- 0143 ภาษีเงินเดือนตาม ป.96/2543 + ลดหย่อนรายคน (D242)
--
-- 🔧 สร้างด้วย \`node scripts/gen-0143.mjs\` — ยก fn_import_payroll_rules จาก ${from} (นิยามล่าสุด) เติมคอลัมน์ regular
-- ★ เพิ่ม 2 คอลัมน์ที่เว้นว่างได้ ไม่แตะข้อมูลเดิมแม้แต่แถวเดียว
--   · pay_components.regular        จ่ายประจำทุกเดือนไหม (null = ระบบตัดสินจากวิธีคิด)
--   · pay_rates.allowance_caps      เพดานค่าลดหย่อน (null = ค่ามาตรฐานในแอป)
-- ★ ค่าลดหย่อนรายคนใช้ employees.tax_allowances (jsonb) ที่มีอยู่แล้ว
-- 🚨 ต้องลงก่อน deploy โค้ด D242 — โค้ดใหม่บันทึกรายการเพิ่ม/หักและชุดอัตราไม่ได้ถ้ายังไม่มีคอลัมน์
-- ============================================================================

alter table pay_components add column if not exists regular boolean;
alter table pay_rates add column if not exists allowance_caps jsonb;

comment on column pay_components.regular is 'D242 — จ่ายประจำทุกเดือน (ใช้คิดภาษี) · null = ตัดสินจากวิธีคิด';
comment on column pay_rates.allowance_caps is 'D242 — เพดานค่าลดหย่อนตามกฎหมาย · ช่องที่ไม่มี = ค่ามาตรฐานในแอป';

${next}
revoke execute on function fn_import_payroll_rules(uuid, text, text) from public, anon, authenticated;
grant execute on function fn_import_payroll_rules(uuid, text, text) to service_role;

notify pgrst, 'reload schema';
`;
fs.writeFileSync(OUT, sql);
console.log(`เขียน ${path.relative(ROOT, OUT)} (ยกจาก ${from})`);
