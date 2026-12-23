/**
 * system-tx-audit — หา "บิลที่ระบบขาย / เงินเดือน / ภาษี สร้าง แล้วเคยถูกแก้/ยกเลิกจากฝั่งบัญชี" ก่อนลงล็อก 0135 (D230)
 *
 * ทำไม: migration 0135 ล็อกแถว `transactions source in ('sales','payroll','tax')` จากฝั่งบัญชี (แบบเดียวกับบาร์ D224)
 * ถ้าในอดีตมีคนแก้ยอด/ยกเลิกแถวพวกนี้จากค้นบิลไปแล้ว ล็อกจะ "แช่" สภาพที่เพี้ยนไว้ (ต้นทางกับบัญชีไม่ตรงกัน
 * แล้วแก้จากแอปไม่ได้อีก — เหลือแค่ SQL Editor) ⇒ ต้องรู้ก่อนลงว่ามีไหม
 * **สคริปต์นี้รายงานอย่างเดียว ห้ามซ่อมเอง** (ผู้คุม/เจ้าของตัดสิน · คำตัดสินข้อ 2 ของเจ้าของ)
 *
 *   npx tsx scripts/system-tx-audit.ts --env=<ไฟล์ env ของ DB นั้น>
 *   ควรเห็น: "✅ ไม่พบความผิดปกติ" ต่อ tenant · ถ้าขึ้น ❌ = ส่งรายการให้ผู้คุม (ห้ามซ่อมเอง)
 *
 * ตรวจ 10 ข้อ ต่อ tenant/กิจการ (ตรงกับแผน docs/plans/D230_LOCK_SYSTEM_BILLS_PLAN.md ข้อ 7):
 *   ขาย
 *    1. การรับเงินที่บิลถูกยกเลิก/หาย แต่ออเดอร์ไม่ได้ยกเลิก (= ยกเลิกจากค้นบิล — ออเดอร์ยังนับว่ารับแล้ว)
 *    2. บิลรายรับปกติที่ยอด/วันที่/เลขใบกำกับ/กิจการ ไม่ตรงกับแถวการรับเงิน (sales_payments)
 *    3. ออเดอร์ยกเลิก (ไม่มีใบลดหนี้เต็ม) ที่ยังมีบิลรายรับปกติ
 *    4. ใบลดหนี้ที่บิลถูกยกเลิก/หาย · ยอด/เลข/วันที่ของบิลไม่ตรงใบ
 *    5. บิล sales ปกติที่ไม่ผูกกับการรับเงินหรือใบลดหนี้ใด ๆ (กำพร้า — หลังล็อกแก้ไม่ได้จากที่ไหนเลย)
 *   เงินเดือน
 *    6. ขาที่ post_state บอกว่าลงแล้ว แต่บิลยกเลิก/หาย · วันที่/กิจการไม่ตรง
 *    7. บิล payroll ปกติที่ไม่อยู่ใน post_state ของงวดใด (กำพร้า)
 *   ภาษี
 *    8. tax_payments ปกติที่บิลตัวภาษี/เบี้ยปรับ ยกเลิก/หาย · ยอด/วันที่/กิจการไม่ตรง
 *    9. บิล tax ปกติที่ไม่ผูกกับ tax_payments ปกติใด (กำพร้า)
 *   ทุก source
 *   10. edit_log ของแถว sales/payroll/tax: ลบ · หรือแก้ช่องนอก whitelist ที่ต้นทางไม่รับรู้
 *       (ยกเว้นทางที่ถูกต้อง: ยกเลิก/ปล่อยคีย์ #void- ที่ต้นทางรู้ — ออเดอร์ยกเลิก · ขาถูกถอน · tax_payments ยกเลิก)
 *       แก้ช่องใน whitelist (หมวด/คำอธิบาย/บัญชี/วันที่ชำระ · เคลียค้าง) = แจ้งเฉย ๆ
 *
 * 🚨 ใช้ service role (ต้องเห็นทุกแถว) · อ่านอย่างเดียว ไม่มีคำสั่งเขียนสักบรรทัด (เทส systemTxAudit.test.ts คุม)
 * 🪤 ข้าม tenant ทดสอบที่ค้างจาก test:tenant (slug zz-test-*) — แบบเดียวกับ bar-tx-audit.ts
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
const money = (v: unknown) => num(v).toFixed(2);
const LIVE = "ปกติ";

/** source ที่ 0135 ล็อก — ฝาแฝด WHEN ของ trg_system_tx_guard */
export const AUDIT_SOURCES = ["sales", "payroll", "tax"] as const;
type Src = (typeof AUDIT_SOURCES)[number];

