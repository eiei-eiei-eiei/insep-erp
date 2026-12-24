/**
 * lib/sales/reviveOrder — ฟื้นออเดอร์ที่ยกเลิกผิด (D234 · migration 0139)
 *
 * ★ ทำไมต้องมี: ยกเลิกออเดอร์ผิด (กดผิดใบ / ลูกค้าเปลี่ยนใจกลับมาซื้อ) เดิมไม่มีทางกลับ — ต้องสร้างออเดอร์ใหม่
 *   เลขเอกสารใหม่ ใบกำกับเดิมที่ส่งลูกค้าไปแล้วกลายเป็นใบที่ยกเลิก
 * ★ ฟื้น = ย้อนทุกอย่างที่การยกเลิกครั้งนั้นทำ ตามที่จดไว้ใน `sales_order_cancels` (ไม่เดาจากข้อมูลปัจจุบัน):
 *   บิลรายรับที่ถูกยกเลิกกลับเป็นปกติ (ทาง A) · ใบลดหนี้ของการยกเลิกถูกยกเลิก (ทาง B) · คลังตัดกลับ ·
 *   แถวคืนสต็อกสุราถูกลบ + แถวขายเดิมกลับมาบนฟอร์ม ภส. (Q4) · ออเดอร์กลับสถานะ/ยอดค้างเดิม
 * 🚨 ฝาแฝด SQL: `fn_sales_revive_order` (0139) คือด่านจริง — ลำดับด่าน/ประโยคที่นี่ = ใน SQL
 *    (reviveOrderSql.test.ts เทียบทุกตัวอักษร) · ข้อเท็จจริงที่ด่านใช้มาจาก `fn_sales_revive_facts` ตัวเดียวกันทั้งสองฝั่ง
 * 🚨 ประโยคบนจอตัดสินที่นี่ ไม่ใช่ในคอมโพเนนต์ (D84/D91) · ปุ่มเทาต้องบอกเหตุผลบนจอ (D83)
 * ★ ไม่แตะสูตรเงิน — คืนค่าที่จดไว้ตรง ๆ
 */
import { mmYyyy } from "./creditNote";

const monthOf = (iso: string) => String(iso ?? "").slice(0, 7);

/** ข้อเท็จจริงจาก `fn_sales_revive_facts` (ชื่อช่องตรงกับ jsonb ฝั่ง SQL) */
export type ReviveFacts = {
  qu_no: string;
  status: string;
  /** แถวยกเลิกล่าสุดที่ยังไม่ฟื้น · null = ยกเลิกก่อนระบบเก็บภาพ / ประวัติไม่ครบ */
  cancel_id: number | null;
  source: "cancel" | "edit_log" | null;
  cancelled_at: string | null;
  /** ออเดอร์ตอนนี้ ≠ ภาพหลังยกเลิก (ช่อง SNAPSHOT_MATCH_FIELDS + แผนงวด) */
  changed: boolean;
  /** ประวัติที่การยกเลิกสร้าง (แถวคลัง IN · แถวสุรา 'รับ' · บันทึกการตัดสุรา) ยังอยู่ครบตรงตามที่จด */
  trail_ok: boolean;
  before_status: string | null;
  before_outstanding: number | null;
  /** ทาง B — เลขใบลดหนี้ที่การยกเลิกออก (null = ทาง A / ยังไม่มีบิล) */
  cancel_cn_no: string | null;
  /** ทาง B — ใบลดหนี้ที่ยังใช้อยู่ใบล่าสุดของออเดอร์ (D232: อาจเป็นใบที่ออกใหม่แทน) */
  cn: null | {
    cn_no: string; kind: string; cn_date: string; total: number;
    refunded: boolean; refund_account: string | null; refund_amount: number; refund_date: string | null;
  };
  /** ทาง B — เดือนของใบลดหนี้ยื่น ภพ.30 แล้ว */
  cn_filed: boolean;
  /** ทาง A — เดือน (YYYY-MM) ของบิลที่จะกลับมา ที่ยื่น ภพ.30 แล้ว */
  tx_filed_months: string[];
  /** เดือนสรรพสามิตที่ปิดแล้วของแถวสุราของออเดอร์ (YYYY-MM) */
  excise_locked_months: string[];
  /** บิลรายรับที่จะกลับเป็นปกติ (ทาง A) */
  bills: { tx_id: string; date: string; net: number; doc_no: string | null }[];
  /** ของที่จะตัดคลังกลับ · qty_now = ยอดคลังตอนนี้ */
  stock: { item_code: string; item_name: string | null; qty: number; qty_now: number | null }[];
  /** แถวคืนสต็อกสุราที่จะลบ */
  liquor: { product_id: string; amount: number }[];
};

