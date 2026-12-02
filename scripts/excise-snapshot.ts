/**
 * excise-snapshot — ลายนิ้วมือ "ข้อมูลที่ฟอร์ม ภส. อ่าน" ทุกเดือน ทุกกิจการ (D189 · อ่านอย่างเดียว)
 *
 * ใช้พิสูจน์ว่าลง migration แล้ว **ตัวเลข ภส. ทุกเดือนเหมือนเดิมเป๊ะ**:
 *   ก่อนลง:  npx tsx scripts/excise-snapshot.ts --env=.env.local --precheck --out=D:/insep-erp-backup/excise-before.json
 *            (--precheck = ตรวจ 7 ข้อแบบ supabase/checks/2026-12-02_entity_phase2_precheck.sql ด้วย · ไม่ผ่าน = หยุด)
 *   หลังลง:  npx tsx scripts/excise-snapshot.ts --env=.env.local --out=D:/insep-erp-backup/excise-after.json --compare=D:/insep-erp-backup/excise-before.json
 *   ควรเห็น: "✅ เหมือนกันทุกเดือน ทุกกิจการ" — ถ้าขึ้น ❌ = หยุด ส่งผลให้ Claude ดู
 *
 * ★ อ่านเหมือนที่ฟอร์มอ่าน (app/(app)/production/excise-data.ts): log_* กรองกิจการ · log_product ตัด excise_hidden ·
 *   ทะเบียน วัตถุดิบ/สินค้า/ภาชนะ ของกิจการนั้น — แล้วสรุปเป็น "ผลรวมต่อเดือน + แฮชของแถว" (ไม่เก็บข้อมูลดิบ)
 * ★ สูตรฟอร์มไม่ได้แตะ (golden เดิมผ่าน) ⇒ ข้อมูลขาเข้าเหมือนเดิม = ฟอร์มเหมือนเดิม
 * 🚨 ใช้ service role (ต้องเห็นทุกแถว) · ไฟล์ผลลัพธ์ไม่มีข้อมูลดิบ แต่เก็บนอก repo อยู่ดี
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

/** ตาราง → คอลัมน์ที่ฟอร์มอ่าน (ตรงกับ excise-data.ts) + คอลัมน์วันที่ไว้แบ่งเดือน */
const LOGS: Record<string, { cols: string; date: string; hiddenFilter?: boolean }> = {
  log_material: { cols: "doc_date, trans_type, material_id, amount, doc_ref", date: "doc_date" },
  log_ferment: { cols: "ferment_date, product_name, batch, container_qty, material_amounts, container_id", date: "ferment_date" },
  log_distill: { cols: "distill_date, product_name, batch, vol, abv", date: "distill_date" },
  log_dilute: { cols: "dilute_date, product_name, start_vol, final_vol, final_abv, redistill_lot, note", date: "dilute_date" },
  log_ferment_draw: { cols: "draw_date, product_name, batch, vol, abv, adjust_date, water, final_vol, final_abv, note", date: "draw_date" },
  log_product: { cols: "doc_date, trans_type, product_id, amount, note", date: "doc_date", hiddenFilter: true },
};
const MASTERS: Record<string, string> = {
  materials: "material_id, name, unit",
  products: "product_id, name, degree, bottle_size_l, liquor_type, liquor_kind",
  containers: "container_id, capacity_l",
};
const PAGE = 1000;
type Row = Record<string, unknown>;

async function readAll(db: SupabaseClient, table: string, cols: string, f: Record<string, unknown>, order: string): Promise<Row[]> {
  const rows: Row[] = [];
  for (let from = 0; ; from += PAGE) {
    let q = db.from(table).select(cols).order(order, { ascending: true }).range(from, from + PAGE - 1);
    for (const [k, v] of Object.entries(f)) q = q.eq(k, v as string);
    const { data, error } = await q;
    if (error) throw new Error(`${table}: ${error.message}`);
    rows.push(...((data ?? []) as unknown as Row[]));
    if (!data || data.length < PAGE) return rows;
  }
}

const hash = (rows: Row[]) => createHash("sha256").update(JSON.stringify(rows)).digest("hex").slice(0, 16);
const num = (v: unknown) => Math.round((Number(v) || 0) * 1e6) / 1e6;

async function snapshot(db: SupabaseClient) {
  const { data: ents, error } = await db.from("entities").select("tenant_id, entity_id").order("tenant_id").order("entity_id");
  if (error) throw new Error(`entities: ${error.message}`);
  const out: Record<string, unknown> = {};
  for (const e of ents ?? []) {
    const key = `${e.tenant_id}/${e.entity_id}`;
    const base = { tenant_id: e.tenant_id, entity_id: e.entity_id };
    const per: Record<string, unknown> = {};
    for (const [t, cols] of Object.entries(MASTERS)) {
      const rows = await readAll(db, t, cols, base, cols.split(",")[0].trim());
      per[t] = { n: rows.length, h: hash(rows) };
    }
    for (const [t, spec] of Object.entries(LOGS)) {
      const f = spec.hiddenFilter ? { ...base, excise_hidden: false } : base;
      const rows = await readAll(db, t, `id, ${spec.cols}`, f, "id");
      const months: Record<string, { n: number; sum: number; h: string }> = {};
      const byMonth = new Map<string, Row[]>();
      for (const r of rows) {
        const m = String(r[spec.date] ?? "").slice(0, 7);
        if (!byMonth.has(m)) byMonth.set(m, []);
        byMonth.get(m)!.push(r);
      }
      for (const [m, rs] of [...byMonth].sort()) {
        const amount = rs.reduce((s, r) => s + num(r.amount ?? r.vol ?? r.final_vol ?? r.start_vol), 0);
        months[m] = { n: rs.length, sum: num(amount), h: hash(rs.map(({ id: _id, ...x }) => x)) };
      }
      per[t] = months;
    }
    out[key] = per;
  }
  return out;
}

