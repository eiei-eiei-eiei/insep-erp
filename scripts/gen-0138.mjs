// scripts/gen-0138.mjs — สร้าง migration 0138 (D232 แก้ตาม test:tenant หลังลง 0137 · ผู้คุม 2026-12-24)
//
// ยกนิยามล่าสุด (= 0137) ของ 3 ฟังก์ชันมาแก้ทีละจุด — แต่ละจุดต้องเจอครั้งเดียวพอดี (D79/D85):
//   fn_sales_credit_note       → ประโยค Q4 ใหม่
//   fn_cancel_order            → ประโยค Q4 ใหม่
//   fn_sales_replace_cancel_cn → ประโยค Q4 ใหม่ + ลำดับด่าน: ด่านของใบเดิม (fn_sales_cn_void_row: ยกเลิกแล้ว ·
//                                ไม่ใช่ใบล่าสุด · เดือนที่ยื่น · ชนิด · เหตุผล) ก่อน แล้วค่อยด่านใบใหม่ (เหตุ · วันที่ · Q4 · VAT · บัญชี)
//                                ตามที่แผน D232 กำหนด · 0137 ตรวจใบใหม่ก่อน ⇒ ใบบางส่วนที่ส่งบัญชีผิดได้ "ไม่พบบัญชี"
//                                แทนประโยคชนิด (test:tenant แดง)
//                                ★ raise ใด ๆ ถอยทั้งคำสั่ง ⇒ ใบใหม่ไม่ผ่าน = ใบเดิมไม่ถูกแตะ เหมือนเดิม
// ประโยค Q4: "ลงวันที่ใบลดหนี้ในเดือนปัจจุบันแทน" แนะผิดเมื่อเดือนปัจจุบันเองยื่นแล้ว (ใบกำกับเดือนนี้ + ยื่นเดือนนี้แล้ว)
//   → "ลงวันที่ใบลดหนี้ในเดือนที่ยังไม่ยื่น ภพ.30" (ถูกทุกกรณี · ผู้คุม) · ฝาแฝด CN_DATE_FILED_TAIL (lib/sales/creditNote.ts)
// ★ ลายเซ็นไม่เปลี่ยน (create or replace คงสิทธิ์เดิม) · ตั้ง revoke/grant ซ้ำ (D99)
//
// usage: node scripts/gen-0138.mjs   → เขียน supabase/migrations/20261224000138_sales_cn_void_fix.sql
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "..");
const MIG = path.join(ROOT, "supabase", "migrations");
const STAMP = "20261224000138";
const OUT = path.join(MIG, `${STAMP}_sales_cn_void_fix.sql`);

