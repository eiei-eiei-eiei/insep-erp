// scripts/gen-0118.mjs — สร้าง migration 0118 (ทาง Y เฟส 3: ขายทำตาม "กิจการที่เลือกอยู่" · D190)
//
// ★ ยกนิยาม "ล่าสุด" ของแต่ละฟังก์ชันจากไฟล์ migration มาแบบอัตโนมัติ แล้วแทนที่ทีละจุด
//   ทุกจุดต้องเจอ **ครั้งเดียวพอดี** ไม่งั้นหยุด (กันแทนผิดที่/ฟังก์ชันเปลี่ยนไปแล้ว · D79/D85)
// ★ ไม่พิมพ์ตัวฟังก์ชันใหม่ด้วยมือ — diff ระหว่างของเดิมกับของใหม่ต้องเหลือแค่จุดที่ตั้งใจ
// 🪤 D182: ห้ามแทรก `--` กลางบรรทัดที่ยังมีโค้ดต่อ (กลืนโค้ด) — คอมเมนต์ที่เติมอยู่บรรทัดของตัวเองเสมอ
//
// usage: node scripts/gen-0118.mjs          → เขียน supabase/migrations/20261202000118_entity_workspace_sales.sql
//        node scripts/gen-0118.mjs --diff   → + พิมพ์ของเดิม/ของใหม่ไว้ที่ scripts/gen/0118-{orig,new}/ ให้ diff
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "..");
const MIG = path.join(ROOT, "supabase", "migrations");
const NAME = "20261202000118_entity_workspace_sales.sql";
const OUT = path.join(MIG, NAME);

