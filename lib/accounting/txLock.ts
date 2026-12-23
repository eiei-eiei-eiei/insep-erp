/**
 * lib/accounting/txLock — บิลที่ระบบอื่นสร้างและ**ล็อกที่ DB** แล้ว: ปุ่มแก้ไข/ยกเลิกในค้นบิลต้องเทา + บอกเหตุผลบนจอ
 *   (D224 บาร์ · D230 ขาย/เงินเดือน/ภาษี)
 *
 * 🚨 ด่านตัวจริงอยู่ที่ DB — ที่นี่คือคำอธิบายบนจอเท่านั้น:
 *   · `trg_bar_tx_guard` (migration 0132) — แถว `source='bar'`
 *   · `trg_system_tx_guard` + `trg_system_tx_items_guard` (migration 0135 · D230) — แถว `source in ('sales','payroll','tax')`
 *     whitelist ช่องที่แก้ได้ = `LOCK_FREE_FIELDS` (+ `LOCK_SETTLE_FIELDS` เฉพาะตอน "ค้าง → เคลียแล้ว")
 *   ห้ามเติม source ใน `DB_LOCKED_SOURCES` โดยไม่มี trigger รองรับ (จอบอกว่าล็อก แต่ทางอื่นยังแก้ได้ = โกหก)
 * ★ source ทุกตัวที่เขียนเข้า `transactions` ต้องอยู่ใน `TX_SOURCES` (เทส `txSourcesSql.test.ts` สแกน migration ให้)
 *   — source ใหม่ต้องตัดสินว่าล็อกไหม ไม่ใช่หลุดเป็น "แก้ได้" เงียบ ๆ
 * ★ ประโยคบนจอตัดสินที่นี่ ไม่ใช่ในคอมโพเนนต์ (D84/D91)
 */
import { sourceFixText } from "./entityMove";

/** trigger ที่คุม source นั้น · `null` = แก้/ยกเลิกได้ตามกติกาเดิมของจอ */
export type TxGuard = "trg_bar_tx_guard" | "trg_system_tx_guard" | "trg_advance_guard" | null;

/**
 * ทุก source ที่ระบบเขียนเข้า `transactions` (D230 แผนข้อ 4.3)
 * · `ui`/`claude`/`migration` = คนคีย์เอง/ย้ายข้อมูล → แก้ได้
 * · `advance` = ผลการเคลียสำรองจ่าย → ด่านของตัวเอง (`trg_advance_guard` · เขียนโดย RPC invoker จึงล็อกด้วย role ไม่ได้)
 * · `bar` / `sales` / `payroll` / `tax` = ระบบต้นทางสร้าง → ล็อก (แก้/ยกเลิกที่ต้นทาง)
 */
export const TX_SOURCES = {
  ui: null,
  claude: null,
  migration: null,
  advance: "trg_advance_guard",
  bar: "trg_bar_tx_guard",
  sales: "trg_system_tx_guard",
  payroll: "trg_system_tx_guard",
  tax: "trg_system_tx_guard",
} as const satisfies Record<string, TxGuard>;
export type TxSource = keyof typeof TX_SOURCES;

/** source ที่ `trg_bar_tx_guard` ล็อก — ฝาแฝด `when (old.source = 'bar')` ของ 0132 */
export const BAR_LOCK_SOURCES = ["bar"] as const;
/** source ที่ `trg_system_tx_guard` ล็อก — ฝาแฝด `when (old.source in (…))` ของ 0135 */
export const SYSTEM_LOCK_SOURCES = ["sales", "payroll", "tax"] as const;
/** source ที่ DB ล็อกแล้ว (ยูเนียน 2 trigger) */
export const DB_LOCKED_SOURCES = [...BAR_LOCK_SOURCES, ...SYSTEM_LOCK_SOURCES] as const;
export type LockedSource = (typeof DB_LOCKED_SOURCES)[number];

