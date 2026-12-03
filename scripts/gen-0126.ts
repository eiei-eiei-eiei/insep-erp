// scripts/gen-0126.ts — สร้าง migration 0126: ห่อการเรียกฟังก์ชันใน RLS policy เดิมด้วย (select …) (D199)
//
// ★ ไม่พิมพ์ policy ด้วยมือ (D79/D85) — ยกจาก pg_policies ของ DB จริงทุกก้อน (ต้องเหมือนกันทุกตัวอักษร)
//   แล้วแปลงด้วย `wrapExpr()` ตัวเดียวกับที่เทสใช้ · ทุก policy ต้องผ่าน 3 ด่านก่อนเขียนไฟล์:
//     1. unwrapExpr(ใหม่) === unwrapExpr(เดิม)  ← ต่างแค่การห่อ
//     2. bareCalls(ใหม่) ว่าง                     ← ห่อครบ
//     3. ใช้ `alter policy … using/with check` เท่านั้น ⇒ for/to/permissive คงเดิมโดยโครงสร้าง
// ★ storage.objects ไม่แตะ — เจ้าของคือ supabase_storage_admin · role postgres ของ migration alter ไม่ได้
//
// usage:
//   node scripts/rls-dump-policies.mjs <dir-before>                      ← อ่าน pg_policies ทุก DB (อ่านอย่างเดียว)
//   npx tsx scripts/gen-0126.ts <dir-before> [--diff=<dir>]             ← เขียน migration (+ ไฟล์ orig/new ให้ diff)
//   npx tsx scripts/gen-0126.ts --verify <dir-before> <dir-after>       ← หลังลง DB: พิสูจน์ต่อ policy ว่าต่างแค่การห่อ
import fs from "node:fs";
import path from "node:path";
import { auditPolicies, bareCalls, quoteIdent, unwrapExpr, wrapExpr, type PolicyRow } from "../lib/shared/rlsWrap";

const OUT = path.join("supabase", "migrations", "20261204000126_rls_initplan_wrap.sql");

function loadDir(dir: string): Map<string, PolicyRow[]> {
  const out = new Map<string, PolicyRow[]>();
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith(".json")).sort()) {
    const j = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8"));
    out.set(f.replace(/\.json$/, ""), j.rows as PolicyRow[]);
  }
  if (!out.size) throw new Error(`ไม่มีไฟล์ dump ใน ${dir}`);
  return out;
}
const key = (r: PolicyRow) => `${r.schemaname}.${r.tablename}.${r.policyname}`;
const shape = (r: PolicyRow) => JSON.stringify([r.permissive, [...r.roles].sort(), r.cmd]);

/** ทุก DB ต้องมี policy ชุดเดียวกันทุกตัวอักษร — ไม่งั้น migration เดียวลงทุกก้อนไม่ได้ */
function sameEverywhere(sets: Map<string, PolicyRow[]>): PolicyRow[] {
  const [first, ...rest] = [...sets.entries()];
  const canon = (rows: PolicyRow[]) =>
    new Map(rows.map((r) => [key(r), JSON.stringify([shape(r), r.qual, r.with_check])]));
  const a = canon(first[1]);
  for (const [ref, rows] of rest) {
    const b = canon(rows);
    for (const k of new Set([...a.keys(), ...b.keys()])) {
      if (a.get(k) !== b.get(k)) throw new Error(`policy ไม่ตรงกันระหว่าง ${first[0]} กับ ${ref}: ${k}`);
    }
  }
  return first[1];
}

