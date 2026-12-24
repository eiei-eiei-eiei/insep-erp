/**
 * D234 — นับล่วงหน้าว่า "เติมย้อนหลัง" ของ migration 0139 จะเติมออเดอร์ที่ยกเลิกไปแล้วกี่ใบ (ก่อน --apply)
 *
 *   npx tsx scripts/d234-backfill-dryrun.ts <ไฟล์ env> [<ไฟล์ env> …]
 *
 * ★ อ่านอย่างเดียว (service role ผ่าน PostgREST) · พิมพ์แค่ตัวเลขรวมต่อ tenant + เหตุผล — ไม่พิมพ์ key/ข้อมูลลูกค้า
 * ★ ฝาแฝด fn_sales_cancel_backfill (0139) ทีละด่าน ลำดับเดียวกัน — ตัวจริงคือ NOTICE ตอนลง migration
 *   ("D234 backfill tenant …: เติม … · ไม่เติม …") ถ้าเลขต่างกัน ให้ยึด NOTICE (SQL เข้มกว่าเสมอ: ไม่ผ่าน = ไม่เติม)
 * ★ เวลา created_at เทียบเป็นสตริงตรงตัว (PostgREST จัดรูป timestamptz แบบเดียวกันทุกตาราง · ไม่ผ่าน Date ที่ตัดไมโครวินาที)
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { adminFromEnv, die } from "./lib/provision";

type Row = Record<string, unknown>;
type J = unknown;

/** = v_cols ใน fn_sales_cancel_backfill */
const COLS = [
  "status", "deposit", "outstanding_balance", "due_date", "inv_no", "tax_no1", "tax_no2",
  "rcpt_no1", "rcpt_no2", "doc_to_print", "next_status", "doc_date1", "doc_date2",
  "dep_inv_no", "dep_inv_date", "dep_inv_amount", "dep_due_date", "inv_paid_before",
];

/** ความเท่ากันแบบ jsonb: ลำดับคีย์ไม่สน · ตัวเลขเทียบค่า · คีย์ที่ไม่มี = null */
function jeq(a: J, b: J): boolean {
  const n = (x: J) => (x === undefined ? null : x);
  a = n(a); b = n(b);
  if (a === null || b === null) return a === b;
  if (typeof a === "number" || typeof b === "number") return typeof a === typeof b && Number(a) === Number(b);
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((x, i) => jeq(x, b[i]));
  }
  if (typeof a === "object" && typeof b === "object") {
    const ka = Object.keys(a as Row), kb = Object.keys(b as Row);
    return ka.length === kb.length && ka.every((k) => k in (b as Row) && jeq((a as Row)[k], (b as Row)[k]));
  }
  return a === b;
}

async function all(q: () => { range: (a: number, b: number) => PromiseLike<{ data: Row[] | null; error: { message: string } | null }> }) {
  const out: Row[] = [];
  for (let f = 0; ; f += 1000) {
    const { data, error } = await q().range(f, f + 999);
    if (error) throw new Error(error.message);
    out.push(...(data ?? []));
    if ((data ?? []).length < 1000) return out;
  }
}

