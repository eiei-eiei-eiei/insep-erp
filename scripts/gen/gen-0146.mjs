/**
 * สร้าง migration 0146 (D251) = scripts/gen/0146-header.sql (ของใหม่) + fn_unfile_tax ที่ยกมาเติมด่านเดียว
 *
 *   fn_unfile_tax   รับเฉพาะแบบของบัญชี — ตาราง tax_filings มีแถวของเอกสารเงินเดือนแล้ว (คนละสิทธิ์)
 *
 * 🚨 ห้ามพิมพ์มือ (D79) — หาจุดแทรกไม่เจอ/เจอเกินหนึ่ง/สลับกลับแล้วไม่ได้ต้นฉบับ = throw ไม่เขียนไฟล์
 * รัน:  node scripts/gen/gen-0146.mjs
 */
import fs from "node:fs";
import path from "node:path";

const DIR = "supabase/migrations";
const OUT_NAME = "20261230000146_payroll_doc_filings.sql";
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
  return `--    ยกจาก ${file} · เปลี่ยนเฉพาะจุดที่มี ★ 0146\n${out}`;
}

const parts = [
  ["4. fn_unfile_tax — เฉพาะแบบของบัญชี", swap("fn_unfile_tax", [[
    "  if my_entities() is not null and not (p_entity = any(my_entities())) then\n",
    "  -- ★ 0146 — แถวของเอกสารเงินเดือนถอนผ่าน fn_unfile_payroll_doc (pay.config) เท่านั้น\n" +
    "  if p_kind is null or p_kind not in ('vat','pnd3','pnd53') then raise exception 'ไม่รู้จักชนิดภาษี: %', p_kind; end if;\n" +
    "  if my_entities() is not null and not (p_entity = any(my_entities())) then\n",
  ]])],
];

fs.writeFileSync(path.join(DIR, OUT_NAME), [
  read("scripts/gen/0146-header.sql").trimEnd(),
  ...parts.map(([t, sql]) => `\n-- ── ${t} ──\n${sql}`),
  "\n-- create or replace คงสิทธิ์เดิมไว้ — เขียนซ้ำให้เห็นชัด (D99)",
  "revoke execute on function fn_unfile_tax(text, text, text, text) from public, anon, authenticated;",
  "grant  execute on function fn_unfile_tax(text, text, text, text) to authenticated;",
  "\nnotify pgrst, 'reload schema';\n",
].join("\n"));
console.log("เขียน " + OUT_NAME);
