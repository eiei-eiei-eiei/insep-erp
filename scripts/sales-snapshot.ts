/**
 * sales-snapshot — ลายนิ้วมือ "ข้อมูลขาย + ข้อมูลขาเข้า ภพ.30 + เลขเอกสารขายถัดไป" ทุกกิจการ (D190 · อ่านอย่างเดียว)
 *
 * ใช้พิสูจน์ว่าลง migration 0118 แล้ว **ตัวเลขเอกสารขาย/ภพ.30 ของ DB เดิมเหมือนก่อนเฟสเป๊ะ**:
 *   ก่อนลง:  npx tsx scripts/sales-snapshot.ts --env=.env.local.production-backup --precheck --out=D:/insep-erp-backup/sales-before-owner.json
 *   หลังลง:  npx tsx scripts/sales-snapshot.ts --env=.env.local.production-backup --out=D:/insep-erp-backup/sales-after-owner.json --compare=D:/insep-erp-backup/sales-before-owner.json
 *   ควรเห็น: "✅ เหมือนกันทุกกิจการ" — ถ้าขึ้น ❌ = หยุด ส่งผลให้ Claude ดู
 *
 * --precheck = ตรวจแบบ supabase/checks/2026-12-02_entity_phase3_precheck.sql (ไม่ผ่าน = หยุด · 0118 มีด่านเดียวกันในตัว)
 *
 * ★ เก็บแค่ "จำนวน + ผลรวม + แฮช" (ไม่เก็บข้อมูลดิบ) · ไฟล์ผลลัพธ์เก็บนอก repo
 * ★ เลขถัดไป: ถามจาก fn_doc_cfg_get + fn_doc_peek (ตัวเดียวกับตอนออกเลขจริง) ด้วยกิจการหลักของแต่ละ tenant
 *   (ก่อน 0118 รูปแบบเลขขายอยู่ใต้ sales_doc_entity → … → กิจการหลัก — precheck ยืนยันว่าเป็นตัวเดียวกัน)
 * 🚨 ใช้ service role (ต้องเห็นทุกแถว) · อ่านอย่างเดียว ไม่มีคำสั่งเขียนสักบรรทัด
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

async function readAll(db: SupabaseClient, table: string, cols: string, order: string, f: Record<string, unknown> = {}): Promise<Row[]> {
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

const hash = (rows: unknown) => createHash("sha256").update(JSON.stringify(rows)).digest("hex").slice(0, 16);
const num = (v: unknown) => Math.round((Number(v) || 0) * 100) / 100;

/** ตารางขาย → คอลัมน์ที่เอกสาร/ยอดอ่าน (ไม่รวม entity_id — ตารางลูกเพิ่งได้คอลัมน์นี้ใน 0118) */
const SALES: Record<string, { cols: string; order: string }> = {
  sales_orders: {
    cols: "qu_no, order_no, status, customer_id, sub_total, discount, sub_discount, vat_amount, grand_total, deposit, outstanding_balance, net_payable, wht_amount, inv_no, tax_no1, tax_no2, rcpt_no1, rcpt_no2, dep_inv_no, qu_rev",
    order: "qu_no",
  },
  sales_order_items: { cols: "qu_no, item_name, qty, price", order: "id" },
  sales_payments: { cols: "qu_no, seq, label, amount, method, doc_no, tx_id, installment_seq", order: "qu_no" },
  sales_installments: { cols: "qu_no, seq, label, amount, inv_no, ship_point", order: "qu_no" },
  sales_credit_notes: { cols: "cn_no, qu_no, entity_id, diff_value, vat_amount, total_amount, refund_amount", order: "cn_no" },
  sale_menu: { cols: "menu_name, price, category, product_id, multiplier, entity_id", order: "menu_name" },
  warehouse_stock: { cols: "item_code, qty, entity_id", order: "item_code" },
  stock_moves: { cols: "id, item_code, action, qty, qty_after, ref_no, entity_id", order: "id" },
};
const SALES_DOC_TYPES = ["sales_qu", "sales_ord", "sales_inv", "sales_tax", "sales_rcpt", "sales_cn"];

