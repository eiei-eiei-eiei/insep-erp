/**
 * bar-snapshot — ลายนิ้วมือ "ข้อมูลบาร์ทุกตาราง + ยอดลงบัญชีรายวันของบาร์ + ค่าตั้งบาร์ + เลขบิลบาร์ถัดไป" (D191 · อ่านอย่างเดียว)
 *   D224: + `bar_tax_invoice` + เลข `bar_tax` (ใบกำกับภาษีเต็มรูป · 0132)
 *
 * ใช้พิสูจน์ว่าลง migration 0120 แล้ว **ข้อมูลบาร์ + ยอดลงบัญชีของ DB เดิมเหมือนก่อนเฟสเป๊ะ**:
 *   ก่อนลง:  npx tsx scripts/bar-snapshot.ts --env=.env.local.production-backup --precheck --out=D:/insep-erp-backup/bar-before-owner.json
 *   หลังลง:  npx tsx scripts/bar-snapshot.ts --env=.env.local.production-backup --verify-bound --out=D:/insep-erp-backup/bar-after-owner.json --compare=D:/insep-erp-backup/bar-before-owner.json
 *   ควรเห็น: "✅ เหมือนกันทุกกิจการ" + "✅ ค่าตั้งบาร์ผูกกิจการของบาร์เดิมครบ" — ถ้าขึ้น ❌ = หยุด ส่งผลให้ Claude ดู
 *
 * --precheck     = ตรวจชุดเดียวกับด่านข้อ 0 ใน 0120 (ไม่ผ่าน = หยุด · 0120 มีด่านเดียวกันในตัว)
 * --verify-bound = หลังลง: ค่าตั้ง bar_* ทุกแถวต้องผูกกิจการ = bar_entity เดิม (ไม่ได้ตั้ง = กิจการหลัก) · ไม่มีค่ากลางเหลือ
 *
 * ★ เก็บแค่ "จำนวน + ผลรวม + แฮช" (ไม่เก็บข้อมูลดิบ) · ไฟล์ผลลัพธ์เก็บนอก repo
 * ★ เรียงแถวเองก่อนแฮช (บทเรียน D190 — order จาก DB ด้วยคอลัมน์ที่ไม่ unique ลำดับสลับได้) · อ่านทีละหน้าเรียงด้วย PK ครบ
 * ★ ค่าตั้งบาร์: เทียบ "ค่า" (kind=value) ไม่รวมกิจการที่ผูก — 0120 ย้ายไปผูกกิจการโดยค่าไม่เปลี่ยน
 * 🚨 ใช้ service role (ต้องเห็นทุกแถว) · อ่านอย่างเดียว ไม่มีคำสั่งเขียนสักบรรทัด
 * 🪤 ข้าม tenant ทดสอบที่ค้างจาก test:tenant (slug zz-test-*) — ตรงกับด่านใน 0120
 */
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";

const argOf = (n: string) =>
  process.argv.find((a) => a.startsWith(`--${n}=`))?.split("=").slice(1).join("=").trim() ?? "";
const hasFlag = (n: string) => process.argv.includes(`--${n}`);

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

/** อ่านทั้งตาราง เรียงด้วยคีย์ครบ (กันแถวซ้ำ/หายระหว่างหน้า) */
async function readAll(db: SupabaseClient, table: string, cols: string, order: string[], f: Record<string, unknown> = {}): Promise<Row[]> {
  const rows: Row[] = [];
  for (let from = 0; ; from += PAGE) {
    let q = db.from(table).select(cols);
    for (const o of order) q = q.order(o, { ascending: true });
    q = q.range(from, from + PAGE - 1);
    for (const [k, v] of Object.entries(f)) q = q.eq(k, v as string);
    const { data, error } = await q;
    if (error) throw new Error(`${table}: ${error.message}`);
    rows.push(...((data ?? []) as unknown as Row[]));
    if (!data || data.length < PAGE) return rows;
  }
}

