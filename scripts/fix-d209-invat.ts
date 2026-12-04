/**
 * fix-d209-invat — แก้ `in_vat = ex_vat` ของบิล VAT = 0 เฉพาะกลุ่ม "แก้ได้" (D209 · ผู้ใช้อนุมัติแบบ ก 2026-12-04)
 *
 *   npx tsx scripts/fix-d209-invat.ts            ← dry-run (ปริยาย) — นับให้ดู ไม่แตะ DB
 *   npx tsx scripts/fix-d209-invat.ts --apply    ← ลงจริงทุก DB ใน supabase/targets.json
 *   …  --tenant=siamdist                         ← เฉพาะลูกค้ารายเดียว (ลองกับ tenant ทดสอบก่อน)
 *
 * ขอบเขต (คัดด้วย collectD209 ตัวเดียวกับ audit): กลุ่ม fix / fix_zero เท่านั้น
 *   · ไม่แตะ: สงสัย D188 · ตัดสินไม่ได้ · บิลแอปขาย (ผู้ใช้สั่ง "ที่เหลือไม่ไปยุ่ง")
 *   · แตะแค่คอลัมน์ `transaction_items.in_vat` ของบรรทัดที่ in ≠ ex — ห้ามแตะ net/ก่อน VAT/VAT/ยอดบัญชี
 *
 * ขั้นตอน --apply ต่อ DB:
 *   1. คัดใหม่จาก DB ตอนนี้ (ไม่เชื่อ CSV เก่า)
 *   2. สำรองบรรทัดที่จะแก้ + ยอดของบิลพวกนั้น → backup/d209/<ref>-before-<เวลา>.json (อยู่ใน .gitignore)
 *   3. UPDATE คำสั่งเดียวใน DO block (ทั้งหมดผ่านหรือไม่ผ่านเลย) · ด่าน: แถวต้องยังเป็นค่าเดิม + จำนวนที่แก้ต้องเท่าที่คาด
 *   4. อ่านซ้ำ: in_vat = ex_vat ครบ · ex_vat/total_price/ยอดบิลไม่ขยับสักสตางค์
 * 🔒 ไม่พิมพ์ connection string / key
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";
import { readEnv, die } from "./lib/provision";
import { parseTargets } from "./lib/db-targets";
import { FIXABLE } from "./lib/d209-invat";
import { collectD209, type Hit } from "./lib/d209-collect";

const APPLY = process.argv.includes("--apply");
/** --tenant=<slug> = ทำเฉพาะลูกค้ารายนี้ (ใช้ลองกับ tenant ทดสอบก่อนของจริง) */
const ONLY = process.argv.find((a) => a.startsWith("--tenant="))?.slice("--tenant=".length) ?? null;
const NPX_CLI = path.join(path.dirname(process.execPath), "node_modules", "npm", "bin", "npx-cli.js");

const q = (s: string) => `'${s.replace(/'/g, "''")}'`;
const n2 = (v: number) => Number(v).toFixed(2);

/** SQL ก้อนเดียว — DO block = atomic · ด่านจำนวนแถวอยู่ข้างใน */
function buildSql(lines: { tenant_id: string; item_id: string; ex_vat: number; in_vat: number }[]): string {
  const values = lines.map((l) => `(${q(l.tenant_id)}::uuid, ${q(l.item_id)}, ${n2(l.ex_vat)}::numeric, ${n2(l.in_vat)}::numeric)`).join(",\n      ");
  return `-- D209 แก้ in_vat = ex_vat (บิล VAT = 0 · กลุ่มแก้ได้) · ${lines.length} บรรทัด
do $d209$
declare n int;
begin
  with f(tenant_id, item_id, ex_vat, in_old) as (values
      ${values}
  ),
  u as (
    update transaction_items t set in_vat = t.ex_vat
      from f
     where t.tenant_id = f.tenant_id and t.item_id = f.item_id
       and t.ex_vat = f.ex_vat and t.in_vat = f.in_old   -- ยังเป็นค่าที่เห็นตอนคัด (ไม่มีใครแก้ระหว่างทาง)
    returning 1
  )
  select count(*) into n from u;
  if n <> ${lines.length} then
    raise exception 'D209: แก้ได้ % บรรทัด ไม่เท่าที่คาด ${lines.length} — ยกเลิกทั้งชุด (มีบรรทัดเปลี่ยนไประหว่างทาง)', n;
  end if;
end
$d209$;
`;
}