async function snapshot(db: SupabaseClient) {
  const ents = await readAll(db, "entities", "tenant_id, entity_id, is_default", "entity_id");
  const tenants = [...new Set(ents.map((e) => String(e.tenant_id)))].sort();
  const out: Record<string, unknown> = {};
  for (const t of tenants) {
    const mine = ents.filter((e) => e.tenant_id === t);
    const main = String((mine.find((e) => e.is_default) ?? mine[0]).entity_id);
    const per: Record<string, unknown> = { main };
    // 1) ตารางขาย (ทั้ง tenant — ข้อมูลเดิมทุกแถวอยู่กิจการหลัก)
    for (const [tb, s] of Object.entries(SALES)) {
      const rows = await readAll(db, tb, s.cols, s.order, { tenant_id: t });
      // ★ เรียงแถวเองก่อนแฮช — order จาก DB ด้วยคอลัมน์เดียว (เช่น qu_no) ลำดับแถวที่ค่าเท่ากันสลับได้
      //   รุ่นแรกฟ้อง sales_installments "ไม่เหมือนเดิม" ทั้งที่ข้อมูลเหมือนกันทุกแถว (เทียบไฟล์สำรองด้วย sales-vs-backup.ts)
      per[tb] = { n: rows.length, h: hash(rows.map((r) => JSON.stringify(r)).sort()) };
    }
    // 2) ข้อมูลขาเข้า ภพ.30: บิลรายรับ/ลดหนี้ขาย/รายจ่าย ต่อกิจการ ต่อเดือน (ยอดก่อน VAT + VAT + แฮช)
    const tx = await readAll(
      db, "transactions",
      "tx_id, entity_id, transaction_date, type, status, ap_ar_status, amount_after_discount, vat_amount, net_amount, tax_invoice_no, tax_invoice_date, account_name",
      "tx_id", { tenant_id: t },
    );
    const vat: Record<string, { n: number; pre: number; vat: number; h: string }> = {};
    const groups = new Map<string, Row[]>();
    for (const r of tx) {
      const k = `${r.entity_id}|${String(r.transaction_date ?? "").slice(0, 7)}|${r.type}`;
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k)!.push(r);
    }
    for (const [k, rs] of [...groups].sort()) {
      vat[k] = {
        n: rs.length,
        pre: num(rs.reduce((s, r) => s + num(r.amount_after_discount), 0)),
        vat: num(rs.reduce((s, r) => s + num(r.vat_amount), 0)),
        h: hash(rs),
      };
    }
    per.transactions = vat;
    // 3) ค่าตั้งขาย (ค่า — ไม่สนว่าผูกกิจการหรือไม่ · 0118 ย้ายไปกิจการหลักโดยค่าไม่เปลี่ยน)
    const st = await readAll(db, "app_settings", "kind, value", "kind", { tenant_id: t });
    per.settings = hash(
      st.filter((r) => ["sales_revenue_account", "sales_cash_account", "pos_walkin_contact", "income_cat", "doc_date_format"].includes(String(r.kind)))
        .map((r) => `${r.kind}=${r.value}`).sort(),
    );
    // 4) เลขเอกสารขายถัดไปของกิจการหลัก (วันนี้) — ต้องเหมือนเดิมทุกตัวอักษร
    const today = new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);
    const next: Record<string, string> = {};
    for (const dt of SALES_DOC_TYPES) {
      const cfg = await db.rpc("fn_doc_cfg_get", { p_tenant: t, p_type: dt, p_entity: main });
      if (cfg.error) throw new Error(`fn_doc_cfg_get ${dt}: ${cfg.error.message}`);
      const c = cfg.data as Record<string, unknown>;
      const peek = await db.rpc("fn_doc_peek", {
        p_tenant: t, p_type: dt, p_entity: main, p_cfg: c, p_conf: Boolean(c.configured), p_date: today, p_seed_key: null,
      });
      if (peek.error) throw new Error(`fn_doc_peek ${dt}: ${peek.error.message}`);
      next[dt] = String((peek.data as Record<string, unknown>).next_no);
    }
    per.next_doc = next;
    out[t] = per;
  }
  return out;
}

