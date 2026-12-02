// scripts/gen-0119.mjs — สร้าง migration 0119 (D190 ตามแก้): fn_mig_truncate ลบ app_settings ก่อน entities
//
// ★ 0118 เพิ่ม FK app_settings (tenant_id, entity_id) → entities (ค่าตั้งขายต่อกิจการ)
//   แต่ fn_mig_truncate ลบ app_settings **หลัง** entities มาตลอด → ลบ/รีเซ็ตลูกค้าที่มีค่าตั้งขายไม่ได้
//   (test:tenant จับได้ทันทีหลังลง 0118: tenant ทดสอบค้างลบไม่ออก)
// ★ ยกนิยามล่าสุดแบบอัตโนมัติ + แทนที่จุดเดียว (ต้องเจอครั้งเดียวพอดี · D79/D85)
//
// usage: node scripts/gen-0119.mjs          → เขียน supabase/migrations/20261202000119_mig_truncate_app_settings.sql
//        node scripts/gen-0119.mjs --diff   → + เขียน scripts/gen/0119-{orig,new}.sql ให้ diff
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "..");
const MIG = path.join(ROOT, "supabase", "migrations");
const NAME = "20261202000119_mig_truncate_app_settings.sql";

function latestDef(name) {
  const files = fs.readdirSync(MIG).filter((f) => f.endsWith(".sql") && f < "20261202000119").sort();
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

const { from, text } = latestDef("fn_mig_truncate");
const next = sub(
  text,
  "    'doc_numbering',\n    'entities',\n    'app_settings','integration_log','edit_log','counters'",
  "    'doc_numbering',\n" +
    "    -- ★ 0119 (D190) — app_settings มี FK (tenant_id, entity_id) → entities ตั้งแต่ 0118 (ค่าตั้งขายต่อกิจการ)\n" +
    "    --   ต้องมาก่อน entities ไม่งั้นลบ/รีเซ็ตลูกค้าที่ตั้งบัญชีรับรายได้ไว้ไม่ได้\n" +
    "    'app_settings',\n" +
    "    'entities',\n" +
    "    'integration_log','edit_log','counters'",
  "fn_mig_truncate",
);

const sql =
  `-- ============================================================================\n` +
  `-- 0119 — fn_mig_truncate ลบ app_settings ก่อน entities (D190 ตามแก้ 0118)\n` +
  `-- ★ สร้างด้วย node scripts/gen-0119.mjs — ห้ามแก้ไฟล์นี้ด้วยมือ\n` +
  `-- ============================================================================\n\n` +
  `-- ── fn_mig_truncate — ยกจาก ${from} (นิยามล่าสุด) · เปลี่ยนเฉพาะจุดที่มี ★ 0119\n` +
  `${next}\n` +
  `-- 🚨 D99: นิยามใหม่ → revoke ซ้ำ (revoke from public อย่างเดียวไม่มีผลบน Supabase)\n` +
  `revoke execute on function fn_mig_truncate(uuid) from public, anon, authenticated;\n`;

fs.writeFileSync(path.join(MIG, NAME), sql);
console.log("เขียน", NAME, "· ยกจาก", from);
if (process.argv.includes("--diff")) {
  const d = path.join(ROOT, "scripts", "gen");
  fs.writeFileSync(path.join(d, "0119-orig.sql"), text + "\n");
  fs.writeFileSync(path.join(d, "0119-new.sql"), next + "\n");
}
