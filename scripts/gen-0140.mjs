// D236 — ยก integration_log_cap() จาก 0131 ลง 0140 ด้วยสคริปต์ (ไม่พิมพ์มือ · D79) — รันครั้งเดียวตอนสร้างไฟล์
import fs from "node:fs";
const src = fs.readFileSync("supabase/migrations/20261222000131_stock_drift_check.sql", "utf8").replace(/\r\n/g, "\n");
const a = src.indexOf("create or replace function integration_log_cap(");
const b = src.indexOf("$$;", src.indexOf("$$", a) + 2) + 3;
const cap = src.slice(a, b);
const mark = "    else 'admin'\n";
if (cap.split(mark).length !== 2) throw new Error("จุดแทรกไม่ตรง");
const add =
  "    -- ★ 0140 — การ์ดบาร์ใน Claude (D236): แถวมีไว้กันกดซ้ำอย่างเดียว ไม่มีจอไหนอ่าน ·\n" +
  "    --   integration_log ไม่มี entity_id ให้ RLS กรอง (D120) ⇒ main เท่านั้น\n" +
  "    when p_action = 'BAR_RECEIVE_CARD'                                then 'admin'\n" +
  "    when p_action = 'BAR_PREP_CARD'                                   then 'admin'\n" +
  "    when p_action = 'BAR_COUNT_CARD'                                  then 'admin'\n";
const f = "supabase/migrations/20261224000140_connector_bar.sql";
const t = fs.readFileSync(f, "utf8");
if (!t.includes("@@CAP@@")) throw new Error("ไฟล์นี้สร้างไปแล้ว");
fs.writeFileSync(f, t.split("@@CAP@@").join(cap.split(mark).join(add + mark)));
