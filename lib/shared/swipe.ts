/**
 * D244 — กติกาการปัด/ลากด้วยนิ้ว (ตรรกะล้วน ไม่มี React/DOM — เทสได้ตรง ๆ)
 *
 *  · การ์ดรายการบนมือถือ (`listCard.tsx`): ปัดซ้าย = **เผยปุ่ม** ไม่ใช่สั่งงาน
 *    🚨 ห้ามทำ "ปัดสุดแล้วทำทันที" — ทุกแถวคือเงิน/ภาษี/สต็อก · ปุ่มที่เผยออกมายังถามยืนยันตามเดิม
 *  · ปัดขวา (D248 · เฉพาะรายการที่ส่ง `lead`) = เปิดงานที่ทำบ่อยสุดของรายการนั้น
 *    🚨 เปิดได้แค่ **ฟอร์ม/เอกสาร** — ห้ามผูกกับสิ่งที่บันทึก/ลบทันที (ปัดพลาดต้องไม่เสียหาย)
 *  · ป๊อปอัพแผ่นล่างบนมือถือ (`modal.tsx`): ลากหัวแผ่นลง = ปิด
 */

/** ความกว้างปุ่มที่เผยออกมา (px) — เกิน 44 ของจุดแตะ และพอสำหรับคำว่า "แก้หมวด/บัญชี" 2 บรรทัด */
export const SWIPE_BTN_W = 76;
/** ปุ่มหลังการปัดมากสุด — 3 ปุ่ม = 228px ยังเหลือยอดเงินให้เห็นที่จอ 320 (ที่เหลืออยู่ใน ⋮) */
export const SWIPE_MAX_BTNS = 3;

export type SwipeIntent = "wait" | "swipe" | "scroll";

/**
 * นิ้วขยับไปเท่านี้แล้ว ตั้งใจทำอะไร
 * · ขึ้นลงชัดเจน = เลื่อนหน้า (ปล่อยมือจากการ์ดไปเลย) · ซ้ายขวาชัดเจน = ปัด · ก้ำกึ่ง = รอดูต่อ
 */
export function swipeIntent(dx: number, dy: number): SwipeIntent {
  const x = Math.abs(dx);
  const y = Math.abs(dy);
  if (y > 10 && y > x) return "scroll";
  if (x >= 8 && x >= y * 1.2) return "swipe";
  return "wait";
}

/** ป้ายงานที่เปิดด้วยการปัดขวา (px) — พอสำหรับ "รับของเข้า" + ไอคอน */
export const SWIPE_LEAD_W = 104;

/**
 * ตำแหน่งการ์ดระหว่างลาก — เลยขอบแล้วหนืด (รู้สึกว่าสุดแล้ว) · `base` = 0 (ปิด) หรือ -width (เปิดอยู่)
 * · `lead` = ความกว้างป้ายฝั่งขวา (0 = ปัดขวาไม่ได้) · ปุ่มซ้ายเปิดค้างอยู่ = ปัดขวาแค่ปิด ไม่ทะลุไปเปิดงาน
 */
export function swipeOffset(base: number, dx: number, width: number, lead = 0): number {
  const x = base + dx;
  if (x > 0) return lead > 0 && base === 0 ? (x <= lead ? x : lead + (x - lead) / 5) : x / 6;
  if (x < -width) return -width + (x + width) / 5;
  return x;
}

/** ปล่อยนิ้วแล้วเปิดค้างไว้ไหม · `v` = ความเร็วช่วงท้าย (px/ms · ลบ = ไปทางซ้าย) */
export function swipeOpens(p: { x: number; v: number; width: number }): boolean {
  if (p.v < -0.4) return true; // สะบัดซ้าย
  if (p.v > 0.4) return false; // สะบัดกลับ
  return p.x < -p.width * 0.4;
}

/** ปัดขวาแล้วปล่อย = เปิดงานไหม — เลยครึ่งป้าย หรือสะบัดขวา (แต่ต้องขยับจริง กันนิ้วสั่น) */
export function swipeLead(p: { x: number; v: number; lead: number }): boolean {
  if (p.lead <= 0 || p.v < -0.2) return false;
  return p.x > p.lead * 0.55 || (p.v > 0.4 && p.x > 24);
}

/** ลากหัวแผ่นล่างลงเท่านี้แล้วปล่อย = ปิดไหม · สะบัดลงเร็ว ๆ สั้น ๆ ก็ปิด แต่ต้องขยับจริง (กันนิ้วสั่น) */
export function sheetDragCloses(p: { dy: number; v: number }): boolean {
  if (p.dy <= 0) return false;
  return p.dy > 90 || (p.v > 0.6 && p.dy > 24);
}

/**
 * ลากปิดได้ไหม — กติกาเดียวกับ "กดพื้นหลังแล้วปิด" ของ `<Modal>`
 * 🚨 ฟอร์มที่ตั้ง `backdropClose={false}` (กดพลาดแล้วของที่กรอกหาย / รับเงิน / ออกเอกสาร) ลากแล้วต้องไม่ปิดด้วย
 */
export function sheetDraggable(m: { dismissable: boolean; backdropClose: boolean; busy: boolean }): boolean {
  return m.dismissable && m.backdropClose && !m.busy;
}

/**
 * ลากหัวแผ่นแล้วปล่อย — แผ่นไปหยุดที่ไหน (D246: ลากขึ้นดูเต็มจอได้)
 * · `h` = ความสูงที่เห็นตอนปล่อย · `auto` = สูงตามเนื้อหา · `full` = เต็มจอ · `wasFull` = เริ่มลากจากเต็มจอ
 * · ขยับพอประมาณ (หรือสะบัด) ไปทางไหนก็ไปหยุดทางนั้น ไม่ต้องลากถึงครึ่งจอ — แผ่นเตี้ย ๆ ครึ่งจอคือนิ้วโป้งเอื้อมไม่ถึง
 * 🚨 จากเต็มจอสะบัดลงครั้งเดียว = กลับมาพอดีเนื้อหา ไม่ใช่ปิด · ปิดได้เฉพาะที่ `closable`
 */
export function sheetSettle(p: { h: number; auto: number; full: number; v: number; wasFull: boolean; closable: boolean }): "auto" | "full" | "close" {
  if (p.closable && sheetDragCloses({ dy: p.auto - p.h, v: p.v })) return "close";
  if (p.h <= p.auto) return "auto";
  if (p.v < -0.4) return "full";
  if (p.v > 0.4) return "auto";
  const step = Math.min(100, (p.full - p.auto) / 2);
  return p.wasFull ? (p.full - p.h > step ? "auto" : "full") : (p.h - p.auto > step ? "full" : "auto");
}
