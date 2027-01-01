import "server-only";
import { createClient } from "@/lib/supabase/server";
import { mustRead, mapDbError } from "@/lib/shared/dbError";
import { fetchAllRows, fetchUpTo } from "@/lib/shared/paginate";
import { batchChunks } from "@/lib/production/batchStep";
import { materialOnHand, type FermentRow } from "@/lib/production/recipe";
import { pendingLotWindow } from "@/lib/production/redistill";
import { LIST_STEP } from "@/lib/shared/loadMore";
import { STOCK_CHECK_ACTION, type CheckRow, type StockCheckRead } from "@/lib/production/stockCheck";
import { fillMissingStock } from "@/lib/shared/productStock";

/**
 * D202 — อ่าน n แถวแรกตามลำดับของ query (ปุ่ม "โหลดเพิ่ม" ของรายการล่าสุดใต้ฟอร์ม)
 * · จอขอ n = จำนวนที่จะโชว์ + 1 เพื่อรู้ว่ายังมีต่อ · เกิน 1,000 วนอ่านเป็นก้อน
 * · 🚨 อ่านพลาด = throw (D89) — เดิมทิ้ง error แล้วโชว์ลิสต์ว่างที่อ่านว่า "ยังไม่มีรายการ"
 */
async function topRows<T>(
  build: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
  n: number,
): Promise<T[]> {
  const { rows } = await fetchUpTo<T>(async (from, to) => {
    const r = await build(from, to);
    return { data: r.data ?? [], error: r.error };
  }, Math.max(1, Math.floor(n)));
  return rows;
}

/**
 * D212 — อ่าน **ครบทุกแถว** (วนทีละ 1,000) + อ่านพลาด = throw ข้อความไทย
 * 🪤 เดิมหลายตัวอ่านแบบ `{ data } = await …` ⇒ (1) PostgREST ตัดที่ 1,000 แถวเงียบ ๆ
 *    (เช่น `log_distill_run` 1 แถวต่อค่าที่อ่าน 1 ครั้ง — กระดาน batch นับหม้อผิด · หน้าประวัติรายชื่อ batch หาย)
 *    (2) ทิ้ง error = จอโชว์ "ไม่มีข้อมูล" ทั้งที่อ่านไม่ได้ (D89)
 * 🚨 query ต้องมี `.order(...)` ที่ไม่ซ้ำ (ปิดท้ายด้วย id) ไม่งั้นแบ่งหน้าแล้วแถวซ้ำ/หล่น
 */
async function readAll<T = Record<string, unknown>>(
  label: string,
  build: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
): Promise<T[]> {
  return fetchAllRows<T>(async (from, to) => {
    const r = await build(from, to);
    return { data: r.data ?? [], error: r.error ? { message: `โหลด${label}ไม่สำเร็จ — ${mapDbError(r.error)}` } : null };
  }, { label });
}
import {
  pendingBatches,
  remainingDistillVol,
  remainingFermentedVol,
  isFermented,
} from "@/lib/production/calc";

/** master data โดเมนผลิต (materials/containers/products) */
export async function getProductionMasters() {
  const supabase = await createClient();
  // D212 — อ่านพลาด = หน้า error (ไม่ใช่ทะเบียนว่าง แล้วผู้ใช้เพิ่มรายการซ้ำ)
  const [materials, containers, products] = await Promise.all([
    readAll("ทะเบียนวัตถุดิบ", (f, t) => supabase.from("materials").select("*").order("material_id").range(f, t)),
    readAll("ทะเบียนภาชนะ", (f, t) => supabase.from("containers").select("*").order("container_id").range(f, t)),
    readAll("ทะเบียนสินค้า", (f, t) => supabase.from("products").select("*").order("product_id").range(f, t)),
  ]);
  return { materials, containers, products };
}

/** P11: batch ที่หมักแล้วยังไม่กลั่น (ใช้หน้ากลั่น/monitor) */
export async function getPendingBatches() {
  const supabase = await createClient();
  // 🚨 D212 — อ่าน log_distill ไม่ได้/ไม่ครบ = batch ที่ปิดแล้วกลับมาโผล่ "รอกลั่น" (เสี่ยงกลั่นซ้ำ batch เดิม)
  //    ⇒ อ่านครบทุกแถว + อ่านพลาดให้พัง ไม่ใช่เดา
  const [ferment, distill, draw, prods] = await Promise.all([
    readAll("รายการหมัก", (f, t) => supabase
      .from("log_ferment")
      .select("batch, product_name, material_amounts, ferment_date")
      .order("id")
      .range(f, t)),
    readAll("รายการปิด batch", (f, t) => supabase.from("log_distill").select("batch").order("id").range(f, t)),
    // D78: สุราแช่ไม่มีการกลั่น — batch จบเมื่อรินน้ำสุราออกจากถัง
    //      ★ ไม่รวมตัวนี้ = batch ของสุราแช่ที่รินแล้วจะค้างอยู่ในรายการ "รอกลั่น" ตลอดกาล
    readAll("รายการรินน้ำสุราแช่", (f, t) => supabase.from("log_ferment_draw").select("batch").order("id").range(f, t)),
    readAll("ทะเบียนสินค้า", (f, t) => supabase.from("products").select("name, liquor_type").order("product_id").range(f, t)),
  ]);
  const ferments = ferment.map((f) => ({
    batch: f.batch as string,
    productName: f.product_name as string,
    materialAmounts: f.material_amounts as string | null,
  }));
  const done = [
    ...distill.map((d) => d.batch as string),
    ...draw.map((d) => d.batch as string),
  ];

  // D80: ติดธง "batch นี้เป็นสุราแช่ไหม" ให้แท็บกลั่นกรองออก
  // 🪤 **ห้ามกรองในนี้ตรง ๆ** — ฟังก์ชันนี้ใช้ร่วมกับแท็บ **ติดตามหมัก** ด้วย
  //    และ batch สุราแช่ก็ต้องวัด pH/Brix ได้เหมือนกัน (วิธีเดียวกับ getBatchBoard)
  const fermentedNames = new Set(
    prods.filter((p) => isFermented(p.liquor_type as string | null)).map((p) => String(p.name)),
  );
  // 🪤 liquor_type ว่าง = **ไม่ถือว่าแช่** → ยังโชว์ในแท็บกลั่น (กติกา D78: ห้าม default เป็นกลั่น
  //    ก็จริง แต่การ "ซ่อน" ก็เป็นการเดาเหมือนกัน — ปล่อยให้แถบเตือนในแท็บรายงานจัดการ)
  return pendingBatches(ferments, done).map((b) => ({
    ...b,
    fermented: fermentedNames.has(b.productName),
  }));
}

