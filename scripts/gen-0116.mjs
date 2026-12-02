// scripts/gen-0116.mjs — สร้าง migration 0116 (ทาง Y เฟส 2: ผลิตทำตาม "กิจการที่เลือกอยู่" · D189)
//
// ★ ยกนิยาม "ล่าสุด" ของแต่ละฟังก์ชันจากไฟล์ migration มาแบบอัตโนมัติ แล้วแทนที่ทีละจุด
//   ทุกจุดต้องเจอ **ครั้งเดียวพอดี** ไม่งั้นหยุด (กันแทนผิดที่/ฟังก์ชันเปลี่ยนไปแล้ว · D79/D85)
// ★ ไม่พิมพ์ตัวฟังก์ชันใหม่ด้วยมือ — diff ระหว่างของเดิมกับของใหม่ต้องเหลือแค่จุดที่ตั้งใจ
// 🪤 D182: ห้ามแทรก `--` กลางบรรทัดที่ยังมีโค้ดต่อ (กลืนโค้ด) — คอมเมนต์ที่เติมอยู่บรรทัดของตัวเองเสมอ
//
// usage: node scripts/gen-0116.mjs          → เขียน supabase/migrations/20261202000116_entity_workspace_production.sql
//        node scripts/gen-0116.mjs --diff   → + พิมพ์ของเดิม/ของใหม่ไว้ที่ scripts/gen/0116-{orig,new}/ ให้ diff
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "..");
const MIG = path.join(ROOT, "supabase", "migrations");
const NAME = "20261202000116_entity_workspace_production.sql";
const OUT = path.join(MIG, NAME);