// ── ประโยค (🚨 ฝาแฝดข้อความ raise ใน fn_sales_revive_order) ──────────────────────────
export const REVIVE_NO_CAP = "ฟื้นออเดอร์ได้เฉพาะหัวหน้าฝ่ายขายหรือเจ้าของ";
export const REVIVE_NOT_CANCELLED = "ออเดอร์นี้ไม่ได้อยู่ในสถานะยกเลิก";
export const REVIVE_NO_SNAPSHOT =
  "ออเดอร์นี้ยกเลิกก่อนระบบเก็บภาพก่อนยกเลิก (หรือประวัติไม่ครบ) — ฟื้นอัตโนมัติไม่ได้ ให้สร้างออเดอร์ใหม่แทน";
export const REVIVE_CHANGED =
  "ออเดอร์ถูกแก้หลังยกเลิก (ภาพก่อนยกเลิกไม่ตรงกับตอนนี้แล้ว) — ฟื้นอัตโนมัติไม่ได้ ให้สร้างออเดอร์ใหม่แทน";
export const REVIVE_TRAIL =
  "ประวัติการคืนสต็อกของการยกเลิกครั้งนี้ถูกแก้หรือลบไปแล้ว — ฟื้นอัตโนมัติไม่ได้ ให้สร้างออเดอร์ใหม่แทน";
export const REVIVE_NO_CN = "ไม่พบใบลดหนี้จากการยกเลิกที่ยังใช้อยู่ของออเดอร์นี้ — ฟื้นอัตโนมัติไม่ได้";
export const REVIVE_CN_FILED_TAIL = "ยื่นแล้ว — ฟื้นไม่ได้ (ใบลดหนี้ของการยกเลิกอยู่ในงวดที่ยื่นแล้ว ภาษีของงวดนั้นจะเปลี่ยน)";
export const REVIVE_REFUNDED =
  "ใบลดหนี้ของการยกเลิกคืนเงินลูกค้าไปแล้ว — ฟื้นไม่ได้ (ถ้าคืนเงินจริง ออเดอร์นี้ไม่ได้ยกเลิกผิด · ถ้าลูกค้าจ่ายกลับมา ให้สร้างออเดอร์ใหม่)";
export const REVIVE_TX_FILED_TAIL = "ยื่นแล้ว — ฟื้นไม่ได้ (บิลรายรับที่ยกเลิกอยู่ในงวดที่ยื่นแล้ว ภาษีขายจะเพิ่มย้อนหลัง)";
export const REVIVE_EXCISE_TAIL = "ปิดบัญชีสรรพสามิตแล้ว — ฟื้นไม่ได้ (ถอนการปิดเดือนก่อน)";
export const REVIVE_REASON = "พิมพ์เหตุผลที่ฟื้นออเดอร์ (อย่างน้อย 3 ตัวอักษร)";

export const REVIVE_BUTTON = "ฟื้นออเดอร์ (ยกเลิกผิด)";

const months = (ms: readonly string[], fmtMonth: (p: string) => string) => ms.map(fmtMonth).join(", ");
export const reviveCnFiledText = (cnDate: string, fmtMonth: (p: string) => string = mmYyyy) =>
  `ภพ.30 เดือน ${fmtMonth(monthOf(cnDate))} ${REVIVE_CN_FILED_TAIL}`;
export const reviveTxFiledText = (ms: readonly string[], fmtMonth: (p: string) => string = mmYyyy) =>
  `ภพ.30 เดือน ${months(ms, fmtMonth)} ${REVIVE_TX_FILED_TAIL}`;
export const reviveExciseText = (ms: readonly string[], fmtMonth: (p: string) => string = mmYyyy) =>
  `เดือนสรรพสามิต ${months(ms, fmtMonth)} ${REVIVE_EXCISE_TAIL}`;

export type ReviveBlockKey =
  | "no_cap" | "not_cancelled" | "no_snapshot" | "changed" | "trail" | "no_cn" | "cn_filed" | "refunded" | "tx_filed" | "excise";

/**
 * ด่านที่ไม่ผ่านด่านแรก (ไม่รวมเหตุผลที่พิมพ์ — ตรวจตอนกดยืนยัน) · null = กดได้
 * 🚨 ลำดับ = fn_sales_revive_order: สิทธิ์ → สถานะ → มีภาพ → แก้หลังยกเลิก → ประวัติครบ →
 *    ทาง B (ใบ · เดือนใบยื่น · คืนเงิน) → ทาง A (เดือนบิลยื่น) → สรรพสามิต
 */
