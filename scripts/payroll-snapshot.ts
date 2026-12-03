/**
 * payroll-snapshot — ลายนิ้วมือ "ข้อมูลเงินเดือนทุกตาราง + ยอดที่ลงบัญชีของเงินเดือน + ค่าตั้งเงินเดือน + ใบ 50ทวิ พนักงาน"
 * (D192 · ทาง Y เฟส 5 · อ่านอย่างเดียว)
 *
 * ใช้พิสูจน์ว่าลง migration 0121 แล้ว **ข้อมูลเงินเดือน + ยอดลงบัญชีของ DB เดิมเหมือนก่อนเฟสเป๊ะ**:
 *   ก่อนลง:  npx tsx scripts/payroll-snapshot.ts --env=.env.local.production-backup --precheck --out=D:/insep-erp-backup/payroll-before-owner.json
 *   หลังลง:  npx tsx scripts/payroll-snapshot.ts --env=.env.local.production-backup --verify-bound --out=D:/insep-erp-backup/payroll-after-owner.json --compare=D:/insep-erp-backup/payroll-before-owner.json
 *   ควรเห็น: "✅ เหมือนกันทุก tenant" + "✅ … ผูกกิจการเงินเดือนเดิมครบ" — ถ้าขึ้น ❌ = หยุด ส่งผลให้ Claude ดู
 *
 * --precheck     = ตรวจชุดเดียวกับด่านข้อ 0 ใน 0121 (ไม่ผ่าน = หยุด · 0121 มีด่านเดียวกันในตัว)
 * --verify-bound = หลังลง: ค่าตั้งเงินเดือน 6 kind + กติกา 4 ตาราง ทุกแถวผูก "กิจการเงินเดือนเดิม" (ไม่มีค่ากลางเหลือ)
 *
 * "กิจการเงินเดือนเดิม" ต่อ tenant (ตรงกับ _mig0121_pay ใน 0121):
 *   payroll_entity ที่ตั้งไว้ → กิจการของงวดเดิม → กิจการของพนักงานเดิม → กิจการหลัก → กิจการแรกตามรหัส
 *
 * ★ เก็บแค่ "จำนวน + ผลรวม + แฮช" (ไม่เก็บข้อมูลดิบ — ข้อมูลเงินเดือนอ่อนไหวที่สุดในระบบ) · ไฟล์ผลลัพธ์เก็บนอก repo
 * ★ คอลัมน์ entity_id ที่ 0121 **เติมใหม่** (payroll_items + กติกา 4 ตาราง) ไม่นับในแฮช — นอกนั้นทุกคอลัมน์ต้องเหมือนเดิม
 *   (พนักงาน/งวด มี entity_id อยู่แล้ว ⇒ นับด้วย = พิสูจน์ว่าไม่มีแถวไหนย้ายกิจการ)
 * ★ เรียงแถวเองก่อนแฮช (บทเรียน D190) · อ่านทีละหน้าเรียงด้วยคีย์ครบ
 * 🚨 ใช้ service role (ต้องเห็นทุกแถว) · อ่านอย่างเดียว ไม่มีคำสั่งเขียนสักบรรทัด
 * 🪤 ข้าม tenant ทดสอบที่ค้างจาก test:tenant (slug zz-test-*) — ตรงกับด่านใน 0121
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

/** ตารางเงินเดือน → คีย์ (ไม่รวม tenant_id) · drop = คอลัมน์ที่ 0121 เติมใหม่ (ไม่นับในแฮช) */
const PAY: Record<string, { pk: string[]; drop?: string[] }> = {
  employees: { pk: ["emp_id"] },
  payroll_periods: { pk: ["period_id"] },
  payroll_items: { pk: ["period_id", "emp_id"], drop: ["entity_id"] },
  pay_inputs: { pk: ["code"], drop: ["entity_id"] },
  pay_components: { pk: ["code"], drop: ["entity_id"] },
  pay_variables: { pk: ["code"], drop: ["entity_id"] },
  pay_post_legs: { pk: ["code"], drop: ["entity_id"] },
  pay_rates: { pk: ["effective_from"] },
};
/** ค่าตั้งเงินเดือนที่ 0121 ย้ายไปผูกกิจการ (ฝาแฝด PAYROLL_SETTING_KINDS — payroll_entity ไม่อยู่ในนี้) */
const PAY_KINDS = [
  "payroll_pay_account", "payroll_sso_account", "payroll_wht_account",
  "payroll_hours_per_day", "payroll_rounding", "pay_group",
];
/** ตารางกติกาที่ 0121 เติม entity_id ให้ */
const RULES = ["pay_inputs", "pay_components", "pay_variables", "pay_post_legs"];

