/**
 * lib/shared/tabUrlSync — ตัดสินว่าต้องเขียน `?tab=` ลง URL ไหม (ใช้ใน `useTabUrl`)
 *
 * 🐞 D211 — เดิม hook จำ "slug ล่าสุดที่เราเขียนเอง" ไว้ใน ref แล้วข้ามถ้าตรงกัน
 *    ⇒ กดแท็บ A (จำ A) → ไปแท็บ B ผ่านดร็อปดาวน์แถบบน (URL = B · ref ยังเป็น A)
 *      → กดแท็บ A อีกครั้ง = ข้าม ⇒ **จออยู่ A แต่ URL ค้าง B**
 *      → กดดร็อปดาวน์ไป B = ลิงก์เดิมกับ URL ตอนนี้ ⇒ `?tab=` ไม่เปลี่ยน แท็บไม่สลับ ไม่โหลดใหม่
 *        (ผู้ใช้เห็น: กดเมนูแล้วไม่เกิดอะไร / ต้องรีเฟรชถึงเห็นบิลใหม่ในคิว 50ทวิ)
 *    และค่า `useSearchParams()` ในรอบ render ก็อาจยังไม่อัปเดตหลัง replaceState
 *    ⇒ เทียบกับ **URL จริงตอนนี้** (`window.location.search`) อย่างเดียว ไม่จำอะไรเอง
 *
 * บริสุทธิ์ (รับ search string มา) — เทสได้โดยไม่ต้องมีเบราว์เซอร์
 */
/** query ที่เป็น "หัวข้อย่อยในแท็บ" — สลับแท็บแล้วต้องทิ้ง (ใช้ซ้ำชื่อเดียวกันหลายแท็บ · D195) */
export const SUB_PARAMS = ["sec", "view"] as const;

/**
 * คืน URL ใหม่ที่ต้อง `replaceState` · `null` = ไม่ต้องเขียน
 * @param slug     slug ของแท็บที่จอแสดงอยู่ ("" = ไม่รู้จัก → ไม่เขียน)
 * @param liveSearch `window.location.search` ตอนนี้ (มีหรือไม่มี "?" นำหน้าก็ได้)
 * @param pathname path ของหน้า
 */
export function tabUrlToWrite(slug: string, liveSearch: string, pathname: string): string | null {
  if (!slug) return null;
  const params = new URLSearchParams(liveSearch);
  if (params.get("tab") === slug) return null;
  params.set("tab", slug);
  // D195: หัวข้อย่อยเป็นของแท็บเดิม (ตั้งค่า ?sec= · สต็อกบาร์ ?view=) — ไม่ลบ = ติดไปแท็บใหม่
  for (const k of SUB_PARAMS) params.delete(k);
  return `${pathname}?${params.toString()}`;
}
