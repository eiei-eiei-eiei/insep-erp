// scripts/gen-0121.mjs — สร้าง migration 0121 (ทาง Y เฟส 5: เงินเดือนทำตาม "กิจการที่เลือกอยู่" · D192)
//
// ★ ยกนิยาม "ล่าสุด" ของแต่ละฟังก์ชันจากไฟล์ migration มาแบบอัตโนมัติ แล้วแทนที่ทีละจุด
//   ทุกจุดต้องเจอ **ครั้งเดียวพอดี** ไม่งั้นหยุด (กันแทนผิดที่/ฟังก์ชันเปลี่ยนไปแล้ว · D79/D85)
// ★ ไม่พิมพ์ตัวฟังก์ชันใหม่ด้วยมือ — diff ระหว่างของเดิมกับของใหม่ต้องเหลือแค่จุดที่ตั้งใจ
// 🪤 D182: ห้ามแทรก `--` กลางบรรทัดที่ยังมีโค้ดต่อ (กลืนโค้ด) — คอมเมนต์ที่เติมอยู่บรรทัดของตัวเองเสมอ
// ★ fn_post_payroll / fn_unpost_payroll ได้พารามิเตอร์ p_entity เพิ่ม ⇒ drop ลายเซ็นเดิม + create + ตั้งสิทธิ์ใหม่ (D69/D99)
//
// usage: node scripts/gen-0121.mjs          → เขียน supabase/migrations/20261203000121_entity_workspace_payroll.sql
//        node scripts/gen-0121.mjs --diff   → + พิมพ์ของเดิม/ของใหม่ไว้ที่ scripts/gen/0121-{orig,new}/ ให้ diff
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "..");
const MIG = path.join(ROOT, "supabase", "migrations");
const NAME = "20261203000121_entity_workspace_payroll.sql";
const OUT = path.join(MIG, NAME);

