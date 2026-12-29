/**
 * D247 — กติกาปัดซ้าย/ขวาเปลี่ยนหน้า และดึงลงโหลดใหม่ (ตรรกะล้วน มีเทส)
 */

/** ตำแหน่งหน้าระหว่างลาก — ไม่มีหน้าถัดไปทางนั้น = หนืด */
export function pageOffset(dx: number, has: { prev: boolean; next: boolean }): number {
  if ((dx > 0 && !has.prev) || (dx < 0 && !has.next)) return dx / 4;
  return dx;
}

/** ปล่อยนิ้วแล้วไปหน้าไหน: -1 ก่อนหน้า · 0 อยู่ที่เดิม · 1 ถัดไป (`v` = px/ms ช่วงท้าย · ลบ = ไปทางซ้าย) */
export function pageSettle(p: { dx: number; v: number; width: number; prev: boolean; next: boolean }): -1 | 0 | 1 {
  const far = Math.abs(p.dx) > p.width * 0.3;
  // สะบัดเร็ว ๆ สั้น ๆ ก็ไป — แต่ต้องสะบัดทางเดียวกับที่ลาก (ลากไปแล้วสะบัดกลับ = เปลี่ยนใจ)
  const flick = Math.abs(p.v) > 0.35 && Math.abs(p.dx) > 24;
  if (Math.abs(p.v) > 0.35 && Math.sign(p.v) !== Math.sign(p.dx)) return 0;
  if (!far && !flick) return 0;
  if (p.dx < 0) return p.next ? 1 : 0;
  return p.prev ? -1 : 0;
}

/** ดึงลง: ความสูงที่เผยออกมา (หนืดลงครึ่งหนึ่ง มีเพดาน) */
export const pullHeight = (dy: number): number => Math.max(0, Math.min(96, dy * 0.5));
export const PULL_FIRE = 52;
export const pullFires = (h: number): boolean => h > PULL_FIRE;

/** กลับเข้าแอป/เน็ตกลับมา ควรโหลดใหม่ไหม — เพิ่งโหลดไปไม่กี่วินาทีไม่ต้อง */
export const REFRESH_AFTER_MS = 20_000;
export const wantsRefresh = (p: { visible: boolean; now: number; loadedAt: number }): boolean =>
  p.visible && p.now - p.loadedAt >= REFRESH_AFTER_MS;