/**
 * เลขถัดไปของ batch / ล็อตกลั่นซ้ำ ณ วันที่นั้น — รูปแบบตาม ตั้งค่า → เลขเอกสาร (D100)
 * ปริยาย = รูปแบบเดิมเป๊ะ (`12/69` golden P12 · `S1/69` D94)
 * ★ `fn_suggest_doc_no` เสนอเลขโดยไม่กินเลข (ผู้ใช้ยังพิมพ์เลขเองได้) และข้ามเลขที่มีอยู่แล้วใน
 *   หมัก/ปิด batch/รินสุราแช่ (batch) · log_redistill (ล็อต) **ของกิจการนั้น** (D189 · เดิมทั้ง tenant)
 * 🚨🚨 D89 — ว่างเพราะอ่านไม่ได้ = เลขวนกลับไปเริ่มที่ 1 แล้ว **ชน batch เดิม**
 *    กติกาเหล็ก "1 batch = 1 แถว log_distill" พังทันที และฟอร์ม ภส. หักส่าซ้ำ → ยอมพังแทน
 */
async function suggestProdNo(
  type: "prod_batch" | "prod_lot",
  entityId: string,
  dateISO: string,
  label: string,
): Promise<string> {
  if (!dateISO) return ""; // ของเดิม: ยังไม่เลือกวัน = ยังไม่เสนอเลข
  const supabase = await createClient();
  const data = mustRead(
    // ★ D189 (ทาง Y Q5): เลขนับต่อกิจการ — ส่งกิจการของจอ (ไม่ตรงกับที่เลือกอยู่ = DB บล็อกให้รีเฟรช)
    await supabase.rpc("fn_suggest_doc_no", { p_type: type, p_entity: entityId, p_date: dateISO }),
    label,
  );
  return String(data ?? "");
}

/** P12: เลข batch ถัดไปของวันที่ */
export async function getNextBatchNumber(entityId: string, dateISO: string) {
  return suggestProdNo("prod_batch", entityId, dateISO, "เลข batch ถัดไป");
}

/** เลขล็อตกลั่นซ้ำถัดไปของวันที่ (D94) */
export async function getNextLotNumber(entityId: string, dateISO: string) {
  return suggestProdNo("prod_lot", entityId, dateISO, "เลขล็อตถัดไป");
}

/** P9: ปริมาณสุราคงเหลือรอปรุง ต่อชื่อสุรา */
export async function getRemainingDistillVol(productName: string) {
  if (!productName) return 0;
  const supabase = await createClient();
  // 🚨 D89 — ว่าง = คงเหลือผิด → ปรุงเกินของที่มีจริง แล้วยอดบนฟอร์ม ภส. เพี้ยนตาม
  // 🚨 D212 — เกิน 1,000 แถวต่อชื่อสุราเดิมถูกตัดเงียบ ๆ = คงเหลือผิดเหมือนกัน ⇒ อ่านครบ
  const [distill, dilute] = await Promise.all([
    readAll("บันทึกกลั่น", (f, t) => supabase.from("log_distill").select("vol").eq("product_name", productName).order("id").range(f, t)),
    readAll("บันทึกปรุง", (f, t) => supabase.from("log_dilute").select("start_vol").eq("product_name", productName).order("id").range(f, t)),
  ]);
  return remainingDistillVol(
    distill.map((d) => d.vol as number),
    dilute.map((d) => d.start_vol as number),
  );
}

/** D78: ปริมาณน้ำสุราแช่คงเหลือรอบรรจุ ต่อชื่อสุรา (คู่แฝดของ getRemainingDistillVol) */
export async function getRemainingFermentedVol(productName: string) {
  if (!productName) return 0;
  const supabase = await createClient();
  // D212 — อ่านครบทุกแถว (คู่แฝดของ getRemainingDistillVol)
  const [draw, prodRows] = await Promise.all([
    readAll("บันทึกรินน้ำสุราแช่", (f, t) => supabase.from("log_ferment_draw").select("vol, final_vol").eq("product_name", productName).order("id").range(f, t)),
    readAll("ทะเบียนสินค้า", (f, t) => supabase.from("products").select("product_id, name, bottle_size_l").eq("name", productName).order("product_id").range(f, t)),
  ]);
  const ids = prodRows.map((p) => String(p.product_id));
  const sizeById = new Map(prodRows.map((p) => [String(p.product_id), Number(p.bottle_size_l) || 0]));
  let packed: number[] = [];
  if (ids.length > 0) {
    const data = await readAll("บันทึกบรรจุ", (f, t) => supabase
      .from("log_product")
      .select("product_id, amount, trans_type")
      .in("product_id", ids)
      .eq("trans_type", "รับ")
      .order("id")
      .range(f, t));
    packed = data.map((r) => (Number(r.amount) || 0) * (sizeById.get(String(r.product_id)) ?? 0));
  }
  return remainingFermentedVol(
    draw.map((d) => ({ vol: d.vol as number, final_vol: d.final_vol as number | null })),
    packed,
  );
}