/** ช่องที่ 0135 ยังปล่อยให้แก้จากบัญชี — ฝาแฝด whitelist ของ trg_system_tx_guard */
export const AUDIT_FREE = ["category", "description", "account_name", "payment_date"];
/** ช่องเคลียค้าง — ปล่อยเฉพาะ "ค้าง → เคลียแล้ว" */
export const AUDIT_SETTLE = ["ap_ar_status", "settled_on"];
/** ช่องที่ระบบเขียนเอง ไม่นับเป็นการแก้ */
const NOISE = new Set(["updated_at", "created_at"]);

function changedKeys(before: Row | null, after: Row | null): string[] {
  if (!before || !after) return [];
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  return [...keys].filter((k) => !NOISE.has(k) && JSON.stringify(before[k] ?? null) !== JSON.stringify(after[k] ?? null)).sort();
}

type Check = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10;
type Finding = { check: Check; entity: string; date: string; tx: string; detail: string };

/** ช่อง post_state ของงวดเงินเดือน: { net:{txIds,date}, sso:{txId,date}, … } — รองรับทั้ง txIds และ txId */
function legTxIds(leg: unknown): string[] {
  if (!leg || typeof leg !== "object") return [];
  const l = leg as { txIds?: unknown; txId?: unknown };
  if (Array.isArray(l.txIds)) return l.txIds.map(s).filter(Boolean);
  return l.txId ? [s(l.txId)] : [];
}