const hash = (rows: unknown) => createHash("sha256").update(JSON.stringify(rows)).digest("hex").slice(0, 16);
const num = (v: unknown) => Math.round((Number(v) || 0) * 100) / 100;

/** ตารางบาร์ → คีย์หลัก (ไม่รวม tenant_id/entity_id ที่เติมให้เอง) */
const BAR: Record<string, string[]> = {
  bar_category: ["category_id"], bar_item: ["item_id"], bar_customer: ["customer_id"], bar_menu: ["menu_id"],
  bar_recipe: ["menu_id", "item_id"], bar_customer_fav: ["customer_id", "menu_id"],
  bar_house_slot: ["slot_id"], bar_recipe_slot: ["menu_id", "slot_id"], bar_garnish: ["garnish_id"],
  bar_recipe_garnish: ["menu_id", "garnish_id"],
  bar_lab_category: ["category_id"], bar_lab_recipe: ["recipe_id"], bar_lab_use: ["use_id"], bar_lab_use_line: ["use_id", "line_no"],
  bar_prep: ["item_id"], bar_prep_input: ["item_id", "input_item_id"], bar_prep_batch: ["batch_id"],
  bar_prep_batch_line: ["batch_id", "line_no"],
  bar_receive: ["id"], bar_sale: ["sale_no"], bar_sale_item: ["sale_no", "line_no"], bar_move: ["id"], bar_post: ["id"],
  // D224 (0132) — ใบกำกับภาษีเต็มรูป · 🪤 เติมหลังลง 0132 แล้ว: snapshot ก่อนหน้านี้ไม่มีคีย์นี้ (เทียบกับไฟล์เก่า = ขึ้นต่าง 1 คีย์ ตามคาด)
  bar_tax_invoice: ["id"],
  // D228 (0134) — ใบลดหนี้ · ก่อนลง 0134 ยังไม่มีตาราง = นับเป็นว่าง (ก่อน/หลังเทียบกันได้ ถ้ายังไม่มีใครออกใบ)
  bar_credit_note: ["id"],
};
/** ตารางที่ migration ล่าสุดเพิ่ม — ยังไม่มีใน DB = ว่าง (ไม่ล้มทั้ง snapshot) */
const NEW_TABLES = new Set(["bar_credit_note"]);
/** ค่าตั้งบาร์ที่ 0120 ย้ายไปผูกกิจการ (ฝาแฝด BAR_SETTING_KINDS — bar_entity ไม่อยู่ในนี้) */
const BAR_KINDS = [
  "bar_revenue_account", "bar_cash_account", "bar_income_cat", "bar_promptpay_type", "bar_promptpay_id",
  "bar_channels", "bar_day_start", "bar_day_end", "bar_round_cash", "bar_block_negative",
  "bar_receipt_footer", "bar_receipt_layout",
];

async function realTenants(db: SupabaseClient): Promise<Set<string>> {
  const ts = await readAll(db, "tenants", "id, slug", ["id"]);
  return new Set(ts.filter((t) => !String(t.slug ?? "").startsWith("zz-test-")).map((t) => String(t.id)));
}

