// scripts/gen-0120.mjs — สร้าง migration 0120 (ทาง Y เฟส 4: บาร์ทำตาม "กิจการที่เลือกอยู่" · D191)
//
// ★ ยกนิยาม "ล่าสุด" ของแต่ละฟังก์ชันจากไฟล์ migration มาแบบอัตโนมัติ แล้วแทนที่ทีละจุด
//   ทุกจุดต้องเจอ **ครั้งเดียวพอดี** ไม่งั้นหยุด (กันแทนผิดที่/ฟังก์ชันเปลี่ยนไปแล้ว · D79/D85)
// ★ ไม่พิมพ์ตัวฟังก์ชันใหม่ด้วยมือ — diff ระหว่างของเดิมกับของใหม่ต้องเหลือแค่จุดที่ตั้งใจ
// 🪤 D182: ห้ามแทรก `--` กลางบรรทัดที่ยังมีโค้ดต่อ (กลืนโค้ด) — คอมเมนต์ที่เติมอยู่บรรทัดของตัวเองเสมอ
// ★ ทุกฟังก์ชันคงลายเซ็นเดิม (ทุกตัวรับ p_entity อยู่แล้ว) ⇒ create or replace คงสิทธิ์เดิม ไม่ต้อง drop+grant (D69/D99)
//
// usage: node scripts/gen-0120.mjs          → เขียน supabase/migrations/20261203000120_entity_workspace_bar.sql
//        node scripts/gen-0120.mjs --diff   → + พิมพ์ของเดิม/ของใหม่ไว้ที่ scripts/gen/0120-{orig,new}/ ให้ diff
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "..");
const MIG = path.join(ROOT, "supabase", "migrations");
const NAME = "20261203000120_entity_workspace_bar.sql";
const OUT = path.join(MIG, NAME);

/** นิยามล่าสุดของฟังก์ชัน (ข้อความตั้งแต่ create … จนจบ $tag$;) — ไม่นับไฟล์ 0120 เอง */
function latestDef(name) {
  const files = fs.readdirSync(MIG).filter((f) => f.endsWith(".sql") && f < "20261203000120").sort();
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

/** แทนที่ — ต้องเจอครั้งเดียวพอดี */
function sub(text, find, repl, label) {
  const n = text.split(find).length - 1;
  if (n !== 1) throw new Error(`[${label}] เจอ ${n} ครั้ง (ต้อง 1): ${find.slice(0, 90)}`);
  return text.replace(find, () => repl);
}

const out = [];
const diffs = [];
function emit(name, header, edits) {
  const { from, text } = latestDef(name);
  let t = text;
  for (const [find, repl] of edits) t = sub(t, find, repl, name);
  diffs.push({ name, from, orig: text, next: t });
  out.push(`-- ── ${header}\n--    ยกจาก ${from} (นิยามล่าสุด) · เปลี่ยนเฉพาะจุดที่มี ★ 0120\n${t}\n`);
}

// ════════════════════════════════════════════════════════════════════════════
// E1. bar_guard → entity_guard (สเปกส่วนที่ 4 · "แล้ว bar_guard เรียกตัวนี้ (ไม่เขียนซ้ำ)")
//     definer บาร์ทุกตัว + fn_doc_issue_guard (เลขบิลบาร์) เรียก bar_guard(p_entity, cap) อยู่แล้ว
//     ⇒ ได้ด่าน "กิจการของจอ = กิจการที่เลือกอยู่" ทั้งหมดในจุดเดียว
// ════════════════════════════════════════════════════════════════════════════
emit("bar_guard", "ด่านกลางของบาร์ — เติมด่านกิจการที่เลือกอยู่ (entity_guard)", [
  ["    raise exception 'ยังไม่ได้ตั้งกิจการของบาร์ — ไปตั้งที่ ตั้งค่าบาร์';",
   "    -- ★ 0120 (ทาง Y Q9): เลิกค่าตั้ง bar_entity — กิจการของบาร์ = กิจการที่จอแสดงอยู่ (ส่งมาจากจอเสมอ)\n" +
   "    raise exception 'ไม่รู้ว่าหน้านี้เป็นของกิจการไหน — รีเฟรชหน้านี้ก่อนบันทึก';"],
  ["  return v_tenant;\nend $fn$;",
   "  -- ★ 0120 (ทาง Y เฟส 4): กิจการของจอต้องตรงกับที่เลือกอยู่ (แท็บค้างจอกิจการเก่า = บล็อก ไม่บันทึกผิดกิจการเงียบ ๆ)\n" +
   "  perform entity_guard(p_entity, p_cap);\n" +
   "  return v_tenant;\nend $fn$;"],
]);

// ════════════════════════════════════════════════════════════════════════════
// E2. definer ที่อ่านค่าตั้งบาร์เอง — อ่านของกิจการนั้น (ค่าตั้งบาร์เป็นต่อกิจการแล้ว · ส่วน A)
//     🪤 ไม่กรองกิจการ = อ่านได้แถวของกิจการอื่น (definer ข้าม RLS) → ปัดเศษ/บัญชีเงินสดผิดบริษัท
// ════════════════════════════════════════════════════════════════════════════
emit("fn_bar_void_line", "ยกเลิกรายการในบิล (D96 · 0114 Y6) — ค่าตั้งปัดเศษของกิจการนี้", [
  ["                  where tenant_id = v_tenant and kind = 'bar_round_cash' and value = '1')",
   "                  where tenant_id = v_tenant and entity_id = p_entity and kind = 'bar_round_cash' and value = '1')"],
]);

emit("fn_bar_post_day", "ลงบัญชียอดขายบาร์รายวัน (D116) — บัญชีเงินสดของกิจการนี้", [
  ["    from app_settings where tenant_id = v_tenant and kind = 'bar_cash_account' limit 1;",
   "    from app_settings where tenant_id = v_tenant and entity_id = p_entity and kind = 'bar_cash_account' limit 1;"],
]);

// ════════════════════════════════════════════════════════════════════════════
const header = fs.readFileSync(path.join(ROOT, "scripts", "gen", "0120-header.sql"), "utf8").replace(/\r\n/g, "\n");
const body =
  header +
  "\n-- ════════════════════════════════════════════════════════════════════════════\n" +
  "-- E. ฟังก์ชัน (สร้างด้วย scripts/gen-0120.mjs — ห้ามแก้มือ)\n" +
  "-- ════════════════════════════════════════════════════════════════════════════\n\n" +
  out.join("\n");
fs.writeFileSync(OUT, body);
console.log(`เขียน ${path.relative(ROOT, OUT)} · ${diffs.length} ฟังก์ชัน`);

if (process.argv.includes("--diff")) {
  for (const d of ["0120-orig", "0120-new"]) fs.mkdirSync(path.join(ROOT, "scripts", "gen", d), { recursive: true });
  for (const d of diffs) {
    fs.writeFileSync(path.join(ROOT, "scripts", "gen", "0120-orig", `${d.name}.sql`), d.orig + "\n");
    fs.writeFileSync(path.join(ROOT, "scripts", "gen", "0120-new", `${d.name}.sql`), d.next + "\n");
  }
  console.log("diff: git diff --no-index scripts/gen/0120-orig scripts/gen/0120-new");
}