async function auditTenant(db: SupabaseClient, tenant: string): Promise<{ findings: Finding[]; info: string[]; stats: string }> {
  const findings: Finding[] = [];
  const info: string[] = [];
  const add = (f: Finding) => findings.push(f);

  const txs: Row[] = [];
  for (const src of AUDIT_SOURCES) {
    txs.push(...(await readAll(
      db, "transactions",
      "tx_id, entity_id, transaction_date, type, status, net_amount, tax_invoice_no, ap_ar_status, idempotency_key, source, account_name",
      ["tx_id"], { tenant_id: tenant, source: src },
    )));
  }
  const txById = new Map(txs.map((t) => [s(t.tx_id), t]));
  const txOf = (src: Src) => txs.filter((t) => t.source === src);
  /**
   * 🐛 รอบแรก (04217a4) โหลดแค่ 3 source ที่ล็อก ⇒ บิลที่ต้นทางชี้แต่เป็น source อื่น (เช่น บิลเงินเดือนที่ย้ายจาก GAS
   *    ลงเป็น `migration` · tenant aim) ถูกรายงานว่า "หาย" ทั้งที่อยู่ครบ — ต้องโหลดบิลที่ถูกอ้างถึงจากทุก source
   */
  const loadRefs = async (ids: unknown[]) => {
    const want = [...new Set(ids.map(s).filter((id) => id && !txById.has(id)))];
    for (let k = 0; k < want.length; k += 100) {
      const { data, error } = await db.from("transactions")
        .select("tx_id, entity_id, transaction_date, type, status, net_amount, tax_invoice_no, ap_ar_status, idempotency_key, source, account_name")
        .eq("tenant_id", tenant).in("tx_id", want.slice(k, k + 100));
      if (error) throw new Error(`transactions (อ้างถึง): ${error.message}`);
      for (const t of (data ?? []) as Row[]) txById.set(s(t.tx_id), t);
    }
  };
  /** บิลที่ 0135 ล็อก — เทียบยอด/วันที่/เลขเฉพาะพวกนี้ (source อื่นยังแก้ได้จากค้นบิลหลังล็อก ⇒ ล็อกไม่แช่ความต่าง) */
  const isLocked = (t: Row) => (AUDIT_SOURCES as readonly string[]).includes(s(t.source));
  const srcNote = (t: Row) => (isLocked(t) ? "" : ` [source ${s(t.source)} — ไม่อยู่ในล็อก 0135]`);

  // ══ ขาย ═══════════════════════════════════════════════════════════════════════
  const orders = await readAll(db, "sales_orders", "qu_no, order_no, entity_id, status, deposit, outstanding_balance", ["qu_no"], { tenant_id: tenant });
  const pays = await readAll(db, "sales_payments", "qu_no, seq, entity_id, label, amount, doc_date, doc_no, tx_id", ["qu_no", "seq"], { tenant_id: tenant });
  const cns = await readAll(db, "sales_credit_notes", "cn_no, qu_no, entity_id, cn_date, kind, refund_amount, tx_id, status", ["cn_no"], { tenant_id: tenant });
  await loadRefs([...pays.map((p) => p.tx_id), ...cns.map((c) => c.tx_id)]);
  const orderBy = new Map(orders.map((o) => [s(o.qu_no), o]));
  const salesLinked = new Set<string>([...pays.map((p) => s(p.tx_id)), ...cns.map((c) => s(c.tx_id))].filter(Boolean));
  // D232 (0137) — ใบที่ยกเลิก (status 'ยกเลิก') ไม่นับเป็นใบลดหนี้เต็มของออเดอร์ · 🚨 คอลัมน์ status มากับ 0137 (รันก่อนลง = อ่านไม่ได้)
  const isVoidedCn = (c: Row) => s(c.status) === "ยกเลิก";
  const fullCnOrders = new Set(cns.filter((c) => !isVoidedCn(c) && s(c.kind || "cancel") === "cancel").map((c) => s(c.qu_no)));
  const cancelledOrders = new Set(orders.filter((o) => o.status === "ยกเลิก").map((o) => s(o.qu_no)));

  // ข้อ 1 + 2 + 3 — ไล่ทีละออเดอร์
  const paysByOrder = new Map<string, Row[]>();
  for (const p of pays) paysByOrder.set(s(p.qu_no), [...(paysByOrder.get(s(p.qu_no)) ?? []), p]);
  for (const [qu, ps] of paysByOrder) {
    const o = orderBy.get(qu);
    const ent = s(o?.entity_id ?? ps[0]?.entity_id);
    const cancelled = cancelledOrders.has(qu);
    let voidedSum = 0;
    const voided: string[] = [];
    for (const p of ps) {
      const id = s(p.tx_id);
      if (!id) continue; // แถวก่อน D143 ที่ไม่มีบิลผูก (backfill ไม่เจอ) — ไม่มีอะไรให้เทียบ
      const t = txById.get(id);
      const date = s(p.doc_date);
      if (!t || t.status !== LIVE) {
        if (!cancelled) {
          voidedSum = num(voidedSum + num(p.amount));
          voided.push(`ครั้งที่ ${s(p.seq)} (${s(p.label)}) ยอด ${money(p.amount)} บิล ${id} ${t ? `สถานะ "${s(t.status)}"${srcNote(t)}` : "หาย"}`);
        }
        continue;
      }
      // ข้อ 3 — ออเดอร์ยกเลิกแบบ void (ไม่มีใบลดหนี้เต็ม) แต่บิลรายรับยังปกติ
      if (cancelled && !fullCnOrders.has(qu)) {
        add({ check: 3, entity: ent, date, tx: id, detail: `ออเดอร์ ${qu} ยกเลิกแล้ว (ไม่มีใบลดหนี้) แต่บิลรายรับครั้งที่ ${s(p.seq)} ยอด ${money(t.net_amount)} ยังปกติ` });
      }
      // ข้อ 2 — บิลปกติต้องตรงกับแถวการรับเงิน (เฉพาะบิลที่ 0135 ล็อก)
      if (!isLocked(t)) continue;
      const diffs: string[] = [];
      if (num(t.net_amount) !== num(p.amount)) diffs.push(`ยอดบิล ${money(t.net_amount)} ≠ ยอดรับ ${money(p.amount)}`);
      if (s(t.transaction_date) !== date) diffs.push(`วันที่บิล ${s(t.transaction_date)} ≠ วันที่รับ ${date}`);
      if (s(t.tax_invoice_no) !== s(p.doc_no)) diffs.push(`เลขบนบิล "${s(t.tax_invoice_no)}" ≠ เลขของการรับเงิน "${s(p.doc_no)}"`);
      if (o && s(t.entity_id) !== s(o.entity_id)) diffs.push(`กิจการบิล ${s(t.entity_id)} ≠ กิจการออเดอร์ ${s(o.entity_id)}`);
      if (diffs.length) add({ check: 2, entity: ent, date, tx: id, detail: `ออเดอร์ ${qu} ครั้งที่ ${s(p.seq)}: ${diffs.join(" · ")}` });
    }
    if (voided.length) {
      add({
        check: 1, entity: ent, date: s(ps[ps.length - 1]?.doc_date), tx: qu,
        detail: `ออเดอร์ ${qu} สถานะ "${s(o?.status)}" ยังนับว่ารับเงินแล้ว แต่บิล: ${voided.join(" ; ")}`
          + ` — รับแล้วตามออเดอร์ ${money(o?.deposit)} · ค้างตามออเดอร์ ${money(o?.outstanding_balance)} · ถ้าการรับครั้งนั้นไม่เกิดจริง ควรค้าง ≈ ${money(num(o?.outstanding_balance) + voidedSum)}`,
      });
    }
  }

  // ข้อ 4 — ใบลดหนี้
  for (const c of cns) {
    const id = s(c.tx_id);
    const t = txById.get(id);
    const ent = s(c.entity_id);
    const date = s(c.cn_date);
    // D232 — ใบที่ยกเลิก: บิลต้องยกเลิกด้วย (ปกติ = ภาษีขายยังลดอยู่ทั้งที่ใบถูกยกเลิก)
    if (isVoidedCn(c)) {
      if (t && t.status === LIVE) add({ check: 4, entity: ent, date, tx: id, detail: `ใบลดหนี้ ${s(c.cn_no)} ยกเลิกแล้ว แต่บิลยังปกติ — ภาษีขายยังลดอยู่` });
      continue;
    }
    if (!t || t.status !== LIVE) {
      add({ check: 4, entity: ent, date, tx: id, detail: `ใบลดหนี้ ${s(c.cn_no)} (ออเดอร์ ${s(c.qu_no)}) ยังอยู่ แต่บิล ${t ? `สถานะ "${s(t.status)}"${srcNote(t)}` : "หาย"} — สต็อกที่คืน/ด่านยกเลิกออเดอร์ยังนับใบนี้` });
      continue;
    }
    if (!isLocked(t)) continue;
    const diffs: string[] = [];
    if (num(t.net_amount) !== num(c.refund_amount)) diffs.push(`ยอดบิล ${money(t.net_amount)} ≠ ยอดคืนบนใบ ${money(c.refund_amount)}`);
    if (s(t.tax_invoice_no) !== s(c.cn_no)) diffs.push(`เลขบนบิล "${s(t.tax_invoice_no)}" ≠ เลขใบ ${s(c.cn_no)}`);
    if (s(t.transaction_date) !== date) diffs.push(`วันที่บิล ${s(t.transaction_date)} ≠ วันที่ใบ ${date}`);
    if (s(t.entity_id) !== ent) diffs.push(`กิจการบิล ${s(t.entity_id)} ≠ กิจการใบ ${ent}`);
    if (diffs.length) add({ check: 4, entity: ent, date, tx: id, detail: `ใบลดหนี้ ${s(c.cn_no)}: ${diffs.join(" · ")}` });
  }

  // ข้อ 5 — บิล sales กำพร้า
  for (const t of txOf("sales")) {
    if (t.status === LIVE && !salesLinked.has(s(t.tx_id))) {
      add({ check: 5, entity: s(t.entity_id), date: s(t.transaction_date), tx: s(t.tx_id), detail: `บิล ${s(t.type)} ยอด ${money(t.net_amount)} คีย์ "${s(t.idempotency_key)}" ไม่ผูกกับการรับเงิน/ใบลดหนี้ใด` });
    }
  }

  // ══ เงินเดือน ═══════════════════════════════════════════════════════════════════
  const periods = await readAll(db, "payroll_periods", "period_id, entity_id, status, post_state", ["period_id"], { tenant_id: tenant });
  await loadRefs(periods.flatMap((p) => Object.values((p.post_state ?? {}) as Record<string, unknown>).flatMap(legTxIds)));
  const payrollLive = new Set<string>();
  for (const p of periods) {
    const ent = s(p.entity_id);
    const state = (p.post_state ?? {}) as Record<string, unknown>;
    for (const [kind, leg] of Object.entries(state)) {
      const date = s((leg as { date?: unknown } | null)?.date);
      for (const id of legTxIds(leg)) {
        payrollLive.add(id);
        const t = txById.get(id);
        if (!t || t.status !== LIVE) {
          add({ check: 6, entity: ent, date, tx: id, detail: `งวด ${s(p.period_id)} ขา ${kind} ลงบัญชีอยู่ แต่บิล ${t ? `สถานะ "${s(t.status)}"${srcNote(t)}` : "หาย"}` });
          continue;
        }
        if (!isLocked(t)) continue;
        const diffs: string[] = [];
        if (date && s(t.transaction_date) !== date) diffs.push(`วันที่บิล ${s(t.transaction_date)} ≠ วันที่ลงขา ${date}`);
        if (s(t.entity_id) !== ent) diffs.push(`กิจการบิล ${s(t.entity_id)} ≠ กิจการงวด ${ent}`);
        if (diffs.length) add({ check: 6, entity: ent, date, tx: id, detail: `งวด ${s(p.period_id)} ขา ${kind}: ${diffs.join(" · ")}` });
      }
    }
  }
  for (const t of txOf("payroll")) {
    if (t.status === LIVE && !payrollLive.has(s(t.tx_id))) {
      add({ check: 7, entity: s(t.entity_id), date: s(t.transaction_date), tx: s(t.tx_id), detail: `บิลเงินเดือน ยอด ${money(t.net_amount)} คีย์ "${s(t.idempotency_key)}" ไม่อยู่ในขาที่ลงอยู่ของงวดใด` });
    }
  }

  // ══ ภาษี ═══════════════════════════════════════════════════════════════════════
  const taxPays = await readAll(
    db, "tax_payments", "id, entity_id, kind, period, amount, surcharge, pay_date, account_name, tx_id, surcharge_tx_id, status",
    ["id"], { tenant_id: tenant },
  );
  await loadRefs(taxPays.flatMap((p) => [p.tx_id, p.surcharge_tx_id]));
  const taxLive = new Set<string>();
  const taxVoided = new Set<string>();
  for (const p of taxPays) {
    const ids = [s(p.tx_id), s(p.surcharge_tx_id)].filter(Boolean);
    for (const id of ids) (p.status === LIVE ? taxLive : taxVoided).add(id);
    if (p.status !== LIVE) continue;
    const ent = s(p.entity_id);
    const date = s(p.pay_date);
    const label = `จ่าย ${s(p.kind)} งวด ${s(p.period)}`;
    const legs: [string, string, unknown][] = [["ตัวภาษี", s(p.tx_id), p.amount]];
    if (num(p.surcharge) > 0 || p.surcharge_tx_id) legs.push(["เบี้ยปรับ", s(p.surcharge_tx_id), p.surcharge]);
    for (const [what, id, amt] of legs) {
      const t = id ? txById.get(id) : undefined;
      if (!t || t.status !== LIVE) {
        add({ check: 8, entity: ent, date, tx: id || "-", detail: `${label} ยังปกติ แต่บิล${what} ${id ? (t ? `สถานะ "${s(t.status)}"${srcNote(t)}` : "หาย") : "ไม่ถูกผูก"}` });
        continue;
      }
      if (!isLocked(t)) continue;
      const diffs: string[] = [];
      if (num(t.net_amount) !== num(amt)) diffs.push(`ยอดบิล ${money(t.net_amount)} ≠ ยอดที่บันทึกจ่าย ${money(amt)}`);
      if (s(t.transaction_date) !== date) diffs.push(`วันที่บิล ${s(t.transaction_date)} ≠ วันที่จ่าย ${date}`);
      if (s(t.entity_id) !== ent) diffs.push(`กิจการบิล ${s(t.entity_id)} ≠ กิจการที่จ่าย ${ent}`);
      if (diffs.length) add({ check: 8, entity: ent, date, tx: id, detail: `${label} (${what}): ${diffs.join(" · ")}` });
      if (s(t.account_name) !== s(p.account_name)) {
        info.push(`${id} (${date}) ${label} บัญชีบนบิล "${s(t.account_name)}" ≠ บนรายการจ่าย "${s(p.account_name)}" — ช่องที่ยังแก้ได้ ไม่กระทบยอด`);
      }
    }
  }
  for (const t of txOf("tax")) {
    if (t.status === LIVE && !taxLive.has(s(t.tx_id))) {
      add({
        check: 9, entity: s(t.entity_id), date: s(t.transaction_date), tx: s(t.tx_id),
        detail: `บิลจ่ายภาษี ยอด ${money(t.net_amount)} ไม่ผูกกับรายการจ่ายภาษีที่ปกติ${taxVoided.has(s(t.tx_id)) ? " (รายการจ่ายถูกถอนแล้ว แต่บิลไม่ถูกยกเลิก)" : ""}`,
      });
    }
  }

  // ══ ข้อ 10 — edit_log (ดู before.source เพราะแถวที่ถูกลบไม่มีใน transactions แล้ว) ═════════════
  /** ต้นทางรับรู้ว่าบิลนี้ถูกยกเลิกไหม — ถ้ารู้ = การยกเลิกเกิดจากต้นทาง (ทางที่ถูกต้อง) */
  const payTxOrder = new Map(pays.map((p) => [s(p.tx_id), s(p.qu_no)]));
  // บิลรุ่นก่อน D143 ที่ไม่มีแถวการรับเงิน — fn_cancel_order หาจากคีย์ qu_no/order_no (+ '-balance')
  const keyOrder = new Map<string, string>();
  for (const o of orders) {
    for (const k of [s(o.qu_no), s(o.order_no)].filter(Boolean)) {
      keyOrder.set(k, s(o.qu_no));
      keyOrder.set(`${k}-balance`, s(o.qu_no));
    }
  }
  const sourceKnowsVoid = (src: string, id: string, key: string): boolean => {
    if (src === "sales") {
      const qu = payTxOrder.get(id) ?? keyOrder.get(key.split("#void-")[0]);
      return !!qu && cancelledOrders.has(qu);
    }
    if (src === "payroll") return !payrollLive.has(id);
    if (src === "tax") return taxVoided.has(id) && !taxLive.has(id);
    return false;
  };
  let logCount = 0;
  for (const src of AUDIT_SOURCES) {
    const logs = await readAll(db, "edit_log", "id, row_pk, action, before, after, user_id, created_at", ["id"], {
      tenant_id: tenant, table_name: "transactions", "before->>source": src,
    });
    logCount += logs.length;
    for (const l of logs) {
      const before = (l.before as Row | null) ?? null;
      const after = (l.after as Row | null) ?? null;
      const tx = s(l.row_pk);
      const ent = s(before?.entity_id);
      const date = s(before?.transaction_date);
      const when = s(l.created_at).slice(0, 16).replace("T", " ");
      const who = s(l.user_id) || "ระบบ/service";
      if (l.action === "delete") {
        add({ check: 10, entity: ent, date, tx, detail: `[${src}] ถูกลบเมื่อ ${when} (ผู้ใช้ ${who})` });
        continue;
      }
      const ch = changedKeys(before, after);
      if (!ch.length) continue;
      const free = new Set(AUDIT_FREE);
      if (before?.ap_ar_status != null && after?.ap_ar_status == null) AUDIT_SETTLE.forEach((k) => free.add(k));
      const outside = ch.filter((k) => !free.has(k));
      if (!outside.length) {
        info.push(`[${src}] ${tx} (${date}) แก้ช่องที่ยังแก้ได้ ${ch.join(", ")} เมื่อ ${when} — ไม่กระทบ`);
        continue;
      }
      // ทางที่ถูกต้อง: ยกเลิก (status → ยกเลิก) และ/หรือปล่อยคีย์ #void- โดยที่ต้นทางรับรู้
      const onlyVoid = outside.every((k) => k === "status" || k === "idempotency_key");
      const toVoid = after?.status === "ยกเลิก";
      const keyOk = !outside.includes("idempotency_key") || s(after?.idempotency_key).includes("#void-");
      if (onlyVoid && toVoid && keyOk && sourceKnowsVoid(src, tx, s(before?.idempotency_key))) continue;
      const diff = outside.map((k) => `${k}: ${JSON.stringify(before?.[k] ?? null)} → ${JSON.stringify(after?.[k] ?? null)}`).join(" · ");
      const why = onlyVoid && toVoid ? "ยกเลิกโดยต้นทางไม่รับรู้" : "แก้ช่องที่ 0135 จะล็อก";
      add({ check: 10, entity: ent, date, tx, detail: `[${src}] ${why} เมื่อ ${when} (ผู้ใช้ ${who}): ${diff}` });
    }
  }

  const cnt = (src: Src) => txOf(src).length;
  return {
    findings,
    info,
    stats: `บิล sales ${cnt("sales")} · payroll ${cnt("payroll")} · tax ${cnt("tax")} · การรับเงิน ${pays.length} · ใบลดหนี้ ${cns.length} · งวดเงินเดือน ${periods.length} · จ่ายภาษี ${taxPays.length} · edit_log ${logCount}`,
  };
}

