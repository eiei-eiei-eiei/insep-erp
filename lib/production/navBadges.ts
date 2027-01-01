/**
 * เลขแดงบนแถบล่างของแอปผลิต (D251) — กติกาอยู่ `lib/shared/navBadges.ts`
 *
 * · `monitor` = batch ที่ยังหมักอยู่และวันนี้ยังไม่ได้จดค่า — นิยามเดียวกับกล่อง "วันนี้ยังไม่ได้จดค่า"
 *   บนหน้าจอ (`isReadingDue` + `isFermenting`): ปิด/รินแล้ว เริ่มกลั่นแล้ว หรือเงียบเกิน 60 วัน = ไม่นับ
 * · คนที่จดค่าไม่ได้ (ไม่มี prod.write) = ไม่ขึ้นเลข
 */
import { readBadges, type BadgeDb, type BadgeReader } from "@/lib/shared/navBadges";
import { fetchAllRows } from "@/lib/shared/paginate";
import { can } from "@/lib/shared/roles";
import { batchChunks } from "./batchStep";
import { isReadingDue, readingSince } from "./readingDue";

type Row = { batch: string };
type Ferment = Row & { ferment_date: string | null };
type Read = Row & { measure_date: string };
const LABEL = { log_ferment: "รายการหมัก", log_distill: "รายการปิด batch", log_ferment_draw: "รายการรินน้ำสุราแช่" } as const;

const allBatches = (db: BadgeDb, entityId: string, table: "log_distill" | "log_ferment_draw") =>
  fetchAllRows<Row>(async (from, to) => await db.from(table).select("batch", { count: "exact" }).eq("entity_id", entityId).order("id").range(from, to), { label: LABEL[table] });

export const productionBadges: BadgeReader = async (db, entityId, role) => (!can(role, "prod.write") ? {} : readBadges({
  monitor: async () => {
    const [ferment, closed, drawn] = await Promise.all([
      fetchAllRows<Ferment>(async (from, to) => await db.from("log_ferment").select("batch, ferment_date", { count: "exact" }).eq("entity_id", entityId).order("id").range(from, to), { label: LABEL.log_ferment }),
      allBatches(db, entityId, "log_distill"), allBatches(db, entityId, "log_ferment_draw"),
    ]);
    const done = new Set([...closed, ...drawn].map((r) => r.batch));
    const open = [...new Set(ferment.map((r) => r.batch))].filter((b) => b && !done.has(b));
    // เซิร์ฟเวอร์เป็นเวลา UTC — วันนี้ต้องตามปฏิทินไทย
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Bangkok" }).format(new Date());
    const parts = await Promise.all(batchChunks(open).map((names) => Promise.all([
      fetchAllRows<Row>(async (from, to) => await db.from("log_distill_run").select("batch", { count: "exact" }).eq("entity_id", entityId).eq("is_redistill", false).in("batch", names).order("id").range(from, to), { label: "ค่าที่อ่านระหว่างกลั่น" }),
      fetchAllRows<Read>(async (from, to) => await db.from("log_ferment_monitor").select("batch, measure_date", { count: "exact" }).eq("entity_id", entityId).gte("measure_date", readingSince(today)).in("batch", names).order("id").range(from, to), { label: "ค่าติดตามหมักวันนี้" }),
    ])));
    const distilling = new Set(parts.flatMap(([runs]) => runs.map((r) => r.batch)));
    const reads = new Map<string, string[]>(), started = new Map<string, string>();
    for (const r of parts.flatMap(([, x]) => x)) reads.set(r.batch, [...(reads.get(r.batch) ?? []), String(r.measure_date).slice(0, 10)]);
    // หลายถัง = หลายแถว — วันลงหมักของ batch = วันแรกสุด (เหมือนการ์ดบนกระดาน)
    for (const r of ferment) { const d = String(r.ferment_date ?? "").slice(0, 10); if (d && d < (started.get(r.batch) ?? "9999")) started.set(r.batch, d); }
    return open.filter((b) => isReadingDue({ fermenting: !distilling.has(b), fermentDate: started.get(b) ?? "", readDates: reads.get(b) ?? [] }, today)).length;
  },
}, (page, e) => console.error(`[nav-badges] production.${page}:`, e)));