/** นิยามล่าสุดของฟังก์ชัน (ข้อความตั้งแต่ create … จนจบ $tag$;) — ไม่นับไฟล์ 0116 เอง */
function latestDef(name) {
  const files = fs.readdirSync(MIG).filter((f) => f.endsWith(".sql") && f < "20261202000116").sort();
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
 * @param drop  ลายเซ็นเดิมที่ต้อง drop ก่อน (เพิ่มพารามิเตอร์ = ฟังก์ชันใหม่ · D69) — null = create or replace ทับได้
 * @param grant ลายเซ็นใหม่ที่ต้องตั้งสิทธิ์ซ้ำหลัง drop+create (D99: ได้ default privileges คืนมาเงียบ ๆ)
 */
function emit(name, header, edits, { drop = null, grant = null } = {}) {
  const { from, text } = latestDef(name);
  let t = text;
  for (const [find, repl] of edits) t = sub(t, find, repl, name);
  diffs.push({ name, from, orig: text, next: t });
  let block = `-- ── ${header}\n--    ยกจาก ${from} (นิยามล่าสุด) · เปลี่ยนเฉพาะจุดที่มี ★ 0116\n`;
  if (drop) block += `drop function if exists ${name}(${drop});\n`;
  block += `${t}\n`;
  if (grant) {
    block += `revoke execute on function ${name}(${grant}) from public, anon;\n`;
    block += `grant execute on function ${name}(${grant}) to authenticated, service_role;\n`;
  }
  out.push(block);
}

const G_W = "  perform entity_guard(p_entity, 'prod.write');";
const E = "entity_id = p_entity and ";

// ════════════════════════════════════════════════════════════════════════════
// E1. invoker ผลิต — รับ "กิจการของจอ" (p_entity) · ด่านกลาง · insert ส่ง entity เอง · ค้นพ่วงกิจการ
//     RLS ใหม่ (ส่วน D) คุมซ้ำอีกชั้น แต่ไม่พอ: update/delete ที่โดน RLS ปัดตกได้ 0 แถว "เงียบ ๆ"
// ════════════════════════════════════════════════════════════════════════════

emit("fn_save_ferment", "ลงหมัก + เบิกวัตถุดิบ (P10)", [
  ["create or replace function fn_save_ferment(\n  p_date date,",
   "create or replace function fn_save_ferment(\n  p_entity text,\n  p_date date,"],
  ["begin\n  -- comma string",
   `begin\n  -- ★ 0116: กิจการของจอต้องตรงกับที่เลือกอยู่ (แท็บค้างจอกิจการเก่า = บล็อก ไม่บันทึกผิดโรงเงียบ ๆ)\n${G_W}\n\n  -- comma string`],
  ["insert into log_ferment(ferment_date, product_name,", "insert into log_ferment(entity_id, ferment_date, product_name,"],
  ["values (p_date, p_product_name, p_batch, p_container_id,", "values (p_entity, p_date, p_product_name, p_batch, p_container_id,"],
  ["insert into log_material(doc_date, trans_type, material_id, amount, doc_ref, note)\n      values (p_date, 'จ่าย',",
   "insert into log_material(entity_id, doc_date, trans_type, material_id, amount, doc_ref, note)\n      values (p_entity, p_date, 'จ่าย',"],
], { drop: "date, text, text, text, numeric, jsonb", grant: "text, date, text, text, text, numeric, jsonb" });

emit("fn_close_batch", "ปิด batch = log_distill 1 แถว (P3 · unique ต่อกิจการ)", [
  ["  p_date date, p_product_name text, p_batch text, p_vol numeric, p_abv numeric\n) returns jsonb",
   "  p_entity text,\n  p_date date, p_product_name text, p_batch text, p_vol numeric, p_abv numeric\n) returns jsonb"],
  ["begin\n  insert into log_distill(distill_date,", `begin\n${G_W}\n  insert into log_distill(entity_id, distill_date,`],
  ["  values (p_date, p_product_name, p_batch, p_vol, p_abv);", "  values (p_entity, p_date, p_product_name, p_batch, p_vol, p_abv);"],
], { drop: "date, text, text, numeric, numeric", grant: "text, date, text, text, numeric, numeric" });

emit("fn_reopen_distill_batch", "ถอนการปิด batch (0060) — ค้น batch พ่วงกิจการ", [
  ["create or replace function fn_reopen_distill_batch(p_batch text)", "create or replace function fn_reopen_distill_batch(p_entity text, p_batch text)"],
  ["  select * into r from log_distill where batch = p_batch;",
   "  perform entity_guard(p_entity, 'prod.config');\n\n  select * into r from log_distill where entity_id = p_entity and batch = p_batch;"],
  ["  delete from log_distill where batch = p_batch;", "  delete from log_distill where entity_id = p_entity and batch = p_batch;"],
], { drop: "text", grant: "text, text" });

emit("fn_delete_ferment_batch", "ลบ batch หมัก + คืนวัตถุดิบ — ค้น batch พ่วงกิจการ", [
  ["create or replace function fn_delete_ferment_batch(p_batch text)", "create or replace function fn_delete_ferment_batch(p_entity text, p_batch text)"],
  ["  -- guard: กลั่นไปแล้ว", `${G_W}\n\n  -- guard: กลั่นไปแล้ว`],
  ["exists (select 1 from log_distill_run where batch = p_batch)", `exists (select 1 from log_distill_run where ${E}batch = p_batch)`],
  ["exists (select 1 from log_distill where batch = p_batch) then", `exists (select 1 from log_distill where ${E}batch = p_batch) then`],
  ["exists (select 1 from log_ferment_draw where batch = p_batch) then", `exists (select 1 from log_ferment_draw where ${E}batch = p_batch) then`],
  ["delete from log_material where doc_ref = p_batch and", `delete from log_material where ${E}doc_ref = p_batch and`],
  ["delete from log_ferment_monitor where batch = p_batch;", `delete from log_ferment_monitor where ${E}batch = p_batch;`],
  ["delete from log_ferment where batch = p_batch;", `delete from log_ferment where ${E}batch = p_batch;`],
], { drop: "text", grant: "text, text" });

emit("fn_draw_fermented", "รินน้ำสุราแช่ (D78 · unique ต่อกิจการ)", [
  ["create or replace function fn_draw_fermented(\n  p_date date,", "create or replace function fn_draw_fermented(\n  p_entity text,\n  p_date date,"],
  ["begin\n  insert into log_ferment_draw(draw_date,", `begin\n${G_W}\n  insert into log_ferment_draw(entity_id, draw_date,`],
  ["  values (p_date, p_product_name, p_batch, p_vol, p_abv,", "  values (p_entity, p_date, p_product_name, p_batch, p_vol, p_abv,"],
], {
  drop: "date, text, text, numeric, numeric, date, numeric, numeric, numeric, text",
  grant: "text, date, text, text, numeric, numeric, date, numeric, numeric, numeric, text",
});

emit("fn_raw_spirit_remaining", "สุรากลั่นคงเหลือ (เปิดล็อตกลั่นซ้ำ) — นับเฉพาะกิจการเดียว", [
  ["create or replace function fn_raw_spirit_remaining(p_product_name text)", "create or replace function fn_raw_spirit_remaining(p_entity text, p_product_name text)"],
  ["from log_distill where product_name = p_product_name)", `from log_distill where ${E}product_name = p_product_name)`],
  ["from log_dilute where product_name = p_product_name)", `from log_dilute where ${E}product_name = p_product_name)`],
], { drop: "text", grant: "text, text" });

emit("fn_open_redistill_lot", "เปิดล็อตกลั่นซ้ำ (D94) — เลขล็อตต่อกิจการ (Q5)", [
  ["create or replace function fn_open_redistill_lot(\n  p_lot_no text,", "create or replace function fn_open_redistill_lot(\n  p_entity text,\n  p_lot_no text,"],
  ["begin\n  if coalesce(p_draw_vol, 0) <= 0 then", `begin\n${G_W}\n  if coalesce(p_draw_vol, 0) <= 0 then`],
  ["fn_raw_spirit_remaining(p_product_name)", "fn_raw_spirit_remaining(p_entity, p_product_name)"],
  ["insert into log_redistill(lot_no, product_name, draw_date, draw_vol, draw_abv, note)\n  values (p_lot_no,",
   "insert into log_redistill(entity_id, lot_no, product_name, draw_date, draw_vol, draw_abv, note)\n  values (p_entity, p_lot_no,"],
  ["insert into log_dilute(dilute_date, product_name, start_vol, start_abv,", "insert into log_dilute(entity_id, dilute_date, product_name, start_vol, start_abv,"],
  ["  values (p_draw_date, p_product_name, p_draw_vol, p_draw_abv,", "  values (p_entity, p_draw_date, p_product_name, p_draw_vol, p_draw_abv,"],
], { drop: "text, text, date, numeric, numeric, text, text", grant: "text, text, text, date, numeric, numeric, text, text" });

const LOT_SEL = "begin\n  select * into v_lot from log_redistill where lot_no = p_lot_no;";
const LOT_SEL_NEW = `begin\n${G_W}\n  select * into v_lot from log_redistill where ${E}lot_no = p_lot_no;`;
const DRAW_NOTE = "      where redistill_lot = p_lot_no and redistill_leg = 'ยกไปปรุง';";
const DRAW_NOTE_NEW = `      where ${E}redistill_lot = p_lot_no and redistill_leg = 'ยกไปปรุง';`;

emit("fn_close_redistill_lot", "ปิดล็อตกลั่นซ้ำ — ค้นล็อตพ่วงกิจการ", [
  ["create or replace function fn_close_redistill_lot(\n  p_lot_no text,", "create or replace function fn_close_redistill_lot(\n  p_entity text,\n  p_lot_no text,"],
  [LOT_SEL, LOT_SEL_NEW],
  ["from log_redistill_round where lot_no = p_lot_no and end_vol is not null;", `from log_redistill_round where ${E}lot_no = p_lot_no and end_vol is not null;`],
  ["   where lot_no = p_lot_no;\n\n  insert into log_dilute(dilute_date,", `   where ${E}lot_no = p_lot_no;\n\n  insert into log_dilute(entity_id, dilute_date,`],
  ["  values (p_dilute_date, v_lot.product_name,", "  values (p_entity, p_dilute_date, v_lot.product_name,"],
  [DRAW_NOTE, DRAW_NOTE_NEW],
], { drop: "text, date, numeric, numeric, numeric, text, text", grant: "text, text, date, numeric, numeric, numeric, text, text" });

emit("fn_reopen_redistill_lot", "ถอนปิดล็อตกลั่นซ้ำ — ค้นล็อตพ่วงกิจการ", [
  ["create or replace function fn_reopen_redistill_lot(p_lot_no text,", "create or replace function fn_reopen_redistill_lot(p_entity text, p_lot_no text,"],
  ["begin\n  delete from log_dilute where redistill_lot = p_lot_no and redistill_leg = 'ปรุงเสร็จ';",
   `begin\n${G_W}\n  delete from log_dilute where ${E}redistill_lot = p_lot_no and redistill_leg = 'ปรุงเสร็จ';`],
  ["   where lot_no = p_lot_no;", `   where ${E}lot_no = p_lot_no;`],
  [DRAW_NOTE, DRAW_NOTE_NEW],
], { drop: "text, text", grant: "text, text, text" });

emit("fn_delete_redistill_lot", "ลบล็อตกลั่นซ้ำทั้งก้อน — ค้นล็อตพ่วงกิจการ", [
  ["create or replace function fn_delete_redistill_lot(p_lot_no text)", "create or replace function fn_delete_redistill_lot(p_entity text, p_lot_no text)"],
  ["begin\n  delete from log_material\n   where trans_type = 'จ่าย'", `begin\n${G_W}\n  delete from log_material\n   where ${E}trans_type = 'จ่าย'`],
  ["from log_redistill_round where lot_no = p_lot_no);", `from log_redistill_round where ${E}lot_no = p_lot_no);`],
  ["delete from log_distill_run where batch = p_lot_no and is_redistill;", `delete from log_distill_run where ${E}batch = p_lot_no and is_redistill;`],
  ["delete from log_dilute where redistill_lot = p_lot_no;", `delete from log_dilute where ${E}redistill_lot = p_lot_no;`],
  ["delete from log_redistill where lot_no = p_lot_no;", `delete from log_redistill where ${E}lot_no = p_lot_no;`],
], { drop: "text", grant: "text, text" });

const MAT_DEL = "  delete from log_material where doc_ref = p_doc_ref and trans_type = 'จ่าย';";
const MAT_DEL_NEW = `  delete from log_material where ${E}doc_ref = p_doc_ref and trans_type = 'จ่าย';`;

emit("fn_save_redistill_round", "บันทึกรอบกลั่นซ้ำ — คีย์รอบ (tenant, entity, lot, round)", [
  ["create or replace function fn_save_redistill_round(\n  p_lot_no text,", "create or replace function fn_save_redistill_round(\n  p_entity text,\n  p_lot_no text,"],
  [LOT_SEL, LOT_SEL_NEW],
  ["  insert into log_redistill_round(lot_no, round_no,", "  insert into log_redistill_round(entity_id, lot_no, round_no,"],
  ["  values (p_lot_no, p_round_no, p_soak_date,", "  values (p_entity, p_lot_no, p_round_no, p_soak_date,"],
  ["on conflict (tenant_id, lot_no, round_no) do update", "on conflict (tenant_id, entity_id, lot_no, round_no) do update"],
  [MAT_DEL, MAT_DEL_NEW],
  ["      insert into log_material(doc_date, trans_type, material_id, amount, doc_ref, note)\n      values (p_soak_date,",
   "      insert into log_material(entity_id, doc_date, trans_type, material_id, amount, doc_ref, note)\n      values (p_entity, p_soak_date,"],
  [DRAW_NOTE, DRAW_NOTE_NEW],
], {
  drop: "text, int, text, date, date, numeric, numeric, numeric, numeric, text, jsonb, text",
  grant: "text, text, int, text, date, date, numeric, numeric, numeric, numeric, text, jsonb, text",
});

emit("fn_delete_redistill_round", "ลบรอบกลั่นซ้ำ — ค้นพ่วงกิจการ", [
  ["create or replace function fn_delete_redistill_round(\n  p_lot_no text,", "create or replace function fn_delete_redistill_round(\n  p_entity text,\n  p_lot_no text,"],
  [LOT_SEL, LOT_SEL_NEW],
  [MAT_DEL, MAT_DEL_NEW],
  ["  delete from log_redistill_round where lot_no = p_lot_no and round_no = p_round_no;",
   `  delete from log_redistill_round where ${E}lot_no = p_lot_no and round_no = p_round_no;`],
  [DRAW_NOTE, DRAW_NOTE_NEW],
], { drop: "text, int, text, text", grant: "text, text, int, text, text" });

// ════════════════════════════════════════════════════════════════════════════
// E2. definer ผลิต + สรรพสามิต — ด่านกลาง entity_guard (ข้าม RLS ⇒ ต้องเช็คเอง · สเปกส่วนที่ 4)
// ════════════════════════════════════════════════════════════════════════════

emit("fn_receive_material", "รับวัตถุดิบจากบิลบัญชี — คลังของกิจการเดียวกับบิล + ต้องเป็นกิจการที่เลือกอยู่", [
  ["  p_entity text default null      -- ★ ใหม่: กิจการของบิล (null = กิจการหลักของคนล็อกอิน)",
   "  -- ★ 0116: กิจการของบิล — ต้องระบุ (เลิกตกไปกิจการหลัก) และต้องตรงกับกิจการที่เลือกอยู่บนแถบบน\n  p_entity text default null"],
  ["  v_entity text := coalesce(nullif(p_entity, ''), my_default_entity());",
   "  v_entity text := nullif(trim(coalesce(p_entity, '')), '');"],
  ["  if v_entity is null then raise exception 'ไม่รู้ว่าจะรับวัตถุดิบเข้ากิจการไหน'; end if;",
   "  if v_entity is null then raise exception 'ไม่รู้ว่าจะรับวัตถุดิบเข้ากิจการไหน'; end if;\n" +
   "  -- ★ 0116 (ทาง Y เฟส 2): คลังวัตถุดิบแยกต่อกิจการ — บิลกิจการ A เข้าคลังของ A เท่านั้น\n" +
   "  --   และต้องเป็นกิจการที่เลือกอยู่ (ข้อความเฉพาะเรื่องก่อนด่านกลาง: ผู้ใช้อยู่หน้าบัญชี ไม่ใช่แท็บค้าง)\n" +
   "  --   fn_save_transaction จับ error นี้เป็นคำเตือน — บิลยังบันทึกได้ แค่ไม่รับวัตถุดิบ\n" +
   "  if v_entity is distinct from my_current_entity() then\n" +
   "    raise exception 'บิลลงกิจการ % แต่แถบบนเลือกกิจการ % อยู่ — วัตถุดิบเข้าคลังของกิจการเดียวกับบิลเท่านั้น: สลับแถบบนเป็น % แล้วบันทึกรับวัตถุดิบในแอปผลิต',\n" +
   "      v_entity, coalesce(my_current_entity(), '(ไม่มี)'), v_entity;\n" +
   "  end if;\n" +
   "  perform entity_guard(v_entity, 'acct.write');"],
]);

emit("fn_sell_product", "ตัดสต็อกขาย (API เดิม) — ต้องระบุกิจการ", [
  ["  p_idempotency_key text, p_date date, p_trans_type text, p_note text, p_items jsonb\n) returns jsonb",
   "  p_entity text,\n  p_idempotency_key text, p_date date, p_trans_type text, p_note text, p_items jsonb\n) returns jsonb"],
  ["  if v_tenant is null then raise exception 'ไม่รู้ว่าอยู่กิจการไหน (ต้องล็อกอินก่อน)'; end if;\n\n  begin",
   "  if v_tenant is null then raise exception 'ไม่รู้ว่าอยู่กิจการไหน (ต้องล็อกอินก่อน)'; end if;\n  perform entity_guard(p_entity, 'sales.write');\n\n  begin"],
  ["      insert into log_product(doc_date, trans_type, product_id, amount, note)\n      values (coalesce(p_date,",
   "      insert into log_product(tenant_id, entity_id, doc_date, trans_type, product_id, amount, note)\n      values (v_tenant, p_entity, coalesce(p_date,"],
], { drop: "text, date, text, text, jsonb", grant: "text, text, date, text, text, jsonb" });

const ENT_CHECKS_CLOSE =
  "  if not exists (select 1 from entities where tenant_id = v_tenant and entity_id = p_entity) then\n" +
  "    raise exception 'ไม่พบกิจการ %', p_entity;\n" +
  "  end if;\n" +
  "  if my_entities() is not null and not (p_entity = any(my_entities())) then\n" +
  "    raise exception 'ไม่มีสิทธิ์ในกิจการ %', p_entity;\n" +
  "  end if;";
const ENT_CHECKS_REOPEN =
  "  if my_entities() is not null and not (p_entity = any(my_entities())) then\n" +
  "    raise exception 'ไม่มีสิทธิ์ในกิจการ %', p_entity;\n" +
  "  end if;";
const G_CFG =
  "  -- ★ 0116: ด่านกลาง (ใน tenant + ในสิทธิ์ + เป็นกิจการที่เลือกอยู่) แทนการเช็คกิจการ/สิทธิ์เองเดิม\n" +
  "  perform entity_guard(p_entity, 'prod.config');";

emit("fn_excise_close_month", "ปิดเดือนสรรพสามิต — กิจการที่เลือกอยู่", [[ENT_CHECKS_CLOSE, G_CFG]]);
emit("fn_excise_reopen_month", "ถอนปิดเดือนสรรพสามิต — กิจการที่เลือกอยู่", [[ENT_CHECKS_REOPEN, G_CFG]]);

const MONTH_CHECK = "  if p_month !~ '^[0-9]{4}-[0-9]{2}$' then raise exception 'รูปแบบเดือนต้องเป็น yyyy-MM'; end if;\n";

emit("fn_excise_month_totals", "ผลรวมข้อมูลขาเข้าฟอร์มรายเดือน — ด่านกิจการ (เดิมรับกิจการใดก็ได้ใน tenant)", [
  [`${MONTH_CHECK}\n  v_from`, `${MONTH_CHECK}  perform entity_guard(p_entity, 'prod.read');\n\n  v_from`],
]);

emit("fn_excise_recompute_hidden", "คำนวณการซ่อนคู่ จ่าย/รับ ใหม่ — ด่านกิจการ + แก้เฉพาะแถวของกิจการนั้น", [
  [`${MONTH_CHECK}\n  for r in`,
   `${MONTH_CHECK}  perform entity_guard(p_entity, case when p_dry then 'prod.read' else 'prod.config' end);\n\n  for r in`],
  ["select count(*) into v_n from log_product\n        where tenant_id = v_tenant and ref_no = r.ref",
   "select count(*) into v_n from log_product\n        where tenant_id = v_tenant and entity_id = p_entity and ref_no = r.ref"],
  ["update log_product set excise_hidden = v_want\n        where tenant_id = v_tenant and ref_no = r.ref",
   "update log_product set excise_hidden = v_want\n        where tenant_id = v_tenant and entity_id = p_entity and ref_no = r.ref"],
]);

emit("fn_excise_month_closed", "เดือนนี้ปิดอยู่ไหม — ด่านกิจการ (ผู้เรียกในแอป: fn_close_redistill_lot ที่ผ่านด่านเดียวกันมาแล้ว)", [
  ["returns boolean\nlanguage sql stable security definer set search_path = public as $fn$\n  select exists (",
   "returns boolean\nlanguage plpgsql stable security definer set search_path = public as $fn$\nbegin\n  perform entity_guard(p_entity, 'prod.read');\n  return exists ("],
  ["      and month = p_month and reopened_at is null\n  );\n$fn$;", "      and month = p_month and reopened_at is null\n  );\nend $fn$;"],
]);

// ════════════════════════════════════════════════════════════════════════════
// E3. เลข batch / ล็อต นับต่อกิจการ (Q5) — เลิกบังคับ prod_* เป็นกิจการหลัก
// ════════════════════════════════════════════════════════════════════════════

emit("fn_doc_entity_for", "กิจการเจ้าของรูปแบบเลข — prod_* ใช้กิจการที่ส่งมา", [
  ["    -- batch/ล็อตใช้ร่วมทั้ง tenant → เก็บรูปแบบใต้กิจการหลักเสมอ (ไม่สนกิจการที่ส่งมา)\n" +
   "    when left(p_type, 5) = 'prod_' then coalesce(\n" +
   "      (select entity_id from entities where tenant_id = p_tenant and is_default limit 1),\n" +
   "      (select entity_id from entities where tenant_id = p_tenant order by entity_id limit 1))\n",
   "    -- ★ 0116 (ทาง Y Q5): batch/ล็อตนับแยกต่อกิจการ ⇒ prod_* ใช้กิจการที่ส่งมา (ตก else ข้างล่าง)\n" +
   "    --   เดิมบังคับกิจการหลักเสมอ ⇒ รูปแบบ/ตัวนับเดิมอยู่ใต้กิจการหลักอยู่แล้ว เลขของกิจการหลักไม่สะดุด\n"],
]);

emit("fn_doc_issue_guard", "ด่านออกเลข — prod_* ต้องเป็นกิจการที่เลือกอยู่", [
  ["    if not has_cap('prod.write') then raise exception 'ไม่มีสิทธิ์ออกเลข batch/ล็อต'; end if;\n",
   "    if not has_cap('prod.write') then raise exception 'ไม่มีสิทธิ์ออกเลข batch/ล็อต'; end if;\n" +
   "    -- ★ 0116 (ทาง Y Q5): เลขนับต่อกิจการ ⇒ ต้องระบุกิจการของจอ และต้องตรงกับที่เลือกอยู่\n" +
   "    perform entity_guard(p_entity, 'prod.write');\n"],
]);

emit("fn_doc_nos", "เลขที่ใช้ไปแล้ว — batch/ล็อตเฉพาะกิจการเดียว", [
  ["select batch from log_ferment where p_type = 'prod_batch' and tenant_id = p_tenant",
   "select batch from log_ferment where p_type = 'prod_batch' and tenant_id = p_tenant and entity_id = p_entity"],
  ["select batch from log_distill where p_type = 'prod_batch' and tenant_id = p_tenant",
   "select batch from log_distill where p_type = 'prod_batch' and tenant_id = p_tenant and entity_id = p_entity"],
  ["select batch from log_ferment_draw where p_type = 'prod_batch' and tenant_id = p_tenant",
   "select batch from log_ferment_draw where p_type = 'prod_batch' and tenant_id = p_tenant and entity_id = p_entity"],
  ["select lot_no from log_redistill where p_type = 'prod_lot' and tenant_id = p_tenant",
   "select lot_no from log_redistill where p_type = 'prod_lot' and tenant_id = p_tenant and entity_id = p_entity"],
]);

// ════════════════════════════════════════════════════════════════════════════
const header = fs.readFileSync(path.join(ROOT, "scripts", "gen", "0116-header.sql"), "utf8").replace(/\r\n/g, "\n");
const body =
  header +
  "\n-- ════════════════════════════════════════════════════════════════════════════\n" +
  "-- E. ฟังก์ชัน (สร้างด้วย scripts/gen-0116.mjs — ห้ามแก้มือ)\n" +
  "-- ════════════════════════════════════════════════════════════════════════════\n\n" +
  out.join("\n");
fs.writeFileSync(OUT, body);
console.log(`เขียน ${path.relative(ROOT, OUT)} · ${diffs.length} ฟังก์ชัน`);

if (process.argv.includes("--diff")) {
  for (const d of ["0116-orig", "0116-new"]) fs.mkdirSync(path.join(ROOT, "scripts", "gen", d), { recursive: true });
  for (const d of diffs) {
    fs.writeFileSync(path.join(ROOT, "scripts", "gen", "0116-orig", `${d.name}.sql`), d.orig + "\n");
    fs.writeFileSync(path.join(ROOT, "scripts", "gen", "0116-new", `${d.name}.sql`), d.next + "\n");
  }
  console.log("diff: git diff --no-index scripts/gen/0116-orig scripts/gen/0116-new");
}
