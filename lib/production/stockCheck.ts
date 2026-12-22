/**
 * D225 — ตรวจ + ซ่อมสต็อกสินค้าผลิตอัตโนมัติสัปดาห์ละครั้ง (ตาข่ายของ trigger บน `log_product`)
 *
 * ตรรกะที่ไม่ต้องแตะ DB อยู่ที่นี่ที่เดียว (มีเทส) — route `/api/cron/stock-recompute` แค่เดินตามลำดับ
 * และจอแท็บสต็อกแค่เรียก `stockCheckStatus()` (ประโยคบนจอที่มีเงื่อนไข ตัดสินใน lib · D84/D91)
 *
 * 🔴 หลักของงานนี้: **สต็อกเพี้ยน = มีบั๊ก ห้ามกลบ** — ซ่อมให้ แต่จดค่าเดิม/ค่าที่ถูก *ก่อน* ซ่อม แล้วแจ้ง LINE
 *    (เจ้าของตัดสิน Q1/Q2 · แผน `docs/plans/STOCK_RECOMPUTE_CRON_PLAN.md`)
 */

/** สรุปรอบตรวจต่อ tenant ต่อวัน — อ่านได้ทั้งฝ่ายผลิต (prod.read) · ไม่มียอดรายสินค้า */
export const STOCK_CHECK_ACTION = "STOCK_CHECK";
/** หลักฐานรายสินค้า (ค่าเดิม/ค่าที่ถูก) — main เท่านั้น: integration_log ไม่มี entity_id ให้ RLS กรอง (D120) */
export const STOCK_DRIFT_ACTION = "STOCK_DRIFT";

/** ไม่มีรอบที่ตรวจจบเกินกี่วัน = ถือว่า cron ไม่ได้ทำงาน (รอบปกติทุก 7 วัน + เผื่อยิงคลาด/วันหยุด 1 วัน) */
export const STALE_AFTER_DAYS = 8;

/** คีย์จองรอบ — unique (tenant_id, action, idempotency_key) where status='ok' ⇒ รอบซ้อนวันเดียวกันได้คนเดียว */
export function stockCheckKey(dateTh: string): string {
  return `${STOCK_CHECK_ACTION}:${dateTh}`;
}
/** คีย์หลักฐาน — ผูกกับแถวจองรอบ (รอบที่ล้มแล้วลองใหม่วันเดียวกัน ได้คีย์ใหม่ ไม่ชนกัน) */
export function stockDriftKey(checkId: number | string): string {
  return `${STOCK_DRIFT_ACTION}:${checkId}`;
}

/** แถวจาก `fn_stock_drift(p_tenant)` */
export type DriftRow = { entity_id: string; product_id: string; stored: number; expected: number };

export type EntityResult = { drift: number; fixed: boolean };
/** payload ของแถว STOCK_CHECK */
export type CheckPayload = {
  state: "checking" | "fixing" | "done";
  /** กิจการที่เจอเพี้ยนในรอบนี้ (ไม่มีชื่อ = ตรงทุกรายการ) */
  entities?: Record<string, EntityResult>;
  /** ซ่อมแล้วตรวจซ้ำ ยังเหลือกี่แถว (ควรเป็น 0 เสมอ · ไม่ใช่ 0 = สูตรแฝดเพี้ยน) */
  remaining?: number;
  /** ส่ง LINE แล้วไหม · null = ไม่ได้ส่งโดยตั้งใจ (ไม่เพี้ยน / tenant ถูกระงับ) */
  line_sent?: boolean | null;
};

/** สรุปต่อกิจการ: เพี้ยนกี่แถว และซ่อมแล้วหายไหม (fixed = ตรวจซ้ำแล้วไม่เหลือแถวของกิจการนั้น) */
export function summarizeByEntity(before: readonly DriftRow[], after: readonly DriftRow[]): Record<string, EntityResult> {
  const left = new Set(after.map((r) => r.entity_id));
  const out: Record<string, EntityResult> = {};
  for (const r of before) {
    const cur = out[r.entity_id] ?? { drift: 0, fixed: !left.has(r.entity_id) };
    cur.drift += 1;
    out[r.entity_id] = cur;
  }
  // แถวที่โผล่หลังซ่อมแต่ก่อนซ่อมไม่มี (ไม่ควรเกิด) ก็ต้องนับว่าไม่หาย
  for (const r of after) if (!out[r.entity_id]) out[r.entity_id] = { drift: 0, fixed: false };
  return out;
}

const MAX_LINES = 15;
const fmtQty = (n: number) => Number(n).toLocaleString("en-US", { maximumFractionDigits: 3 });

export type DriftBlock = {
  /** null = tenant มีกิจการเดียว (ไม่ต้องขึ้นหัวชื่อกิจการ) */
  entityName: string | null;
  rows: { name: string; stored: number; expected: number }[];
  fixed: boolean;
};

/**
 * ข้อความ LINE เมื่อเจอสต็อกเพี้ยน (1 ข้อความต่อปลายทาง — กิจการที่ใช้กลุ่มเดียวกันรวมกัน · D193)
 * ★ บอกตัวเลขเดิม → ที่ถูก ให้คนในโรงเทียบกับของจริงได้ · บอกว่าแปลว่าอะไร (มีบั๊ก ไม่ใช่เรื่องปกติ)
 */