async function realTenants(db: SupabaseClient): Promise<Set<string>> {
  const ts = await readAll(db, "tenants", "id, slug", ["id"]);
  return new Set(ts.filter((t) => !String(t.slug ?? "").startsWith("zz-test-")).map((t) => String(t.id)));
}

const omit = (r: Row, drop: string[] = []) => {
  const o: Row = { ...r };
  for (const k of drop) delete o[k];
  return o;
};

async function snapshot(db: SupabaseClient) {
  const real = await realTenants(db);
  // ★ ข้าม tenant ที่ไม่มีกิจการเลย (tenant ระบบ platform/default) — 0121 ข้อ B0 ลบสูตรวันทำงานตั้งต้นของพวกนี้
  //   (ไม่มีผลกับตัวเลข · tenant ไม่มีกิจการทำเงินเดือนไม่ได้) · แถวแบบอื่นของ tenant แบบนี้ = --precheck หยุด
  const withEnt = new Set((await readAll(db, "entities", "tenant_id, entity_id", ["tenant_id", "entity_id"])).map((e) => String(e.tenant_id)));
  const out: Record<string, unknown> = {};
  for (const t of [...real].filter((x) => withEnt.has(x)).sort()) {
    const per: Record<string, unknown> = {};
    // 1) ทุกตารางเงินเดือน ทุกคอลัมน์ (ยกเว้นคอลัมน์ที่ 0121 เติม)
    let any = 0;
    for (const [tb, { pk, drop }] of Object.entries(PAY)) {
      const rows = await readAll(db, tb, "*", pk, { tenant_id: t });
      any += rows.length;
      per[tb] = { n: rows.length, h: hash(rows.map((r) => JSON.stringify(omit(r, drop))).sort()) };
    }
    // 2) ยอดที่ลงบัญชีจากเงินเดือน (บิลบัญชี source = payroll) ต่อกิจการ ต่อเดือน ต่อสถานะ
    const tx = await readAll(
      db, "transactions",
      "tx_id, entity_id, transaction_date, payment_date, type, status, account_name, category, contact_name, description, amount_after_discount, net_amount, idempotency_key",
      ["tx_id"], { tenant_id: t, source: "payroll" },
    );
    any += tx.length;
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
        net: num(rs.reduce((s, r) => s + num(r.net_amount), 0)),
        h: hash(rs.map((r) => JSON.stringify(r)).sort()),
      };
    }
    per.payroll_transactions = posted;
    // 3) ค่าตั้งเงินเดือน — ค่า (ไม่สนว่าผูกกิจการไหน · 0121 ย้ายการผูกโดยค่าไม่เปลี่ยน) + payroll_entity เดิม
    const st = await readAll(db, "app_settings", "kind, value, sort", ["kind", "id"], { tenant_id: t });
    per.payroll_settings = hash(
      st.filter((r) => PAY_KINDS.includes(String(r.kind)) || r.kind === "payroll_entity")
        .map((r) => `${r.kind}=${r.value}#${r.sort}`).sort(),
    );
    // 4) ใบ 50ทวิ ของพนักงาน (ออกในนามกิจการของงวด — ต้องไม่ขยับ)
    const wc = await readAll(db, "wht_certificates", "*", ["doc_no"], { tenant_id: t });
    const empCerts = wc.filter((r) => r.emp_id != null);
    per.emp_wht = { n: empCerts.length, h: hash(empCerts.map((r) => JSON.stringify(r)).sort()) };
    // 5) บันทึกการลงบัญชีเงินเดือน (integration_log) — 0121 ไม่แตะแถวเดิม
    const il = await readAll(db, "integration_log", "id, action, idempotency_key, status", ["id"], { tenant_id: t });
    const pl = il.filter((r) => String(r.action ?? "").startsWith("POST_PAYROLL"));
    per.payroll_log = { n: pl.length, h: hash(pl.map((r) => JSON.stringify(r)).sort()) };
    if (any > 0 || pl.length > 0) out[t] = per;
  }
  return out;
}

