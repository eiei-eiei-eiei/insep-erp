/**
 * D246 — แถบล่างจำตำแหน่งเลื่อนของแต่ละหน้า: สลับไปดูอีกหน้าแล้วกลับมา อยู่ตรงเดิม (แบบแอปมือถือ)
 *
 * ผู้กดแถบ `leaveTo(จาก, ไป)` → แท็บที่เพิ่งโผล่เรียก `arrive()` ใน layout effect ของตัวเอง
 * ★ ต้องเลื่อนในจังหวะเดียวกับที่แท็บใหม่โผล่ — เลื่อนก่อน = หน้าเดิมกระโดดให้เห็น · เลื่อนทีหลัง = กระพริบ
 * ★ สลับด้วยทางอื่น (แถบแท็บบนคอม) ไม่ผ่าน `leaveTo` ⇒ `arrive()` ไม่ทำอะไร พฤติกรรมเดิม
 */
const at = new Map<string, number>();
let pending: number | null = null;

export function leaveTo(from: string | null, to: string) {
  if (from) at.set(from, window.scrollY);
  pending = at.get(to) ?? 0;
}

export function arrive() {
  if (pending === null) return;
  const y = pending;
  pending = null;
  window.scrollTo(0, y);
}
