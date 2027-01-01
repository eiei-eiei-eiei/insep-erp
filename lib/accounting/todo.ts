/**
 * lib/accounting/todo — "งานที่รออยู่" ของบัญชี (D251)
 * ★ นับที่เดียว: เลขแดงบนแถบล่าง (`navBadges.ts`) กับแถวงานบนแดชบอร์ดต้องได้เลขเดียวกัน
 *   และตรงกับรายการที่เปิดไปเจอ — เกินกำหนดใช้ `isOverdue` · 50ทวิ ใช้คิวเดียวกับหน้าสรรพากร (`dashboardDataRange` · D175)
 * 🚨 อ่านไม่ได้ = throw ห้ามคืน 0 (อ่านว่า "ไม่มีงาน")
 */
import type { createClient } from "@/lib/supabase/server";
import { lastDayOfMonth } from "@/lib/shared/periodRange";
import { ADVANCE_TYPE } from "./advance";
import { dashboardDataRange, type Tx } from "./calc";
import { isOverdue } from "./due";
import { fetchAllTransactions, loadIssuedTxIds } from "./reportLoaders";

type Db = Awaited<ReturnType<typeof createClient>>;
const inEntity = (entityId: string) => (r: { entity_id: string }) => entityId === "ALL" || r.entity_id === entityId;

/** บิลค้างที่เลยวันครบกำหนด — ต้องจ่าย / รอรับ */
export async function overdueBills(db: Db, entityId: string, today: string): Promise<{ pay: number; receive: number }> {
  const rows = (await fetchAllTransactions(db, (q) => q.eq("status", "ปกติ").not("ap_ar_status", "is", null).lt("due_date", today))) as unknown as (Tx & { due_date: string | null })[];
  const late = rows.filter(inEntity(entityId)).filter((r) => isOverdue(r.due_date, today));
  const pay = late.filter((r) => r.ap_ar_status === "AP").length;
  return { pay, receive: late.length - pay };
}

/** บิลที่จ่ายเดือนนี้แล้วหักภาษีไว้ แต่ยังไม่ได้ออก 50ทวิ */
export async function whtToIssue(db: Db, entityId: string, today: string): Promise<number> {
  const from = `${today.slice(0, 7)}-01`;
  const [txs, issued] = await Promise.all([
    // เอามาเกินได้ ขาดไม่ได้ — ตัวตัดสินเดือนอยู่ใน dashboardDataRange (วันที่จ่ายจริง · ไม่มีจึงใช้วันที่รายการ/ใบกำกับ)
    fetchAllTransactions(db, (q) => q.eq("status", "ปกติ").eq("type", "รายจ่าย").gt("wht_amount", 0).or(`settled_on.gte.${from},transaction_date.gte.${from},tax_invoice_date.gte.${from}`)),
    loadIssuedTxIds(db),
  ]);
  return dashboardDataRange({ from, to: lastDayOfMonth(today.slice(0, 7)) }, entityId, txs as unknown as Tx[], issued).whtPending.length;
}

/** สำรองจ่ายที่ยังไม่เคลีย — ทั้งที่กิจการนี้จ่ายแทนไป และที่กิจการอื่นจ่ายแทนให้ (ขอบเขตเดียวกับการ์ดสำรองจ่าย) */
async function advancesOpen(db: Db, entityId: string): Promise<number> {
  const rows = (await fetchAllTransactions(db, (q) => q.eq("type", ADVANCE_TYPE).eq("status", "ปกติ").eq("advance_status", "รอเบิกคืน"))) as unknown as { entity_id: string; advance_for_entity: string | null }[];
  return rows.filter((r) => inEntity(entityId)(r) || r.advance_for_entity === entityId).length;
}

export type Todo = { wht: number; pay: number; receive: number; advance: number };
export async function readTodo(db: Db, entityId: string, today: string): Promise<Todo> {
  const [late, wht, advance] = await Promise.all([overdueBills(db, entityId, today), whtToIssue(db, entityId, today), advancesOpen(db, entityId)]);
  return { wht, pay: late.pay, receive: late.receive, advance };
}
