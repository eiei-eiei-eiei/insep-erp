/**
 * bar-tx-audit — หา "แถวบัญชีของบาร์ที่เคยถูกแก้/ยกเลิกจากฝั่งบัญชี" ก่อนลง trigger ล็อก (D224 · เงื่อนไขข้อ 2 ของผู้คุม)
 *
 * ทำไม: migration 0132 ล็อกแถว `transactions source='bar'` จากฝั่งบัญชี (Q11 ทาง ก) — ถ้าในอดีตมีคนแก้/ยกเลิก
 * แถวพวกนี้จากหน้าบัญชีไปแล้ว ล็อกจะ "แช่" สภาพที่เพี้ยนนั้นไว้ (บาร์กับบัญชีไม่ตรงกัน แล้วแก้จากบัญชีไม่ได้อีก)
 * ⇒ ต้องรู้ก่อนลงว่ามีไหม · **สคริปต์นี้รายงานอย่างเดียว ห้ามซ่อมเอง** (ผู้คุม/เจ้าของตัดสิน)
 *
 *   npx tsx scripts/bar-tx-audit.ts --env=<ไฟล์ env ของ DB นั้น>
 *   ควรเห็น: "✅ ไม่พบความผิดปกติ" ต่อ tenant · ถ้าขึ้น ❌ = ส่งรายการให้ผู้คุม (ห้ามซ่อมเอง)
 *
 * ตรวจ 4 ข้อ ต่อ tenant/กิจการ:
 *   1. bar_post สถานะปกติ ที่ tx_ids มีแถวหายไป หรือสถานะไม่ใช่ "ปกติ"
 *   2. Σ net_amount ของแถวใน tx_ids ≠ Σ grand_total ของบิลบาร์สถานะปกติในวันนั้น (+ วันที่/กิจการของแถวไม่ตรง)
 *   3. แถว source='bar' สถานะปกติ ที่ไม่อยู่ใน tx_ids ของ bar_post ปกติใด ๆ (กำพร้า)
 *   4. edit_log ของแถว source='bar': ลบ · หรือแก้ช่องที่ 0132 จะล็อก — ยกเว้นการถอนบัญชีของบาร์เอง
 *      (เปลี่ยนแค่ status → ยกเลิก และแถวอยู่ใน bar_post ที่ถูกถอนแล้ว) · แก้ช่องที่ไม่ล็อก (หมวด/รายละเอียด/บัญชี) = แจ้งเฉย ๆ
 *
 * 🚨 ใช้ service role (ต้องเห็นทุกแถว) · อ่านอย่างเดียว ไม่มีคำสั่งเขียนสักบรรทัด
 * 🪤 ข้าม tenant ทดสอบที่ค้างจาก test:tenant (slug zz-test-*) — แบบเดียวกับ bar-snapshot.ts
 */
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { readFileSync } from "node:fs";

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

const PAGE = 1000;
type Row = Record<string, unknown>;

/** อ่านครบทุกหน้า เรียงด้วยคีย์ครบ (PostgREST ตัด 1,000 แถวเงียบ ๆ · D212) */
async function readAll(
  db: SupabaseClient, table: string, cols: string, order: string[], f: Record<string, string> = {},
): Promise<Row[]> {
  const rows: Row[] = [];
  for (let from = 0; ; from += PAGE) {
    let q = db.from(table).select(cols);
    for (const [k, v] of Object.entries(f)) q = q.eq(k, v);
    for (const o of order) q = q.order(o, { ascending: true });
    const { data, error } = await q.range(from, from + PAGE - 1);
    if (error) throw new Error(`${table}: ${error.message}`);
    rows.push(...((data ?? []) as unknown as Row[]));
    if (!data || data.length < PAGE) return rows;
  }
}

const num = (v: unknown) => Math.round((Number(v) || 0) * 100) / 100;
const s = (v: unknown) => String(v ?? "");

/** ช่องที่ trigger 0132 ล็อก — ฝาแฝดรายการใน trg_bar_tx_guard */
const LOCKED = [
  "status", "transaction_date", "type", "entity_id", "contact_id", "contact_name",
  "base_amount", "discount", "amount_after_discount", "vat_amount",
  "wht_rate", "wht_amount", "wht_base", "net_amount",
  "tax_invoice_no", "tax_invoice_date", "ap_ar_status", "source",
];
/** ช่องที่ระบบเขียนเอง ไม่นับเป็นการแก้ */
const NOISE = new Set(["updated_at", "created_at"]);

