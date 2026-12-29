import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { currentRole } from "@/lib/shared/guard";
import { can } from "@/lib/shared/roles";
import { getTenantPlan } from "@/lib/shared/tenant-plan";
import { workspacesFor, type ModuleKey } from "@/lib/shared/workspaces";
import { mapDbError, mustRead } from "@/lib/shared/dbError";
import { fetchAllRows } from "@/lib/shared/paginate";
import { readSettings, settingValue } from "@/lib/shared/entitySettings";
import { bangkokDateISO } from "@/lib/shared/datetime";
import {
  accountingNumber, barNumber, fermentingCount, payrollNumber, productionNumber, salesNumber, settingsNumber, type AppNumber, type AppNumbers,
} from "@/lib/shared/appNumbers";
import { businessDate, hasSaleWindow } from "@/lib/bar/businessDate";
import { dashboardData, type Tx } from "@/lib/accounting/calc";
import { fetchAllTransactions } from "@/lib/accounting/reportLoaders";
import { issuedTxIdsOf } from "@/lib/accounting/whtCancel";

/**
 * D246 — ตัวเลขบนวิดเจ็ตของหน้ารวมแอป
 *
 * ★ เป็น GET ไม่ใช่ server action โดยตั้งใจ: action ของ Next เข้าคิวทีละตัว — ตัวเลขที่อ่านช้าจะขวางปุ่มบันทึกของหน้าหลัง
 * ★ อ่านด้วยสิทธิ์ของผู้ใช้ (RLS) และกิจการของ**แต่ละแอป** (client แยกต่อแอป · D240) — ไม่มี service role
 * 🚨 แอปหนึ่งอ่านไม่ได้ = แอปนั้นขึ้นว่าอ่านไม่ได้ แอปอื่นยังขึ้นปกติ (ห้ามคืน 0 แทน · D89)
 */
type Db = Awaited<ReturnType<typeof createClient>>;

const exact = (res: { count: number | null; error: { message: string } | null }, what: string): number => {
  if (res.error || res.count === null) throw new Error(`อ่าน${what}ไม่สำเร็จ: ${res.error ? mapDbError(res.error) : "ไม่ได้จำนวน"}`);
  return res.count;
};
const all = <T,>(label: string, page: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>) =>
  fetchAllRows<T>(async (f, t) => page(f, t), { label });

const READ: Record<ModuleKey, (db: Db, entityId: string) => Promise<AppNumber>> = {
  async bar(db, entityId) {
    const s = await readSettings(db, ["bar_day_start", "bar_day_end"], entityId);
    const win = { start: settingValue(s, "bar_day_start"), end: settingValue(s, "bar_day_end") };
    const today = businessDate(new Date(), win);
    const [paid, open] = await Promise.all([
      all<{ grand_total: number | null }>("บิลวันนี้", (f, t) =>
        db.from("bar_sale").select("grand_total").eq("entity_id", entityId).eq("status", "ปกติ").eq("business_date", today).order("sale_no").range(f, t)),
      db.from("bar_sale").select("sale_no", { count: "exact", head: true }).eq("entity_id", entityId).eq("status", "เปิดอยู่"),
    ]);
    return barNumber(Math.round(paid.reduce((n, r) => n + (Number(r.grand_total) || 0), 0) * 100) / 100, exact(open, "บิลที่เปิดอยู่"), hasSaleWindow(win));
  },

  // นิยามเดียวกับคิวบนแดชบอร์ดบัญชี (D175) — อ่านเฉพาะแถวที่มีหัก ณ ที่จ่าย ไม่ใช่ทั้งสมุด
  async accounting(db, entityId) {
    const [txs, certs] = await Promise.all([
      fetchAllTransactions(db, (q) => q.eq("type", "รายจ่าย").gt("wht_amount", 0)),
      all<{ tx_ids: string[] | null; status: string | null }>("ประวัติใบ 50 ทวิ", (f, t) =>
        db.from("wht_certificates").select("tx_ids, status").order("doc_no").range(f, t)),
    ]);
    return accountingNumber(dashboardData(bangkokDateISO().slice(0, 7), entityId, txs as unknown as Tx[], issuedTxIdsOf(certs)).whtPending.length);
  },

  async sales(db, entityId) {
    return salesNumber(exact(
      await db.from("sales_orders").select("qu_no", { count: "exact", head: true }).eq("entity_id", entityId).eq("status", "รอคลังจัดส่ง"),
      "ออเดอร์รอส่งของ",
    ));
  },

  async production(db, entityId) {
    const batches = (table: "log_ferment" | "log_distill" | "log_ferment_draw", label: string) =>
      all<{ batch: string }>(label, (f, t) => db.from(table).select("batch").eq("entity_id", entityId).order("id").range(f, t));
    const [ferment, distill, draw] = await Promise.all([
      batches("log_ferment", "รายการหมัก"), batches("log_distill", "รายการปิด batch"), batches("log_ferment_draw", "รายการรินน้ำสุราแช่"),
    ]);
    const of = (rows: { batch: string }[]) => rows.map((r) => String(r.batch));
    const ended = [...of(distill), ...of(draw)];
    const open = [...new Set(of(ferment))].filter((b) => !ended.includes(b));
    const runs = open.length === 0 ? [] : await all<{ batch: string }>("ค่าที่อ่านระหว่างกลั่น", (f, t) =>
      db.from("log_distill_run").select("batch").eq("entity_id", entityId).eq("is_redistill", false).in("batch", open).order("id").range(f, t));
    return productionNumber(fermentingCount(open, ended, of(runs)));
  },

  async payroll(db, entityId) {
    const rows = mustRead(
      await db.from("payroll_periods").select("month, status").eq("entity_id", entityId).order("period_id", { ascending: false }).limit(1),
      "งวดเงินเดือน",
    ) as { month: number; status: string }[] | null;
    return payrollNumber(rows?.[0] ?? null);
  },
};

async function readApp(key: ModuleKey): Promise<AppNumber> {
  const db = await createClient({ module: key });
  const entityId = mustRead(await db.rpc("my_current_entity"), "กิจการของแอป") as string | null;
  if (!entityId) throw new Error("ยังไม่มีกิจการ");
  return READ[key](db, entityId);
}

export async function GET() {
  const [role, plan] = await Promise.all([currentRole(), getTenantPlan()]);
  const jobs: [keyof AppNumbers, () => Promise<AppNumber>][] = workspacesFor(role, plan.modules).map((w) => [w.key, () => readApp(w.key)]);
  if (can(role, "admin")) {
    jobs.push(["settings", async () => {
      const db = await createClient({ module: null });
      return settingsNumber(exact(await db.from("profiles").select("id", { count: "exact", head: true }), "จำนวนผู้ใช้"));
    }]);
  }
  const out: AppNumbers = {};
  await Promise.all(jobs.map(async ([key, read]) => {
    out[key] = await read().catch((e) => {
      console.error(`[app-numbers] ${key}:`, e);
      return { failed: true } as const;
    });
  }));
  return NextResponse.json(out, { headers: { "cache-control": "no-store" } });
}
