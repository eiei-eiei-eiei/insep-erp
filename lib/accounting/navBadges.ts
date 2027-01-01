/**
 * เลขแดงบนแถบล่างของแอปบัญชี (D251) — กติกาอยู่ `lib/shared/navBadges.ts` · ตัวนับอยู่ `todo.ts`
 * · `apar` = บิลเลยวันครบกำหนด (ต้องจ่าย + รอรับ) · บิลที่ยังไม่ถึงกำหนด/ไม่ได้ตั้งวันไม่นับ
 * · `tax-docs` = บิลที่จ่ายเดือนนี้แล้วยังไม่ได้ออก 50ทวิ
 */
import { bangkokDateISO } from "@/lib/shared/datetime";
import { readBadges, type BadgeReader } from "@/lib/shared/navBadges";
import { overdueBills, whtToIssue } from "./todo";

export const accountingBadges: BadgeReader = (db, entityId) => {
  const today = bangkokDateISO(); // เซิร์ฟเวอร์เป็นเวลา UTC — ต้องนับวันตามปฏิทินไทย
  return readBadges({
    apar: async () => { const n = await overdueBills(db, entityId, today); return n.pay + n.receive; },
    "tax-docs": () => whtToIssue(db, entityId, today),
  }, (page, e) => console.error(`[nav-badges] accounting.${page}:`, e));
};
