/**
 * D244 — คำสั่งต่อ 1 รายการ (แก้ไข · ยกเลิก · ชำระ …) เป็น "ข้อมูล" ไม่ใช่ปุ่ม
 *
 * 🚨 สิทธิ์ + ล็อก ตัดสินใน `lib/` ที่เดียว (เช่น `lib/accounting/rowActions.ts`) แล้วทุกหน้าตาวาดจากลิสต์เดียวกัน:
 *    ปุ่มในตารางจอคอม · ปุ่มหลังการปัด · ปุ่มใน ⋮ — ไม่มีทางที่จอหนึ่งซ่อนไว้แต่อีกทางหนึ่งยังกดได้
 *    · ผู้ใช้ไม่มีสิทธิ์เขียนเลย = ไม่อยู่ในลิสต์ (ไม่โชว์)
 *    · มีสิทธิ์แต่รายการนี้ทำไม่ได้ = อยู่ในลิสต์พร้อม `reason` (ปุ่มเทา + เหตุผลบนจอ · D83/D86)
 *    ★ ด่านจริงยังเป็น RLS/RPC ฝั่ง DB เสมอ — ที่นี่คือจอ
 */
export type RowAction<K extends string = string> = {
  key: K;
  label: string;
  tone?: "primary" | "danger";
  /** เหตุผลที่กดไม่ได้ · ไม่มี/null = กดได้ */
  reason?: string | null;
};

/**
 * ปุ่มหลังการปัด = เฉพาะที่กดได้จริง (ปุ่มเทาไปอยู่ใน ⋮ พร้อมเหตุผล ไม่กินที่ตรงปัด)
 * · `keys` = เลือกและเรียงเอง (รายการที่มีปุ่มเยอะ) · ไม่ส่ง = ตามลำดับในลิสต์
 */
export function quickActions<A extends RowAction>(actions: readonly A[], max: number, keys?: readonly string[]): A[] {
  const pick = keys ? keys.flatMap((k) => actions.filter((a) => a.key === k)) : actions;
  return pick.filter((a) => !a.reason).slice(0, max);
}

/**
 * เลือกปุ่มหลังการปัดของรายการที่มีปุ่มมากกว่าที่ใส่ได้: ไล่ตาม `order` แล้วปิดท้ายด้วยปุ่มอันตราย (`tail`) เสมอเมื่อกดได้
 * ★ ปุ่มยกเลิก/ลบ อยู่ขวาสุดตำแหน่งเดิมทุกใบ — นิ้วจำที่ได้ ไม่กดพลาดเพราะปุ่มเลื่อน
 */
export function swipeKeys<K extends string>(actions: readonly RowAction<K>[], order: readonly K[], tail: K, max = 3): K[] {
  const can = (k: K) => actions.some((a) => a.key === k && !a.reason);
  const end = can(tail) ? [tail] : [];
  return [...order.filter(can).slice(0, max - end.length), ...end];
}

/** เหตุผลเดียวกันหลายปุ่ม (แก้ไข + ยกเลิก ของบิลที่ล็อก) = บอกครั้งเดียว ใต้ปุ่มสุดท้ายที่ใช้เหตุผลนั้น */
export function menuNotes(actions: readonly RowAction[]): (string | null)[] {
  const reasons = actions.map((a) => a.reason || null);
  return reasons.map((r, i) => (r && reasons.lastIndexOf(r) === i ? r : null));
}