function verify(beforeDir: string, afterDir: string) {
  const before = loadDir(beforeDir);
  const after = loadDir(afterDir);
  let failed = 0;
  for (const [ref, bRows] of before) {
    const aRows = after.get(ref);
    if (!aRows) throw new Error(`ไม่มี dump หลังลงของ ${ref}`);
    const bm = new Map(bRows.map((r) => [key(r), r]));
    const am = new Map(aRows.map((r) => [key(r), r]));
    let changed = 0;
    const problems: string[] = [];
    for (const k of new Set([...bm.keys(), ...am.keys()])) {
      const b = bm.get(k);
      const a = am.get(k);
      if (!b || !a) {
        problems.push(`${k}: ${!b ? "มีหลังลงแต่ไม่มีก่อนลง" : "หายไปหลังลง"}`);
        continue;
      }
      if (shape(a) !== shape(b)) problems.push(`${k}: for/to/permissive เปลี่ยน ${shape(b)} → ${shape(a)}`);
      if (unwrapExpr(a.qual) !== unwrapExpr(b.qual)) problems.push(`${k}: using ต่างเกินการห่อ`);
      if (unwrapExpr(a.with_check) !== unwrapExpr(b.with_check)) problems.push(`${k}: with check ต่างเกินการห่อ`);
      if (a.qual !== b.qual || a.with_check !== b.with_check) changed++;
    }
    problems.push(...auditPolicies(aRows));
    console.log(`▶ ${ref}: policy ${bRows.length} → ${aRows.length} · เปลี่ยน ${changed} ตัว · ปัญหา ${problems.length}`);
    for (const p of problems) console.log(`   ❌ ${p}`);
    failed += problems.length;
  }
  if (failed) process.exit(1);
  console.log("✅ ทุก DB: ต่างจากก่อนลงแค่การห่อ (select …) · for/to/permissive เหมือนเดิม · ไม่เหลือการเรียกตรงใน public");
}

