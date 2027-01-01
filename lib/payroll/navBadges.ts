/**
 * เลขแดงบนแถบล่างของแอปเงินเดือน (D251) — กติกาอยู่ `lib/shared/navBadges.ts`
 *
 * · `period` = งวดที่บันทึกยอดไว้แล้วแต่ยังลงบัญชีไม่ครบ (ตัวตัดสินเดียวกับแถบขั้นถัดไปบนจอ `periodsToPost`)
 * · `filing` ไม่มีเลขโดยตั้งใจ: เดือนเก่าก่อนมีปุ่ม "ยื่นแล้ว" (0146) ไม่เคยถูกจด ⇒ นับตอนนี้ = เลขแดงของที่ยื่นไปแล้วทั้งหมด
 */
import { mustRead } from "@/lib/shared/dbError";
import { readBadges, type BadgeReader } from "@/lib/shared/navBadges";
import { fetchAllRows } from "@/lib/shared/paginate";
import { periodsToPost, type OpenPeriod, type SavedLine } from "./periodSteps";
import type { LegAmountSource } from "./types";

type ItemDb = { period_id: string; computed: { gross?: unknown; items?: SavedLine["items"] } | null; gross: number; net: number; sso: number; sso_employer: number; wht: number };

export const payrollBadges: BadgeReader = (db, entityId) => readBadges({
  period: async () => {
    const open = mustRead(await db.from("payroll_periods").select("period_id, status, post_state").eq("entity_id", entityId).neq("status", "posted"), "งวดเงินเดือน") as { period_id: string; status: OpenPeriod["status"]; post_state: Record<string, unknown> | null }[];
    if (open.length === 0) return 0;
    const [legs, items] = await Promise.all([
      db.from("pay_post_legs").select("code, name, amount_source, component_code, active").eq("entity_id", entityId),
      fetchAllRows<ItemDb>(async (from, to) => await db.from("payroll_items").select("period_id, computed, gross, net, sso, sso_employer, wht", { count: "exact" })
        .eq("entity_id", entityId).in("period_id", open.map((p) => p.period_id)).order("period_id").order("emp_id").range(from, to), { label: "รายการเงินเดือนของงวด" }),
    ]);
    return periodsToPost(
      open.map((p) => ({ periodId: p.period_id, status: p.status, postState: p.post_state })),
      items.filter((r) => typeof r.computed?.gross === "number").map((r) => ({
        periodId: r.period_id, gross: Number(r.gross), net: Number(r.net), sso: Number(r.sso), ssoEmployer: Number(r.sso_employer), wht: Number(r.wht), items: r.computed?.items ?? [],
      })),
      (mustRead(legs, "ขาลงบัญชีเงินเดือน") as { code: string; name: string; amount_source: LegAmountSource; component_code: string | null; active: boolean | null }[])
        .map((l) => ({ code: l.code, name: l.name, amountSource: l.amount_source, componentCode: l.component_code ?? undefined, category: "", active: l.active !== false })),
    );
  },
}, (page, e) => console.error(`[nav-badges] payroll.${page}:`, e));
