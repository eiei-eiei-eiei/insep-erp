// สร้าง 0142 — ยกรายชื่อ kind เดิมจากนิยามล่าสุด (0108) ทั้งดุ้นด้วยสคริปต์ ไม่พิมพ์มือ (D79/D80)
import fs from "node:fs";
const dir = "supabase/migrations/";
const src = fs.readFileSync(dir + "20261106000108_date_format.sql", "utf8").replace(/\r\n/g, "\n");
const m = src.match(/alter table app_settings drop constraint if exists app_settings_kind_check;[\s\S]*?'doc_date_format'\)\);/);
if (!m) throw new Error("ไม่เจอ whitelist ใน 0108");
const kinds = m[0].replace(
  "'date_format','doc_date_format'));",
  "'date_format','doc_date_format',\n                  -- ★ D240 — กิจการเริ่มต้นของแต่ละแอป (list — แถวละแอป 'bar:EID02' · ไม่มีแถว = ไม่กำหนด)\n                  'module_entity'));",
);
if (kinds === m[0]) throw new Error("เติม kind ไม่สำเร็จ");
const tpl = fs.readFileSync("scripts/gen/0142-header.sql", "utf8");
fs.writeFileSync(dir + "20261225000142_module_default_entity.sql", tpl.replace("--@@KINDS@@", () => kinds));