/** "กิจการเงินเดือนเดิม" ต่อ tenant — ตรงกับ _mig0121_pay ใน 0121 */
function payEntityOf(
  t: string,
  st: Row[],
  periods: Row[],
  emps: Row[],
  ents: Row[],
): string {
  const pe = String(st.find((r) => r.tenant_id === t && r.kind === "payroll_entity" && String(r.value ?? "").trim())?.value ?? "").trim();
  if (pe) return pe;
  const minOf = (rows: Row[]) => rows.filter((r) => r.tenant_id === t).map((r) => String(r.entity_id)).sort()[0];
  return (
    minOf(periods) ||
    minOf(emps) ||
    String((ents.find((e) => e.tenant_id === t && e.is_default) ?? ents.filter((e) => e.tenant_id === t).sort((a, b) => String(a.entity_id).localeCompare(String(b.entity_id)))[0])?.entity_id ?? "")
  );
}

async function loadBasics(db: SupabaseClient) {
  const real = await realTenants(db);
  const keep = (rows: Row[]) => rows.filter((r) => real.has(String(r.tenant_id)));
  const ents = keep(await readAll(db, "entities", "tenant_id, entity_id, is_default", ["tenant_id", "entity_id"]));
  const st = keep(await readAll(db, "app_settings", "tenant_id, kind, value, entity_id", ["tenant_id", "kind", "id"]));
  const periods = keep(await readAll(db, "payroll_periods", "tenant_id, entity_id, period_id, post_state", ["tenant_id", "period_id"]));
  const emps = keep(await readAll(db, "employees", "tenant_id, entity_id, emp_id", ["tenant_id", "emp_id"]));
  return { real, ents, st, periods, emps };
}