/** นิยามล่าสุดของฟังก์ชัน (ข้อความตั้งแต่ create … จนจบ $tag$;) — ไม่นับไฟล์ 0118 เอง */
function latestDef(name) {
  const files = fs.readdirSync(MIG).filter((f) => f.endsWith(".sql") && f < "20261202000118").sort();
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
 * @param drop   ลายเซ็นเดิมที่ต้อง drop ก่อน (เพิ่มพารามิเตอร์ = ฟังก์ชันใหม่ · D69) — null = create or replace ทับได้
 * @param grant  ลายเซ็นใหม่ที่ต้องตั้งสิทธิ์ซ้ำหลัง drop+create (D99: ได้ default privileges คืนมาเงียบ ๆ)
 * @param internal ลายเซ็นที่ต้องปิดจาก authenticated (เรียกได้แค่จาก definer ด้วยกัน)
 */
function emit(name, header, edits, { drop = null, grant = null, internal = null } = {}) {
  const { from, text } = latestDef(name);
  let t = text;
  for (const [find, repl] of edits) t = sub(t, find, repl, name);
  diffs.push({ name, from, orig: text, next: t });
  let block = `-- ── ${header}\n--    ยกจาก ${from} (นิยามล่าสุด) · เปลี่ยนเฉพาะจุดที่มี ★ 0118\n`;
  if (drop) block += `drop function if exists ${name}(${drop});\n`;
  block += `${t}\n`;
  if (grant) {
    block += `revoke execute on function ${name}(${grant}) from public, anon;\n`;
    block += `grant execute on function ${name}(${grant}) to authenticated, service_role;\n`;
  }
  if (internal) {
    block += `revoke execute on function ${name}(${internal}) from public, anon, authenticated;\n`;
    block += `grant execute on function ${name}(${internal}) to service_role;\n`;
  }
  out.push(block);
}

const G = (cap) =>
  `  -- ★ 0118: กิจการของจอต้องตรงกับที่เลือกอยู่ (แท็บค้างจอกิจการเก่า = บล็อก ไม่บันทึกผิดกิจการเงียบ ๆ)\n` +
  `  perform entity_guard(p_entity, '${cap}');`;

// ════════════════════════════════════════════════════════════════════════════
// E1. เลขเอกสารขายนับต่อกิจการ (Q4) — เลิกบังคับ sales_* เป็นกิจการเดียวทั้ง tenant
// ════════════════════════════════════════════════════════════════════════════

emit("fn_doc_entity_for", "กิจการเจ้าของรูปแบบเลข — ทุกชนิดใช้กิจการที่ส่งมา", [
  ["  select case\n" +
   "    when left(p_type, 6) = 'sales_' then coalesce(\n" +
   "      (select nullif(value, '') from app_settings where tenant_id = p_tenant and kind = 'sales_doc_entity' limit 1),\n" +
   "      (select nullif(value, '') from app_settings where tenant_id = p_tenant and kind = 'sales_revenue_entity' limit 1),\n" +
   "      (select entity_id from entities where tenant_id = p_tenant and is_default limit 1),\n" +
   "      (select entity_id from entities where tenant_id = p_tenant order by entity_id limit 1))\n" +
   "    -- ★ 0116 (ทาง Y Q5): batch/ล็อตนับแยกต่อกิจการ ⇒ prod_* ใช้กิจการที่ส่งมา (ตก else ข้างล่าง)\n" +
   "    --   เดิมบังคับกิจการหลักเสมอ ⇒ รูปแบบ/ตัวนับเดิมอยู่ใต้กิจการหลักอยู่แล้ว เลขของกิจการหลักไม่สะดุด\n" +
   "    else nullif(p_entity, '') end;",
   "  -- ★ 0116 (Q5) prod_* · ★ 0118 (Q4 · Q9) sales_*: นับแยกต่อกิจการ ⇒ ทุกชนิดใช้กิจการที่ส่งมา\n" +
   "  --   เลิกอ่าน sales_doc_entity / sales_revenue_entity (ยุบแล้ว — กิจการของขาย = กิจการที่เลือกอยู่)\n" +
   "  --   รูปแบบ/ตัวนับเดิมของทุกลูกค้าอยู่ใต้กิจการหลักอยู่แล้ว (ตรวจก่อนลง 0118) ⇒ เลขของกิจการหลักไม่สะดุด\n" +
   "  select nullif(p_entity, '');"],
]);

emit("fn_doc_issue_guard", "ด่านออกเลข — sales_* ต้องเป็นกิจการที่เลือกอยู่", [
  ["    if not has_cap('sales.write') then raise exception 'ไม่มีสิทธิ์ออกเลขเอกสารขาย'; end if;\n",
   "    if not has_cap('sales.write') then raise exception 'ไม่มีสิทธิ์ออกเลขเอกสารขาย'; end if;\n" +
   "    -- ★ 0118 (ทาง Y Q4): เลขขายนับต่อกิจการ ⇒ ต้องระบุกิจการของจอ และต้องตรงกับที่เลือกอยู่\n" +
   "    perform entity_guard(p_entity, 'sales.write');\n"],
]);

emit("fn_doc_cfg_get", "รูปแบบเลขของกิจการ — ค่าปริยายของเลขขายในกิจการที่ไม่ใช่กิจการหลักมีรหัสกิจการ", [
  ["    fn_doc_default(p_type) || jsonb_build_object('configured', false));",
   "    -- ★ 0118 (Q4): เลขขายของกิจการที่ไม่ใช่กิจการหลัก (ยังไม่ตั้งรูปแบบเอง) มีรหัสกิจการในตัวนำหน้า\n" +
   "    --   เช่น QU-EID02-261202-001 ⇒ ไม่ชนเลขของกิจการหลัก · กิจการหลักได้ค่าเดิมทุกตัวอักษร (เลขเดิมเดินต่อ)\n" +
   "    case when left(p_type, 6) = 'sales_' and p_entity is not null and p_entity <> fn_doc_main_entity(p_tenant)\n" +
   "         then jsonb_set(fn_doc_default(p_type), '{prefix}',\n" +
   "                        to_jsonb((fn_doc_default(p_type)->>'prefix') || '-' || p_entity || '-'))\n" +
   "         else fn_doc_default(p_type) end\n" +
   "    || jsonb_build_object('configured', false));"],
]);

emit("fn_next_doc_no", "ออกเลข — ด่านตัวนำหน้าเลขขายซ้ำข้ามกิจการ (ตอนออกเลข)", [
  ["  v_skip   int := 0;\nbegin", "  v_skip   int := 0;\n  v_clash  text;\nbegin"],
  ["  v_cfg := fn_doc_cfg_get(v_tenant, p_type, v_entity);\n",
   "  v_cfg := fn_doc_cfg_get(v_tenant, p_type, v_entity);\n" +
   "  -- ★ 0118 (Q4): ตัวนำหน้าเลขขายต่อกิจการห้ามซ้ำ — ตรวจซ้ำตอนออกเลข (รีเซ็ตรูปแบบ/เพิ่มกิจการทีหลังก็ไม่หลุด)\n" +
   "  v_clash := fn_doc_sales_prefix_clash(v_tenant, p_type, v_entity, v_cfg);\n" +
   "  if v_clash is not null then raise exception '%', v_clash; end if;\n"],
]);

emit("fn_doc_numbering_save", "บันทึกรูปแบบเลข — ด่านตัวนำหน้าเลขขายซ้ำข้ามกิจการ", [
  ["  v_cfg := fn_doc_cfg_clean(p_cfg);\n\n",
   "  v_cfg := fn_doc_cfg_clean(p_cfg);\n" +
   "  -- ★ 0118 (Q4): ตัวนำหน้าเลขขายต่อกิจการห้ามซ้ำกับกิจการอื่น\n" +
   "  v_err := fn_doc_sales_prefix_clash(v_tenant, p_type, v_entity, v_cfg);\n" +
   "  if v_err is not null then raise exception '%', v_err; end if;\n\n"],
]);

emit("fn_doc_numbering_preview", "ตัวอย่างเลข — บอกตัวนำหน้าซ้ำตั้งแต่ก่อนกดบันทึก", [
  ["  v_cfg := fn_doc_cfg_clean(p_cfg);\n",
   "  v_cfg := fn_doc_cfg_clean(p_cfg);\n" +
   "  -- ★ 0118 (Q4): ตัวนำหน้าเลขขายซ้ำกิจการอื่น = บอกบนจอทันที (ตัวตัดสินจริงคือ save/ออกเลข)\n" +
   "  v_err := fn_doc_sales_prefix_clash(v_tenant, p_type, v_entity, v_cfg);\n" +
   "  if v_err is not null then return jsonb_build_object('ok', false, 'error', v_err); end if;\n"],
]);

emit("fn_next_sales_doc", "ตัวแปลงตัวย่อ → ชนิดเอกสาร — ต้องระบุกิจการ", [
  ["fn_next_sales_doc(p_prefix text) returns text", "fn_next_sales_doc(p_prefix text, p_entity text) returns text"],
  ["when 'RC' then 'sales_rcpt' end);", "when 'RC' then 'sales_rcpt' end, p_entity);"],
], { drop: "text", grant: "text, text" });

emit("fn_doc_manual_check", "เลขที่กรอกเองถูกใช้หรือยัง — ระบุกิจการ", [
  ["fn_doc_manual_check(p_type text, p_no text)", "fn_doc_manual_check(p_type text, p_entity text, p_no text)"],
  ["  perform fn_doc_issue_guard(p_type, null);", "  perform fn_doc_issue_guard(p_type, p_entity);"],
  ["fn_doc_entity_for(v_tenant, p_type, null)", "fn_doc_entity_for(v_tenant, p_type, p_entity)"],
], { drop: "text, text", grant: "text, text, text" });

// ════════════════════════════════════════════════════════════════════════════
// E2. ใบเสนอราคา (invoker) — รับกิจการของจอ · ด่านกลาง · insert ส่ง entity เอง · ค้นพ่วงกิจการ
//     RLS (ส่วน D) คุมซ้ำอีกชั้น แต่ไม่พอ: update/delete ที่โดน RLS ปัดตกได้ 0 แถว "เงียบ ๆ"
// ════════════════════════════════════════════════════════════════════════════

emit("fn_save_quotation", "สร้างใบเสนอราคา — กิจการของจอ + เลขนับต่อกิจการ", [
  ["create or replace function fn_save_quotation(p jsonb,", "create or replace function fn_save_quotation(p_entity text, p jsonb,"],
  ["  v_qu text := fn_next_sales_doc('QU');\n  v_ord text := fn_next_sales_doc('ORD');",
   "  -- ★ 0118: ออกเลขหลังผ่านด่านกิจการ (เดิมออกตอนประกาศตัวแปร = กินเลขก่อนตรวจอะไรทั้งนั้น)\n  v_qu text;\n  v_ord text;"],
  ["begin\n  insert into sales_orders(\n    qu_no,",
   `begin\n${G("sales.write")}\n  v_qu := fn_next_doc_no('sales_qu', p_entity);\n  v_ord := fn_next_doc_no('sales_ord', p_entity);\n\n  insert into sales_orders(\n    entity_id, qu_no,`],
  ["  ) values (\n    v_qu, nullif(p->>'customer_id','')", "  ) values (\n    p_entity, v_qu, nullif(p->>'customer_id','')"],
  ["    insert into sales_order_items(qu_no, item_name, qty, price)\n    values (v_qu,",
   "    insert into sales_order_items(entity_id, qu_no, item_name, qty, price)\n    values (p_entity, v_qu,"],
], { drop: "jsonb, jsonb", grant: "text, jsonb, jsonb" });

emit("fn_update_quotation", "แก้ใบเสนอราคา — ค้นออเดอร์พ่วงกิจการ", [
  ["fn_update_quotation(p_qu_no text, p jsonb,", "fn_update_quotation(p_entity text, p_qu_no text, p jsonb,"],
  ["begin\n  select status into v_status from sales_orders where qu_no = p_qu_no for update;",
   `begin\n${G("sales.write")}\n  select status into v_status from sales_orders where entity_id = p_entity and qu_no = p_qu_no for update;`],
  ["v_fp := fn_quotation_fingerprint(p_qu_no);", "v_fp := fn_quotation_fingerprint(p_entity, p_qu_no);"],
  ["  where qu_no = p_qu_no;\n\n  delete from sales_order_items where qu_no = p_qu_no;",
   "  where entity_id = p_entity and qu_no = p_qu_no;\n\n  delete from sales_order_items where entity_id = p_entity and qu_no = p_qu_no;"],
  ["    insert into sales_order_items(qu_no, item_name, qty, price)\n    values (p_qu_no,",
   "    insert into sales_order_items(entity_id, qu_no, item_name, qty, price)\n    values (p_entity, p_qu_no,"],
], { drop: "text, jsonb, jsonb", grant: "text, text, jsonb, jsonb" });

emit("fn_quotation_fingerprint", "ลายนิ้วมือใบเสนอราคา (D168) — ค้นพ่วงกิจการ", [
  ["fn_quotation_fingerprint(p_qu_no text)", "fn_quotation_fingerprint(p_entity text, p_qu_no text)"],
  ["from sales_orders where qu_no = p_qu_no", "from sales_orders where entity_id = p_entity and qu_no = p_qu_no"],
  ["from sales_order_items where qu_no = p_qu_no", "from sales_order_items where entity_id = p_entity and qu_no = p_qu_no"],
  ["from sales_installments where qu_no = p_qu_no", "from sales_installments where entity_id = p_entity and qu_no = p_qu_no"],
], { drop: "text", grant: "text, text" });

emit("fn_quotation_close_revision", "ปิดรอบฉบับแก้ไข (D168) — ค้นพ่วงกิจการ", [
  ["fn_quotation_close_revision(p_qu_no text, p_fp_before text)", "fn_quotation_close_revision(p_entity text, p_qu_no text, p_fp_before text)"],
  ["begin\n  select qu_rev into v_rev from sales_orders where qu_no = p_qu_no for update;",
   `begin\n${G("sales.write")}\n  select qu_rev into v_rev from sales_orders where entity_id = p_entity and qu_no = p_qu_no for update;`],
  ["fn_quotation_fingerprint(p_qu_no) = p_fp_before", "fn_quotation_fingerprint(p_entity, p_qu_no) = p_fp_before"],
  ["   where qu_no = p_qu_no\n  returning qu_rev", "   where entity_id = p_entity and qu_no = p_qu_no\n  returning qu_rev"],
], { drop: "text, text", grant: "text, text, text" });

emit("fn_manual_stock_move", "ปรับสต็อกคลังทั่วไป — กิจการของจอ (เลิก my_default_entity)", [
  ["fn_manual_stock_move(p jsonb, p_user text)", "fn_manual_stock_move(p_entity text, p jsonb, p_user text)"],
  ["  --   ใช้กิจการเดียวกับที่ออเดอร์ใช้ (sales_orders.entity_id default = my_default_entity())\n" +
   "  --   🪤 ถ้าวันหน้าออเดอร์เลือกกิจการได้ (งานค้าง R1) ตัวนี้ต้องตามไปด้วย\n",
   "  --   ★ 0118 (ทาง Y เฟส 3): ใช้กิจการของจอ (ผ่าน entity_guard) — เดิมใช้กิจการหลักเสมอ\n"],
  ["  v_entity text := my_default_entity();", "  v_entity text := p_entity;"],
  ["begin\n  if v_tenant is null or v_entity is null then", `begin\n${G("sales.write")}\n  if v_tenant is null or v_entity is null then`],
], { drop: "jsonb, text", grant: "text, jsonb, text" });

// ════════════════════════════════════════════════════════════════════════════
// E3. definer ขาย — ด่านกลาง + 🚨 ค้นออเดอร์ด้วย (tenant, entity, qu_no) (สเปกส่วนที่ 4)
//     ลูกของออเดอร์ (รายการ/รับเงิน/งวด/ใบลดหนี้) ผูกกิจการแม่ด้วย FK 3 คอลัมน์ (ส่วน B)
//     ⇒ ผ่านการค้นออเดอร์ด้วยกิจการแล้ว ลูกที่ qu_no เดียวกันอยู่กิจการเดียวกันแน่นอน
// ════════════════════════════════════════════════════════════════════════════

emit("fn_confirm_fulfillment", "ยืนยันจัดส่ง (ตัดสต็อก + ฟอร์ม ภส.) — ออเดอร์ของกิจการที่เลือก", [
  ["fn_confirm_fulfillment(p_qu_no text, p_user text, p_date date default null)",
   "fn_confirm_fulfillment(p_entity text, p_qu_no text, p_user text, p_date date default null)"],
  ["  if not has_cap('sales.write') then raise exception 'ไม่มีสิทธิ์จัดส่ง'; end if;",
   `  if not has_cap('sales.write') then raise exception 'ไม่มีสิทธิ์จัดส่ง'; end if;\n${G("sales.write")}`],
  ["    where qu_no = p_qu_no and tenant_id = v_tenant and status = 'รอคลังจัดส่ง' for update;",
   "    where qu_no = p_qu_no and tenant_id = v_tenant and entity_id = p_entity and status = 'รอคลังจัดส่ง' for update;"],
  ["    where soi.qu_no = p_qu_no and soi.tenant_id = v_tenant", "    where soi.qu_no = p_qu_no and soi.tenant_id = v_tenant and soi.entity_id = p_entity"],
  ["  update sales_orders set status = v_next where qu_no = p_qu_no and tenant_id = v_tenant;",
   "  update sales_orders set status = v_next where qu_no = p_qu_no and tenant_id = v_tenant and entity_id = p_entity;"],
], { drop: "text, text, date", grant: "text, text, text, date" });

emit("fn_apply_order_action", "บันทึก action ออเดอร์ + ลงบัญชีรายรับ — บิลลงกิจการของออเดอร์", [
  ["fn_apply_order_action(p_qu_no text, p_update jsonb, p_revenue jsonb)",
   "fn_apply_order_action(p_entity text, p_qu_no text, p_update jsonb, p_revenue jsonb)"],
  ["  if not has_cap('sales.write') then raise exception 'ไม่มีสิทธิ์บันทึกการขาย'; end if;",
   `  if not has_cap('sales.write') then raise exception 'ไม่มีสิทธิ์บันทึกการขาย'; end if;\n${G("sales.write")}`],
  ["  where qu_no = p_qu_no and tenant_id = v_tenant;      -- ★ กันแก้ออเดอร์ของลูกค้าเจ้าอื่น",
   "  where qu_no = p_qu_no and tenant_id = v_tenant and entity_id = p_entity;"],
  // ★ บิลรายรับลงกิจการของออเดอร์ (= กิจการที่ผ่านด่าน) — เดิมรับจาก payload (sales_revenue_entity ที่ยุบแล้ว)
  ["        'ปกติ', p_revenue->>'entityId', p_revenue->>'idempotencyKey', 'sales'",
   "        'ปกติ', p_entity, p_revenue->>'idempotencyKey', 'sales'"],
  ["      insert into sales_payments(tenant_id, qu_no, seq,", "      insert into sales_payments(tenant_id, entity_id, qu_no, seq,"],
  ["      values (v_tenant, p_qu_no,\n              (select coalesce(max(seq), 0) + 1 from sales_payments",
   "      values (v_tenant, p_entity, p_qu_no,\n              (select coalesce(max(seq), 0) + 1 from sales_payments"],
], { drop: "text, jsonb, jsonb", grant: "text, text, jsonb, jsonb" });

emit("fn_sales_edit_payment", "แก้วิธีชำระ (D144) — ออเดอร์ของกิจการที่เลือก", [
  ["  p_qu_no text, p_seq integer, p_method text, p_cheque text, p_account text\n) returns jsonb",
   "  p_entity text,\n  p_qu_no text, p_seq integer, p_method text, p_cheque text, p_account text\n) returns jsonb"],
  ["    raise exception 'แก้วิธีชำระได้เฉพาะหัวหน้าฝ่ายขายขึ้นไป';\n  end if;",
   `    raise exception 'แก้วิธีชำระได้เฉพาะหัวหน้าฝ่ายขายขึ้นไป';\n  end if;\n${G("sales.config")}`],
  ["   where tenant_id = v_tenant and qu_no = p_qu_no and seq = p_seq for update;",
   "   where tenant_id = v_tenant and entity_id = p_entity and qu_no = p_qu_no and seq = p_seq for update;"],
  ["   where tenant_id = v_tenant and qu_no = p_qu_no;\n\n  return jsonb_build_object(",
   "   where tenant_id = v_tenant and entity_id = p_entity and qu_no = p_qu_no;\n\n  return jsonb_build_object("],
], { drop: "text, integer, text, text, text", grant: "text, text, integer, text, text, text" });

emit("fn_sales_set_plan", "ตั้ง/ปรับแผนงวด (D145) — ออเดอร์ของกิจการที่เลือก", [
  ["fn_sales_set_plan(p_qu_no text, p_rows jsonb)", "fn_sales_set_plan(p_entity text, p_qu_no text, p_rows jsonb)"],
  ["  if not has_cap('sales.write') then raise exception 'ไม่มีสิทธิ์แก้แผนงวด'; end if;",
   `  if not has_cap('sales.write') then raise exception 'ไม่มีสิทธิ์แก้แผนงวด'; end if;\n${G("sales.write")}`],
  ["  select * into v_order from sales_orders where tenant_id = v_tenant and qu_no = p_qu_no for update;",
   "  select * into v_order from sales_orders where tenant_id = v_tenant and entity_id = p_entity and qu_no = p_qu_no for update;"],
  ["    insert into sales_installments(tenant_id, qu_no, seq, label, percent, amount, due_date, ship_point)\n    values (v_tenant, p_qu_no,",
   "    insert into sales_installments(tenant_id, entity_id, qu_no, seq, label, percent, amount, due_date, ship_point)\n    values (v_tenant, p_entity, p_qu_no,"],
], { drop: "text, jsonb", grant: "text, text, jsonb" });

emit("fn_sales_installment_invoice", "ใบแจ้งหนี้รายงวด (D145) — ออเดอร์ของกิจการที่เลือก", [
  ["  p_qu_no text, p_seq integer, p_inv_no text, p_inv_date date, p_due_date date\n) returns jsonb",
   "  p_entity text,\n  p_qu_no text, p_seq integer, p_inv_no text, p_inv_date date, p_due_date date\n) returns jsonb"],
  ["  if not has_cap('sales.write') then raise exception 'ไม่มีสิทธิ์ออกใบแจ้งหนี้'; end if;",
   `  if not has_cap('sales.write') then raise exception 'ไม่มีสิทธิ์ออกใบแจ้งหนี้'; end if;\n${G("sales.write")}`],
  ["  select status into v_status from sales_orders where tenant_id = v_tenant and qu_no = p_qu_no for update;",
   "  select status into v_status from sales_orders where tenant_id = v_tenant and entity_id = p_entity and qu_no = p_qu_no for update;"],
  ["fn_doc_no_taken(v_tenant, 'sales_inv', null, trim(p_inv_no))", "fn_doc_no_taken(v_tenant, 'sales_inv', p_entity, trim(p_inv_no))"],
  ["  update sales_orders set status = 'รอชำระมัดจำ'\n   where tenant_id = v_tenant and qu_no = p_qu_no",
   "  update sales_orders set status = 'รอชำระมัดจำ'\n   where tenant_id = v_tenant and entity_id = p_entity and qu_no = p_qu_no"],
], { drop: "text, integer, text, date, date", grant: "text, text, integer, text, date, date" });

emit("fn_sales_void_installment_invoice", "ยกเลิกใบแจ้งหนี้รายงวด — ออเดอร์ของกิจการที่เลือก", [
  ["fn_sales_void_installment_invoice(p_qu_no text, p_seq integer)", "fn_sales_void_installment_invoice(p_entity text, p_qu_no text, p_seq integer)"],
  ["  if not has_cap('sales.config') then raise exception 'ยกเลิกใบแจ้งหนี้ได้เฉพาะหัวหน้าฝ่ายขายขึ้นไป'; end if;",
   `  if not has_cap('sales.config') then raise exception 'ยกเลิกใบแจ้งหนี้ได้เฉพาะหัวหน้าฝ่ายขายขึ้นไป'; end if;\n${G("sales.config")}`],
  ["   where tenant_id = v_tenant and qu_no = p_qu_no and seq = p_seq for update;",
   "   where tenant_id = v_tenant and entity_id = p_entity and qu_no = p_qu_no and seq = p_seq for update;"],
  ["   where o.tenant_id = v_tenant and o.qu_no = p_qu_no and o.status = 'รอชำระมัดจำ'",
   "   where o.tenant_id = v_tenant and o.entity_id = p_entity and o.qu_no = p_qu_no and o.status = 'รอชำระมัดจำ'"],
], { drop: "text, integer", grant: "text, text, integer" });

emit("fn_void_deposit_invoice", "ยกเลิกใบแจ้งหนี้มัดจำ (D45) — ออเดอร์ของกิจการที่เลือก", [
  ["fn_void_deposit_invoice(p_qu_no text)", "fn_void_deposit_invoice(p_entity text, p_qu_no text)"],
  ["  if v_tenant is null then raise exception 'ไม่รู้ว่าอยู่กิจการไหน (ต้องล็อกอินก่อน)'; end if;\n\n  select status, dep_inv_no",
   `  if v_tenant is null then raise exception 'ไม่รู้ว่าอยู่กิจการไหน (ต้องล็อกอินก่อน)'; end if;\n${G("sales.config")}\n\n  select status, dep_inv_no`],
  ["    where qu_no = p_qu_no and tenant_id = v_tenant;\n  if v_status is null",
   "    where qu_no = p_qu_no and tenant_id = v_tenant and entity_id = p_entity;\n  if v_status is null"],
  ["  where qu_no = p_qu_no and tenant_id = v_tenant;\n\n  return jsonb_build_object('ok', true, 'dep_inv_no', v_old);",
   "  where qu_no = p_qu_no and tenant_id = v_tenant and entity_id = p_entity;\n\n  return jsonb_build_object('ok', true, 'dep_inv_no', v_old);"],
], { drop: "text", grant: "text, text" });

emit("fn_cancel_order", "ยกเลิกออเดอร์ (+ ใบลดหนี้ D159) — ออเดอร์ของกิจการที่เลือก · เลขใบลดหนี้ของกิจการนั้น", [
  ["fn_cancel_order(p_qu_no text, p_credit jsonb default null)", "fn_cancel_order(p_entity text, p_qu_no text, p_credit jsonb default null)"],
  ["  if not has_cap('sales.config') then raise exception 'ไม่มีสิทธิ์ยกเลิกออเดอร์ (เฉพาะหัวหน้าฝ่ายขาย)'; end if;",
   `  if not has_cap('sales.config') then raise exception 'ไม่มีสิทธิ์ยกเลิกออเดอร์ (เฉพาะหัวหน้าฝ่ายขาย)'; end if;\n${G("sales.config")}`],
  ["  select * into v_order from sales_orders\n    where qu_no = p_qu_no and tenant_id = v_tenant for update;",
   "  select * into v_order from sales_orders\n    where qu_no = p_qu_no and tenant_id = v_tenant and entity_id = p_entity for update;"],
  ["    v_cn_no := fn_next_doc_no('sales_cn', null, v_cn_date);", "    v_cn_no := fn_next_doc_no('sales_cn', p_entity, v_cn_date);"],
  ["          where lp.tenant_id = v_tenant and lp.ref_no = v_ref", "          where lp.tenant_id = v_tenant and lp.entity_id = v_order.entity_id and lp.ref_no = v_ref"],
  ["      update log_product set excise_hidden = true\n        where tenant_id = v_tenant and ref_no = v_ref;",
   "      update log_product set excise_hidden = true\n        where tenant_id = v_tenant and entity_id = v_order.entity_id and ref_no = v_ref;"],
  ["  update sales_orders set status = 'ยกเลิก', outstanding_balance = 0\n    where qu_no = p_qu_no and tenant_id = v_tenant;",
   "  update sales_orders set status = 'ยกเลิก', outstanding_balance = 0\n    where qu_no = p_qu_no and tenant_id = v_tenant and entity_id = p_entity;"],
], { drop: "text, jsonb", grant: "text, text, jsonb" });

emit("fn_sales_credit_note", "ใบลดหนี้บางส่วน (D160) — ออเดอร์ของกิจการที่เลือก · เลขใบลดหนี้ของกิจการนั้น", [
  ["fn_sales_credit_note(p_qu_no text, p_cn jsonb)", "fn_sales_credit_note(p_entity text, p_qu_no text, p_cn jsonb)"],
  ["  if not has_cap('sales.config') then raise exception 'ไม่มีสิทธิ์ออกใบลดหนี้ (เฉพาะหัวหน้าฝ่ายขาย)'; end if;",
   `  if not has_cap('sales.config') then raise exception 'ไม่มีสิทธิ์ออกใบลดหนี้ (เฉพาะหัวหน้าฝ่ายขาย)'; end if;\n${G("sales.config")}`],
  ["  select * into v_order from sales_orders where qu_no = p_qu_no and tenant_id = v_tenant for update;",
   "  select * into v_order from sales_orders where qu_no = p_qu_no and tenant_id = v_tenant and entity_id = p_entity for update;"],
  ["  v_cn_no := fn_next_doc_no('sales_cn', null, v_date);", "  v_cn_no := fn_next_doc_no('sales_cn', p_entity, v_date);"],
], { drop: "text, jsonb", grant: "text, text, jsonb" });

// ════════════════════════════════════════════════════════════════════════════
// E4. สรรพสามิตที่ฝั่งขายเรียก (เฟส 2 ยกเว้นไว้)
// ════════════════════════════════════════════════════════════════════════════

// ★ ปิดจาก authenticated แทนการใส่ด่าน: ผู้เรียกมีแต่ definer ที่ผ่าน entity_guard แล้ว (ยกเลิกออเดอร์ = sales.config ·
//   คำนวณซ่อนใหม่ = prod.*) — ด่านในตัวต้องเลือก cap ซึ่งผู้เรียก 2 ฝั่งถือคนละตัว · เดิมรับ p_tenant ใดก็ได้จาก authenticated
emit("fn_excise_months_open", "เดือนของคู่ จ่าย/รับ ยังเปิดอยู่ไหม — นับเฉพาะแถวของกิจการ + ปิดจาก authenticated", [
  ["      where lp.tenant_id = p_tenant and lp.ref_no = p_ref", "      where lp.tenant_id = p_tenant and lp.entity_id = p_entity and lp.ref_no = p_ref"],
], { internal: "uuid, text, text" });

emit("fn_excise_recompute_hidden", "คำนวณการซ่อนคู่ จ่าย/รับ ใหม่ — จับคู่ออเดอร์พ่วงกิจการ", [
  ["     and coalesce(so.order_no, so.qu_no) = lp.ref_no\n", "     and so.entity_id = lp.entity_id\n     and coalesce(so.order_no, so.qu_no) = lp.ref_no\n"],
]);

// ════════════════════════════════════════════════════════════════════════════
const header = fs.readFileSync(path.join(ROOT, "scripts", "gen", "0118-header.sql"), "utf8").replace(/\r\n/g, "\n");
const body =
  header +
  "\n-- ════════════════════════════════════════════════════════════════════════════\n" +
  "-- E. ฟังก์ชัน (สร้างด้วย scripts/gen-0118.mjs — ห้ามแก้มือ)\n" +
  "-- ════════════════════════════════════════════════════════════════════════════\n\n" +
  out.join("\n");
fs.writeFileSync(OUT, body);
console.log(`เขียน ${path.relative(ROOT, OUT)} · ${diffs.length} ฟังก์ชัน`);

if (process.argv.includes("--diff")) {
  for (const d of ["0118-orig", "0118-new"]) fs.mkdirSync(path.join(ROOT, "scripts", "gen", d), { recursive: true });
  for (const d of diffs) {
    fs.writeFileSync(path.join(ROOT, "scripts", "gen", "0118-orig", `${d.name}.sql`), d.orig + "\n");
    fs.writeFileSync(path.join(ROOT, "scripts", "gen", "0118-new", `${d.name}.sql`), d.next + "\n");
  }
  console.log("diff: git diff --no-index scripts/gen/0118-orig scripts/gen/0118-new");
}