async function judge(db: SupabaseClient, o: Row): Promise<{ why: string; path: "A" | "B" | "-" }> {
  const t = String(o.tenant_id), q = String(o.qu_no), ent = String(o.entity_id);
  const ref = String(o.order_no ?? q);
  const rd = async <X>(p: PromiseLike<{ data: X; error: { message: string } | null }>) => {
    const r = await p;
    if (r.error) throw new Error(r.error.message);
    return r.data;
  };

  const logs = await rd(db.from("edit_log").select("id, table_name, action, before, after, created_at")
    .eq("tenant_id", t).in("table_name", ["sales_orders", "sales_installments"]).eq("row_pk", q).order("id")) as Row[];
  const e = [...logs].reverse().find((l) => l.table_name === "sales_orders" && l.action === "update"
    && (l.after as Row)?.status === "ยกเลิก" && (l.before as Row)?.status !== "ยกเลิก");
  if (!e) return { why: "no_edit_log", path: "-" };
  if (logs.some((l) => Number(l.id) > Number(e.id))) return { why: "edited_after", path: "-" };
  const before = e.before as Row, after = e.after as Row;
  if (Object.keys(after).some((k) => k !== "status" && k !== "outstanding_balance" && !jeq(after[k], before[k]))
      || Object.keys(before).some((k) => !(k in after))
      || !jeq(after.outstanding_balance, 0)) return { why: "not_cancel_update", path: "-" };
  if (!("status" in before && "outstanding_balance" in before && String(before.status ?? "") !== "")) return { why: "before_incomplete", path: "-" };
  const now = await rd(db.rpc("fn_sales_order_snapshot", { p_tenant: t, p_qu_no: q })) as Row;
  if (!COLS.every((k) => jeq(now[k], after[k]))) return { why: "changed", path: "-" };

  const at = String(e.created_at);
  const cns = await rd(db.from("sales_credit_notes").select("cn_no, created_at")
    .eq("tenant_id", t).eq("entity_id", ent).eq("qu_no", q).eq("kind", "cancel")) as Row[];
  const cnAt = cns.filter((c) => String(c.created_at) === at);
  if (cnAt.length > 1 || (cns.length > 0 && cnAt.length !== 1)) return { why: "cn_mismatch", path: "-" };
  const isB = cnAt.length === 1;

  const pays = (await rd(db.from("sales_payments").select("tx_id").eq("tenant_id", t).eq("qu_no", q)) as Row[])
    .map((p) => p.tx_id).filter((x): x is string => typeof x === "string" && x !== "");
  const txLogs = await rd(db.from("edit_log").select("row_pk, before, after")
    .eq("tenant_id", t).eq("table_name", "transactions").eq("action", "update").eq("created_at", at)) as Row[];
  const vTx = [...new Set(txLogs.filter((l) => (l.after as Row)?.status === "ยกเลิก" && (l.before as Row)?.status !== "ยกเลิก"
    && ([ref, `${ref}-balance`].includes(String((l.after as Row)?.idempotency_key)) || pays.includes(String(l.row_pk))))
    .map((l) => String(l.row_pk)))];
  if (isB && vTx.length > 0) return { why: "mixed", path: "-" };
  if (vTx.length > 0) {
    const st = await rd(db.from("transactions").select("tx_id, status").eq("tenant_id", t).in("tx_id", vTx)) as Row[];
    if (vTx.some((id) => !st.some((s) => s.tx_id === id && s.status === "ยกเลิก"))) return { why: "tx_changed", path: "-" };
  }
  if (!isB) {
    const byKey = await rd(db.from("transactions").select("tx_id").eq("tenant_id", t).neq("status", "ยกเลิก")
      .in("idempotency_key", [ref, `${ref}-balance`])) as Row[];
    const byPay = pays.length
      ? await rd(db.from("transactions").select("tx_id").eq("tenant_id", t).neq("status", "ยกเลิก").in("tx_id", pays)) as Row[]
      : [];
    if (byKey.length + byPay.length > 0) return { why: "bill_live", path: "-" };
  }

  const ins = await rd(db.from("stock_moves").select("created_at").eq("tenant_id", t).eq("entity_id", ent)
    .eq("ref_no", ref).eq("action", "IN").eq("remarks", "คืนสต็อก: ยกเลิกออเดอร์")) as Row[];
  if (ins.some((m) => String(m.created_at) !== at)) return { why: "stock_ambiguous", path: "-" };

  const lps = await rd(db.from("log_product").select("created_at").eq("tenant_id", t).eq("entity_id", ent)
    .eq("ref_no", ref).eq("trans_type", "รับ").eq("note", `คืนสต็อก: ยกเลิกออเดอร์ ${ref}`)) as Row[];
  const g = (await rd(db.from("integration_log").select("status, message").eq("tenant_id", t)
    .eq("action", "SELL_PRODUCT").eq("idempotency_key", ref)) as Row[])[0];
  if (lps.some((l) => String(l.created_at) !== at)) return { why: "liquor_ambiguous", path: "-" };
  const lpAt = lps.length;
  if (lpAt > 0 && !(g?.status === "duplicate" && g?.message === "reversed by cancel")) return { why: "liquor_log", path: "-" };
  if (lpAt === 0 && g?.status === "ok") return { why: "liquor_log", path: "-" };

  return { why: "ok", path: isB ? "B" : vTx.length > 0 ? "A" : "-" };
}

async function run(envFile: string) {
  const { db, ref } = adminFromEnv(envFile);
  console.log(`\n── ${ref} ──`);
  const slugs = new Map((await all(() => db.from("tenants").select("id, slug").order("id") as never)).map((r) => [String(r.id), String(r.slug)]));
  const orders = await all(() => db.from("sales_orders").select("tenant_id, entity_id, qu_no, order_no")
    .eq("status", "ยกเลิก").order("tenant_id").order("qu_no") as never);
  // ★ 0139 ยังไม่ลง ⇒ ยังไม่มีตาราง sales_order_cancels = ทุกใบเข้าคิว (เหมือน SQL ตอนลงครั้งแรก)
  const per = new Map<string, { fill: number; skip: number; reasons: Record<string, number>; paths: Record<string, number> }>();
  for (const o of orders) {
    const slug = slugs.get(String(o.tenant_id)) ?? String(o.tenant_id);
    const p = per.get(slug) ?? { fill: 0, skip: 0, reasons: {}, paths: {} };
    per.set(slug, p);
    const r = await judge(db, o);
    if (r.why === "ok") {
      p.fill++;
      const k = r.path === "A" ? "ทาง A (มีบิล)" : r.path === "B" ? "ทาง B (ใบลดหนี้)" : "ไม่มีบิล";
      p.paths[k] = (p.paths[k] ?? 0) + 1;
    } else {
      p.skip++;
      p.reasons[r.why] = (p.reasons[r.why] ?? 0) + 1;
    }
  }
  if (per.size === 0) console.log("  ไม่มีออเดอร์ที่ยกเลิก");
  for (const [slug, p] of per) {
    console.log(`  tenant ${slug}: เติม ${p.fill} · ไม่เติม ${p.skip}`
      + (p.fill ? ` · เติม: ${JSON.stringify(p.paths)}` : "")
      + (p.skip ? ` · เหตุที่ไม่เติม: ${JSON.stringify(p.reasons)}` : ""));
  }
}

const files = process.argv.slice(2);
if (!files.length) die("ใส่ไฟล์ env อย่างน้อย 1 ไฟล์ เช่น .env.local");
(async () => {
  for (const f of files) await run(f);
})().catch((e) => die(e instanceof Error ? e.message : String(e)));