/** ด่านข้อ 0 ของ 0121 (อ่านอย่างเดียว) + ข้อมูลประกอบ */
async function precheck(db: SupabaseClient) {
  const { real, ents, st, periods, emps } = await loadBasics(db);
  const items = (await readAll(db, "payroll_items", "tenant_id, period_id, emp_id", ["tenant_id", "period_id", "emp_id"]))
    .filter((r) => real.has(String(r.tenant_id)));
  const hard: Record<string, number> = {};
  const info: Record<string, string | number> = {};

  // 0.1 payroll_entity ต้องชี้กิจการที่มีจริง
  hard["payroll_entity ชี้กิจการที่ไม่มีอยู่"] = st.filter(
    (r) => r.kind === "payroll_entity" && String(r.value ?? "").trim() &&
      !ents.some((e) => e.tenant_id === r.tenant_id && e.entity_id === String(r.value).trim()),
  ).length;
  // 0.2 งวดทุกงวดอยู่ "กิจการเงินเดือนเดิม" (ไม่งั้นไม่รู้ว่ากติกา/ค่าตั้งเดิมเป็นของกิจการไหน)
  let offPeriod = 0;
  for (const p of periods) {
    if (p.entity_id !== payEntityOf(String(p.tenant_id), st, periods, emps, ents)) offPeriod++;
  }
  hard["งวดที่ไม่ได้อยู่กิจการเงินเดือนเดิม (หรือ payroll_entity ≠ กิจการของงวด)"] = offPeriod;
  // 0.3 บรรทัดงวดต้องเป็นพนักงานของกิจการเดียวกับงวด (FK ใหม่บังคับ)
  const pEnt = new Map(periods.map((p) => [`${p.tenant_id}|${p.period_id}`, String(p.entity_id)]));
  const eEnt = new Map(emps.map((e) => [`${e.tenant_id}|${e.emp_id}`, String(e.entity_id)]));
  hard["บรรทัดงวดที่พนักงานอยู่คนละกิจการกับงวด"] = items.filter(
    (i) => pEnt.get(`${i.tenant_id}|${i.period_id}`) !== eEnt.get(`${i.tenant_id}|${i.emp_id}`),
  ).length;
  // 0.4 บิลที่งวดลงบัญชีไว้ (post_state.txIds) ต้องอยู่กิจการเดียวกับงวด (ถอนการลงบัญชีหลัง 0121 ตามกิจการของงวด)
  const txIds: { t: string; id: string; e: string }[] = [];
  for (const p of periods) {
    for (const leg of Object.values((p.post_state ?? {}) as Record<string, { txIds?: string[] }>)) {
      for (const id of leg?.txIds ?? []) txIds.push({ t: String(p.tenant_id), id, e: String(p.entity_id) });
    }
  }
  const tx = (await readAll(db, "transactions", "tenant_id, tx_id, entity_id", ["tenant_id", "tx_id"], { source: "payroll" }))
    .filter((r) => real.has(String(r.tenant_id)));
  const txEnt = new Map(tx.map((r) => [`${r.tenant_id}|${r.tx_id}`, String(r.entity_id)]));
  hard["บิลที่งวดลงบัญชีไว้ อยู่คนละกิจการกับงวด"] = txIds.filter((x) => {
    const e = txEnt.get(`${x.t}|${x.id}`);
    return e !== undefined && e !== x.e;
  }).length;

  // 0.5 tenant ที่ไม่มีกิจการเลย ต้องไม่มีกติกา/ค่าตั้งเงินเดือน — ยกเว้นสูตรวันทำงานตั้งต้น (0121 ข้อ B0 ลบทิ้ง)
  const hasEnt = new Set(ents.map((e) => String(e.tenant_id)));
  const isDefaultRule = (r: Row) =>
    r.work_days_for != null && r.source === "work_days_std" && JSON.stringify(r.steps ?? []) === "[]";
  let noEntRows = 0;
  let defaultRules = 0;
  for (const tb of RULES) {
    const rows = (await readAll(db, tb, tb === "pay_variables" ? "tenant_id, code, work_days_for, source, steps" : "tenant_id, code", ["tenant_id", "code"]))
      .filter((r) => real.has(String(r.tenant_id)) && !hasEnt.has(String(r.tenant_id)));
    for (const r of rows) {
      if (tb === "pay_variables" && isDefaultRule(r)) defaultRules++;
      else noEntRows++;
    }
  }
  noEntRows += st.filter((r) => PAY_KINDS.includes(String(r.kind)) && !hasEnt.has(String(r.tenant_id))).length;
  hard["กติกา/ค่าตั้งเงินเดือนของ tenant ที่ไม่มีกิจการ (นอกจากสูตรวันทำงานตั้งต้น)"] = noEntRows;
  info["สูตรวันทำงานตั้งต้นของ tenant ที่ไม่มีกิจการ ที่ 0121 จะลบ (ไม่มีผลกับตัวเลข)"] = defaultRules;

  // ข้อมูลประกอบ
  const tenants = new Set([...periods, ...emps].map((r) => String(r.tenant_id)));
  for (const r of st.filter((r) => PAY_KINDS.includes(String(r.kind)) || r.kind === "payroll_entity")) tenants.add(String(r.tenant_id));
  for (const t of [...tenants].sort()) {
    const pe = payEntityOf(t, st, periods, emps, ents);
    const elsewhere = emps.filter((e) => e.tenant_id === t && e.entity_id !== pe).length;
    info[`${t.slice(0, 8)}… กิจการเงินเดือนเดิม`] =
      `${pe} · งวด ${periods.filter((p) => p.tenant_id === t).length} · พนักงาน ${emps.filter((e) => e.tenant_id === t).length}` +
      (elsewhere ? ` (อยู่กิจการอื่น ${elsewhere} คน — หลังเฟสนี้จะเห็นเมื่อเลือกกิจการนั้น)` : "") +
      ` · payroll_entity=${String(st.find((r) => r.tenant_id === t && r.kind === "payroll_entity")?.value ?? "(ไม่ได้ตั้ง)")}`;
  }
  info["ค่าตั้งเงินเดือน (ค่ากลาง) ที่ 0121 จะย้ายไปผูกกิจการ"] = st.filter((r) => PAY_KINDS.includes(String(r.kind)) && r.entity_id == null).length;
  info["ค่าตั้งเงินเดือนที่ผูกกิจการอยู่แล้ว (ก่อนลงต้องเป็น 0)"] = st.filter((r) => PAY_KINDS.includes(String(r.kind)) && r.entity_id != null).length;
  info["บิลที่งวดลงบัญชีไว้ (post_state)"] = txIds.length;
  return { hard, info };
}