function generate(beforeDir: string, diffDir: string | null) {
  const rows = sameEverywhere(loadDir(beforeDir)).filter((r) => r.schemaname === "public");
  const stmts: string[] = [];
  const orig: string[] = [];
  const next: string[] = [];
  const tables = new Set<string>();
  let calls = 0;
  const byFn: Record<string, number> = {};

  for (const r of [...rows].sort((x, y) => key(x).localeCompare(key(y)))) {
    const clauses: string[] = [];
    for (const [label, expr] of [
      ["using", r.qual],
      ["with check", r.with_check],
    ] as const) {
      if (!expr) continue;
      const bare = bareCalls(expr);
      if (!bare.length) continue;
      const w = wrapExpr(expr);
      // ด่าน 1-2 ต่อ clause — ผิดแม้ตัวเดียวหยุดทั้งไฟล์
      if (unwrapExpr(w) !== unwrapExpr(expr)) throw new Error(`[${key(r)} ${label}] ต่างเกินการห่อ`);
      if (bareCalls(w).length) throw new Error(`[${key(r)} ${label}] ยังเหลือการเรียกตรง: ${bareCalls(w).join(", ")}`);
      calls += bare.length;
      for (const c of bare) {
        const fn = c.replace(/\(.*$/s, "");
        byFn[fn] = (byFn[fn] ?? 0) + 1;
      }
      clauses.push(`  ${label} (${w})`);
      orig.push(`${key(r)} [${label}]\n  ${expr}\n`);
      next.push(`${key(r)} [${label}]\n  ${w}\n`);
    }
    if (!clauses.length) continue;
    tables.add(r.tablename);
    stmts.push(`alter policy ${quoteIdent(r.policyname)} on public.${quoteIdent(r.tablename)}\n${clauses.join("\n")};`);
  }

  const untouched = rows.length - stmts.length;
  const summary =
    `policy ใน public ${rows.length} ตัว · แก้ ${stmts.length} ตัว (${tables.size} ตาราง) · ห่อ ${calls} จุด · ` +
    Object.entries(byFn)
      .sort((a, b) => b[1] - a[1])
      .map(([f, n]) => `${f} ${n}`)
      .join(" · ");
  console.log(summary);

  const sql = `-- ============================================================================
-- 0126 · ห่อการเรียกฟังก์ชันใน RLS policy เดิมด้วย (select …) — ประสิทธิภาพเท่านั้น สิทธิ์ไม่เปลี่ยน (D199)
-- ----------------------------------------------------------------------------
-- 🤖 ไฟล์นี้สร้างด้วย scripts/gen-0126.ts — ห้ามแก้มือ (D79/D85)
--    ยกจาก pg_policies ของ DB จริงทั้ง 2 ก้อน (เหมือนกันทุกตัวอักษร · ${new Date().toISOString().slice(0, 10)})
--    แปลงด้วย lib/shared/rlsWrap.ts · ทุก clause ผ่านด่าน "ถอดการห่อแล้วต้องเท่าของเดิม" ก่อนเขียน
--
-- ทำไม: \`tenant_id = my_tenant()\` = Postgres เรียกฟังก์ชันทุกแถว · \`tenant_id = (select my_tenant())\`
--   = InitPlan คิดครั้งเดียวต่อคิวรี · ฟังก์ชันที่ห่อเป็น STABLE + ไม่ขึ้นกับแถวทุกตัว ⇒ ผลเหมือนเดิม
--
-- ${summary}
-- ไม่แตะ (${untouched} ตัวใน public ไม่มีอะไรต้องห่อ):
--   · has_cap(app_setting_cap(kind)) / has_cap(integration_log_cap(action)) — ขึ้นกับคอลัมน์ของแถว ห่อแล้วสิทธิ์ผิด
--   · policy บน storage.objects 4 ตัว — เจ้าของตารางคือ supabase_storage_admin · role ของ migration alter ไม่ได้
--
-- ★ alter policy แก้เฉพาะ using / with check ⇒ for / to / permissive คงเดิมโดยโครงสร้าง
-- ★ ท้ายไฟล์: fn_audit_rls_policies() (service role เท่านั้น) + ด่านตรวจว่าไม่เหลือการเรียกตรงใน public
-- ============================================================================

${stmts.join("\n\n")}

-- ── ตัวอ่าน pg_policies ให้ test:tenant + db:audit-grants (กันถอยกลับ) ─────────────────
--    invoker + เปิดเฉพาะ service role (แบบ fn_audit_table_grants · 0085)
create or replace function fn_audit_rls_policies()
returns table (
  schemaname text, tablename text, policyname text, permissive text,
  roles text[], cmd text, qual text, with_check text
)
language sql stable security invoker set search_path = public, pg_catalog as $fn$
  select p.schemaname::text, p.tablename::text, p.policyname::text, p.permissive::text,
         p.roles::text[], p.cmd::text, p.qual, p.with_check
  from pg_policies p
  where p.schemaname in ('public', 'storage')
  order by 1, 2, 3;
$fn$;

-- 🚨 ต้องอยู่ในไฟล์เดียวกันเสมอ (D99: revoke from public อย่างเดียวไม่มีผลบน Supabase)
revoke execute on function fn_audit_rls_policies() from public, anon, authenticated;
grant  execute on function fn_audit_rls_policies() to service_role;

-- ── ด่านท้ายไฟล์: policy ใน public ต้องไม่เหลือการเรียกตรง (ตรรกะเดียวกับ bareCalls() ใน rlsWrap.ts) ──
--    นับการเรียกทั้งหมด − ที่อยู่ใน "( SELECT …" (รูปที่ DB deparse) ⇒ ต้องเหลือ 0
do $chk$
declare
  r record;
  v_all  text := '(^|[^[:alnum:]_.])(auth\\.uid|my_tenant|my_current_entity|my_entities|my_role)\\(\\)|(^|[^[:alnum:]_.])has_cap\\(''[^'']*''(::text)?\\)';
  v_wrap text := '\\( SELECT (auth\\.uid|my_tenant|my_current_entity|my_entities|my_role)\\(\\)|\\( SELECT has_cap\\(''[^'']*''(::text)?\\)';
  v_bad  text := '';
begin
  for r in
    select p.tablename, p.policyname, e.expr
      from pg_policies p
      cross join lateral (values (p.qual), (p.with_check)) e(expr)
     where p.schemaname = 'public' and e.expr is not null
  loop
    if regexp_count(r.expr, v_all) <> regexp_count(r.expr, v_wrap) then
      v_bad := v_bad || format(E'\\n  %s.%s', r.tablename, r.policyname);
    end if;
  end loop;
  if v_bad <> '' then
    raise exception 'policy ยังเรียกฟังก์ชันตรงไม่ห่อ (select …):%', v_bad;
  end if;
end
$chk$;

notify pgrst, 'reload schema';
`;
  fs.writeFileSync(OUT, sql);
  console.log(`✅ เขียน ${OUT} · ${stmts.length} alter policy`);

  if (diffDir) {
    fs.mkdirSync(diffDir, { recursive: true });
    fs.writeFileSync(path.join(diffDir, "0126-orig.txt"), orig.join("\n"));
    fs.writeFileSync(path.join(diffDir, "0126-new.txt"), next.join("\n"));
    console.log(`   diff: ${diffDir}/0126-orig.txt ↔ 0126-new.txt`);
  }
}

const args = process.argv.slice(2);
if (args[0] === "--verify") {
  if (!args[1] || !args[2]) throw new Error("usage: --verify <dir-before> <dir-after>");
  verify(args[1], args[2]);
} else {
  if (!args[0]) throw new Error("usage: npx tsx scripts/gen-0126.ts <dir-before> [--diff=<dir>]");
  const d = args.find((a) => a.startsWith("--diff="));
  generate(args[0], d ? d.slice("--diff=".length) : null);
}