function runSql(dbUrl: string, file: string): { ok: boolean; out: string } {
  const args = ["supabase", "db", "query", "--db-url", dbUrl, "-f", file];
  const r = existsSync(NPX_CLI)
    ? spawnSync(process.execPath, [NPX_CLI, ...args], { encoding: "utf8", shell: false })
    : spawnSync(process.platform === "win32" ? "npx.cmd" : "npx", args, { encoding: "utf8", shell: false });
  // 🔒 ตัด connection string ออกจากข้อความก่อนพิมพ์ (CLI อาจสะท้อนกลับมาตอน error)
  const out = `${r.stdout ?? ""}${r.stderr ?? ""}`.split(dbUrl).join("<db-url>");
  return { ok: r.status === 0, out };
}

async function main() {
  const file = "supabase/targets.json";
  if (!existsSync(file)) die(`ไม่พบ ${file}`);
  const targets = parseTargets(JSON.parse(readFileSync(file, "utf8")));
  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  mkdirSync("backup/d209", { recursive: true });
  console.log(APPLY ? "⚠️  --apply : จะแก้ข้อมูลจริง" : "DRY RUN — ไม่แตะ DB (ลงจริงด้วย --apply)");
  let total = 0;

  for (const t of targets) {
    const env = readEnv(t.env);
    const url = env.NEXT_PUBLIC_SUPABASE_URL;
    const key = env.SUPABASE_SERVICE_ROLE_KEY;
    const ref = (url ?? "").replace(/^https:\/\//, "").split(".")[0];
    console.log(`\n━━━━ ${t.name}  (${ref || "?"})`);
    if (!url || !key) die(`ไม่มี URL/key ใน ${t.env}`);
    // 🚨 ด่านก๊อปผิดก้อน — connection string ต้องชี้ก้อนเดียวกับไฟล์ env
    if (!t.dbUrl.includes(ref)) die(`connection string ของ "${t.name}" ไม่ใช่ก้อน ${ref} — หยุด`);
    const db = createClient(url, key, { auth: { persistSession: false } });

    const tenants = await db.from("tenants").select("id, slug");
    if (tenants.error) die(`อ่าน tenants ไม่ได้: ${tenants.error.message}`);
    const slug = new Map((tenants.data ?? []).map((r) => [r.id as string, String(r.slug)]));

    const { hits } = await collectD209(db, ref);
    if (ONLY && ![...slug.values()].includes(ONLY)) { console.log(`   (ไม่มีลูกค้า ${ONLY} ใน DB นี้ — ข้าม)`); continue; }
    const fix: Hit[] = hits.filter((h) => FIXABLE.includes(h.plan) && (!ONLY || slug.get(h.tx.tenant_id) === ONLY));
    const lines = fix.flatMap((h) => h.bad);
    const per = new Map<string, { bills: number; lines: number }>();
    for (const h of fix) {
      const s = slug.get(h.tx.tenant_id) ?? h.tx.tenant_id;
      const a = per.get(s) ?? { bills: 0, lines: 0 };
      a.bills++; a.lines += h.bad.length; per.set(s, a);
    }
    for (const [s, a] of per) console.log(`   ${s}: ${a.bills} ใบ / ${a.lines} บรรทัด`);
    console.log(`   รวม ${fix.length} ใบ / ${lines.length} บรรทัด · (ไม่แตะ: ${hits.length - fix.length} ใบ)`);
    total += fix.length;
    if (!APPLY || !lines.length) continue;

    // ── 2. สำรอง ──
    const backup = `backup/d209/${ref}-before-${stamp}.json`;
    writeFileSync(backup, JSON.stringify({
      d: "D209", ref, at: new Date().toISOString(),
      note: "คืนค่า: update transaction_items set in_vat = <in_vat> where tenant_id = <tenant_id> and item_id = <item_id>",
      lines: lines.map((l) => ({ tenant_id: l.tenant_id, tx_id: l.tx_id, item_id: l.item_id, ex_vat: l.ex_vat, in_vat: l.in_vat, total_price: l.total_price })),
      bills: fix.map((h) => ({ tenant_id: h.tx.tenant_id, tx_id: h.tx.tx_id, net_amount: h.tx.net_amount, amount_after_discount: h.tx.amount_after_discount, vat_amount: h.tx.vat_amount, base_amount: h.tx.base_amount })),
    }, null, 1), "utf8");
    console.log(`   สำรอง → ${backup}`);

    // ── 3. UPDATE คำสั่งเดียว ──
    const sqlFile = `backup/d209/${ref}-fix-${stamp}.sql`;
    writeFileSync(sqlFile, buildSql(lines), "utf8");
    const r = runSql(t.dbUrl, sqlFile);
    if (!r.ok) die(`UPDATE ไม่ผ่าน — ไม่มีอะไรถูกแก้ใน ${ref} (DO block ยกเลิกทั้งชุด)\n${r.out.slice(-1500)}`);
    console.log(`   ✅ UPDATE ผ่าน`);

    // ── 4. ตรวจซ้ำจาก DB ──
    const want = new Map(lines.map((l) => [`${l.tenant_id}|${l.item_id}`, l]));
    const billWant = new Map(fix.map((h) => [`${h.tx.tenant_id}|${h.tx.tx_id}`, h.tx]));
    let badAfter = 0, moved = 0, billMoved = 0;
    const byTenant = new Map<string, string[]>();
    for (const h of fix) byTenant.set(h.tx.tenant_id, [...(byTenant.get(h.tx.tenant_id) ?? []), h.tx.tx_id]);
    for (const [tenant, ids] of byTenant) {
      for (let i = 0; i < ids.length; i += 100) {
        const part = ids.slice(i, i + 100);
        const it = await db.from("transaction_items").select("tenant_id, item_id, in_vat, ex_vat, total_price").eq("tenant_id", tenant).in("tx_id", part);
        if (it.error) die(`ตรวจซ้ำอ่านไม่ได้: ${it.error.message}`);
        for (const x of it.data ?? []) {
          const w = want.get(`${x.tenant_id}|${x.item_id}`);
          if (!w) continue;
          if (Math.abs(Number(x.in_vat) - Number(x.ex_vat)) >= 0.005) badAfter++;
          if (Number(x.ex_vat) !== w.ex_vat || Number(x.total_price) !== w.total_price) moved++;
        }
        const tx = await db.from("transactions").select("tenant_id, tx_id, net_amount, amount_after_discount, vat_amount, base_amount").eq("tenant_id", tenant).in("tx_id", part);
        if (tx.error) die(`ตรวจซ้ำอ่านไม่ได้: ${tx.error.message}`);
        for (const x of tx.data ?? []) {
          const w = billWant.get(`${x.tenant_id}|${x.tx_id}`)!;
          if (Number(x.net_amount) !== Number(w.net_amount) || Number(x.amount_after_discount) !== Number(w.amount_after_discount)
            || Number(x.vat_amount) !== Number(w.vat_amount) || Number(x.base_amount) !== Number(w.base_amount)) billMoved++;
        }
      }
    }
    console.log(`   ตรวจซ้ำ: in ≠ ex เหลือ ${badAfter} · ex_vat/total_price ขยับ ${moved} · ยอดบิลขยับ ${billMoved}`);
    if (badAfter || moved || billMoved) die(`ตรวจซ้ำไม่ผ่านใน ${ref} — ดูไฟล์สำรอง ${backup}`);
  }
  console.log(`\n${APPLY ? "แก้แล้ว" : "จะแก้"} รวม ${total} ใบ`);
}

main().catch((e) => die(e instanceof Error ? e.message : String(e)));