/** D78: รายการรินน้ำสุราแช่ล่าสุด (แก้/ลบได้จากแอป — FLOW_REDESIGN sec 10) */
export async function getRecentDraws(limit: number = LIST_STEP.prodRecent + 1) {
  const supabase = await createClient();
  return topRows((from, to) => supabase
    .from("log_ferment_draw")
    .select("id, draw_date, product_name, batch, vol, abv, adjust_date, water, final_vol, final_abv, note")
    .order("draw_date", { ascending: false })
    .order("id", { ascending: false })
    .range(from, to), limit);
}

/**
 * สต็อกขวดคงเหลือ (stock_product join ชื่อสินค้า)
 * ★ D227 — สินค้าในทะเบียนที่ไม่มีแถวสต็อก (ไม่เคยบรรจุ · 0133 ไม่สร้างแถว 0 ให้แล้ว) ขึ้นยอด 0
 *   ไม่งั้นจอซ่อนสินค้านั้นไปเลย · "อัปเดตล่าสุด" เป็น null (จอโชว์ "—")
 */
export async function getProductStock() {
  const supabase = await createClient();
  // D212 — อ่านพลาดเดิมคืน [] = จอสต็อก "ไม่มีของ" · ตอนนี้ขึ้นหน้า error
  const [stock, products] = await Promise.all([
    readAll("สต็อกขวด", (f, t) => supabase
      .from("stock_product")
      .select("product_id, balance, last_updated, products(name, degree, bottle_size_l)")
      .order("product_id")
      .range(f, t)),
    readAll("ทะเบียนสินค้า", (f, t) => supabase.from("products").select("product_id, name, degree, bottle_size_l").order("product_id").range(f, t)),
  ]);
  return fillMissingStock(stock as unknown as StockListRow[], products as unknown as ProductLite[], (p) => ({
    product_id: p.product_id,
    balance: 0,
    last_updated: null,
    products: { name: p.name, degree: p.degree, bottle_size_l: p.bottle_size_l },
  }));
}
type ProductLite = { product_id: string; name: string; degree: number | null; bottle_size_l: number | null };
type StockListRow = {
  product_id: string;
  balance: number;
  last_updated: string | null;
  products: { name: string; degree: number | null; bottle_size_l: number | null } | null;
};

/**
 * D225 — รอบตรวจสต็อกอัตโนมัติล่าสุดของ tenant (แถว STOCK_CHECK ใน integration_log · RLS ให้ prod.read อ่านได้)
 * 🚨 อ่านไม่ได้ ≠ ไม่เคยตรวจ (D89) — แต่บรรทัดนี้เป็นของเสริม ไม่ล้มทั้งหน้าผลิต: คืน error ให้จอขึ้นบรรทัดเตือนแทน
 */
export async function getLastStockCheck(): Promise<StockCheckRead> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("integration_log")
    .select("status, created_at, message, payload")
    .eq("action", STOCK_CHECK_ACTION)
    .order("id", { ascending: false })
    .limit(1);
  if (error) return { ok: false, error: mapDbError(error) };
  return { ok: true, row: (data?.[0] as CheckRow | undefined) ?? null };
}

/** ประวัติค่าวัดหมัก (Log_FermentMonitor) ของ batch เรียงเก่า→ใหม่ (สำหรับตาราง+กราฟ) */
export async function getFermentMonitor(batch: string) {
  if (!batch) return [];
  const supabase = await createClient();
  return readAll("ค่าติดตามหมัก", (f, t) => supabase
    .from("log_ferment_monitor")
    .select("id, measure_date, measure_time, ph, brix, temp, note")
    .eq("batch", batch)
    .order("measure_date")
    .order("measure_time")
    .order("id")
    .range(f, t));
}

/** D251 — แถวหมักของ batch ล่าสุดของสุรานี้ (ต้นทางของ "เติมสูตร" บนมือถือ · รวม/เรียงที่ `lib/production/recipe`) */
export async function getLastFermentRows(productName: string): Promise<FermentRow[]> {
  if (!productName) return [];
  const supabase = await createClient();
  const last = mustRead(
    await supabase.from("log_ferment").select("batch").eq("product_name", productName)
      .order("ferment_date", { ascending: false }).order("id", { ascending: false }).limit(1),
    "สูตรล่าสุดของสุรานี้",
  )?.[0]?.batch as string | undefined;
  if (!last) return [];
  return readAll<FermentRow>("สูตรล่าสุดของสุรานี้", (f, t) => supabase.from("log_ferment")
    .select("batch, ferment_date, container_qty, material_ids, material_amounts")
    .eq("batch", last).eq("product_name", productName).order("id").range(f, t));
}
/** D251 — คงเหลือต่อวัตถุดิบ (รวมทั้งบัญชี) ไว้เตือน "ไม่พอ" บนมือถือ */
export async function getMaterialOnHand(): Promise<Record<string, number>> {
  const supabase = await createClient();
  return materialOnHand(await readAll<{ material_id: string; trans_type: string; amount: number }>("บัญชีวัตถุดิบ", (f, t) => supabase
    .from("log_material").select("material_id, trans_type, amount").order("id").range(f, t)));
}