/** หลังลง: ค่าตั้งเงินเดือน + กติกา 4 ตาราง ทุกแถวผูก "กิจการเงินเดือนเดิม" · ไม่มีค่ากลางเหลือ */
async function verifyBound(db: SupabaseClient): Promise<number> {
  const { real, ents, st, periods, emps } = await loadBasics(db);
  let bad = 0;
  let ok = 0;
  const check = (label: string, t: string, got: unknown) => {
    const want = payEntityOf(t, st, periods, emps, ents);
    if (got === want) ok++;
    else {
      bad++;
      console.log(`   ❌ ${t.slice(0, 8)}… ${label} ผูก ${got ?? "(ค่ากลาง)"} — ควรเป็น ${want}`);
    }
  };
  for (const r of st.filter((r) => PAY_KINDS.includes(String(r.kind)))) check(String(r.kind), String(r.tenant_id), r.entity_id);
  for (const tb of RULES) {
    const rows = (await readAll(db, tb, "tenant_id, entity_id, code", ["tenant_id", "code"])).filter((r) => real.has(String(r.tenant_id)));
    for (const r of rows) check(`${tb}.${r.code}`, String(r.tenant_id), r.entity_id);
  }
  const items = (await readAll(db, "payroll_items", "tenant_id, entity_id, period_id, emp_id", ["tenant_id", "period_id", "emp_id"]))
    .filter((r) => real.has(String(r.tenant_id)));
  const pEnt = new Map(periods.map((p) => [`${p.tenant_id}|${p.period_id}`, String(p.entity_id)]));
  for (const i of items) {
    if (i.entity_id === pEnt.get(`${i.tenant_id}|${i.period_id}`)) ok++;
    else {
      bad++;
      console.log(`   ❌ บรรทัดงวด ${i.period_id}/${i.emp_id} กิจการ ${i.entity_id} ≠ กิจการของงวด`);
    }
  }
  console.log(`   ${bad === 0 ? "✅" : "❌"} ค่าตั้ง/กติกา/บรรทัดงวด ผูกกิจการเงินเดือนเดิมครบ ${ok} แถว · ผิด ${bad}`);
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
  console.log(`\n🔎 ลายนิ้วมือข้อมูลเงินเดือน + ยอดลงบัญชีเงินเดือน + ค่าตั้ง + 50ทวิ พนักงาน — project ${ref}`);
  const db = createClient(url, key, { auth: { persistSession: false } });

  if (hasFlag("precheck")) {
    const c = await precheck(db);
    let bad = 0;
    for (const [k, n] of Object.entries(c.hard)) {
      console.log(`   ${n === 0 ? "✓" : "❌"} ${k}: ${n}`);
      bad += n;
    }
    for (const [k, n] of Object.entries(c.info)) console.log(`   ℹ️ ${k}: ${n}`);
    if (bad > 0) {
      console.log("\n❌ ข้อมูลเดิมไม่ตรงสมมติฐานของ 0121 — ห้ามลง · ส่งผลนี้ให้ Claude ดู\n");
      process.exit(1);
    }
    console.log(`   ✅ ตรวจก่อนลง 0121 ผ่านครบ ${Object.keys(c.hard).length} ข้อ`);
  }

  let failed = 0;
  if (hasFlag("verify-bound")) failed += await verifyBound(db);

  const snap = { project_ref: ref, taken_at: new Date().toISOString(), data: await snapshot(db) };
  writeFileSync(outFile, JSON.stringify(snap, null, 1), "utf8");
  console.log(`   เขียน ${outFile} · ${Object.keys(snap.data).length} tenant ที่มีข้อมูลเงินเดือน`);

  const cmp = argOf("compare");
  if (cmp) {
    const before = JSON.parse(readFileSync(cmp, "utf8"));
    if (before.project_ref !== ref) throw new Error(`เทียบคนละ project (${before.project_ref} ≠ ${ref})`);
    if (JSON.stringify(before.data) === JSON.stringify(snap.data)) {
      console.log("\n✅ เหมือนกันทุก tenant — ข้อมูลเงินเดือนทุกตาราง · ยอดลงบัญชี · ค่าตั้ง · 50ทวิ พนักงาน · บันทึกการลงบัญชี ไม่ขยับ\n");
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
