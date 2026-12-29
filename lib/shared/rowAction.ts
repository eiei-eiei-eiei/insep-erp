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

/** ปุ่มหลังการปัด = เฉพาะที่กดได้จริง (ปุ่มเทาไปอยู่ใน ⋮ พร้อมเหตุผล ไม่กินที่ตรงปัด) */
export function quickActions<A extends RowAction>(actions: readonly A[], max: number): A[] {
  return actions.filter((a) => !a.reason).slice(0, max);
}

/** เหตุผลเดียวกันหลายปุ่ม (แก้ไข + ยกเลิก ของบิลที่ล็อก) = บอกครั้งเดียว ใต้ปุ่มสุดท้ายที่ใช้เหตุผลนั้น */
export function menuNotes(actions: readonly RowAction[]): (string | null)[] {
  const reasons = actions.map((a) => a.reason || null);
  return reasons.map((r, i) => (r && reasons.lastIndexOf(r) === i ? r : null));
}