export function reviveBlock(canConfig: boolean, f: ReviveFacts): ReviveBlockKey | null {
  if (!canConfig) return "no_cap";
  if (f.status !== "ยกเลิก") return "not_cancelled";
  if (f.cancel_id == null) return "no_snapshot";
  if (f.changed) return "changed";
  if (!f.trail_ok) return "trail";
  if (f.cancel_cn_no != null) {
    if (!f.cn || f.cn.kind !== "cancel") return "no_cn";
    if (f.cn_filed) return "cn_filed";
    if (f.cn.refunded) return "refunded";
  }
  if (f.tx_filed_months.length) return "tx_filed";
  if (f.excise_locked_months.length) return "excise";
  return null;
}

export function reviveBlockText(
  canConfig: boolean,
  f: ReviveFacts,
  fmtMonth: (p: string) => string = mmYyyy,
): string | null {
  const k = reviveBlock(canConfig, f);
  if (!k) return null;
  const text: Record<ReviveBlockKey, () => string> = {
    no_cap: () => REVIVE_NO_CAP,
    not_cancelled: () => REVIVE_NOT_CANCELLED,
    no_snapshot: () => REVIVE_NO_SNAPSHOT,
    changed: () => REVIVE_CHANGED,
    trail: () => REVIVE_TRAIL,
    no_cn: () => REVIVE_NO_CN,
    cn_filed: () => reviveCnFiledText(f.cn?.cn_date ?? "", fmtMonth),
    refunded: () => REVIVE_REFUNDED,
    tx_filed: () => reviveTxFiledText(f.tx_filed_months, fmtMonth),
    excise: () => reviveExciseText(f.excise_locked_months, fmtMonth),
  };
  return text[k]();
}

export function reviveReasonError(reason: string): string | null {
  return reason.trim().length < 3 ? REVIVE_REASON : null;
}

/** ของที่คลังจะติดลบหลังตัดกลับ (Q5 — ยอม แต่ต้องบอกก่อนกด) */
export function reviveNegativeStock(f: ReviveFacts): { item: string; after: number }[] {
  return f.stock
    .filter((s) => s.qty_now != null && Number(s.qty_now) - Number(s.qty) < 0)
    .map((s) => ({ item: s.item_name || s.item_code, after: Number(s.qty_now) - Number(s.qty) }));
}

/** รายการสิ่งที่จะเกิด (กล่องยืนยัน + ป๊อปอัพ) — บอกผลครบก่อนกด */
export function reviveEffects(
  f: ReviveFacts,
  fmtMoney: (n: number) => string,
  fmtDate: (iso: string) => string,
): string[] {
  const out: string[] = [];
  const bal = f.before_outstanding == null ? "" : ` · ยอดค้าง ฿${fmtMoney(Number(f.before_outstanding))}`;
  out.push(`สถานะกลับเป็น "${f.before_status ?? "-"}"${bal}`);
  if (f.cancel_cn_no != null && f.cn) {
    out.push(`ใบลดหนี้ ${f.cn.cn_no} ถูกยกเลิก (เลขไม่ใช้ซ้ำ · พิมพ์ซ้ำได้พร้อมตรา) — ใบกำกับเดิมใช้ต่อได้ตามเดิม`);
  }
  for (const b of f.bills) {
    out.push(`บิลรายรับ ${b.doc_no || b.tx_id} วันที่ ${fmtDate(b.date)} ฿${fmtMoney(Number(b.net))} กลับเป็นปกติ`);
  }
  for (const s of f.stock) out.push(`คลัง: ตัด ${s.item_name || s.item_code} ${Number(s.qty)} กลับออก (ของที่คืนตอนยกเลิก)`);
  if (f.liquor.length) {
    out.push(`สุรา: ลบแถวคืนสต็อกของการยกเลิก ${f.liquor.length} แถว — การขายเดิมกลับมาบนฟอร์ม ภส. ตามเดือนเดิม`);
  }
  return out;
}

/** ผลหลังฟื้น — toast (เหลืองเมื่อคลังติดลบ · D79) */
export function reviveResultText(
  quNo: string,
  r: { negative_stock?: { item: string; qty_after: number }[] } | undefined,
): { text: string; warn: boolean } {
  const neg = r?.negative_stock ?? [];
  if (!neg.length) return { text: `ฟื้นออเดอร์ ${quNo} แล้ว`, warn: false };
  const list = neg.map((n) => `${n.item} (${n.qty_after})`).join(", ");
  return { text: `ฟื้นออเดอร์ ${quNo} แล้ว — คลังติดลบ: ${list} · ตรวจนับคลังแล้วปรับยอดให้ตรงของจริง`, warn: true };
}