function latestDef(name) {
  const files = fs.readdirSync(MIG).filter((f) => f.endsWith(".sql") && f < STAMP).sort();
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

const OLD_Q4 = "ยื่นแล้ว — ลงวันที่ใบลดหนี้ในเดือนปัจจุบันแทน'";
const NEW_Q4 = "ยื่นแล้ว — ลงวันที่ใบลดหนี้ในเดือนที่ยังไม่ยื่น ภพ.30'";
const q4 = (text, label) => sub(text, OLD_Q4, NEW_Q4, `${label}/q4`);

// ── fn_sales_credit_note · fn_cancel_order: ประโยค Q4 ───────────────────────
const scn = latestDef("fn_sales_credit_note");
const scnNext = q4(scn.text, "fn_sales_credit_note");
const co = latestDef("fn_cancel_order");
const coNext = q4(co.text, "fn_cancel_order");

// ── fn_sales_replace_cancel_cn: ด่านใบเดิมก่อน แล้วค่อยด่านใบใหม่ ──────────────
const rp = latestDef("fn_sales_replace_cancel_cn");
let rpNext = q4(rp.text, "fn_sales_replace_cancel_cn");
const VOID_CALL =
  "\n  -- ยกเลิกใบเดิม (ด่าน voided/ล่าสุด/ยื่นแล้ว/ชนิด/เหตุผล อยู่ในตัวกลาง)\n" +
  "  perform fn_sales_cn_void_row(v_tenant, p_entity, p_cn_no, p_reason, 'replace');\n";
rpNext = sub(rpNext, VOID_CALL, "\n", "replace/remove-void-call");
rpNext = sub(
  rpNext,
  "\n  -- ตรวจใบใหม่ก่อนยกเลิกใบเดิม (ข้อมูลผิด = ไม่มีอะไรเปลี่ยน · ข้อความเดียวกับ fn_cancel_order)\n",
  "\n  -- ★ 0138: ด่านของใบเดิมก่อน (ยกเลิกแล้ว · ไม่ใช่ใบล่าสุด · เดือนที่ยื่น · ชนิด · เหตุผล — ในตัวกลาง) ตามแผน D232\n" +
    "  --   แล้วค่อยด่านใบใหม่ · raise ใด ๆ ด้านล่างถอยทั้งคำสั่ง ⇒ ใบใหม่ไม่ผ่าน = ใบเดิมไม่ถูกแตะ\n" +
    "  --   ฝาแฝด TS: replaceCancelCreditNoteAction = cnVoidBlockText → voidReasonError → cnInputError\n" +
    "  perform fn_sales_cn_void_row(v_tenant, p_entity, p_cn_no, p_reason, 'replace');\n\n" +
    "  -- ด่านใบใหม่ (ข้อความเดียวกับ fn_cancel_order)\n",
  "replace/void-first",
);

// ── ตรวจก่อนเขียน (บทเรียน 0070 · D159) ───────────────────────────────────────
function check(label, text) {
  const code = text.replace(/--[^\n]*/g, "").replace(/'(?:[^']|'')*'/g, "''");
  const open = (code.match(/\(/g) || []).length;
  const close = (code.match(/\)/g) || []).length;
  if (open !== close) throw new Error(`[${label}] วงเล็บไม่สมดุล ( ${open} ) ${close}`);
  const tags = text.match(/\$[a-z_]*\$/gi) || [];
  if (tags.length % 2) throw new Error(`[${label}] dollar-quote ไม่ครบคู่`);
}
for (const [l, t] of [["fn_sales_credit_note", scnNext], ["fn_cancel_order", coNext], ["fn_sales_replace_cancel_cn", rpNext]]) check(l, t);
// ลำดับต้องเป็น ตัวกลาง (ด่านใบเดิม) → ด่านใบใหม่ → insert
const iVoid = rpNext.indexOf("perform fn_sales_cn_void_row");
const iNew = rpNext.indexOf("raise exception 'เลือกเหตุที่ออกใบลดหนี้'");
const iIns = rpNext.indexOf("insert into transactions");
if (!(iVoid > 0 && iVoid < iNew && iNew < iIns)) throw new Error("ลำดับด่าน fn_sales_replace_cancel_cn ผิด");
if (rpNext.split("perform fn_sales_cn_void_row").length !== 2) throw new Error("เรียกตัวกลางมากกว่า 1 ครั้ง");

const sql = `-- 0138 — D232 แก้ตาม test:tenant หลังลง 0137 (สคริปต์ scripts/gen-0138.mjs · แก้เฉพาะจุดที่มี ★ 0138 / ประโยค Q4)
--   1) fn_sales_replace_cancel_cn: ด่านของใบเดิมก่อนด่านใบใหม่ (ตามแผน D232)
--   2) ประโยค Q4 "ลงวันที่ใบลดหนี้ในเดือนที่ยังไม่ยื่น ภพ.30" (เดิม "เดือนปัจจุบันแทน" ผิดเมื่อเดือนปัจจุบันเองยื่นแล้ว)
--   fn_sales_credit_note       ← ${scn.from}
--   fn_cancel_order            ← ${co.from}
--   fn_sales_replace_cancel_cn ← ${rp.from}

${scnNext}
revoke execute on function fn_sales_credit_note(text, text, jsonb) from public, anon, authenticated;
grant execute on function fn_sales_credit_note(text, text, jsonb) to authenticated, service_role;

${coNext}
revoke execute on function fn_cancel_order(text, text, jsonb) from public, anon, authenticated;
grant execute on function fn_cancel_order(text, text, jsonb) to authenticated, service_role;

${rpNext}
revoke execute on function fn_sales_replace_cancel_cn(text, text, jsonb, text) from public, anon, authenticated;
grant execute on function fn_sales_replace_cancel_cn(text, text, jsonb, text) to authenticated, service_role;

notify pgrst, 'reload schema';
`;
fs.writeFileSync(OUT, sql);
console.log(`เขียน ${path.relative(ROOT, OUT)} (${sql.split("\n").length} บรรทัด)`);