async function snapshot(db: SupabaseClient) {
  const real = await realTenants(db);
  const ents = (await readAll(db, "entities", "tenant_id, entity_id, is_default", ["tenant_id", "entity_id"]))
    .filter((e) => real.has(String(e.tenant_id)));
  const out: Record<string, unknown> = {};
  for (const t of [...real].sort()) {
    const mine = ents.filter((e) => e.tenant_id === t);
    if (!mine.length) continue;
    const per: Record<string, unknown> = {};
    // 1) ทุกตารางบาร์ ทุกคอลัมน์ (ต่อกิจการ)
    const barEnts = new Set<string>();
    for (const [tb, pk] of Object.entries(BAR)) {
      let rows: Row[];
      try {
        rows = await readAll(db, tb, "*", ["entity_id", ...pk], { tenant_id: t });
      } catch (e) {
        if (!NEW_TABLES.has(tb) || !/does not exist|schema cache|PGRST205|42P01/i.test(String(e))) throw e;
        rows = [];
      }
      for (const r of rows) barEnts.add(String(r.entity_id));
      per[tb] = { n: rows.length, h: hash(rows.map((r) => JSON.stringify(r)).sort()) };
    }
    // 2) ยอดลงบัญชีรายวันของบาร์ (บิลบัญชี source = bar) ต่อกิจการ ต่อเดือน
    const tx = await readAll(
      db, "transactions",
      "tx_id, entity_id, transaction_date, type, status, account_name, category, amount_after_discount, vat_amount, net_amount, tax_invoice_no",
      ["tx_id"], { tenant_id: t, source: "bar" },
    );
    const groups = new Map<string, Row[]>();
    for (const r of tx) {
      const k = `${r.entity_id}|${String(r.transaction_date ?? "").slice(0, 7)}|${r.status}`;
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k)!.push(r);
    }
    const posted: Record<string, unknown> = {};
    for (const [k, rs] of [...groups].sort()) {
      posted[k] = {
        n: rs.length,
        pre: num(rs.reduce((s, r) => s + num(r.amount_after_discount), 0)),
        vat: num(rs.reduce((s, r) => s + num(r.vat_amount), 0)),
        net: num(rs.reduce((s, r) => s + num(r.net_amount), 0)),
        h: hash(rs.map((r) => JSON.stringify(r)).sort()),
      };
    }
    per.bar_transactions = posted;
    // 3) ค่าตั้งบาร์ — ค่า (ไม่สนว่าผูกกิจการไหน · 0120 ย้ายการผูกโดยค่าไม่เปลี่ยน)
    const st = await readAll(db, "app_settings", "kind, value, sort", ["kind", "id"], { tenant_id: t });
    per.bar_settings = hash(st.filter((r) => BAR_KINDS.includes(String(r.kind))).map((r) => `${r.kind}=${r.value}`).sort());
    // 4) เลขบิลบาร์ถัดไป ของทุกกิจการที่มีข้อมูลบาร์ (เลขนับต่อกิจการอยู่แล้ว · 0076)
    const today = new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);
    const next: Record<string, string> = {};
    for (const e of [...barEnts].sort()) {
      for (const dt of ["bar_bill", "bar_rcpt", "bar_tax", "bar_cn"]) {   // bar_tax = D224 (0132) · bar_cn = D228 (0134)
        const cfg = await db.rpc("fn_doc_cfg_get", { p_tenant: t, p_type: dt, p_entity: e });
        // bar_cn ก่อนลง 0134 = ชนิดที่ DB ยังไม่รู้จัก → จด "absent" (หลังลงจะเป็นเลข BCN… = ต่างตามคาด)
        if ((cfg.error || cfg.data == null) && dt === "bar_cn") { next[`${e}|${dt}`] = "absent"; continue; }
        if (cfg.error) throw new Error(`fn_doc_cfg_get ${dt}: ${cfg.error.message}`);
        const c = cfg.data as Record<string, unknown>;
        const peek = await db.rpc("fn_doc_peek", {
          p_tenant: t, p_type: dt, p_entity: e, p_cfg: c, p_conf: Boolean(c.configured), p_date: today, p_seed_key: null,
        });
        if (peek.error) throw new Error(`fn_doc_peek ${dt}: ${peek.error.message}`);
        next[`${e}|${dt}`] = String((peek.data as Record<string, unknown>).next_no);
      }
    }
    per.next_doc = next;
    out[t] = per;
  }
  return out;
}

