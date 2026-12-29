/**
 * สร้าง migration 0145 (D248) = scripts/gen/0145-header.sql (ของใหม่) + ฟังก์ชันเดิม 4 ตัวที่ยกมาเติมจุดเดียว
 *
 *   integration_log_cap  เติม BAR_WASTE
 *   fn_bar_adjust        ปรับผ่านตัวจดการนับ (ได้ counted_at) — connector กับจอเก่าใช้ตัวนี้
 *   fn_bar_count_card    นับแล้วตรง = จดว่านับแล้ว (เดิมข้ามเงียบ ๆ)
 *   fn_bar_prep_cancel   แถว "นับแล้วตรง" (delta 0) ไม่ใช่การเคลื่อนไหว — ต้องไม่ล็อกการยกเลิกล็อตที่เดิมยกเลิกได้
 *
 * 🚨 ห้ามพิมพ์มือ (D79) — หาจุดแทรกไม่เจอ/เจอเกินหนึ่ง/สลับกลับแล้วไม่ได้ต้นฉบับ = throw ไม่เขียนไฟล์
 * รัน:  node scripts/gen/gen-0145.mjs
 */
import fs from "node:fs";
import path from "node:path";

const DIR = "supabase/migrations";
const OUT_NAME = "20261230000145_bar_count.sql";
const read = (f) => fs.readFileSync(f, "utf8").replace(/\r\n/g, "\n");

function lift(name) {
  const re = new RegExp(`create\\s+or\\s+replace\\s+function\\s+(public\\.)?${name}\\s*\\(`, "i");
  const file = fs.readdirSync(DIR).filter((f) => f.endsWith(".sql") && f !== OUT_NAME).sort().reverse()
    .find((f) => re.test(read(path.join(DIR, f))));
  if (!file) throw new Error("ไม่พบ migration ที่นิยาม " + name);
  const text = read(path.join(DIR, file));
  const start = text.search(re);
  const tag = text.slice(start).match(/\bas (\$[A-Za-z_]*\$)/)[1];
  const open = text.indexOf(tag, start) + tag.length;
  const end = text.indexOf(`${tag};`, open);
  if (end < 0) throw new Error("ไม่พบจุดจบของ " + name);
  return { file, body: text.slice(start, end + tag.length + 1) };
}
function swap(name, pairs) {
  const { file, body } = lift(name);
  let out = body;
  for (const [a, b] of pairs) {
    if (out.split(a).length !== 2) throw new Error(`${name}: จุดแทรกต้องเจอ 1 ครั้งพอดี — ${a.slice(0, 60)}`);
    out = out.replace(a, () => b);
  }
  let back = out;
  for (const [a, b] of [...pairs].reverse()) back = back.replace(b, () => a);
  if (back !== body) throw new Error(`${name}: สลับกลับแล้วไม่ได้ต้นฉบับ`);
  return `--    ยกจาก ${file} · เปลี่ยนเฉพาะจุดที่มี ★ 0145\n${out}`;
}

const parts = [
  ["6. สิทธิ์เห็นแถวกันกดซ้ำของ \"ของเสีย\"", swap("integration_log_cap", [[
    "    else 'admin'\n",
    "    -- ★ 0145 — ของเสีย/ชิม จากหน้าบาร์ (D248): แถวกันกดซ้ำแบบเดียวกัน\n" +
    "    when p_action = 'BAR_WASTE'                                       then 'admin'\n    else 'admin'\n",
  ]])],
  ["7. ปรับยอดทีละตัว = การนับ ⇒ จดเวลาที่นับ", swap("fn_bar_adjust", [[
    "  perform bar_apply_move(v_tenant, p_entity, p_item, p_qty_after - v_prev, p_reason, null, p_note);\n",
    "  -- ★ 0145 (D248): เดิม bar_apply_move ตรง ๆ — ไม่มีเวลาที่นับ\n" +
    "  perform bar_count_move(v_tenant, p_entity, p_item, v_prev, p_qty_after, now(), p_reason, p_note);\n",
  ]])],
  ["8. การ์ดนับของ Claude: ตรงกับระบบ = จดว่านับแล้ว", swap("fn_bar_count_card", [[
    "      v_same := v_same + 1;\n",
    "      v_same := v_same + 1;\n" +
    "      -- ★ 0145 (D248): นับแล้วตรงก็คือนับแล้ว\n" +
    "      perform bar_count_move(v_tenant, p_entity, v_row->>'item', v_cur, v_cur, now(), 'ปรับยอด',\n" +
    "                             nullif(btrim(coalesce(v_row->>'note', '')), ''));\n",
  ]])],
  ["9. ยกเลิกล็อตของทำเอง: \"นับแล้วตรง\" ไม่นับเป็นการเคลื่อนไหวตามหลัง", swap("fn_bar_prep_cancel", [[
    "    select max(id) into v_last from bar_move\n" +
    "     where tenant_id = v_tenant and entity_id = p_entity and item_id = v_b.item_id;\n",
    "    select max(id) into v_last from bar_move\n" +
    "     where tenant_id = v_tenant and entity_id = p_entity and item_id = v_b.item_id\n" +
    "       and delta <> 0;  -- ★ 0145 (D248)\n",
  ]])],
];

fs.writeFileSync(path.join(DIR, OUT_NAME), [
  read("scripts/gen/0145-header.sql").trimEnd(),
  ...parts.map(([t, sql]) => `\n-- ── ${t} ──\n${sql}`),
  "\n-- create or replace คงสิทธิ์เดิมไว้ — เขียนซ้ำให้เห็นชัด (D99)",
  "revoke execute on function fn_bar_adjust(text, text, numeric, text, text) from public, anon;",
  "grant  execute on function fn_bar_adjust(text, text, numeric, text, text) to authenticated;",
  "revoke execute on function fn_bar_count_card(text, text, jsonb) from public, anon, authenticated;",
  "grant  execute on function fn_bar_count_card(text, text, jsonb) to authenticated;",
  "revoke execute on function fn_bar_prep_cancel(text, text) from public, anon;",
  "grant  execute on function fn_bar_prep_cancel(text, text) to authenticated;",
  "\nnotify pgrst, 'reload schema';\n",
].join("\n"));
console.log("เขียน " + OUT_NAME);