/** รายการล่าสุด (สำหรับแก้/ลบในแท็บ) — log_material / log_dilute / log_product */
export async function getRecentMaterials(limit: number = LIST_STEP.prodRecent + 1) {
  const supabase = await createClient();
  return topRows((from, to) => supabase
    .from("log_material")
    .select("id, doc_date, trans_type, material_id, amount, doc_ref, note")
    .order("doc_date", { ascending: false })
    .order("id", { ascending: false })
    .range(from, to), limit);
}
export async function getRecentDilutes(limit: number = LIST_STEP.prodRecent + 1) {
  const supabase = await createClient();
  return topRows((from, to) => supabase
    .from("log_dilute")
    // D94 — redistill_lot/leg: แถวที่มาจากล็อตกลั่นซ้ำต้องอ่านอย่างเดียว แก้ที่ล็อตทางเดียว
    .select("id, dilute_date, product_name, bottle_size, start_vol, start_abv, water, final_vol, final_abv, note, redistill_lot, redistill_leg")
    .order("dilute_date", { ascending: false })
    .order("id", { ascending: false })
    .range(from, to), limit);
}
export async function getRecentFerments(limit: number = LIST_STEP.prodRecent + 1) {
  const supabase = await createClient();
  // D202 — limit = จำนวน batch (ไม่ใช่แถว) · อ่านทีละก้อนจนได้ batch ครบ limit (+ แถวที่เหลือของ batch สุดท้าย)
  const want = Math.max(1, Math.floor(limit));
  const data: Record<string, unknown>[] = [];
  const seen = new Set<string>();
  for (let from = 0; ; from += 500) {
    const res = await supabase
      .from("log_ferment")
      .select("batch, ferment_date, product_name, container_qty, material_amounts")
      .order("ferment_date", { ascending: false })
      .order("id", { ascending: false })
      .range(from, from + 499);
    const rows = mustRead(res, "รายการหมัก") as Record<string, unknown>[];
    let passed = false; // หน้านี้เจอ batch ใหม่ที่เกินโควตาแล้ว = เลย batch ที่ต้องการมาแล้ว
    for (const r of rows) {
      const b = r.batch as string;
      if (!seen.has(b) && seen.size >= want) { passed = true; continue; } // batch ใหม่เกินที่ต้องการ = ไม่เอา
      seen.add(b);
      data.push(r);
    }
    if (rows.length < 500 || passed) break;
  }
  // รวมตาม batch (1 batch มีได้หลายถ้ง/หลายแถว)
  const byBatch = new Map<string, { batch: string; fermentDate: string; productName: string; tanks: number; volPerTank: number | null }>();
  for (const r of data ?? []) {
    const b = r.batch as string;
    const qty = Number(r.container_qty) || 0;
    const mainAmt = parseFloat(String(r.material_amounts ?? "").split(",")[0]) || 0; // ★ ค่าแรก = วัตถุดิบหลัก
    const e = byBatch.get(b);
    if (!e) {
      byBatch.set(b, {
        batch: b, fermentDate: (r.ferment_date as string) ?? "", productName: (r.product_name as string) ?? "",
        tanks: qty, volPerTank: qty > 0 ? Math.round((mainAmt / qty) * 100) / 100 : null,
      });
    } else {
      e.tanks += qty;
    }
  }
  return [...byBatch.values()].slice(0, want);
}

export async function getRecentProducts(limit: number = LIST_STEP.prodRecent + 1) {
  const supabase = await createClient();
  return topRows((from, to) => supabase
    .from("log_product")
    .select("id, doc_date, trans_type, product_id, amount, note")
    .order("doc_date", { ascending: false })
    .order("id", { ascending: false })
    .range(from, to), limit);
}

/**
 * กระดาน batch (FLOW_REDESIGN sec 3) — 1 การ์ด = 1 batch พร้อมสถานะว่าอยู่ขั้นไหน
 * อ่านอย่างเดียว ไม่คำนวณเงิน/ดีกรีใหม่ — แค่รวบ log ที่มีอยู่มาบอก "ทำอะไรต่อ"
 */
export type BatchCard = {
  batch: string;
  productName: string;
  fermentDate: string;
  tanks: number;
  fermVol: number;               // วัตถุดิบหลักรวม (ฐานคิดส่า P4) — แสดงเฉย ๆ
  monitorCount: number;
  /** D161: `date` เป็น ISO · `time` = HH:mm หรือ "" — จอจัดรูปเอง */
  lastMeasure: { date: string; time: string; ph: number | null; brix: number | null; temp: number | null } | null;
  /** D251: ค่าวัดทุกครั้ง เก่า→ใหม่ — เส้น Brix ย่อบนการ์ด + รู้ว่าวันนี้จดแล้วหรือยัง */
  reads: { date: string; time: string; ph: number | null; brix: number | null; temp: number | null }[];
  pots: number;                  // จำนวนหม้อที่เริ่มกลั่นแล้ว
  activePot: number | null;      // หม้อที่ยังไม่ "จบหม้อ" (ค้างอยู่)
  closed: { date: string; vol: number; abv: number } | null; // ปิด batch แล้ว (log_distill)
  /** D78: batch นี้เป็นสุราแช่ไหม (ตัดสินจาก products.liquor_type ของชื่อสุรา) */
  fermented: boolean;
  /** D78: รินน้ำสุราแช่ออกจากถังแล้ว (log_ferment_draw) — vol/abv = ยอดหลังปรุง */
  drawn: { date: string; vol: number; abv: number } | null;
  stage: "ลงหมัก" | "ติดตามหมัก" | "กำลังกลั่น" | "ปิด batch แล้ว" | "รินน้ำสุราแล้ว";
};

