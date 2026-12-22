/**
 * สร้าง migration 0131 (D225 ตรวจ+ซ่อมสต็อกรายสัปดาห์) — header เขียนมือ (fn_stock_drift ของใหม่) +
 * ยก integration_log_cap จาก migration ล่าสุดที่นิยามมาคำต่อคำ แล้วเติม 2 บรรทัด
 *
 * 🚨 ห้ามพิมพ์ฟังก์ชันเดิมใหม่ด้วยมือ (D79) · รัน:  node scripts/gen/gen-0131.mjs
 */
import fs from "node:fs";
import path from "node:path";

const OUT_NAME = "20261222000131_stock_drift_check.sql";
const HEADER = "scripts/gen/0131-header.sql";
const OUT = `supabase/migrations/${OUT_NAME}`;

function latestWith(needle) {
  const dir = "supabase/migrations";
  const hit = fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".sql") && f !== OUT_NAME)
    .sort()
    .reverse()
    .find((f) => fs.readFileSync(path.join(dir, f), "utf8").includes(needle));
  if (!hit) throw new Error("ไม่พบ migration ที่มี " + needle);
  return path.join(dir, hit);
}

/** ตัดตั้งแต่ `create or replace function name(` ถึง dollar-quote ปิด + `;` */
function lift(text, name) {
  const start = text.indexOf(`create or replace function ${name}(`);
  if (start < 0) throw new Error("ไม่พบ " + name);
  const m = text.slice(start).match(/\bas (\$[A-Za-z_]*\$)/);
  if (!m) throw new Error("อ่าน dollar-quote tag ของ " + name + " ไม่ได้");
  const bodyStart = start + m.index + m[0].length;
  const close = text.indexOf(m[1], bodyStart);
  if (close < 0) throw new Error("ไม่พบจุดจบของ " + name);
  const semi = text.indexOf(";", close);
  return text.slice(start, semi + 1) + "\n";
}

function replaceOnce(src, from, to, what) {
  const n = src.split(from).length - 1;
  if (n !== 1) throw new Error(`${what}: ต้องเจอ 1 ครั้ง แต่เจอ ${n}`);
  return src.replace(from, to);
}

const capFile = latestWith("create or replace function integration_log_cap(");
const capSrc = lift(fs.readFileSync(capFile, "utf8").replace(/\r\n/g, "\n"), "integration_log_cap");

const ANCHOR = "    when p_action = 'EXCISE_REMINDER'                                 then 'prod.read'\n";
const ADDED =
  "    -- ผลิต: ตรวจสต็อกอัตโนมัติรายสัปดาห์ (D225) — สรุปต่อรอบ ไม่มียอดรายสินค้า\n" +
  "    when p_action = 'STOCK_CHECK'                                     then 'prod.read'\n" +
  "    -- ผลิต: หลักฐานสต็อกเพี้ยนรายสินค้า (D225) — main เท่านั้น: integration_log ไม่มี entity_id ให้ RLS กรอง (D120)\n" +
  "    when p_action = 'STOCK_DRIFT'                                     then 'admin'\n";
const capFn = replaceOnce(capSrc, ANCHOR, ANCHOR + ADDED, "จุดยึด EXCISE_REMINDER");

const header = fs.readFileSync(HEADER, "utf8").replace(/\r\n/g, "\n");
const out =
  header +
  `-- ยกจาก ${path.basename(capFile)} (นิยามล่าสุด) · เติมเฉพาะ STOCK_CHECK / STOCK_DRIFT\n` +
  "-- signature เดิม ⇒ create or replace คงสิทธิ์เดิม (ไม่ต้อง grant ซ้ำ · D99) · policy integration_log_sel ไม่ต้องแตะ\n" +
  capFn;

fs.writeFileSync(OUT, out);

// ── ตรวจตัวเอง: ถอด 4 บรรทัดที่เติมออก แล้วต้องได้ต้นฉบับเป๊ะ (กันพิมพ์/ตัดเกิน) ──
const back = capFn.replace(ADDED, "");
if (back !== capSrc) throw new Error("diff เกินกว่าที่เติม — ตรวจสคริปต์");
console.log(`เขียน ${OUT} (ยก integration_log_cap จาก ${path.basename(capFile)} · เติม ${ADDED.split("\n").length - 1} บรรทัด)`);
