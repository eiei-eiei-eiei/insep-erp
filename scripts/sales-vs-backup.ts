/**
 * scripts/sales-vs-backup.ts — เทียบตารางขาย + transactions ของ DB ตอนนี้ กับไฟล์สำรองที่ `db:push:all --backup` ถ่ายไว้ก่อนลง
 * (อ่านอย่างเดียว · service role · ไม่เขียน DB)
 *
 * ★ D190: ตัวเทียบนี้ **เรียงแถวเอง** (JSON ของทั้งแถว) ไม่พึ่งลำดับจาก DB — sales-snapshot.ts รุ่นแรกเรียงด้วย qu_no อย่างเดียว
 *   แถวงวดของออเดอร์เดียวกันสลับลำดับได้ = ฟ้องผิดว่า "ไม่เหมือนเดิม"
 * ★ เทียบเฉพาะคอลัมน์ที่มีในไฟล์สำรอง (คอลัมน์ entity_id ที่ 0118 เพิ่งเติมให้ตารางลูกไม่นับ) · ข้าม tenant ทดสอบ (zz-test-)
 *
 * usage: npx tsx scripts/sales-vs-backup.ts --env=.env.local.production-backup --backup=D:/insep-erp-backup/2026-12-02-0118/<project_ref>
 */
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { readFileSync, existsSync } from "node:fs";
import path from "node:path";

const argOf = (n: string) =>
  process.argv.find((a) => a.startsWith(`--${n}=`))?.split("=").slice(1).join("=").trim() ?? "";

function readEnv(file: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)$/);
    if (!m) continue;
    let v = m[2].trim();
    const q = v.match(/^(["'])([\s\S]*?)\1/);
    v = q ? q[2] : v.replace(/\s+#.*$/, "").trim();
    out[m[1]] = v;
  }
  return out;
}

type Row = Record<string, unknown>;
const TABLES = [
  "sales_orders", "sales_order_items", "sales_payments", "sales_installments", "sales_credit_notes",
  "sale_menu", "warehouse_stock", "stock_moves", "transactions", "transaction_items",
];

async function readAll(db: SupabaseClient, table: string): Promise<Row[]> {
  const rows: Row[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db.from(table).select("*").range(from, from + 999);
    if (error) throw new Error(`${table}: ${error.message}`);
    rows.push(...((data ?? []) as Row[]));
    if (!data || data.length < 1000) return rows;
  }
}

/** แถว → ข้อความเฉพาะคอลัมน์ที่กำหนด เรียงชื่อคอลัมน์ (ตัวเลขทำให้เป็นรูปเดียวกัน) */
function canon(r: Row, cols: string[]): string {
  return JSON.stringify(cols.map((c) => {
    const v = r[c];
    return typeof v === "number" ? Number(v.toFixed(6)) : v ?? null;
  }));
}

async function main() {
  const env = readEnv(argOf("env"));
  const dir = argOf("backup");
  const db = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
  const { data: tenants, error } = await db.from("tenants").select("id, slug");
  if (error) throw new Error(error.message);
  const test = new Set((tenants ?? []).filter((t) => String(t.slug).startsWith("zz-test-")).map((t) => t.id as string));

  let bad = 0;
  for (const tb of TABLES) {
    const f = path.join(dir, `${tb}.json`);
    if (!existsSync(f)) { console.log(`   ? ${tb} ไม่มีไฟล์สำรอง`); continue; }
    const before = (JSON.parse(readFileSync(f, "utf8")) as Row[]).filter((r) => !test.has(r.tenant_id as string));
    const now = (await readAll(db, tb)).filter((r) => !test.has(r.tenant_id as string));
    const cols = before.length ? Object.keys(before[0]).sort() : [];
    const a = before.map((r) => canon(r, cols)).sort();
    const b = now.map((r) => canon(r, cols)).sort();
    const same = a.length === b.length && a.every((x, i) => x === b[i]);
    if (!same) {
      bad++;
      const sa = new Set(a), sb = new Set(b);
      const gone = a.filter((x) => !sb.has(x)).length, added = b.filter((x) => !sa.has(x)).length;
      console.log(`   ❌ ${tb.padEnd(20)} ก่อน ${a.length} · ตอนนี้ ${b.length} · หาย ${gone} · ใหม่ ${added}`);
    } else {
      console.log(`   ✓ ${tb.padEnd(20)} ${a.length} แถว เหมือนเดิมทุกคอลัมน์`);
    }
  }
  console.log(bad ? `\n❌ ต่าง ${bad} ตาราง` : `\n✅ เหมือนเดิมทุกตาราง (ไม่นับคอลัมน์ที่ 0118 เติม)`);
  process.exit(bad ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