export function stockDriftMessage(blocks: readonly DriftBlock[], dateTh: string): string {
  const total = blocks.reduce((s, b) => s + b.rows.length, 0);
  const allFixed = blocks.every((b) => b.fixed);
  const head = allFixed
    ? `⚠️ ตรวจสต็อกอัตโนมัติ: สต็อกสินค้าในระบบไม่ตรงกับประวัติรับ-จ่าย ${total} รายการ — ระบบคำนวณใหม่ให้แล้ว`
    : `🚨 ตรวจสต็อกอัตโนมัติ: สต็อกสินค้าไม่ตรงกับประวัติรับ-จ่าย ${total} รายการ และคำนวณใหม่แล้วยังไม่ตรง`;
  const out: string[] = [head];
  for (const b of blocks) {
    if (b.entityName) out.push("", `[${b.entityName}]`);
    for (const r of b.rows.slice(0, MAX_LINES)) {
      out.push(`• ${r.name}: ในระบบ ${fmtQty(r.stored)} → ที่ถูก ${fmtQty(r.expected)} ขวด`);
    }
    if (b.rows.length > MAX_LINES) out.push(`• และอีก ${b.rows.length - MAX_LINES} รายการ`);
  }
  out.push(
    "",
    allFixed
      ? "แปลว่ามีการบันทึกที่ไม่ผ่านตัวนับสต็อก — แจ้งผู้ดูแลระบบพร้อมข้อความนี้"
      : "ยอดในแท็บสต็อกยังเชื่อไม่ได้ — แจ้งผู้ดูแลระบบด่วน",
    `(ตรวจ ${dateTh})`,
  );
  return out.join("\n");
}

/** แถว STOCK_CHECK ล่าสุดที่จออ่านได้ */
export type CheckRow = { status: string; created_at: string; message: string | null; payload: CheckPayload | null };
export type StatusTone = "ok" | "info" | "warn" | "danger";
/** ผลอ่านแถวล่าสุดจากฝั่ง server (`getLastStockCheck`) — อ่านไม่ได้ ≠ ไม่เคยตรวจ (D89) */
export type StockCheckRead = { ok: true; row: CheckRow | null } | { ok: false; error: string };

/** บรรทัดบนจอจากผลอ่าน — อ่านไม่ได้ขึ้นเตือน ไม่ใช่ "ยังไม่เคยตรวจ" */
export function stockCheckLine(
  read: StockCheckRead,
  entityId: string,
  now: Date,
  fmt: (iso: string) => string,
): { tone: StatusTone; text: string } {
  if (!read.ok) return { tone: "warn", text: `อ่านผลตรวจสต็อกอัตโนมัติไม่ได้ — ${read.error}` };
  return stockCheckStatus(read.row, entityId, now, fmt);
}

const BKK_OFFSET_MS = 7 * 60 * 60 * 1000;
const dayNo = (d: Date) => Math.floor((d.getTime() + BKK_OFFSET_MS) / 86_400_000);

/**
 * บรรทัด "ตรวจอัตโนมัติล่าสุด" ในแท็บสต็อก — ตัวแทนเมลเตือนเมื่อ job แดงที่ Vercel Hobby ไม่มี (Q3)
 * @param row แถวล่าสุดของ tenant (ทุกสถานะ) · null = ยังไม่เคยมีรอบไหนเลย
 * @param entityId กิจการของจอ — นับเฉพาะผลของกิจการนี้
 * @param fmt จัดรูปวันที่ตามที่ผู้ใช้ตั้ง (D161)
 */
export function stockCheckStatus(
  row: CheckRow | null,
  entityId: string,
  now: Date,
  fmt: (iso: string) => string,
): { tone: StatusTone; text: string } {
  if (!row) {
    return { tone: "info", text: "ระบบตรวจสต็อกอัตโนมัติทุกวันอาทิตย์ 03:00 น. — ยังไม่เคยตรวจ" };
  }
  const when = fmt(row.created_at);
  const age = dayNo(now) - dayNo(new Date(row.created_at));
  if (row.status !== "ok") {
    return { tone: "warn", text: `ตรวจสต็อกอัตโนมัติรอบ ${when} ไม่สำเร็จ${row.message ? ` — ${row.message}` : ""} · กด "คำนวณสต็อกใหม่" เองได้` };
  }
  const p = row.payload;
  if (!p || p.state !== "done") {
    return { tone: "warn", text: `ตรวจสต็อกอัตโนมัติรอบ ${when} ทำไม่จบ — แจ้งผู้ดูแลระบบ` };
  }
  if (age > STALE_AFTER_DAYS) {
    return { tone: "warn", text: `ระบบตรวจสต็อกอัตโนมัติไม่ได้ทำงานมา ${age} วัน (รอบล่าสุด ${when}) — แจ้งผู้ดูแลระบบ` };
  }
  const mine = p.entities?.[entityId];
  if (!mine) return { tone: "ok", text: `ระบบตรวจสต็อกอัตโนมัติล่าสุด ${when} — ตรงทุกรายการ` };
  if (!mine.fixed) {
    return { tone: "danger", text: `ตรวจอัตโนมัติ ${when} เจอสต็อกไม่ตรง ${mine.drift} รายการ และคำนวณใหม่แล้วยังไม่ตรง — แจ้งผู้ดูแลระบบด่วน` };
  }
  return { tone: "warn", text: `ตรวจอัตโนมัติ ${when} เจอสต็อกไม่ตรง ${mine.drift} รายการ — ระบบคำนวณใหม่ให้แล้ว` };
}