function changedKeys(before: Row | null, after: Row | null): string[] {
  if (!before || !after) return [];
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  return [...keys].filter((k) => !NOISE.has(k) && JSON.stringify(before[k] ?? null) !== JSON.stringify(after[k] ?? null)).sort();
}

type Finding = { check: 1 | 2 | 3 | 4; entity: string; date: string; tx: string; detail: string };

async function auditTenant(db: SupabaseClient, tenant: string): Promise<{ findings: Finding[]; info: string[]; stats: string }> {
  const findings: Finding[] = [];
  const info: string[] = [];

  const posts = await readAll(db, "bar_post", "id, entity_id, post_date, status, tx_ids", ["entity_id", "id"], { tenant_id: tenant });
  const txs = await readAll(
    db, "transactions", "tx_id, entity_id, transaction_date, status, net_amount, source",
    ["tx_id"], { tenant_id: tenant, source: "bar" },
  );
  const sales = await readAll(
    db, "bar_sale", "entity_id, sale_no, business_date, grand_total",
    ["entity_id", "sale_no"], { tenant_id: tenant, status: "ปกติ" },
  );
  if (!posts.length && !txs.length) return { findings, info, stats: "ไม่มีข้อมูลลงบัญชีบาร์" };

  const txById = new Map(txs.map((t) => [s(t.tx_id), t]));
  const billSum = new Map<string, { n: number; total: number }>();
  for (const b of sales) {
    const k = `${s(b.entity_id)}|${s(b.business_date)}`;
    const cur = billSum.get(k) ?? { n: 0, total: 0 };
    billSum.set(k, { n: cur.n + 1, total: num(cur.total + num(b.grand_total)) });
  }

  const livePosted = new Set<string>(); // tx_id ที่อยู่ใน bar_post ปกติ
  const voidedPosted = new Set<string>(); // tx_id ที่อยู่ใน bar_post ที่ถอนแล้ว
  for (const p of posts) {
    const ids = (p.tx_ids as string[] | null) ?? [];
    for (const id of ids) (p.status === "ปกติ" ? livePosted : voidedPosted).add(id);
    if (p.status !== "ปกติ") continue;
    const ent = s(p.entity_id);
    const date = s(p.post_date);
    // ข้อ 1
    let net = 0;
    for (const id of ids) {
      const t = txById.get(id);
      if (!t) {
        findings.push({ check: 1, entity: ent, date, tx: id, detail: "อยู่ใน bar_post แต่ไม่พบแถวในบัญชี (ถูกลบ หรือ source ถูกเปลี่ยน)" });
        continue;
      }
      if (t.status !== "ปกติ") {
        findings.push({ check: 1, entity: ent, date, tx: id, detail: `แถวสถานะ "${s(t.status)}" ทั้งที่วันนั้นยังลงบัญชีอยู่` });
        continue;
      }
      if (s(t.transaction_date) !== date || s(t.entity_id) !== ent) {
        findings.push({ check: 2, entity: ent, date, tx: id, detail: `วันที่/กิจการของแถว (${s(t.transaction_date)} · ${s(t.entity_id)}) ไม่ตรงกับวันที่ลงบัญชี` });
      }
      net = num(net + num(t.net_amount));
    }
    // ข้อ 2
    const bills = billSum.get(`${ent}|${date}`) ?? { n: 0, total: 0 };
    if (num(net - bills.total) !== 0) {
      findings.push({
        check: 2, entity: ent, date, tx: ids.join(","),
        detail: `ยอดในบัญชี ${net.toFixed(2)} ≠ ยอดบิลบาร์ปกติของวัน ${bills.total.toFixed(2)} (${bills.n} บิล) · ต่าง ${num(net - bills.total).toFixed(2)}`,
      });
    }
  }
  // ข้อ 3
  for (const t of txs) {
    if (t.status === "ปกติ" && !livePosted.has(s(t.tx_id))) {
      findings.push({
        check: 3, entity: s(t.entity_id), date: s(t.transaction_date), tx: s(t.tx_id),
        detail: `แถวบาร์สถานะปกติ ยอด ${num(t.net_amount).toFixed(2)} ไม่อยู่ใน bar_post ที่ลงอยู่${voidedPosted.has(s(t.tx_id)) ? " (อยู่ในรอบที่ถอนแล้ว แต่แถวไม่ถูกยกเลิก)" : ""}`,
      });
    }
  }
  // ข้อ 4 — edit_log ของแถวบาร์ (ดูจาก before/after.source เพราะแถวที่ถูกลบไม่มีใน transactions แล้ว)
  const logs = [
    ...(await readAll(db, "edit_log", "id, row_pk, action, before, after, user_id, created_at", ["id"], {
      tenant_id: tenant, table_name: "transactions", "before->>source": "bar",
    })),
  ];
  for (const l of logs) {
    const before = (l.before as Row | null) ?? null;
    const after = (l.after as Row | null) ?? null;
    const tx = s(l.row_pk);
    const ent = s(before?.entity_id);
    const date = s(before?.transaction_date);
    const when = s(l.created_at).slice(0, 16).replace("T", " ");
    if (l.action === "delete") {
      findings.push({ check: 4, entity: ent, date, tx, detail: `ถูกลบเมื่อ ${when} (ผู้ใช้ ${s(l.user_id) || "ระบบ/service"})` });
      continue;
    }
    const ch = changedKeys(before, after);
    if (!ch.length) continue;
    const locked = ch.filter((k) => LOCKED.includes(k));
    // การถอนบัญชีของบาร์เอง: เปลี่ยนแค่ status → ยกเลิก และแถวอยู่ในรอบที่ถอนแล้ว
    const isUnpost = ch.length === 1 && ch[0] === "status" && after?.status === "ยกเลิก" && voidedPosted.has(tx);
    if (isUnpost) continue;
    if (locked.length) {
      const diff = locked.map((k) => `${k}: ${JSON.stringify(before?.[k] ?? null)} → ${JSON.stringify(after?.[k] ?? null)}`).join(" · ");
      findings.push({ check: 4, entity: ent, date, tx, detail: `แก้ช่องที่ 0132 จะล็อก เมื่อ ${when} (ผู้ใช้ ${s(l.user_id) || "ระบบ/service"}): ${diff}` });
    } else {
      info.push(`${tx} (${date}) แก้ช่องที่ไม่ล็อก ${ch.join(", ")} เมื่อ ${when} — ไม่กระทบ`);
    }
  }

  return {
    findings,
    info,
    stats: `bar_post ${posts.length} (ปกติ ${posts.filter((p) => p.status === "ปกติ").length}) · แถวบัญชีบาร์ ${txs.length} · edit_log แถวบาร์ ${logs.length}`,
  };
}

