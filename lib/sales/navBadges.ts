/**
 * เลขแดงบนแถบล่างของแอปขาย (D251) — กติกาอยู่ `lib/shared/navBadges.ts`
 *
 * · `warehouse` = ออเดอร์สถานะ "รอคลังจัดส่ง" (จำนวนการ์ดในหน้าคลัง)
 * · `orders` = ออเดอร์ที่ **ค้างรับเงินเกินกำหนด** (ตัวตัดสินเดียวกับป้าย "เกินกำหนด" บนการ์ด `overdueDays`)
 *   ใบที่แค่รอลูกค้าตกลง/ยังไม่ถึงกำหนดไม่นับ — ไม่มีอะไรให้ทำต่อ เลขจะไม่มีวันหาย
 */
import { readBadges, type BadgeReader } from "@/lib/shared/navBadges";
import { fetchAllRows } from "@/lib/shared/paginate";
import { overdueDays } from "./orderBoard";
import { loadPlansFor } from "./orderLoaders";

type OpenRow = { qu_no: string; status: string; outstanding_balance: number; due_date: string | null; dep_due_date: string | null };

export const salesBadges: BadgeReader = (db, entityId) => readBadges({
  warehouse: async () => {
    const r = await db.from("sales_orders").select("qu_no", { count: "exact", head: true }).eq("entity_id", entityId).eq("status", "รอคลังจัดส่ง");
    if (r.error || r.count === null) throw new Error(r.error?.message ?? "ไม่ได้จำนวนออเดอร์รอส่ง");
    return r.count;
  },
  orders: async () => {
    const rows = await fetchAllRows<OpenRow>(async (from, to) => await db.from("sales_orders").select("qu_no, status, outstanding_balance, due_date, dep_due_date", { count: "exact" })
      .eq("entity_id", entityId).neq("status", "ปิดการขาย").neq("status", "ยกเลิก").gt("outstanding_balance", 0).order("qu_no").range(from, to), { label: "ออเดอร์ที่ค้างรับเงิน" });
    if (rows.length === 0) return 0;
    const { plans } = await loadPlansFor(db, rows.map((r) => r.qu_no));
    // เซิร์ฟเวอร์เป็นเวลา UTC — ต้องนับวันตามปฏิทินไทย
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Bangkok" }).format(new Date());
    return rows.filter((r) => overdueDays({
      status: r.status, outstandingBalance: Number(r.outstanding_balance) || 0, dueDate: (r.due_date ?? "").slice(0, 10), depDueDate: r.dep_due_date ?? "", installments: plans.get(r.qu_no),
    }, today) > 0).length;
  },
}, (page, e) => console.error(`[nav-badges] sales.${page}:`, e));
