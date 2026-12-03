// scripts/gen-0122.mjs — สร้าง migration 0122 (ทาง Y เฟส 6: LINE กลุ่มกลาง + แยกต่อกิจการได้ · Q10 · D193)
//
// ★ ยกรายชื่อ kind "ต้องมีกิจการ" จาก CHECK app_settings_entity_scope_check ฉบับล่าสุด (0121) มาแบบอัตโนมัติ
//   ไม่พิมพ์ใหม่ด้วยมือ (ตกตัวเดียว = ค่าตั้งเงิน/บาร์ของกิจการนั้นกลายเป็นค่ากลางได้เงียบ ๆ · D79/D85)
// ★ ไฟล์นี้ไม่ย้ายข้อมูลเลย (CHECK ใหม่ "หลวมกว่า" ของเดิมเท่านั้น — ทุกแถวที่ผ่านของเดิมผ่านของใหม่)
//   ⇒ ไม่มีกับดัก D191 (update ก่อนปลด CHECK) และ D192 (tenant ระบบไม่มีกิจการ)
//
// usage: node scripts/gen-0122.mjs   → เขียน supabase/migrations/20261203000122_entity_workspace_line.sql
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "..");
const MIG = path.join(ROOT, "supabase", "migrations");
const NAME = "20261203000122_entity_workspace_line.sql";
const OUT = path.join(MIG, NAME);

/** kind ของ LINE — ฝาแฝด TS: ENTITY_OPTIONAL_SETTING_KINDS (lib/shared/entitySettings.ts) */
const OPTIONAL = ["line_channel_token", "line_group_id"];

/** CHECK ฉบับล่าสุด (ไม่นับไฟล์ 0122 เอง) → รายชื่อ kind ตามลำดับเดิม + ไฟล์ที่มา */
function latestScopeCheck() {
  const files = fs.readdirSync(MIG).filter((f) => f.endsWith(".sql") && f < "20261203000122").sort();
  let last = null;
  for (const f of files) {
    const s = fs.readFileSync(path.join(MIG, f), "utf8").replace(/\r\n/g, "\n");
    const m = s.match(/add constraint app_settings_entity_scope_check check \(\s*\(kind in \(([^)]*)\)\) = \(entity_id is not null\)\s*\);/);
    if (m) last = { f, kinds: [...m[1].matchAll(/'([a-z_]+)'/g)].map((x) => x[1]) };
  }
  if (!last) throw new Error("ไม่พบ CHECK app_settings_entity_scope_check ฉบับก่อนหน้า");
  return last;
}

const prev = latestScopeCheck();
if (prev.kinds.length !== 21) throw new Error(`คาดว่า CHECK ล่าสุดมี 21 kind (ขาย 3 · บาร์ 12 · เงินเดือน 6) แต่ได้ ${prev.kinds.length} จาก ${prev.f}`);
for (const k of OPTIONAL) if (prev.kinds.includes(k)) throw new Error(`${k} อยู่ในลิสต์ "ต้องมีกิจการ" อยู่แล้ว — ผิดสมมติฐาน`);

/** จัดรายชื่อให้อ่านง่าย 3 ตัวต่อบรรทัด (ลำดับเดิม) */
const lines = [];
for (let i = 0; i < prev.kinds.length; i += 3) lines.push(prev.kinds.slice(i, i + 3).map((k) => `'${k}'`).join(", "));
const forced = lines.join(",\n            ");

const sql = `-- ============================================================================
-- 0122 ทาง Y เฟส 6 — LINE: กลุ่มกลาง + แยกต่อกิจการได้ (docs/ENTITY_WORKSPACE_SPEC.md ส่วนที่ 6 · Q10 · D193)
--
-- 🔧 ไฟล์นี้สร้างด้วย \`node scripts/gen-0122.mjs\` — รายชื่อ kind "ต้องมีกิจการ" ยกจาก CHECK ล่าสุด (${prev.f})
--    แก้ที่สคริปต์แล้ว gen ใหม่ ห้ามแก้ไฟล์ migration ตรง
--
-- ทำ: CHECK app_settings_entity_scope_check เพิ่มกลุ่มที่ 3 — "เป็นได้ทั้ง 2 ระดับ"
--   · kind ต่อกิจการ (ขาย 3 · บาร์ 12 · เงินเดือน 6)  → ต้องมี entity_id (เหมือนเดิมทุกตัว)
--   · line_channel_token / line_group_id (ใหม่)        → ค่ากลาง (null) = กลุ่มกลาง · มีค่า = กลุ่มแยกของกิจการ
--   · kind อื่น                                          → ห้ามมี entity_id (เหมือนเดิม)
--
-- ★ ไม่ย้ายข้อมูล — ค่า LINE เดิมทุกแถวเป็นค่ากลางอยู่แล้ว (CHECK เดิมบังคับ) = กลุ่มกลาง ลูกค้าเดิมไม่เห็นอะไรเปลี่ยน
-- ★ CHECK ใหม่หลวมกว่าเดิมเท่านั้น ⇒ ไม่มีแถวไหนล้มตอน add constraint (ไม่ต้องมีด่านก่อนลง)
-- ★ RLS app_settings_sel/_w ของ 0118 ใช้ได้เลย: เห็น/เขียนค่ากลาง + ของกิจการที่เลือกอยู่ · โทเคน LINE เฉพาะ admin
-- ★ ตัวอ่านคือ lib/line.ts (service role · กรอง tenant จาก session / แถว tenants) + lib/shared/lineTarget.ts
--   เลือก "ทีละ kind" แบบ settings_for(): ของกิจการชนะ ไม่มี ⇒ ค่ากลาง (ตั้งแค่ Group ID ของกิจการ = ใช้โทเคนกลางต่อได้)
-- 🪤 ลำดับในนิพจน์: \`=\` ผูกแน่นกว่า \`or\` ใน Postgres ⇒ "(kind in บังคับ) = (entity_id is not null)" ถูกคิดก่อน
--    แล้วค่อย or กับ kind ของ LINE (เทสอ่านซอร์สของเฟส 3-5 ยังจับรายชื่อชุดบังคับจากรูปแบบเดิมได้)
-- ============================================================================

alter table app_settings drop constraint if exists app_settings_entity_scope_check;
alter table app_settings add constraint app_settings_entity_scope_check check (
  (kind in (${forced})) = (entity_id is not null)
  or kind in (${OPTIONAL.map((k) => `'${k}'`).join(", ")})
);
comment on constraint app_settings_entity_scope_check on app_settings is
  'ทาง Y: kind ต่อกิจการต้องมี entity_id · LINE (token/group) เป็นได้ทั้งค่ากลางและของกิจการ (0122 · Q10) · kind อื่นห้ามมี';

notify pgrst, 'reload schema';
`;

fs.writeFileSync(OUT, sql);
console.log(`เขียน ${path.relative(ROOT, OUT)} · kind ต่อกิจการ ${prev.kinds.length} ตัว (จาก ${prev.f}) + LINE ${OPTIONAL.length} ตัว`);
