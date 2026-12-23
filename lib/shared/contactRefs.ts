/**
 * ลบคู่ค้า — ใครยังอ้างคู่ค้าอยู่บ้าง (D226 B9)
 *
 * 🪤 อาการเดิม: กล่องยืนยันบอก "บิลเก่าที่ใช้ชื่อนี้ยังอยู่ครบ" แล้วกดลบ → DB ปฏิเสธ (FK no action)
 *    ผู้ใช้ได้คำสัญญาที่ไม่จริง + error "ลบไม่ได้" ทีหลัง
 *
 * ★ ลิสต์นี้คือ "ทุกตารางที่มี FK ชี้ `contacts`" — **ที่เดียวในแอป**
 *    เทส `contactRefs.test.ts` อ่าน migration ทั้งโฟลเดอร์ ⇒ มี FK ใหม่ชี้ contacts แต่ไม่อยู่ในลิสต์ = แดง
 *    (ไม่มีฟังก์ชันอ่าน pg_catalog ตอนรัน — D226 ตัดสินไม่ทำ migration)
 * ★ ตาข่ายชั้นสุดท้ายคือ DB เอง: FK ทุกตัวเป็น no action ⇒ ลิสต์ตกหล่น/RLS ซ่อนแถว ก็ยังลบไม่ได้
 *    แล้ว `contactDeleteErrorText()` แปลชื่อตารางจาก error ให้คนอ่านรู้เรื่อง
 */
export const CONTACT_REF_TABLES = [
  { table: "transactions", column: "contact_id", label: "บิลในบัญชี" },
  { table: "wht_certificates", column: "contact_id", label: "หนังสือรับรองหัก ณ ที่จ่าย (50ทวิ)" },
  { table: "sales_orders", column: "customer_id", label: "ใบเสนอราคา/ออเดอร์ฝั่งขาย" },
  { table: "bar_tax_invoice", column: "contact_id", label: "ใบกำกับภาษีเต็มรูปของบาร์" },
  { table: "bar_credit_note", column: "contact_id", label: "ใบลดหนี้ของบาร์" },
] as const;

export type ContactRefTable = (typeof CONTACT_REF_TABLES)[number]["table"];
export type ContactRefCount = { table: ContactRefTable; count: number };

const LABEL: Record<ContactRefTable, string> = Object.fromEntries(
  CONTACT_REF_TABLES.map((t) => [t.table, t.label]),
) as Record<ContactRefTable, string>;

const ALT = "ถ้าอยากให้คู่ค้านี้หายจากรายการ ให้แก้ชื่อ/ข้อมูลแทน (เช่น เติมคำว่า \"เลิกใช้\" ท้ายชื่อ)";

/** ถ้อยคำบนกล่องก่อนลบ — ตัดสินจากผลนับ · `null` = นับไม่สำเร็จ (D89: อ่านไม่ได้ ≠ ไม่มีรายการ) */
export function contactDeleteVerdict(
  name: string,
  counts: ContactRefCount[] | null,
): { kind: "unknown" | "blocked" | "free"; title: string; detail: string } {
  if (counts == null) {
    return {
      kind: "unknown",
      title: `เช็คไม่ได้ว่ามีรายการอ้าง "${name}" อยู่หรือไม่`,
      detail: "อ่านข้อมูลไม่สำเร็จ — ยังไม่ได้ลบอะไร ลองใหม่อีกครั้ง",
    };
  }
  const hit = counts.filter((c) => c.count > 0);
  if (hit.length > 0) {
    const lines = hit.map((c) => `• ${LABEL[c.table]} ${c.count.toLocaleString("th-TH")} รายการ`).join("\n");
    return {
      kind: "blocked",
      title: `ลบ "${name}" ไม่ได้`,
      detail: `ยังมีรายการที่อ้างคู่ค้านี้อยู่ (นับเฉพาะที่บัญชีนี้มองเห็น):\n${lines}\n\n` +
        `ลบคู่ค้าแล้วรายการพวกนี้จะไม่มีชื่อ/เลขภาษีให้ดึงไปใส่เอกสารและรายงานภาษี ระบบจึงไม่ยอมให้ลบ\n${ALT}`,
    };
  }
  return {
    kind: "free",
    title: `ลบคู่ค้า "${name}"?`,
    detail: "ไม่พบรายการที่อ้างคู่ค้านี้ ในส่วนที่บัญชีนี้มองเห็น · ลบแล้วกู้คืนไม่ได้\n" +
      "ถ้ามีรายการในกิจการที่บัญชีนี้ไม่มีสิทธิ์ดู ระบบจะไม่ยอมลบ และจะบอกว่าติดอะไร",
  };
}

/**
 * error ตอนลบที่ DB ฟ้องว่ายังถูกอ้าง (23503) → ประโยคที่บอกชื่อตารางเป็นคำไทย
 * เกิดได้เมื่อผลนับเป็น 0 แต่ยังมีแถว — RLS/สิทธิ์กิจการ (D120) ซ่อนไว้ หรือเพิ่งมีคนบันทึกระหว่างนั้น
 * คืน null = ไม่ใช่ error ชนิดนี้ (ให้ mapDbError ตัดสินตามปกติ)
 */
export function contactDeleteErrorText(err: { code?: string | null; message?: string | null } | null | undefined): string | null {
  if (err?.code !== "23503" || /insert or update on table/i.test(err.message ?? "")) return null;
  const m = /on table "([^"]+)"\s*$/i.exec((err.message ?? "").trim());
  const t = m?.[1] as ContactRefTable | undefined;
  const what = t && t in LABEL ? LABEL[t] : t ? `ตาราง ${t}` : "รายการอื่น";
  return `ลบไม่ได้ — ยังมี${what}ที่อ้างคู่ค้านี้อยู่ ซึ่งบัญชีนี้มองไม่เห็น ` +
    `(เช่น อยู่ในกิจการที่คุณไม่มีสิทธิ์ดู หรือเพิ่งมีคนบันทึก) · ${ALT}`;
}