const CHECK_LABEL: Record<Finding["check"], string> = {
  1: "ข้อ 1 bar_post ชี้แถวที่หาย/ไม่ปกติ",
  2: "ข้อ 2 ยอดบัญชีไม่ตรงยอดบิล",
  3: "ข้อ 3 แถวบาร์กำพร้า",
  4: "ข้อ 4 ถูกแก้/ลบจากนอกบาร์",
};

async function main() {
  const envFile = argOf("env") || ".env.local";
  const env = readEnv(envFile);
  const url = env.NEXT_PUBLIC_SUPABASE_URL;
  const key = env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error(`${envFile}: ต้องมี NEXT_PUBLIC_SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY`);
  const ref = url.replace(/^https:\/\//, "").split(".")[0];
  console.log(`\n🔎 ตรวจแถวบัญชีของบาร์ที่ถูกแก้/ยกเลิกจากนอกบาร์ (ก่อนลง 0132) — project ${ref} · อ่านอย่างเดียว`);
  const db = createClient(url, key, { auth: { persistSession: false } });

  const tenants = (await readAll(db, "tenants", "id, slug", ["id"])).filter((t) => !s(t.slug).startsWith("zz-test-"));
  let total = 0;
  for (const t of tenants) {
    const r = await auditTenant(db, s(t.id));
    console.log(`\n■ tenant ${s(t.slug)} — ${r.stats}`);
    if (!r.findings.length) console.log("   ✅ ไม่พบความผิดปกติ");
    for (const c of [1, 2, 3, 4] as const) {
      const fs = r.findings.filter((f) => f.check === c);
      if (!fs.length) continue;
      console.log(`   ❌ ${CHECK_LABEL[c]} — ${fs.length} รายการ`);
      for (const f of fs) console.log(`      · ${f.entity} ${f.date} ${f.tx} — ${f.detail}`);
    }
    for (const i of r.info) console.log(`   ℹ️ ${i}`);
    total += r.findings.length;
  }
  console.log(total ? `\n❌ พบ ${total} รายการ — ส่งผลนี้ให้ผู้คุม (ห้ามซ่อมเอง)` : "\n✅ ไม่พบความผิดปกติทุก tenant — ลง 0132 ได้ในแง่ข้อมูลเดิม");
}

main().catch((e) => {
  console.error(`❌ ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
});