/** นิยามล่าสุดของฟังก์ชัน (ข้อความตั้งแต่ create … จนจบ $tag$;) — ไม่นับไฟล์ 0121 เอง */
function latestDef(name) {
  const files = fs.readdirSync(MIG).filter((f) => f.endsWith(".sql") && f < "20261203000121").sort();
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
/**
 * @param drop   ลายเซ็นเดิมที่ต้อง drop ก่อน (เพิ่มพารามิเตอร์ = ฟังก์ชันใหม่ · D69)
 * @param grant  ลายเซ็นใหม่ที่ต้องตั้งสิทธิ์ซ้ำหลัง drop+create (D99: ได้ default privileges คืนมาเงียบ ๆ)
 */
function emit(name, header, edits, { drop = null, grant = null } = {}) {
  const { from, text } = latestDef(name);
  let t = text;
  for (const [find, repl] of edits) t = sub(t, find, repl, name);
  diffs.push({ name, from, orig: text, next: t });
  let block = `-- ── ${header}\n--    ยกจาก ${from} (นิยามล่าสุด) · เปลี่ยนเฉพาะจุดที่มี ★ 0121\n`;
  if (drop) block += `drop function if exists ${name}(${drop});\n`;
  block += `${t}\n`;
  if (grant) {
    block += `revoke execute on function ${name}(${grant}) from public, anon;\n`;
    block += `grant execute on function ${name}(${grant}) to authenticated, service_role;\n`;
  }
  out.push(block);
}

/** ด่าน D120 เดิม (my_entities) — มีเหมือนกันทั้ง 2 ฟังก์ชัน → แทนด้วย entity_guard */
const D120_GUARD =
  "  -- D120: งวดเงินเดือนผูกกิจการ — ผู้ใช้ที่ถูกจำกัดกิจการแตะงวดของกิจการอื่นไม่ได้\n" +
  "  if my_entities() is not null and not exists (\n" +
  "       select 1 from payroll_periods\n" +
  "        where tenant_id = v_tenant and period_id = p_period_id\n" +
  "          and entity_id = any(my_entities())) then\n" +
  "    raise exception 'ไม่มีสิทธิ์ในกิจการของงวด %', p_period_id;\n" +
  "  end if;\n";
const ENTITY_GUARD =
  "  -- ★ 0121 (ทาง Y เฟส 5): งวดเป็นของกิจการ — กิจการของจอต้องเป็นกิจการที่เลือกอยู่\n" +
  "  --   (แทนด่าน my_entities ของ D120: my_current_entity() อยู่ในสิทธิ์ของผู้ใช้เสมอ)\n" +
  "  --   แท็บค้างจอกิจการเก่า = บล็อกพร้อมบอกให้รีเฟรช ไม่ลงบัญชี/ถอนผิดกิจการเงียบ ๆ\n" +
  "  perform entity_guard(p_entity, 'pay.write');\n";

// ════════════════════════════════════════════════════════════════════════════
// F1. ลงบัญชีเงินเดือน — งวดของกิจการ · บิลเข้ากิจการของงวด · คีย์กันซ้ำพ่วงกิจการ
// ════════════════════════════════════════════════════════════════════════════
emit("fn_post_payroll", "ลงบัญชีเงินเดือน (D66/D67/D85/D120) — งวดของกิจการที่เลือกอยู่ (Q7 · Q9)", [
  ["create or replace function fn_post_payroll(\n  p_period_id text,",
   "create or replace function fn_post_payroll(\n" +
   "  -- ★ 0121: กิจการของจอ = กิจการของงวด (ต้องเป็นกิจการที่เลือกอยู่ · entity_guard)\n" +
   "  p_entity    text,\n" +
   "  p_period_id text,"],
  [D120_GUARD, ENTITY_GUARD],
  ["  select post_state into v_state from payroll_periods\n   where tenant_id = v_tenant and period_id = p_period_id;",
   "  select post_state into v_state from payroll_periods\n" +
   "   where tenant_id = v_tenant and entity_id = p_entity and period_id = p_period_id;"],
  // คีย์กันซ้ำ: งวดเดือนเดียวกันของ 2 กิจการต้องไม่ชนกัน (unique ต่อ tenant ทั้งใน integration_log และ transactions)
  ["    values (v_tenant, 'POST_PAYROLL', p_period_id || '-' || p_kind, 'ok',",
   "    values (v_tenant, 'POST_PAYROLL', p_entity || ':' || p_period_id || '-' || p_kind, 'ok',"],
  // บิลรายคน — เข้ากิจการของงวด (เลิก payload.entityId ที่เดิมมาจาก payroll_entity — ปิด 2 นิยาม R1)
  ["            'ปกติ', p_payload->>'entityId', p_date,\n            p_period_id || '-' || p_kind || '-' || (ln->>'empId'), 'payroll'",
   "            'ปกติ', p_entity, p_date,\n            p_entity || ':' || p_period_id || '-' || p_kind || '-' || (ln->>'empId'), 'payroll'"],
  ["          update payroll_items set tx_id = v_tx_id\n           where tenant_id = v_tenant and period_id = p_period_id and emp_id = ln->>'empId';",
   "          update payroll_items set tx_id = v_tx_id\n" +
   "           where tenant_id = v_tenant and entity_id = p_entity and period_id = p_period_id and emp_id = ln->>'empId';"],
  // บิลก้อนเดียวของงวด — เข้ากิจการของงวด
  ["        'ปกติ', p_payload->>'entityId', p_date,\n        p_period_id || '-' || p_kind, 'payroll'",
   "        'ปกติ', p_entity, p_date,\n        p_entity || ':' || p_period_id || '-' || p_kind, 'payroll'"],
  // สถานะงวด: นับขาที่เปิดใช้ "ของกิจการนี้" (ขาเป็นกติกาต่อกิจการแล้ว · Q6)
  ["    select count(*) into v_legs from pay_post_legs where tenant_id = v_tenant and active;",
   "    select count(*) into v_legs from pay_post_legs where tenant_id = v_tenant and entity_id = p_entity and active;"],
  ["                    then 'posted' else 'partial' end\n     where tenant_id = v_tenant and period_id = p_period_id;",
   "                    then 'posted' else 'partial' end\n     where tenant_id = v_tenant and entity_id = p_entity and period_id = p_period_id;"],
], { drop: "text, text, date, jsonb", grant: "text, text, text, date, jsonb" });

// ════════════════════════════════════════════════════════════════════════════
// F2. ถอนการลงบัญชีเงินเดือน — งวดของกิจการ · หาบันทึกกันซ้ำได้ทั้งคีย์ใหม่และคีย์เดิม (ของกิจการนั้นเท่านั้น)
// ════════════════════════════════════════════════════════════════════════════
emit("fn_unpost_payroll", "ถอนการลงบัญชีเงินเดือน (D66/D85/D120) — งวดของกิจการที่เลือกอยู่", [
  ["create or replace function fn_unpost_payroll(p_period_id text, p_kind text)",
   "create or replace function fn_unpost_payroll(p_entity text, p_period_id text, p_kind text)"],
  [D120_GUARD, ENTITY_GUARD],
  ["  select post_state into v_state from payroll_periods\n   where tenant_id = v_tenant and period_id = p_period_id;",
   "  select post_state into v_state from payroll_periods\n" +
   "   where tenant_id = v_tenant and entity_id = p_entity and period_id = p_period_id;"],
  ["   where tenant_id = v_tenant and action = 'POST_PAYROLL'\n     and idempotency_key = p_period_id || '-' || p_kind and status = 'ok';",
   "   where tenant_id = v_tenant and action = 'POST_PAYROLL' and status = 'ok'\n" +
   "     and (idempotency_key = p_entity || ':' || p_period_id || '-' || p_kind\n" +
   "          -- ★ 0121: คีย์รูปแบบเดิม (ลงก่อน 0121 ไม่มีกิจการในคีย์) — เฉพาะแถวที่ลงไว้ให้กิจการนี้\n" +
   "          or (idempotency_key = p_period_id || '-' || p_kind\n" +
   "              and coalesce(nullif(payload->>'entityId', ''), p_entity) = p_entity));"],
  ["  update payroll_items set tx_id = null\n   where tenant_id = v_tenant and period_id = p_period_id",
   "  update payroll_items set tx_id = null\n   where tenant_id = v_tenant and entity_id = p_entity and period_id = p_period_id"],
  ["    status = case when v_state = '{}'::jsonb then 'draft' else 'partial' end\n   where tenant_id = v_tenant and period_id = p_period_id;",
   "    status = case when v_state = '{}'::jsonb then 'draft' else 'partial' end\n" +
   "   where tenant_id = v_tenant and entity_id = p_entity and period_id = p_period_id;"],
], { drop: "text, text", grant: "text, text, text" });

// ════════════════════════════════════════════════════════════════════════════
const header = fs.readFileSync(path.join(ROOT, "scripts", "gen", "0121-header.sql"), "utf8").replace(/\r\n/g, "\n");
const footer =
  "\n-- ════════════════════════════════════════════════════════════════════════════\n" +
  "-- G. เก็บกวาด\n" +
  "-- ════════════════════════════════════════════════════════════════════════════\n" +
  "drop table if exists _mig0121_pay;\n\n" +
  "notify pgrst, 'reload schema';\n";
const body =
  header +
  "\n-- ════════════════════════════════════════════════════════════════════════════\n" +
  "-- F. ฟังก์ชัน (สร้างด้วย scripts/gen-0121.mjs — ห้ามแก้มือ)\n" +
  "-- ════════════════════════════════════════════════════════════════════════════\n\n" +
  out.join("\n") +
  footer;
fs.writeFileSync(OUT, body);
console.log(`เขียน ${path.relative(ROOT, OUT)} · ${diffs.length} ฟังก์ชัน`);

if (process.argv.includes("--diff")) {
  for (const d of ["0121-orig", "0121-new"]) fs.mkdirSync(path.join(ROOT, "scripts", "gen", d), { recursive: true });
  for (const d of diffs) {
    fs.writeFileSync(path.join(ROOT, "scripts", "gen", "0121-orig", `${d.name}.sql`), d.orig + "\n");
    fs.writeFileSync(path.join(ROOT, "scripts", "gen", "0121-new", `${d.name}.sql`), d.next + "\n");
  }
  console.log("diff: git diff --no-index scripts/gen/0121-orig scripts/gen/0121-new");
}
