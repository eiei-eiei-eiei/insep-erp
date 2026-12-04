/**
 * audit-d209-invat — หาบรรทัดของบิลที่ VAT = 0 แต่ `in_vat ≠ ex_vat` ในทุก DB ที่เราถือ (ข้อมูลเก่าก่อน D207)
 *
 *   npx tsx scripts/audit-d209-invat.ts [ไฟล์ CSV ปลายทาง]      (ปริยาย backup/d209/audit-<เวลา>.csv)
 *
 * 🔒 อ่านอย่างเดียว — select อย่างเดียว ไม่มี insert/update/delete/rpc
 * 🔒 พิมพ์แค่ ref ของ DB ไม่พิมพ์ key · CSV มีข้อมูลลูกค้า → เขียนลง backup/ (อยู่ใน .gitignore)
 *
 * ขอบเขต: ทุกลูกค้า · ทุกกิจการ · ทุกเดือน · ทุกสถานะ · ทุกประเภท · ทุก source
 * กลุ่มของแต่ละบิลตัดสินใน `scripts/lib/d209-invat.ts` (มีเทส) — บิลที่สงสัยบั๊ก D188 / ตัดสินไม่ได้ / มาจากแอปขาย ไม่อยู่ในชุดแก้
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";
import { readEnv, die } from "./lib/provision";
import { parseTargets } from "./lib/db-targets";
import { PLAN_LABEL, FIXABLE, type BillPlan } from "./lib/d209-invat";
import { collectD209 } from "./lib/d209-collect";


const csvCell = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
const PLANS: BillPlan[] = ["fix", "fix_zero", "d188", "unknown", "sales"];

async function main() {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  const out = process.argv.slice(2).find((a) => !a.startsWith("--")) ?? `backup/d209/audit-${stamp}.csv`;
  const file = "supabase/targets.json";
  if (!existsSync(file)) die(`ไม่พบ ${file}`);
  const targets = parseTargets(JSON.parse(readFileSync(file, "utf8")));
  const csv: string[] = [["db", "tenant", "plan", "source", "status", "type", "entity", "month", "tx_id", "item_id", "item_name", "quantity",
    "ex_vat", "in_vat_old", "in_vat_new", "bill_vat", "bill_net", "contact", "description"].map(csvCell).join(",")];

  for (const t of targets) {
    const env = readEnv(t.env);
    const url = env.NEXT_PUBLIC_SUPABASE_URL;
    const key = env.SUPABASE_SERVICE_ROLE_KEY;
    const ref = (url ?? "").replace(/^https:\/\//, "").split(".")[0];
    console.log(`\n━━━━ ${t.name}  (${ref || "?"})`);
    if (!url || !key) { console.log("   ❌ ไม่มี URL/key ในไฟล์ env"); continue; }
    const db = createClient(url, key, { auth: { persistSession: false } });

    const tenants = await db.from("tenants").select("id, slug, name");
    if (tenants.error) { console.log(`   ❌ อ่าน tenants ไม่ได้: ${tenants.error.message}`); continue; }
    const tName = new Map((tenants.data ?? []).map((r) => [r.id as string, String(r.slug)]));

    const { txCount, itemCount, hits } = await collectD209(db, ref);
    console.log(`   บิล VAT = 0 ทั้งหมด ${txCount} ใบ · ${itemCount} บรรทัด`);

    // สรุป: tenant → plan → { บิล, บรรทัด } · source แยก
    type Agg = { bills: number; lines: number };
    const sum = new Map<string, Map<BillPlan, Agg>>();
    const bySource = new Map<string, Map<BillPlan, Agg>>();
    const byEntityMonth = new Map<string, Agg>(); // เฉพาะชุดแก้ได้
    const byStatus = new Map<string, number>();
    const samples = new Map<BillPlan, string[]>();
    const bump = (m: Map<BillPlan, Agg>, p: BillPlan, lines: number) => {
      const a = m.get(p) ?? { bills: 0, lines: 0 };
      a.bills++; a.lines += lines; m.set(p, a);
    };

    for (const { tx, plan, bad } of hits) {
      const tn = tName.get(tx.tenant_id) ?? tx.tenant_id;
      const src = tx.source ?? "(ว่าง)";
      if (!sum.has(tn)) sum.set(tn, new Map());
      bump(sum.get(tn)!, plan, bad.length);
      if (!bySource.has(src)) bySource.set(src, new Map());
      bump(bySource.get(src)!, plan, bad.length);
      byStatus.set(`${tx.status} · ${FIXABLE.includes(plan) ? "แก้ได้" : "ไม่แก้"}`, (byStatus.get(`${tx.status} · ${FIXABLE.includes(plan) ? "แก้ได้" : "ไม่แก้"}`) ?? 0) + 1);
      if (FIXABLE.includes(plan)) {
        const em = `${tn} · ${tx.entity_id} · ${tx.transaction_date.slice(0, 7)}`;
        const a = byEntityMonth.get(em) ?? { bills: 0, lines: 0 };
        a.bills++; a.lines += bad.length; byEntityMonth.set(em, a);
      }
      const s = samples.get(plan) ?? [];
      if (s.length < 6) {
        s.push(`${tn} · ${tx.tx_id} · ${tx.transaction_date} · ${src} · ${tx.status} · ${bad.map((x) => `${x.item_name} ex ${x.ex_vat} / in ${x.in_vat}`).join(" | ").slice(0, 140)}`);
        samples.set(plan, s);
      }
      for (const x of bad) {
        csv.push([ref, tn, plan, src, tx.status, tx.type, tx.entity_id, tx.transaction_date.slice(0, 7), tx.tx_id, x.item_id, x.item_name, x.quantity,
          x.ex_vat, x.in_vat, FIXABLE.includes(plan) ? x.ex_vat : "(ไม่แก้)", tx.vat_amount, tx.net_amount, tx.contact_name, tx.description].map(csvCell).join(","));
      }
    }

    const fmt = (m: Map<BillPlan, Agg>) => PLANS.filter((p) => m.has(p)).map((p) => `${p} ${m.get(p)!.bills} ใบ/${m.get(p)!.lines} บรรทัด`).join(" · ");
    console.log("\n   ▸ แยกตามลูกค้า");
    for (const [tn, m] of sum) console.log(`     ${tn}: ${fmt(m)}`);
    console.log("\n   ▸ แยกตามช่องทางที่บันทึก (source)");
    for (const [s, m] of bySource) console.log(`     ${s}: ${fmt(m)}`);
    console.log("\n   ▸ แยกตามสถานะบิล");
    for (const [s, n] of byStatus) console.log(`     ${s}: ${n} ใบ`);
    console.log("\n   ▸ ชุดแก้ได้ แยกกิจการ × เดือน");
    for (const [em, a] of [...byEntityMonth].sort()) console.log(`     ${em}: ${a.bills} ใบ/${a.lines} บรรทัด`);
    console.log("\n   ▸ ตัวอย่างแต่ละกลุ่ม");
    for (const p of PLANS) {
      if (!samples.has(p)) continue;
      console.log(`     [${PLAN_LABEL[p]}]`);
      for (const s of samples.get(p)!) console.log(`       • ${s}`);
    }
  }

  mkdirSync(path.dirname(out), { recursive: true });
  writeFileSync(out, "﻿" + csv.join("\r\n"), "utf8");
  console.log(`\nเขียนรายละเอียด ${csv.length - 1} บรรทัด → ${out}`);
}

main().catch((e) => die(e instanceof Error ? e.message : String(e)));
