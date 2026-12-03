/**
 * find-d188-suspects — หาบิลเก่าที่อาจโดนบั๊ก "รวม VAT แต่ไม่ติ๊ก VAT" (D188) ในทุก DB ที่เราถืออยู่
 *
 *   npx tsx scripts/find-d188-suspects.ts [ไฟล์ CSV ปลายทาง]
 *
 * 🔒 อ่านอย่างเดียว — select อย่างเดียว ไม่มี insert/update/delete/rpc ที่เขียนข้อมูล
 * 🔒 พิมพ์แค่ ref ของ DB ไม่พิมพ์ key · CSV มีข้อมูลลูกค้า → อย่าเก็บในโฟลเดอร์ git
 *
 * ขอบเขต: บิลที่กรอกจากฟอร์มเว็บ (source = 'ui') · สถานะปกติ · รายรับ/รายจ่าย · VAT = 0
 *   (connector `source='claude'` คิดกรณีนี้ถูกอยู่แล้ว · บิลขาย/บาร์ไม่ผ่านฟอร์มนี้)
 * ตัวตัดสินอยู่ที่ `scripts/lib/d188-suspects.ts` (มีเทส) — ผลคือ "รายการให้คนตรวจ" ไม่ใช่คำตัดสิน
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
import { readEnv, die } from "./lib/provision";
import { parseTargets } from "./lib/db-targets";
import { classifyBill, estimateShortfall, type Verdict } from "./lib/d188-suspects";

type Tx = {
  tx_id: string; created_at: string; transaction_date: string; type: string; tenant_id: string;
  entity_id: string; description: string | null; contact_name: string | null;
  amount_after_discount: number; net_amount: number; ap_ar_status: string | null;
};
type Item = { tx_id: string; item_name: string; quantity: number; in_vat: number; ex_vat: number };

const D98 = "2026-09-14T19:55:48+07:00"; // โหมดรวม VAT เริ่มมี (ยังเห็น exVat บนจอ)
const D113 = "2026-10-17T17:52:24+07:00"; // เหลือช่องเดียว (exVat ถูกซ่อน)
const D188 = "2026-12-01T23:21:02+07:00"; // แก้แล้ว

function era(createdAt: string): string {
  const t = new Date(createdAt).getTime();
  if (t < new Date(D98).getTime()) return "ก่อน D98";
  if (t < new Date(D113).getTime()) return "D98–D113 (เห็น 2 ช่อง)";
  if (t < new Date(D188).getTime()) return "D113–D188 (ช่องเดียว)";
  return "หลังแก้";
}

const csvCell = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;

async function main() {
  const out = process.argv.slice(2).find((a) => !a.startsWith("--")); // flag ไม่ใช่ชื่อไฟล์
  const file = "supabase/targets.json";
  if (!existsSync(file)) die(`ไม่พบ ${file}`);
  const targets = parseTargets(JSON.parse(readFileSync(file, "utf8")));
  const csv: string[] = [["db", "tenant", "verdict", "era", "tx_id", "created_at", "transaction_date", "type", "entity", "contact", "description", "amount_after_discount", "net_amount", "ap_ar", "shortfall_est", "items"].map(csvCell).join(",")];

  for (const t of targets) {
    const env = readEnv(t.env);
    const url = env.NEXT_PUBLIC_SUPABASE_URL;
    const key = env.SUPABASE_SERVICE_ROLE_KEY;
    const ref = (url ?? "").replace(/^https:\/\//, "").split(".")[0];
    console.log(`\n▶ ${t.name}  (${ref || "?"})`);
    if (!url || !key) { console.log("   ❌ ไม่มี URL/key ในไฟล์ env"); continue; }
    const db = createClient(url, key, { auth: { persistSession: false } });

    const tenants = await db.from("tenants").select("id, slug, name");
    if (tenants.error) { console.log(`   ❌ อ่าน tenants ไม่ได้: ${tenants.error.message}`); continue; }
    const tName = new Map((tenants.data ?? []).map((r) => [r.id as string, `${r.slug} (${r.name})`]));

    // บิลจากฟอร์มเว็บ ที่ VAT = 0 — อ่านทีละหน้า (PostgREST คืนสูงสุด 1000 แถว)
    const txs: Tx[] = [];
    for (let from = 0; ; from += 1000) {
      const r = await db.from("transactions")
        .select("tx_id, created_at, transaction_date, type, tenant_id, entity_id, description, contact_name, amount_after_discount, net_amount, ap_ar_status")
        .eq("source", "ui").eq("status", "ปกติ").eq("vat_amount", 0).in("type", ["รายรับ", "รายจ่าย"])
        .order("tx_id").range(from, from + 999);
      if (r.error) { console.log(`   ❌ อ่าน transactions ไม่ได้: ${r.error.message}`); break; }
      txs.push(...(r.data as Tx[]));
      if ((r.data ?? []).length < 1000) break;
    }

    // 🪤 tx_id ซ้ำข้ามลูกค้าได้ (เลขรันแยกต่อ tenant) — ต้องจับคู่ด้วย tenant_id + tx_id เสมอ
    //    รอบแรกจับด้วย tx_id อย่างเดียว ได้รายการของ tenant อื่นมาปน = ผลผิด
    const itemKey = (tenant: string, tx: string) => `${tenant}|${tx}`;
    const items = new Map<string, Item[]>();
    const byTenant = new Map<string, string[]>();
    for (const x of txs) byTenant.set(x.tenant_id, [...(byTenant.get(x.tenant_id) ?? []), x.tx_id]);
    for (const [tenant, allIds] of byTenant) {
      for (let i = 0; i < allIds.length; i += 200) {
        const ids = allIds.slice(i, i + 200);
        const r = await db.from("transaction_items").select("tenant_id, tx_id, item_name, quantity, in_vat, ex_vat")
          .eq("tenant_id", tenant).in("tx_id", ids);
        if (r.error) { console.log(`   ❌ อ่าน transaction_items ไม่ได้: ${r.error.message}`); break; }
        for (const it of r.data as (Item & { tenant_id: string })[]) {
          const k = itemKey(it.tenant_id, it.tx_id);
          items.set(k, [...(items.get(k) ?? []), it]);
        }
      }
    }

    const count: Record<Verdict, number> = { sure: 0, likely: 0, normal: 0, unknown: 0 };
    const hits: { tx: Tx; v: Verdict; short: number; its: Item[] }[] = [];
    // ตัดสินไม่ได้เพราะอะไร — ให้มั่นใจว่าไม่มีบิลที่โดนจริงหลบอยู่ในกลุ่มนี้
    const why = { noItems: 0, noInVat: 0, sameInEx: 0, ambiguous107: 0, other: 0 };
    for (const tx of txs) {
      const its = (items.get(itemKey(tx.tenant_id, tx.tx_id)) ?? []).map((x) => ({ ...x, in_vat: Number(x.in_vat), ex_vat: Number(x.ex_vat), quantity: Number(x.quantity) }));
      const v = classifyBill(its);
      count[v]++;
      // ตัดสินไม่ได้ (เลขไม่กลมทั้งคู่) ก็ใส่ CSV ด้วย — ต้องเทียบใบจริงเหมือนกัน · ขาดราวคิดแบบ "ถ้าโดน"
      if (v === "sure" || v === "likely") hits.push({ tx, v, short: estimateShortfall(its), its });
      else if (v === "unknown") hits.push({ tx, v, short: Math.round(its.reduce((s, x) => s + x.quantity * (x.in_vat - x.ex_vat), 0) * 100) / 100, its });
      if (v === "unknown") {
        if (process.argv.includes("--show-unknown")) {
          console.log(`     ? ${tName.get(tx.tenant_id) ?? tx.tenant_id} · ${tx.tx_id} · ${tx.transaction_date} · ${tx.type} · ยอด ${Number(tx.amount_after_discount).toFixed(2)} · ${its.map((x) => `${x.item_name} ${x.quantity}×in ${x.in_vat}/ex ${x.ex_vat}`).join(" | ")}`);
        }
        if (!its.length) why.noItems++;
        else if (its.every((x) => x.in_vat <= 0)) why.noInVat++;
        else if (its.every((x) => Math.abs(x.in_vat - x.ex_vat) < 0.005)) why.sameInEx++;
        else if (its.some((x) => x.in_vat > 0 && Math.abs(x.ex_vat - Math.round(x.in_vat / 1.07 * 100) / 100) < 0.005)) why.ambiguous107++;
        else why.other++;
      }
    }
    console.log(`   บิลฟอร์มเว็บ VAT=0 ทั้งหมด ${txs.length} ใบ · โดนแน่ ${count.sure} · น่าจะโดน ${count.likely} · ปกติ ${count.normal} · ตัดสินไม่ได้ ${count.unknown}`);
    console.log(`   (ตัดสินไม่ได้: ไม่มีรายการ ${why.noItems} · ไม่มี in_vat ${why.noInVat} · in=ex ${why.sameInEx} · กลมเท่ากันแยกไม่ได้ ${why.ambiguous107} · อื่น ๆ ${why.other})`);

    for (const h of hits) {
      const tn = tName.get(h.tx.tenant_id) ?? h.tx.tenant_id;
      const label = h.v === "sure" ? "โดนแน่" : h.v === "likely" ? "น่าจะโดน" : "ตัดสินไม่ได้";
      if (h.v === "unknown" && !process.argv.includes("--show-unknown")) {
        csv.push([ref, tn, label, era(h.tx.created_at), h.tx.tx_id, h.tx.created_at, h.tx.transaction_date, h.tx.type, h.tx.entity_id, h.tx.contact_name, h.tx.description, h.tx.amount_after_discount, h.tx.net_amount, h.tx.ap_ar_status, h.short,
          h.its.map((x) => `${x.item_name} ${x.quantity}×in ${x.in_vat}/ex ${x.ex_vat}`).join(" | ")].map(csvCell).join(","));
        continue;
      }
      console.log(`   • [${label}] ${tn} · ${h.tx.tx_id} · ${h.tx.transaction_date} · ${h.tx.type} · ยอด ${Number(h.tx.amount_after_discount).toFixed(2)} · ขาดราว ${h.short.toFixed(2)} · ${era(h.tx.created_at)}`);
      csv.push([ref, tn, label, era(h.tx.created_at), h.tx.tx_id, h.tx.created_at, h.tx.transaction_date, h.tx.type, h.tx.entity_id, h.tx.contact_name, h.tx.description, h.tx.amount_after_discount, h.tx.net_amount, h.tx.ap_ar_status, h.short,
        h.its.map((x) => `${x.item_name} ${x.quantity}×in ${x.in_vat}/ex ${x.ex_vat}`).join(" | ")].map(csvCell).join(","));
    }
  }

  if (out) {
    writeFileSync(out, "﻿" + csv.join("\r\n"), "utf8");
    console.log(`\nเขียนรายละเอียด ${csv.length - 1} แถว → ${out}`);
  }
}

main().catch((e) => die(e instanceof Error ? e.message : String(e)));