/**
 * D251 — อ่านแถวของ batch หลายตัว: แบ่งรายชื่อเป็นก้อน แล้ววนอ่านครบทุกแถวของแต่ละก้อน
 * 🪤 รายชื่ออยู่ใน URL ของ PostgREST — batch เก่าที่ไม่เคยปิดค้างเป็นร้อย ๆ ตัวแล้ว URL ยาวเกิน = อ่านไม่ได้ทั้งจอ
 */
async function readByBatch<T>(
  label: string,
  batches: readonly string[],
  build: (names: string[], from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
): Promise<T[]> {
  const parts = await Promise.all(batchChunks(batches).map((names) => readAll(label, (f, t) => build(names, f, t))));
  return parts.flat();
}

export async function getBatchBoard(
  limitRows: number = LIST_STEP.batchBoardRows,
  /** D251 — เฉพาะ batch เหล่านี้ (หน้าติดตามหมักบนมือถือ: ทุก batch ที่ยังไม่จบ ไม่ใช่แค่ 400 แถวล่าสุด) */
  only?: string[],
): Promise<{ cards: BatchCard[]; hasMore: boolean }> {
  if (only && only.length === 0) return { cards: [], hasMore: false };
  const supabase = await createClient();
  // D202 — ปุ่ม "โหลดเพิ่ม" ทีละ 400 แถวหมัก (batch เก่ากว่านั้นเดิมหายจากกระดานเงียบ ๆ)
  const { rows: fermRows, hasMore } = only ? {
    rows: await readByBatch("รายการหมัก", only, (names, f, t) => supabase.from("log_ferment")
      .select("batch, ferment_date, product_name, container_qty, material_amounts")
      .in("batch", names).order("ferment_date", { ascending: false }).order("id", { ascending: false }).range(f, t)),
    hasMore: false,
  } : await fetchUpTo<Record<string, unknown>>(async (from, to) => {
    const { data, error } = await supabase
      .from("log_ferment")
      .select("batch, ferment_date, product_name, container_qty, material_amounts")
      .order("ferment_date", { ascending: false })
      .order("id", { ascending: false })
      .range(from, to);
    return { data: (data ?? []) as Record<string, unknown>[], error };
  }, Math.max(LIST_STEP.batchBoardRows, Math.floor(limitRows)));

  // รวมหลายถัง/หลายแถวเป็น batch เดียว (เรียงใหม่→เก่าตามวันลงหมัก)
  const byBatch = new Map<string, BatchCard>();
  for (const r of fermRows ?? []) {
    const b = r.batch as string;
    const mainAmt = parseFloat(String(r.material_amounts ?? "").split(",")[0]) || 0; // ★ค่าแรก = วัตถุดิบหลัก
    const e = byBatch.get(b);
    if (!e) {
      byBatch.set(b, {
        batch: b,
        productName: (r.product_name as string) ?? "",
        fermentDate: (r.ferment_date as string) ?? "",
        tanks: Number(r.container_qty) || 0,
        fermVol: mainAmt,
        monitorCount: 0, lastMeasure: null, reads: [], pots: 0, activePot: null, closed: null,
        fermented: false, drawn: null,
        stage: "ลงหมัก",
      });
    } else {
      e.tanks += Number(r.container_qty) || 0;
      e.fermVol += mainAmt;
      if ((r.ferment_date as string) < e.fermentDate) e.fermentDate = r.ferment_date as string;
    }
  }
  const batches = [...byBatch.keys()];
  if (batches.length === 0) return { cards: [], hasMore };
  // 🚨 D212 — log_distill_run = 1 แถวต่อค่าที่อ่าน 1 ครั้ง ⇒ ไม่กี่สิบ batch ก็เกิน 1,000 แถว
  //    เดิมโดนตัดเงียบ ๆ = จำนวนหม้อ/หม้อที่ค้าง/สถานะการ์ดผิด · อ่านพลาดเดิม = การ์ดค้าง "ลงหมัก"
  const [monitors, runs, distills, draws, prods] = await Promise.all([
    readByBatch("ค่าติดตามหมัก", batches, (names, f, t) => supabase.from("log_ferment_monitor").select("batch, measure_date, measure_time, ph, brix, temp").in("batch", names).order("id").range(f, t)),
    readByBatch("ค่าที่อ่านระหว่างกลั่น", batches, (names, f, t) => supabase.from("log_distill_run").select("batch, pot_no, phase").eq("is_redistill", false).in("batch", names).order("id").range(f, t)),
    readByBatch("รายการปิด batch", batches, (names, f, t) => supabase.from("log_distill").select("batch, distill_date, vol, abv").in("batch", names).order("id").range(f, t)),
    readByBatch("รายการรินน้ำสุราแช่", batches, (names, f, t) => supabase.from("log_ferment_draw").select("batch, draw_date, vol, abv, final_vol, final_abv").in("batch", names).order("id").range(f, t)),
    readAll("ทะเบียนสินค้า", (f, t) => supabase.from("products").select("name, liquor_type").order("product_id").range(f, t)),
  ]);

  // D78: ประเภทสุราต่อ "ชื่อสุรา" (products หลายแถวชื่อเดียวกันได้ — ถือว่าแช่ถ้ามีแถวใดเป็นแช่
  //      ★ แถวชื่อเดียวกันประเภทไม่ตรงกันเป็นข้อมูลผิด แท็บรายงานสรรพสามิตจะเตือนให้แก้)
  const fermentedNames = new Set(
    prods.filter((p) => isFermented(p.liquor_type as string | null)).map((p) => String(p.name)),
  );
  for (const c of byBatch.values()) c.fermented = fermentedNames.has(c.productName);

  const lastKey = new Map<string, string>(); // batch → คีย์เรียง "วันที่ เวลา" ของค่าวัดล่าสุด
  for (const m of monitors) {
    const c = byBatch.get(m.batch as string);
    if (!c) continue;
    c.monitorCount++;
    c.reads.push({
      date: String(m.measure_date).slice(0, 10), time: m.measure_time ? String(m.measure_time).slice(0, 5) : "",
      ph: m.ph === null ? null : Number(m.ph), brix: m.brix === null ? null : Number(m.brix), temp: m.temp === null ? null : Number(m.temp),
    });
    const key = `${String(m.measure_date).slice(0, 10)} ${String(m.measure_time ?? "")}`;
    if (!c.lastMeasure || key >= (lastKey.get(c.batch) ?? "")) {
      lastKey.set(c.batch, key);
      c.lastMeasure = {
        date: String(m.measure_date).slice(0, 10),
        time: m.measure_time ? String(m.measure_time).slice(0, 5) : "",
        ph: m.ph === null ? null : Number(m.ph),
        brix: m.brix === null ? null : Number(m.brix),
        temp: m.temp === null ? null : Number(m.temp),
      };
    }
  }
  // หม้อที่เริ่มแล้ว vs หม้อที่ยังไม่จบ (ตรงกับ resume ของ DistillTab, D39)
  const potPhases = new Map<string, Map<number, boolean>>(); // batch → potNo → มีแถว 'จบหม้อ'
  for (const r of runs) {
    const b = r.batch as string;
    const pot = Number(r.pot_no) || 0;
    const m = potPhases.get(b) ?? new Map<number, boolean>();
    m.set(pot, (m.get(pot) ?? false) || r.phase === "จบหม้อ");
    potPhases.set(b, m);
  }
  for (const [b, pots] of potPhases) {
    const c = byBatch.get(b);
    if (!c) continue;
    c.pots = pots.size;
    const open = [...pots.entries()].filter(([, done]) => !done).map(([p]) => p);
    c.activePot = open.length > 0 ? Math.max(...open) : null;
  }
  for (const d of distills) {
    const c = byBatch.get(d.batch as string);
    if (!c) continue;
    c.closed = { date: String(d.distill_date).slice(0, 10), vol: Number(d.vol) || 0, abv: Number(d.abv) || 0 };
  }

  for (const d of draws) {
    const c = byBatch.get(d.batch as string);
    if (!c) continue;
    const vol = d.final_vol == null ? Number(d.vol) || 0 : Number(d.final_vol) || 0;
    const abv = d.final_abv == null ? Number(d.abv) || 0 : Number(d.final_abv) || 0;
    c.drawn = { date: String(d.draw_date).slice(0, 10), vol, abv };
  }

  for (const c of byBatch.values()) {
    // D78: เส้นทางสุราแช่ไม่มีขั้นกลั่น — จบที่ "รินน้ำสุราแล้ว" (ไม่งั้นการ์ดจะค้าง "ลงหมัก" ตลอดกาล)
    c.stage = c.drawn
      ? "รินน้ำสุราแล้ว"
      : c.closed ? "ปิด batch แล้ว" : c.pots > 0 ? "กำลังกลั่น" : c.monitorCount > 0 ? "ติดตามหมัก" : "ลงหมัก";
    c.fermVol = Math.round(c.fermVol * 100) / 100;
    c.reads.sort((a, b) => `${a.date} ${a.time}`.localeCompare(`${b.date} ${b.time}`));
  }
  const cards = [...byBatch.values()].sort((a, b) => (a.fermentDate < b.fermentDate ? 1 : a.fermentDate > b.fermentDate ? -1 : b.batch.localeCompare(a.batch)));
  return { cards, hasMore };
}

/** รายชื่อ batch สำหรับหน้าประวัติ: หมัก (มีค่าวัด) / กลั่น (มี run) + startDate/ชื่อสุรา */
export async function getHistoryBatches() {
  const supabase = await createClient();
  // 🚨 D212 — ค่าวัดหมัก/ค่าที่อ่านระหว่างกลั่นเป็น 1 แถวต่อการวัด 1 ครั้ง ⇒ เกิน 1,000 แถวเร็วมาก
  //    เดิมโดนตัดเงียบ ๆ = batch หายจากรายชื่อให้เทียบ · อ่านพลาดเดิม = รายชื่อว่าง
  const [ferments, monitors, runs, lotRuns, lots] = await Promise.all([
    readAll("รายการหมัก", (f, t) => supabase.from("log_ferment").select("batch, ferment_date, product_name").order("id").range(f, t)),
    readAll("ค่าติดตามหมัก", (f, t) => supabase.from("log_ferment_monitor").select("batch").order("id").range(f, t)),
    // 🔴 D94 — ตรงนี้ดึง batch จาก log_distill_run ตรง ๆ ไม่มีเงื่อนไข ⇒ ล็อตกลั่นซ้ำจะโผล่
    //    ปนกับ batch หมักทันทีที่บันทึกรอบแรก (ชื่อสุราว่างเพราะไม่มีแถวใน log_ferment)
    readAll("ค่าที่อ่านระหว่างกลั่น", (f, t) => supabase.from("log_distill_run").select("batch").eq("is_redistill", false).order("id").range(f, t)),
    readAll("ค่าที่อ่านระหว่างกลั่นซ้ำ", (f, t) => supabase.from("log_distill_run").select("batch").eq("is_redistill", true).order("id").range(f, t)),
    readAll("ล็อตกลั่นซ้ำ", (f, t) => supabase.from("log_redistill").select("lot_no, product_name, draw_date").order("id").range(f, t)),
  ]);
  const info: Record<string, { startDate: string; productName: string }> = {};
  for (const f of ferments) {
    const b = f.batch as string;
    const d = f.ferment_date as string;
    if (!info[b] || d < info[b].startDate) info[b] = { startDate: d, productName: (f.product_name as string) ?? "" };
  }
  const monBatches = [...new Set(monitors.map((m) => m.batch as string))];
  const runBatches = [...new Set(runs.map((r) => r.batch as string))];
  const mk = (b: string) => ({ batch: b, startDate: info[b]?.startDate ?? null, productName: info[b]?.productName ?? "" });

  // D94 — ล็อตกลั่นซ้ำเป็น **กลุ่มของตัวเอง** ไม่ปนกับ batch หมัก
  //   ชื่อสุรา/วันที่มาจาก log_redistill (ล็อตไม่มีแถวใน log_ferment จึงไม่มีใน `info`)
  const lotInfo: Record<string, { startDate: string; productName: string }> = {};
  for (const l of lots) {
    lotInfo[l.lot_no as string] = {
      startDate: l.draw_date as string,
      productName: (l.product_name as string) ?? "",
    };
  }
  const lotBatches = [...new Set(lotRuns.map((r) => r.batch as string))];

  return {
    ferment: monBatches.map(mk).sort((a, b) => a.batch.localeCompare(b.batch)),
    distill: runBatches.map(mk).sort((a, b) => a.batch.localeCompare(b.batch)),
    redistill: lotBatches
      .map((b) => ({ batch: b, startDate: lotInfo[b]?.startDate ?? null, productName: lotInfo[b]?.productName ?? "" }))
      .sort((a, b) => a.batch.localeCompare(b.batch)),
  };
}

/** ค่าวัดหมักหลาย batch (สำหรับ overlay) */
export async function getFermentMulti(batches: string[]) {
  const out: Record<string, unknown[]> = {};
  for (const b of batches) out[b] = [];
  if (batches.length === 0) return out;
  const supabase = await createClient();
  const data = await readAll("ค่าติดตามหมัก", (f, t) => supabase
    .from("log_ferment_monitor")
    .select("batch, measure_date, measure_time, ph, brix, temp")
    .in("batch", batches)
    .order("id")
    .range(f, t));
  for (const r of data) (out[r.batch as string] = out[r.batch as string] || []).push(r);
  return out;
}

/** reading กลั่นหลาย batch + ค่าหัวใจสุดท้ายจาก log_distill (สำหรับ overlay + yield) */
/** ★ D94 — พารามิเตอร์ redistill เลือกว่าจะเอาเส้นของ batch หมัก หรือของล็อตกลั่นซ้ำ (ปนกันไม่ได้) */
export async function getDistillMulti(batches: string[], redistill = false) {
  const data: Record<string, unknown[]> = {};
  for (const b of batches) data[b] = [];
  if (batches.length === 0) return { data, final: {} as Record<string, { vol: number; abv: number }> };
  const supabase = await createClient();
  // 🚨 D212 — เทียบหลาย batch = ค่าที่อ่านหลายพันแถวได้ · เดิมตัดที่ 1,000 = เส้นกราฟขาดท้ายเงียบ ๆ
  const [runs, distills] = await Promise.all([
    readAll("ค่าที่อ่านระหว่างกลั่น", (f, t) => supabase.from("log_distill_run").select("batch, pot_no, phase, minute, abv20, cum_vol, vapor_temp, ferm_charge").eq("is_redistill", redistill).in("batch", batches).order("id").range(f, t)),
    readAll("รายการปิด batch", (f, t) => supabase.from("log_distill").select("batch, vol, abv").in("batch", batches).order("id").range(f, t)),
  ]);
  for (const r of runs) (data[r.batch as string] = data[r.batch as string] || []).push(r);
  const final: Record<string, { vol: number; abv: number }> = {};
  for (const d of distills) final[d.batch as string] = { vol: Number(d.vol) || 0, abv: Number(d.abv) || 0 };
  return { data, final };
}

/** ประวัติการกลั่นของ batch (Log_DistillRun) เรียงตามหม้อ+เวลา */
export async function getDistillRun(batch: string, redistill = false) {
  if (!batch) return [];
  const supabase = await createClient();
  // 🚨 D212 — อ่านพลาดเดิมคืน [] ⇒ แท็บกลั่นนึกว่ายังไม่เริ่มหม้อ (ตัวต่อหม้อที่ค้าง D39 หาย) → เปิดหม้อซ้ำ
  return readAll("ค่าที่อ่านระหว่างกลั่น", (f, t) => supabase
    .from("log_distill_run")
    .select("*")
    .eq("is_redistill", redistill)
    .eq("batch", batch)
    .order("pot_no")
    .order("created_at")
    .order("id")
    .range(f, t));
}

/**
 * batch ที่ **ปิดกลั่นไปแล้ว** — ไว้ให้หน้าจอถอนการปิดได้เมื่อกรอกผิด
 *
 * 🚨 ก่อนหน้านี้ `log_distill` เป็นตารางเดียวของแอปผลิตที่ไม่มีทาง แก้/ลบ จากแอปเลย
 *    และพอปิด batch แล้ว batch ก็หายจากดร็อปดาวน์แท็บกลั่น → ตารางค่าที่บันทึก
 *    (ซึ่งมีปุ่มลบรายแถวอยู่แล้ว) ไม่ถูก render อีก = ปุ่มที่มีอยู่กดไม่ถึง
 *
 * ★ เอาเฉพาะที่ปิดล่าสุด — คนที่จะถอนคือคนที่เพิ่งกดผิด ไม่ใช่คนขุดของปีที่แล้ว
 */
export async function getClosedBatches(limit: number = LIST_STEP.closedBatches + 1) {
  const supabase = await createClient();
  // D202 — ปุ่ม "โหลดเพิ่ม" (จอขอ +1 แถวเพื่อรู้ว่ายังมีต่อ)
  const data = await topRows((from, to) => supabase
    .from("log_distill")
    .select("batch, product_name, distill_date, vol, abv")
    .order("distill_date", { ascending: false })
    .order("id", { ascending: false })
    .range(from, to), limit);
  return data.map((r) => ({
    batch: r.batch as string,
    productName: r.product_name as string,
    distillDate: String(r.distill_date).slice(0, 10),
    vol: Number(r.vol) || 0,
    abv: Number(r.abv) || 0,
  }));
}

// ══════════════════════════════════════════════════════════════════════════════
//  D94 — กลั่นหลายรอบ (ล็อตกลั่นซ้ำ)
// ══════════════════════════════════════════════════════════════════════════════

/** ล็อตกลั่นซ้ำล่าสุด + รอบของแต่ละล็อต (หน้าจอเดียวใช้ทั้งคู่ → อ่านทีเดียว) */
export async function getRedistillLots(limit: number = LIST_STEP.redistillLots + 1) {
  const supabase = await createClient();
  // D202 — ปุ่ม "โหลดเพิ่ม" ในแท็บกลั่นซ้ำ (จอขอ +1 แถวเพื่อรู้ว่ายังมีต่อ)
  const lots = await topRows((from, to) => supabase
    .from("log_redistill")
    .select("id, lot_no, product_name, draw_date, draw_vol, draw_abv, dilute_date, water, final_vol, final_abv, note")
    .order("draw_date", { ascending: false })
    .order("id", { ascending: false })
    .range(from, to), limit);
  const lotNos = lots.map((l) => l.lot_no as string);
  let rounds: Record<string, unknown>[] = [];
  if (lotNos.length > 0) {
    rounds = mustRead(
      await supabase
        .from("log_redistill_round")
        .select("id, lot_no, round_no, soak_date, distill_date, start_vol, start_abv, end_vol, end_abv, note")
        .in("lot_no", lotNos)
        .order("lot_no")
        .order("round_no"),
      "รอบกลั่นซ้ำ",
    );
  }
  return { lots, rounds };
}

/**
 * ล็อตกลั่นซ้ำที่ "อาจค้าง" ณ สิ้นเดือน + รอบของล็อตพวกนั้น — ให้แท็บรายงานสรรพสามิตเตือนก่อนปิดเดือน
 *
 * 🪤 เดิมใช้ `getRedistillLots()` (50 ล็อตล่าสุด) แล้วกรองต่อ ⇒ ดูเดือนเก่า/ล็อตเยอะ
 *    ล็อตที่ค้างจริงอาจอยู่นอก 50 ตัวนั้น = **ไม่เตือนเงียบ ๆ** · ตอนนี้กรองตามเดือนฝั่ง DB
 *    แล้วอ่านครบทุกแถว (`fetchAllRows`) — ตัวกรองเป็นฝาแฝดกับ `inPendingWindow()`
 * ★ กิจการ: RLS `log_redistill_sel` กรอง `my_current_entity()` อยู่แล้ว (D189)
 */
export async function getRedistillLotsAtMonthEnd(month: string) {
  const { monthEnd } = pendingLotWindow(month);
  const supabase = await createClient();
  const lots = await fetchAllRows<Record<string, unknown>>(async (from, to) => await supabase
    .from("log_redistill")
    .select("id, lot_no, product_name, draw_date, draw_vol, draw_abv, dilute_date, water, final_vol, final_abv, note")
    .lte("draw_date", monthEnd)
    .or(`dilute_date.is.null,dilute_date.gt.${monthEnd}`)
    .order("draw_date", { ascending: true })
    .order("id", { ascending: true })
    .range(from, to), { label: "ล็อตกลั่นซ้ำ" });
  const lotNos = lots.map((l) => l.lot_no as string);
  let rounds: Record<string, unknown>[] = [];
  if (lotNos.length > 0) {
    rounds = await fetchAllRows<Record<string, unknown>>(async (from, to) => await supabase
      .from("log_redistill_round")
      .select("id, lot_no, round_no, soak_date, distill_date, start_vol, start_abv, end_vol, end_abv, note")
      .in("lot_no", lotNos)
      .order("lot_no")
      .order("round_no")
      .order("id")
      .range(from, to), { label: "รอบกลั่นซ้ำ" });
  }
  return { lots, rounds };
}

/** วัตถุดิบ (สมุนไพร) ที่ตัดไว้ของแต่ละรอบ — อ่านกลับมาเติมฟอร์มตอนกดแก้ */
export async function getRedistillMaterials(docRefs: string[]) {
  const out: Record<string, { material_id: string; amount: number }[]> = {};
  for (const r of docRefs) out[r] = [];
  if (docRefs.length === 0) return out;
  const supabase = await createClient();
  const data = mustRead(
    await supabase
      .from("log_material")
      .select("material_id, amount, doc_ref")
      .eq("trans_type", "จ่าย")
      .in("doc_ref", docRefs),
    "วัตถุดิบของรอบกลั่นซ้ำ",
  );
  for (const r of data ?? []) {
    const k = String(r.doc_ref);
    (out[k] = out[k] ?? []).push({ material_id: String(r.material_id), amount: Number(r.amount) || 0 });
  }
  return out;
}