/** ด่านข้อ 0 ของ 0120 (อ่านอย่างเดียว) + ข้อมูลประกอบ */
async function precheck(db: SupabaseClient) {
  const real = await realTenants(db);
  const ents = (await readAll(db, "entities", "tenant_id, entity_id, is_default", ["tenant_id", "entity_id"]))
    .filter((e) => real.has(String(e.tenant_id)));
  const st = (await readAll(db, "app_settings", "tenant_id, kind, value, entity_id", ["tenant_id", "kind", "id"]))
    .filter((r) => real.has(String(r.tenant_id)));
  const barEntity = new Map<string, string[]>();
  for (const r of st.filter((r) => r.kind === "bar_entity" && String(r.value ?? "").trim())) {
    const t = String(r.tenant_id);
    barEntity.set(t, [...(barEntity.get(t) ?? []), String(r.value).trim()]);
  }
  const badEnt = [...barEntity].filter(([t, v]) => !ents.some((e) => e.tenant_id === t && e.entity_id === v[0])).length;
  const multi = [...barEntity].filter(([, v]) => v.length > 1).length;
  let off = 0;
  const where: Record<string, number> = {};
  for (const [tb, pk] of Object.entries(BAR)) {
    const rows = (await readAll(db, tb, "tenant_id, entity_id", ["tenant_id", "entity_id", ...pk])).filter((r) => real.has(String(r.tenant_id)));
    for (const r of rows) {
      const k = `${r.tenant_id}|${r.entity_id}`;
      where[k] = (where[k] ?? 0) + 1;
      if (barEntity.get(String(r.tenant_id))?.[0] !== r.entity_id) off++;
    }
  }
  const toMove = st.filter((r) => BAR_KINDS.includes(String(r.kind)) && r.entity_id == null).length;
  const already = st.filter((r) => BAR_KINDS.includes(String(r.kind)) && r.entity_id != null).length;
  return {
    hard: {
      "bar_entity ชี้กิจการที่ไม่มีอยู่": badEnt,
      "bar_entity มีหลายแถวใน tenant เดียว": multi,
      "แถวบาร์ที่ไม่ได้อยู่กิจการตาม bar_entity (หรือไม่ได้ตั้ง bar_entity)": off,
    },
    info: {
      "ค่าตั้งบาร์ (ค่ากลาง) ที่ 0120 จะย้ายไปผูกกิจการ": toMove,
      "ค่าตั้งบาร์ที่ผูกกิจการอยู่แล้ว (ก่อนลงต้องเป็น 0)": already,
    },
    where,
    barEntity: Object.fromEntries([...barEntity].map(([t, v]) => [t, v[0]])),
  };
}

/** หลังลง: ค่าตั้ง bar_* ทุกแถวผูกกิจการ = bar_entity เดิม (ไม่ได้ตั้ง = กิจการหลัก) · ไม่มีค่ากลางเหลือ */
async function verifyBound(db: SupabaseClient): Promise<number> {
  const real = await realTenants(db);
  const ents = await readAll(db, "entities", "tenant_id, entity_id, is_default", ["tenant_id", "entity_id"]);
  const st = (await readAll(db, "app_settings", "tenant_id, kind, value, entity_id", ["tenant_id", "kind", "id"]))
    .filter((r) => real.has(String(r.tenant_id)));
  let bad = 0;
  let ok = 0;
  for (const r of st.filter((r) => BAR_KINDS.includes(String(r.kind)))) {
    const t = String(r.tenant_id);
    const want =
      String(st.find((x) => x.tenant_id === t && x.kind === "bar_entity")?.value ?? "").trim() ||
      String((ents.find((e) => e.tenant_id === t && e.is_default) ?? ents.find((e) => e.tenant_id === t))?.entity_id ?? "");
    if (r.entity_id === want) ok++;
    else {
      bad++;
      console.log(`   ❌ ${t.slice(0, 8)}… ${r.kind} ผูก ${r.entity_id ?? "(ค่ากลาง)"} — ควรเป็น ${want}`);
    }
  }
  console.log(`   ${bad === 0 ? "✅" : "❌"} ค่าตั้งบาร์ผูกกิจการของบาร์เดิมครบ ${ok} แถว · ผิด ${bad}`);
  return bad;
}

