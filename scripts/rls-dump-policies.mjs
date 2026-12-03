// scripts/rls-dump-policies.mjs — อ่าน pg_policies ของทุก DB ใน supabase/targets.json (อ่านอย่างเดียว)
//
//   node scripts/rls-dump-policies.mjs <โฟลเดอร์ปลายทาง>
//   → เขียน <ref>.json ต่อก้อน (schemaname, tablename, policyname, permissive, roles, cmd, qual, with_check)
//
// ★ ใช้ `supabase db query --db-url` (CLI ≥ 2.10x) · เรียก npx-cli.js ด้วย node ตรง ๆ ไม่ผ่าน shell
//   (รหัสผ่านมี %xx — cmd.exe แปลงพัง · บทเรียนเดียวกับ db-push-all.ts)
// ★ พิมพ์แค่ ref ไม่พิมพ์ connection string
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const outDir = process.argv[2];
if (!outDir) throw new Error("usage: node scripts/rls-dump-policies.mjs <outDir>");
fs.mkdirSync(outDir, { recursive: true });
const NPX_CLI = path.join(path.dirname(process.execPath), "node_modules", "npm", "bin", "npx-cli.js");
const targets = JSON.parse(fs.readFileSync("supabase/targets.json", "utf8"));
const SQL =
  "select schemaname, tablename, policyname, permissive, roles::text[] as roles, cmd, qual, with_check " +
  "from pg_policies where schemaname in ('public','storage') order by 1,2,3";

for (const t of targets) {
  const ref =
    (t.dbUrl.match(/:\/\/postgres\.([a-z0-9]{16,})[:@]/i) || t.dbUrl.match(/@db\.([a-z0-9]{16,})\.supabase\./i) || [])[1] ?? "unknown";
  const r = spawnSync(process.execPath, [NPX_CLI, "supabase", "db", "query", "--db-url", t.dbUrl, "-o", "json", SQL], {
    encoding: "utf8",
    shell: false,
    maxBuffer: 64 * 1024 * 1024,
  });
  if (r.status !== 0) {
    console.error(`❌ ${ref}: exit ${r.status}\n${(r.stderr || "").replaceAll(t.dbUrl, "<db-url>").slice(0, 2000)}`);
    process.exit(1);
  }
  const file = path.join(outDir, `${ref}.json`);
  fs.writeFileSync(file, r.stdout);
  console.log(`✅ ${t.name} (${ref}) → ${file} · ${r.stdout.length} bytes`);
}