/**
 * ช่องที่ trigger 0135 ยังปล่อยให้แก้ (whitelist) — ฝาแฝด `v_free` ใน `trg_system_tx_guard`
 * `payment_date`: ไม่มีรายงาน/คิว/เอกสารภาษีอ่านช่องนี้ของแถวที่ล็อก (D230 แผนข้อ 11.2) — ปล่อยไว้ไม่ให้ `fn_issue_wht` ล้ม
 */
export const LOCK_FREE_FIELDS = ["category", "description", "account_name", "payment_date"] as const;
/** ช่องเคลียค้างรับ/ค้างจ่าย — ปล่อยเฉพาะ "ค้าง → เคลียแล้ว" (`fn_settle_apar` · ใบลดหนี้ขายที่ยังไม่คืนเงิน) */
export const LOCK_SETTLE_FIELDS = ["ap_ar_status", "settled_on"] as const;

/**
 * ช่องที่ปุ่ม "แก้หมวด/บัญชี" เขียน (ผ่านทั้ง 0132 และ 0135)
 * 🐛 F2-5: F2-4 ทำปุ่ม "แก้ไข" เทาทั้งปุ่ม ⇒ "แก้หมวดได้" ไม่มีทางทำจากจอ · D230 Q3: เติมบัญชีเงิน (ใช้กับแถวบาร์ด้วย)
 */
export const LOCKED_META_FIELDS = ["category", "description", "account_name"] as const;

/** ปุ่มบนแถวที่ล็อก */
export const LOCKED_META_BUTTON = "แก้หมวด/บัญชี";

/** ประโยค "ไปแก้ยอด/ยกเลิกที่ไหน" ของบิลที่ล็อก — Record ตาม source (D84) */
export const LOCK_FIX: Record<LockedSource, string> = {
  bar: sourceFixText("bar"),
  sales: "บิลจากแอปขาย — แก้ยอด/วันที่/ยกเลิกที่ ขาย → จัดการออเดอร์ (แก้วิธีชำระ · ยกเลิกการรับเงินครั้งนี้ แล้วรับใหม่ · ยกเลิกออเดอร์ · ออกใบลดหนี้)",
  payroll: "บิลจากการลงบัญชีเงินเดือน — ถอนการลงบัญชีที่ เงินเดือน → งวดจ่าย แล้วแก้งวดและลงใหม่",
  tax: "บิลจ่ายภาษี — ถอนการบันทึกจ่ายที่ บัญชี → เอกสารสรรพากร แล้วบันทึกจ่ายใหม่",
};
/** ใบลดหนี้ขาย: ต้นทางยังไม่มีปุ่มยกเลิกใบที่ออกแล้ว (D230 Q2 — งานแยก) — บอกตรง ๆ ไม่ชี้ไปหน้าที่ทำไม่ได้ */
// D232 (0137) — ยกเลิก/ออกใบใหม่แทนได้ที่แอปขายแล้ว (เดิม: "ยังทำในแอปไม่ได้ แจ้งผู้ดูแลระบบ")
export const SALES_CN_FIX = "ใบลดหนี้จากแอปขาย — ยกเลิก/ออกใบใหม่แทนที่ ขาย → จัดการออเดอร์ → ใบลดหนี้ · ยังไม่คืนเงิน: กดชำระที่ บัญชี → ลูกหนี้-เจ้าหนี้";
export const SALES_CN_TYPE = "ลดหนี้ขาย";
/**
 * D228 → D230 (NEXT_STEPS 0.-45) — ใบลดหนี้บาร์ (แถว `ลดหนี้ขาย` source bar) ยกเลิกได้ที่หน้าประวัติของบาร์
 * ไม่ใช่ "ถอนการลงบัญชีวัน" แบบบิลสรุปยอดรายวัน
 */
export const BAR_CN_FIX = "ใบลดหนี้บาร์ — ยกเลิกที่ บาร์ → ประวัติ → ยกเลิกใบลดหนี้ แล้วออกใหม่";