async function main() {
  const envFile = argOf("env") || ".env.local";
  const outFile = argOf("out");
  if (!outFile) throw new Error("ต้องระบุ --out=<ไฟล์ผลลัพธ์ .json> (เก็บนอก repo)");
  const env = readEnv(envFile);
  const url = env.NEXT_PUBLIC_SUPABASE_URL;
  const key = env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error(`${envFile}: ต้องมี NEXT_PUBLIC_SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY`);
  const ref = url.replace(/^https:\/\//, "").split(".")[0];
  console.log(`\n🔎 ลายนิ้วมือข้อมูลบาร์ + ยอดลงบัญชีบาร์ + เลขบิลบาร์ถัดไป — project ${ref}`);
  const db = createClient(url, key, { auth: { persistSession: false } });

  if (hasFlag("precheck")) {
    const c = await precheck(db);
    let bad = 0;
    for (const [k, n] of Object.entries(c.hard)) {
      console.log(`   ${n === 0 ? "✓" : "❌"} ${k}: ${n}`);
      bad += n;
    }
    for (const [k, n] of Object.entries(c.info)) console.log(`   ℹ️ ${k}: ${n}`);
    for (const [k, n] of Object.entries(c.where)) console.log(`   ℹ️ แถวบาร์ ${k.slice(0, 8)}…|${k.split("|")[1]}: ${n}`);
    for (const [t, e] of Object.entries(c.barEntity)) console.log(`   ℹ️ bar_entity ${t.slice(0, 8)}… = ${e}`);
    if (bad > 0) {
      console.log("\n❌ ข้อมูลเดิมไม่ตรงสมมติฐานของ 0120 — ห้ามลง · ส่งผลนี้ให้ Claude ดู\n");
      process.exit(1);
    }
    console.log(`   ✅ ตรวจก่อนลง 0120 ผ่านครบ ${Object.keys(c.hard).length} ข้อ`);
  }

  let failed = 0;
  if (hasFlag("verify-bound")) failed += await verifyBound(db);

  const snap = { project_ref: ref, taken_at: new Date().toISOString(), data: await snapshot(db) };
  writeFileSync(outFile, JSON.stringify(snap, null, 1), "utf8");
  console.log(`   เขียน ${outFile} · ${Object.keys(snap.data).length} tenant`);

  const cmp = argOf("compare");
  if (cmp) {
    const before = JSON.parse(readFileSync(cmp, "utf8"));
    if (before.project_ref !== ref) throw new Error(`เทียบคนละ project (${before.project_ref} ≠ ${ref})`);
    if (JSON.stringify(before.data) === JSON.stringify(snap.data)) {
      console.log("\n✅ เหมือนกันทุกกิจการ — ข้อมูลบาร์ทุกตาราง · ยอดลงบัญชีบาร์ · ค่าตั้งบาร์ · เลขบิลบาร์ถัดไป ไม่ขยับ\n");
    } else {
      failed++;
      console.log("\n❌ ไม่เหมือนเดิม — หยุด แล้วส่งข้อความนี้ให้ Claude ดู:");
      for (const t of new Set([...Object.keys(before.data), ...Object.keys(snap.data)])) {
        const x = before.data[t] ?? {};
        const y = (snap.data as Record<string, Record<string, unknown>>)[t] ?? {};
        for (const k of new Set([...Object.keys(x), ...Object.keys(y)])) {
          if (JSON.stringify(x[k]) !== JSON.stringify(y[k])) console.log(`   · ${t} · ${k}`);
        }
      }
    }
  }
  if (failed) process.exit(1);
}

main().catch((e) => {
  console.error("\n❌", e instanceof Error ? e.message : e);
  process.exit(1);
});