/** ตรวจก่อนลง 0118 — ชุดเดียวกับ supabase/checks/2026-12-02_entity_phase3_precheck.sql (อ่านอย่างเดียว) */
async function precheck(db: SupabaseClient): Promise<{ hard: Record<string, number>; info: Record<string, number> }> {
  const ents = await readAll(db, "entities", "tenant_id, entity_id, is_default", "entity_id");
  const mainOf = new Map<string, string>();
  for (const e of ents) {
    const t = String(e.tenant_id);
    if (e.is_default || !mainOf.has(t)) mainOf.set(t, String(e.entity_id));
  }
  const st = await readAll(db, "app_settings", "tenant_id, kind, value", "kind");
  const off = (kind: string) =>
    st.filter((r) => r.kind === kind && String(r.value ?? "") !== "" && r.value !== mainOf.get(String(r.tenant_id))).length;
  const notMain = async (tb: string, cols: string) =>
    (await readAll(db, tb, cols, cols.split(",")[0].trim())).filter((r) => r.entity_id !== mainOf.get(String(r.tenant_id))).length;
  const orders = await readAll(db, "sales_orders", "qu_no, order_no, tenant_id, entity_id", "qu_no");
  const orderEnt = new Map(orders.map((o) => [`${o.tenant_id}|${o.qu_no}`, String(o.entity_id)]));
  const cns = await readAll(db, "sales_credit_notes", "cn_no, qu_no, tenant_id, entity_id", "cn_no");
  const dn = (await readAll(db, "doc_numbering", "tenant_id, entity_id, doc_type, prefix", "doc_type")).filter((r) => String(r.doc_type).startsWith("sales_"));
  let clash = 0;
  for (const a of dn) for (const b of dn) {
    if (a.tenant_id === b.tenant_id && String(a.entity_id) < String(b.entity_id) && String(a.prefix).toUpperCase() === String(b.prefix).toUpperCase()) clash++;
  }
  // บิลรายรับของออเดอร์ที่อยู่คนละกิจการกับออเดอร์ (ใบลดหนี้ใหม่จะลงกิจการของบิล แต่ FK บังคับกิจการเดียวกับออเดอร์)
  const tx = await readAll(db, "transactions", "tx_id, tenant_id, entity_id, idempotency_key, source", "tx_id", { source: "sales" });
  const refEnt = new Map<string, string>();
  for (const o of orders) refEnt.set(`${o.tenant_id}|${o.order_no || o.qu_no}`, String(o.entity_id));
  const txOff = tx.filter((r) => {
    const k = String(r.idempotency_key ?? "").replace(/-balance$/, "").replace(/^CN:/, "");
    const e = refEnt.get(`${r.tenant_id}|${k}`);
    return e !== undefined && e !== r.entity_id;
  }).length;
  const revEnt = new Set(st.filter((r) => r.kind === "sales_revenue_entity" && r.value).map((r) => String(r.tenant_id)));
  const revAcc = new Set(st.filter((r) => r.kind === "sales_revenue_account" && r.value).map((r) => String(r.tenant_id)));
  return {
    hard: {
      "sales_doc_entity ≠ กิจการหลัก": off("sales_doc_entity"),
      "sales_revenue_entity ≠ กิจการหลัก": off("sales_revenue_entity"),
      "ใบลดหนี้อยู่คนละกิจการกับออเดอร์": cns.filter((c) => orderEnt.get(`${c.tenant_id}|${c.qu_no}`) !== c.entity_id).length,
      "ตัวนำหน้าเลขขายซ้ำข้ามกิจการ": clash,
      "ออเดอร์ไม่อยู่กิจการหลัก": orders.filter((o) => o.entity_id !== mainOf.get(String(o.tenant_id))).length,
      "เมนูขายไม่อยู่กิจการหลัก": await notMain("sale_menu", "menu_name, tenant_id, entity_id"),
      "สต็อกคลังไม่อยู่กิจการหลัก": await notMain("warehouse_stock", "item_code, tenant_id, entity_id"),
      "บิลรายรับขายอยู่คนละกิจการกับออเดอร์": txOff,
    },
    info: {
      "tenant ที่ตั้งกิจการรับรายได้แต่ไม่ตั้งบัญชี (หลัง 0118 กดรับเงินไม่ได้จนตั้งบัญชี)": [...revEnt].filter((t) => !revAcc.has(t)).length,
      "ค่าตั้งขายที่จะย้ายไปผูกกิจการหลัก": st.filter((r) => ["sales_revenue_account", "sales_cash_account", "pos_walkin_contact"].includes(String(r.kind))).length,
    },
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
  console.log(`\n🔎 ลายนิ้วมือข้อมูลขาย + ภพ.30 + เลขขายถัดไป — project ${ref}`);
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
      console.log("\n❌ ข้อมูลเดิมไม่ตรงสมมติฐานของ 0118 — ห้ามลง · ส่งผลนี้ให้ Claude ดู\n");
      process.exit(1);
    }
    console.log(`   ✅ ตรวจก่อนลง 0118 ผ่านครบ ${Object.keys(c.hard).length} ข้อ`);
  }

  const snap = { project_ref: ref, taken_at: new Date().toISOString(), data: await snapshot(db) };
  writeFileSync(outFile, JSON.stringify(snap, null, 1), "utf8");
  console.log(`   เขียน ${outFile} · ${Object.keys(snap.data).length} tenant`);

  const cmp = argOf("compare");
  if (!cmp) return;
  const before = JSON.parse(readFileSync(cmp, "utf8"));
  if (before.project_ref !== ref) throw new Error(`เทียบคนละ project (${before.project_ref} ≠ ${ref})`);
  if (JSON.stringify(before.data) === JSON.stringify(snap.data)) {
    console.log("\n✅ เหมือนกันทุกกิจการ — ข้อมูลขาย · ขาเข้า ภพ.30 · เลขเอกสารขายถัดไป ไม่ขยับ\n");
    return;
  }
  console.log("\n❌ ไม่เหมือนเดิม — หยุด แล้วส่งข้อความนี้ให้ Claude ดู:");
  for (const t of new Set([...Object.keys(before.data), ...Object.keys(snap.data)])) {
    const x = before.data[t] ?? {};
    const y = (snap.data as Record<string, Record<string, unknown>>)[t] ?? {};
    for (const k of new Set([...Object.keys(x), ...Object.keys(y)])) {
      if (JSON.stringify(x[k]) !== JSON.stringify(y[k])) console.log(`   · ${t} · ${k}`);
    }
  }
  process.exit(1);
}

main().catch((e) => {
  console.error("\n❌", e instanceof Error ? e.message : e);
  process.exit(1);
});