/**
 * ประโยค "ไปแก้ที่ไหน" ของบิลที่ล็อก — ที่เดียว (ค้นบิล · ลูกหนี้-เจ้าหนี้)
 * 🚨 ฝาแฝด SQL: `fn_system_tx_lock_text` (0135) — ข้อความ raise จาก trigger (txLock.test.ts เทียบทุกตัวอักษร)
 */
export function lockFixOf(src: LockedSource, type: string | null | undefined): string {
  if (type === SALES_CN_TYPE && src === "sales") return SALES_CN_FIX;
  if (type === SALES_CN_TYPE && src === "bar") return BAR_CN_FIX;
  return LOCK_FIX[src];
}

const isLockedSource = (src: string): src is LockedSource => (DB_LOCKED_SOURCES as readonly string[]).includes(src);

/** เหตุผลที่แก้/ยกเลิกบิลนี้จากหน้าบัญชีไม่ได้ · null = ทำได้ (ตามกติกาเดิมของจอ) */
export function systemTxLock(tx: { source?: string | null; type?: string | null }): string | null {
  const src = String(tx.source ?? "");
  if (!isLockedSource(src)) return null;
  const fix = lockFixOf(src, tx.type);
  return `แก้ยอด/ยกเลิกจากหน้านี้ไม่ได้ — ${fix} · หมวดหมู่/รายละเอียด/บัญชีเงินแก้ได้ที่ปุ่ม ${LOCKED_META_BUTTON}`;
}

/** บิลที่ยังค้าง (AP/AR): บัญชีเงินตั้งตอนกดชำระ ไม่ใช่ที่ปุ่มนี้ (กติกาเดียวกับ connector) */
export const LOCKED_META_ACCOUNT_OPEN = "บัญชีเงินตั้งตอนกดชำระในแท็บ ลูกหนี้-เจ้าหนี้ (บิลนี้ยังค้างอยู่)";

/**
 * ตรวจค่าที่จะบันทึก · คืน error ไทย หรือ patch ที่มีแค่ `LOCKED_META_FIELDS`
 * · `accountName` ส่งมาเฉพาะเมื่อผู้ใช้เปลี่ยน (undefined = คงเดิม — บิลเงินเดือน/ภาษีบางใบไม่มีบัญชี)
 * · บิลที่ยังค้าง (`apArOpen`) แก้บัญชีไม่ได้ — บัญชีตั้งตอนชำระ
 */
export function lockedMetaPatch(input: {
  category?: string | null; description?: string | null; accountName?: string | null; apArOpen?: boolean;
}):
  | { ok: true; patch: { category: string; description: string; account_name?: string } }
  | { ok: false; error: string } {
  const category = String(input.category ?? "").trim();
  if (!category) return { ok: false, error: "เลือกหมวดหมู่" };
  const patch: { category: string; description: string; account_name?: string } = {
    category, description: String(input.description ?? "").trim(),
  };
  if (input.accountName !== undefined) {
    if (input.apArOpen) return { ok: false, error: LOCKED_META_ACCOUNT_OPEN };
    const acc = String(input.accountName ?? "").trim();
    if (!acc) return { ok: false, error: "เลือกบัญชีเงิน" };
    patch.account_name = acc;
  }
  return { ok: true, patch };
}

/**
 * แท็บลูกหนี้-เจ้าหนี้: ปุ่ม "ยกเลิก" ของบิลที่ล็อกต้องเทา + เหตุผล (ปุ่ม "ชำระ" ยังใช้ได้ — ช่องเคลียอยู่ใน whitelist)
 * · null = ยกเลิกได้
 */
export function apArVoidLock(tx: { source?: string | null; type?: string | null }): string | null {
  const src = String(tx.source ?? "");
  if (!isLockedSource(src)) return null;
  const fix = lockFixOf(src, tx.type);
  return `ยกเลิกจากหน้านี้ไม่ได้ — ${fix}`;
}