const CHECK_LABEL: Record<Check, string> = {
  1: "ข้อ 1 ขาย: บิลรับเงินถูกยกเลิก แต่ออเดอร์ยังนับว่ารับแล้ว",
  2: "ข้อ 2 ขาย: บิลรายรับไม่ตรงกับการรับเงิน",
  3: "ข้อ 3 ขาย: ออเดอร์ยกเลิกแต่บิลรายรับยังปกติ",
  4: "ข้อ 4 ขาย: ใบลดหนี้กับบิลไม่ตรงกัน",
  5: "ข้อ 5 ขาย: บิลกำพร้า",
  6: "ข้อ 6 เงินเดือน: ขาที่ลงแล้วแต่บิลไม่ตรง",
  7: "ข้อ 7 เงินเดือน: บิลกำพร้า",
  8: "ข้อ 8 ภาษี: รายการจ่ายกับบิลไม่ตรง",
  9: "ข้อ 9 ภาษี: บิลกำพร้า",
  10: "ข้อ 10 ถูกแก้/ลบจากนอกต้นทาง (edit_log)",
};
const CHECKS: Check[] = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];

async function main() {
  const envFile = argOf("env") || ".env.local";
  const env = readEnv(envFile);
  const url = env.NEXT_PUBLIC_SUPABASE_URL;
  const key = env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error(`${envFile}: ต้องมี NEXT_PUBLIC_SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY`);
  const ref = url.replace(/^https:\/\//, "").split(".")[0];
  console.log(`\n🔎 ตรวจบิลขาย/เงินเดือน/ภาษี ที่ถูกแก้/ยกเลิกจากนอกต้นทาง (ก่อนลง 0135) — project ${ref} · อ่านอย่างเดียว`);
  const db = createClient(url, key, { auth: { persistSession: false } });

  const tenants = (await readAll(db, "tenants", "id, slug", ["id"])).filter((t) => !s(t.slug).startsWith("zz-test-"));
  let total = 0;
  for (const t of tenants) {
    const r = await auditTenant(db, s(t.id));
    console.log(`\n■ tenant ${s(t.slug)} — ${r.stats}`);
    if (!r.findings.length) console.log("   ✅ ไม่พบความผิดปกติ");
    for (const c of CHECKS) {
      const fs = r.findings.filter((f) => f.check === c);
      if (!fs.length) continue;
      console.log(`   ❌ ${CHECK_LABEL[c]} — ${fs.length} รายการ`);
      for (const f of fs) console.log(`      · ${f.entity} ${f.date} ${f.tx} — ${f.detail}`);
    }
    for (const i of r.info) console.log(`   ℹ️ ${i}`);
    total += r.findings.length;
  }
  console.log(total ? `\n❌ พบ ${total} รายการ — ส่งผลนี้ให้ผู้คุม (ห้ามซ่อมเอง)` : "\n✅ ไม่พบความผิดปกติทุก tenant — ลง 0135 ได้ในแง่ข้อมูลเดิม");
}

// รันเฉพาะตอนเรียกเป็นสคริปต์ (เทสอ่านซอร์ส import ค่าคงที่ได้โดยไม่ต่อ DB)
if (process.argv[1] && /system-tx-audit\.ts$/.test(process.argv[1])) {
  main().catch((e) => {
    console.error(`❌ ${e instanceof Error ? e.message : String(e)}`);
    process.exit(1);
  });
}