/**
 * ตรวจก่อนลง 0116 (ชุดเดียวกับ supabase/checks/2026-12-02_entity_phase2_precheck.sql — อ่านอย่างเดียว)
 * แถว log/สต็อก/เมนู/รอบ ที่ชี้ทะเบียน/ล็อต "คนละกิจการ" = FK 3 คอลัมน์ของ 0116 จะล้มทั้งไฟล์ ⇒ ต้อง 0 ทุกข้อ
 */
async function consistency(db: SupabaseClient): Promise<Record<string, number>> {
  const all = async (t: string, cols: string) => readAll(db, t, cols, {}, cols.split(",")[0].trim());
  const keyset = (rows: Row[], col: string) => new Set(rows.map((r) => `${r.tenant_id}|${r.entity_id}|${r[col]}`));
  const miss = (rows: Row[], col: string, set: Set<string>) =>
    rows.filter((r) => r[col] != null && !set.has(`${r.tenant_id}|${r.entity_id}|${r[col]}`)).length;
  const mats = keyset(await all("materials", "material_id, tenant_id, entity_id"), "material_id");
  const cons = keyset(await all("containers", "container_id, tenant_id, entity_id"), "container_id");
  const prods = keyset(await all("products", "product_id, tenant_id, entity_id"), "product_id");
  const lots = keyset(await all("log_redistill", "lot_no, tenant_id, entity_id"), "lot_no");
  const ents = new Set((await all("entities", "entity_id, tenant_id")).map((r) => `${r.tenant_id}|${r.entity_id}`));
  const draws = await all("log_ferment_draw", "id, tenant_id, entity_id");
  return {
    "log_material → วัตถุดิบคนละกิจการ": miss(await all("log_material", "id, tenant_id, entity_id, material_id"), "material_id", mats),
    "log_ferment → ภาชนะคนละกิจการ": miss(await all("log_ferment", "id, tenant_id, entity_id, container_id"), "container_id", cons),
    "log_product → สินค้าคนละกิจการ": miss(await all("log_product", "id, tenant_id, entity_id, product_id"), "product_id", prods),
    "stock_product → สินค้าคนละกิจการ": miss(await all("stock_product", "product_id, tenant_id, entity_id"), "product_id", prods),
    "sale_menu → สินค้าคนละกิจการ": miss(await all("sale_menu", "menu_name, tenant_id, entity_id, product_id"), "product_id", prods),
    "รอบกลั่นซ้ำ → ล็อตคนละกิจการ": miss(await all("log_redistill_round", "id, tenant_id, entity_id, lot_no"), "lot_no", lots),
    "log_ferment_draw → กิจการที่ไม่มีอยู่": draws.filter((r) => !ents.has(`${r.tenant_id}|${r.entity_id}`)).length,
  };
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
  console.log(`\n🔎 ลายนิ้วมือข้อมูลฟอร์ม ภส. — project ${ref}`);
  const db = createClient(url, key, { auth: { persistSession: false } });

  if (hasFlag("precheck")) {
    const c = await consistency(db);
    let bad = 0;
    for (const [k, n] of Object.entries(c)) {
      console.log(`   ${n === 0 ? "✓" : "❌"} ${k}: ${n}`);
      bad += n;
    }
    if (bad > 0) {
      console.log("\n❌ มีแถวชี้ข้ามกิจการ — ห้ามลง 0116 · ส่งผลนี้ให้ Claude ดู\n");
      process.exit(1);
    }
    console.log("   ✅ ตรวจก่อนลง 0116 ผ่านครบ 7 ข้อ");
  }

  const snap = { project_ref: ref, taken_at: new Date().toISOString(), data: await snapshot(db) };
  writeFileSync(outFile, JSON.stringify(snap, null, 1), "utf8");
  console.log(`   เขียน ${outFile} · ${Object.keys(snap.data).length} กิจการ`);

  const cmp = argOf("compare");
  if (!cmp) return;
  const before = JSON.parse(readFileSync(cmp, "utf8"));
  if (before.project_ref !== ref) throw new Error(`เทียบคนละ project (${before.project_ref} ≠ ${ref})`);
  const a = JSON.stringify(before.data);
  const b = JSON.stringify(snap.data);
  if (a === b) {
    console.log("\n✅ เหมือนกันทุกเดือน ทุกกิจการ — ข้อมูลที่ฟอร์ม ภส. อ่านไม่ขยับ\n");
    return;
  }
  console.log("\n❌ ไม่เหมือนเดิม — หยุด แล้วส่งข้อความนี้ให้ Claude ดู:");
  for (const k of new Set([...Object.keys(before.data), ...Object.keys(snap.data)])) {
    const x = JSON.stringify(before.data[k]);
    const y = JSON.stringify((snap.data as Record<string, unknown>)[k]);
    if (x !== y) console.log(`   · ${k}`);
  }
  process.exit(1);
}

main().catch((e) => {
  console.error("\n❌", e instanceof Error ? e.message : e);
  process.exit(1);
});
