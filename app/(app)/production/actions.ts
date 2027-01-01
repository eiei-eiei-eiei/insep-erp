"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { mapDbError } from "@/lib/shared/dbError";
import { guardScreenEntity } from "@/lib/shared/screenEntity";
import {
  getLastFermentRows,
  getMaterialOnHand,
  getNextBatchNumber,
  getPendingBatches,
  getRemainingDistillVol,
  getDistillRun,
  getFermentMonitor,
  getHistoryBatches,
  getBatchBoard,
  getFermentMulti,
  getDistillMulti,
  getRecentMaterials,
  getRecentDilutes,
  getRecentProducts,
  getRecentFerments,
  getClosedBatches,
  getRecentDraws,
  getRemainingFermentedVol,
  getRedistillLots,
  getRedistillLotsAtMonthEnd,
  getNextLotNumber,
  getRedistillMaterials,
} from "./data";
import {
  materialDocRef,
  lotNoteText,
  type RedistillLot,
  type RedistillRound,
} from "@/lib/production/redistill";

export type SaveResult = { ok: boolean; error?: string; data?: unknown };

// ── read helpers ให้ client เรียกสด (wrap data.ts server-only) ──────────────────
export async function getNextBatchNumberAction(entityId: string, date: string): Promise<string> {
  return getNextBatchNumber(entityId, date);
}
export async function getRemainingDistillVolAction(
  productName: string,
): Promise<number> {
  return getRemainingDistillVol(productName);
}
export async function getDistillRunsAction(batch: string, redistill = false) {
  return getDistillRun(batch, redistill);
}
export async function getFermentMonitorAction(batch: string) {
  return getFermentMonitor(batch);
}
export async function getHistoryBatchesAction() {
  return getHistoryBatches();
}
export async function getBatchBoardAction(limitRows?: number) {
  return getBatchBoard(limitRows);
}
/** D251 — การ์ดของทุก batch ที่ยังไม่จบ (หน้าติดตามหมักบนมือถือ) */
export async function getOpenBatchCardsAction() {
  return (await getBatchBoard(undefined, (await getPendingBatches()).map((b) => b.batch))).cards;
}
export async function getFermentMultiAction(batches: string[]) {
  return getFermentMulti(batches);
}
export async function getDistillMultiAction(batches: string[], redistill = false) {
  return getDistillMulti(batches, redistill);
}

function fail(error: string): SaveResult {
  return { ok: false, error };
}

async function db() {
  return createClient();
}

/**
 * ทาง Y (D189) — ทุกปุ่มบันทึกส่ง "กิจการของจอ" มาด้วย · เขียนตรงเข้าตารางต้องผ่านด่านนี้ก่อน
 * 🚨 update/delete ที่ RLS ปัดตก = 0 แถวเงียบ ๆ (จอจะขึ้น "สำเร็จ" ทั้งที่ไม่ได้ทำอะไร) ⇒ ด่านต้องมาก่อน
 *    และทุกคำสั่งยังกรอง `entity_id` ซ้ำอีกชั้น · RPC ส่ง `p_entity` ให้ entity_guard ใน DB แทน
 */
async function writer(entityId: string): Promise<{ supabase: Awaited<ReturnType<typeof createClient>>; err: string | null }> {
  const supabase = await db();
  return { supabase, err: await guardScreenEntity(supabase, entityId, "prod.write") };
}

// ── แก้/ลบ ค่าติดตามหมัก (log_ferment_monitor) — RLS main + stock ไม่กระทบ + edit_log auto ──
export async function updateFermentMonitorAction(entityId: string, id: number, patch: {
  measureDate: string; measureTime: string | null; ph: number | null; brix: number | null; temp: number | null; note: string;
}): Promise<SaveResult> {
  const { supabase, err } = await writer(entityId);
  if (err) return fail(err);
  const { error } = await supabase.from("log_ferment_monitor").update({
    measure_date: patch.measureDate,
    measure_time: patch.measureTime || null,
    ph: patch.ph, brix: patch.brix, temp: patch.temp,
    note: patch.note || null,
  }).eq("id", id).eq("entity_id", entityId);
  if (error) return fail(mapDbError(error));
  revalidatePath("/production");
  return { ok: true };
}
export async function deleteFermentMonitorAction(entityId: string, id: number): Promise<SaveResult> {
  const { supabase, err } = await writer(entityId);
  if (err) return fail(err);
  const { error } = await supabase.from("log_ferment_monitor").delete().eq("id", id).eq("entity_id", entityId);
  if (error) return fail(mapDbError(error));
  revalidatePath("/production");
  return { ok: true };
}

// ── ลบ reading ระหว่างกลั่น (log_distill_run) — แก้ค่าที่บันทึกผิดก่อนปิด batch ──
export async function deleteDistillRunAction(entityId: string, id: number): Promise<SaveResult> {
  const { supabase, err } = await writer(entityId);
  if (err) return fail(err);
  const { error } = await supabase.from("log_distill_run").delete().eq("id", id).eq("entity_id", entityId);
  if (error) return fail(mapDbError(error));
  revalidatePath("/production");
  return { ok: true };
}

// ── รายการล่าสุด + ลบ: วัตถุดิบ/ปรุง/บรรจุ (stock ปรับเอง: log_product trigger · material/dilute คิดตอนอ่าน) ──
// D202 — limit = จำนวนที่จะโชว์ + 1 (จอใช้แถวเกินเพื่อรู้ว่ายังมีต่อ · ปุ่ม "โหลดเพิ่ม")
export async function getRecentMaterialsAction(limit?: number) { return getRecentMaterials(limit); }
export async function getRecentDilutesAction(limit?: number) { return getRecentDilutes(limit); }
export async function getRecentProductsAction(limit?: number) { return getRecentProducts(limit); }

// แก้ inline (RLS main คุม · stock วัตถุดิบ/สุรา คำนวณจาก log → แก้แล้วตรงอัตโนมัติ · edit_log จับ audit)
export async function updateMaterialLogAction(entityId: string, id: number, patch: {
  date: string; transType: string; materialId: string; amount: number; docRef?: string; note?: string;
}): Promise<SaveResult> {
  const { supabase, err } = await writer(entityId);
  if (err) return fail(err);
  const { error } = await supabase.from("log_material").update({
    doc_date: patch.date,
    trans_type: patch.transType,
    material_id: patch.materialId,
    amount: patch.amount,
    doc_ref: patch.docRef || null,
    note: patch.note || null,
  }).eq("id", id).eq("entity_id", entityId);
  if (error) return fail(mapDbError(error));
  revalidatePath("/production");
  return { ok: true };
}
export async function updateDiluteLogAction(entityId: string, id: number, patch: {
  date: string; productName: string; bottleSize?: string | null;
  startVol: number | null; startAbv: number | null; water: number | null;
  finalVol: number | null; finalAbv: number | null; note?: string;
}): Promise<SaveResult> {
  const { supabase, err } = await writer(entityId);
  if (err) return fail(err);
  const { error } = await supabase.from("log_dilute").update({
    dilute_date: patch.date,
    product_name: patch.productName,
    bottle_size: patch.bottleSize || null,
    start_vol: patch.startVol, start_abv: patch.startAbv, water: patch.water,
    final_vol: patch.finalVol, final_abv: patch.finalAbv,
    note: patch.note || null,
  }).eq("id", id).eq("entity_id", entityId);
  if (error) return fail(mapDbError(error));
  revalidatePath("/production");
  return { ok: true };
}
export async function updateProductLogAction(entityId: string, id: number, patch: {
  date: string; transType: string; productId: string; amount: number; note?: string;
}): Promise<SaveResult> {
  const { supabase, err } = await writer(entityId);
  if (err) return fail(err);
  const { error } = await supabase.from("log_product").update({
    doc_date: patch.date,
    trans_type: patch.transType,
    product_id: patch.productId,
    amount: patch.amount,
    note: patch.note || null,
  }).eq("id", id).eq("entity_id", entityId);
  if (error) return fail(mapDbError(error));
  revalidatePath("/production");
  return { ok: true };
}

export async function deleteMaterialLogAction(entityId: string, id: number): Promise<SaveResult> {
  const { supabase, err } = await writer(entityId);
  if (err) return fail(err);
  const { error } = await supabase.from("log_material").delete().eq("id", id).eq("entity_id", entityId);
  if (error) return fail(mapDbError(error));
  revalidatePath("/production");
  return { ok: true };
}
export async function deleteDiluteLogAction(entityId: string, id: number): Promise<SaveResult> {
  const { supabase, err } = await writer(entityId);
  if (err) return fail(err);
  const { error } = await supabase.from("log_dilute").delete().eq("id", id).eq("entity_id", entityId);
  if (error) return fail(mapDbError(error));
  revalidatePath("/production");
  return { ok: true };
}
export async function deleteProductLogAction(entityId: string, id: number): Promise<SaveResult> {
  const { supabase, err } = await writer(entityId);
  if (err) return fail(err);
  const { error } = await supabase.from("log_product").delete().eq("id", id).eq("entity_id", entityId);
  if (error) return fail(mapDbError(error));
  revalidatePath("/production");
  return { ok: true };
}

/** D251 — คืนชื่อสุรากลับมาด้วย: สลับสุราเร็ว ๆ แล้วคำตอบเก่ามาถึงทีหลังต้องไม่ถูกเติมผิดตัว */
export async function getLastFermentRowsAction(productName: string) { return { productName, rows: await getLastFermentRows(productName) }; }
export async function getMaterialOnHandAction() { return getMaterialOnHand(); }
// ── ลบ batch หมัก + คืนวัตถุดิบ (RPC guard ห้ามลบถ้ากลั่นแล้ว) ──
export async function getRecentFermentsAction(limit?: number) { return getRecentFerments(limit); }
export async function deleteFermentBatchAction(entityId: string, batch: string): Promise<SaveResult> {
  const supabase = await db();
  const { data, error } = await supabase.rpc("fn_delete_ferment_batch", { p_entity: entityId, p_batch: batch });
  if (error) return fail(mapDbError(error));
  const res = data as { ok: boolean; error?: string };
  if (!res.ok) return fail(res.error ?? "ลบ batch ไม่สำเร็จ");
  revalidatePath("/production");
  return { ok: true, data: res };
}

// ── ถอนการปิด batch กลั่น (0060) ──────────────────────────────────────────────
//
// 🚨 ปิดช่องสุดท้ายของกติกา "ทุกจุดที่บันทึกได้ต้องแก้/ลบได้จากแอป" —
//    `log_distill` เคยไม่มีทั้ง update และ delete เลยทั้งโค้ดเบส ทั้งที่ตัวเลขในนั้น
//    พิมพ์ลงฟอร์ม ภส.๐๗-๐๒/๑(๑) ที่ยื่นสรรพสามิต (เจอตอนเทสลูกค้าใหม่ 2026-09-06)
// 🪤 อาการซ้อน: ปิด batch แล้ว batch หายจากดร็อปดาวน์ → ตารางค่าที่บันทึกซึ่ง**มี**
//    ปุ่มลบรายแถวอยู่แล้วไม่ถูก render อีก = ปุ่มที่มีอยู่กดไม่ถึง (ตระกูล D74/D77)
// ★ ค่าเดิมไม่หาย — trigger `audit_log_distill` (0005) เก็บลง edit_log
//   ดูย้อนได้ที่ ตั้งค่า → ประวัติการแก้ไข
export async function getClosedBatchesAction(limit?: number) { return getClosedBatches(limit); }
export async function reopenDistillBatchAction(entityId: string, batch: string): Promise<SaveResult> {
  const supabase = await db();
  const { data, error } = await supabase.rpc("fn_reopen_distill_batch", { p_entity: entityId, p_batch: batch });
  if (error) return fail(mapDbError(error));
  const res = data as { ok: boolean; error?: string };
  if (!res.ok) return fail(res.error ?? "ถอนการปิด batch ไม่สำเร็จ");
  revalidatePath("/production");
  return { ok: true, data: res };
}

// ── บันทึกวัตถุดิบ (รับ/จ่าย/ฯลฯ) — Log_Material ────────────────────────────────
export async function saveMaterialAction(input: {
  /** ทาง Y (D189) — กิจการของจอ */
  entityId: string;
  date: string;
  transType: string;
  materialId: string;
  amount: number;
  docRef?: string;
  note?: string;
}): Promise<SaveResult> {
  const { supabase, err } = await writer(input.entityId);
  if (err) return fail(err);
  const { error } = await supabase.from("log_material").insert({
    entity_id: input.entityId,
    doc_date: input.date,
    trans_type: input.transType,
    material_id: input.materialId,
    amount: input.amount,
    doc_ref: input.docRef ?? null,
    note: input.note ?? null,
  });
  if (error) return fail(error.message);
  revalidatePath("/production");
  return { ok: true };
}

// ── P10: บันทึกหมัก + เบิกวัตถุดิบ auto (RPC atomic) ─────────────────────────────
export async function saveFermentAction(input: {
  /** ทาง Y (D189) — กิจการของจอ */
  entityId: string;
  date: string;
  productName: string;
  batch: string;
  containerId?: string | null;
  containerQty?: number | null;
  materials: { material_id: string; amount: number }[];
}): Promise<SaveResult> {
  const supabase = await db();
  const { data, error } = await supabase.rpc("fn_save_ferment", {
    p_entity: input.entityId,
    p_date: input.date,
    p_product_name: input.productName,
    p_batch: input.batch,
    p_container_id: input.containerId ?? null,
    p_container_qty: input.containerQty ?? null,
    p_materials: input.materials,
  });
  if (error) return fail(error.message);
  revalidatePath("/production");
  return { ok: true, data };
}

// ── บันทึก reading ระหว่างกลั่น — Log_DistillRun ────────────────────────────────
export async function startDistillRunAction(input: {
  /** ทาง Y (D189) — กิจการของจอ */
  entityId: string;
  batch: string;
  productName: string;
  fermCharge?: number | null;
  /** D94 — true = batch คือ lot_no ของล็อตกลั่นซ้ำ (ค่าระหว่างกลั่นแยกชุดกับ batch หมัก) */
  isRedistill?: boolean;
}): Promise<SaveResult> {
  const { supabase, err } = await writer(input.entityId);
  if (err) return fail(err);
  // potNo ถัดไป = max ของ batch + 1 (P8) · ★ D189: batch นับต่อกิจการ — หม้อของ batch เดียวกันคนละโรงไม่ปนกัน
  const { data: rows, error: potErr } = await supabase
    .from("log_distill_run")
    .select("pot_no")
    .eq("entity_id", input.entityId)
    .eq("is_redistill", input.isRedistill ?? false)
    .eq("batch", input.batch);
  // 🚨 D245 — อ่านไม่ได้ = ไม่เริ่มหม้อ (เดิมได้ "หม้อที่ 1" ซ้ำกับหม้อที่กลั่นไปแล้ว · ตารางนี้ไม่มี unique กันไว้)
  if (potErr) return fail(`ยังไม่ได้เริ่มกลั่น — อ่านเลขหม้อที่ผ่านมาไม่ได้: ${mapDbError(potErr)}`);
  const maxPot = (rows ?? []).reduce(
    (m, r) => Math.max(m, Number(r.pot_no) || 0),
    0,
  );
  const potNo = maxPot + 1;
  const runId =
    "DR-" + new Date().toISOString().slice(0, 19).replace(/[-:T]/g, "");
  const { error } = await supabase.from("log_distill_run").insert({
    entity_id: input.entityId,
    run_id: runId,
    pot_no: potNo,
    batch: input.batch,
    product_name: input.productName,
    minute: 0,
    phase: "เริ่มกลั่น",
    ferm_charge: input.fermCharge ?? null,
    is_redistill: input.isRedistill ?? false,
  });
  if (error) return fail(error.message);
  revalidatePath("/production");
  return { ok: true, data: { runId, potNo } };
}

export async function saveDistillReadingAction(input: {
  /** ทาง Y (D189) — กิจการของจอ */
  entityId: string;
  runId: string;
  potNo: number;
  batch: string;
  productName: string;
  isRedistill?: boolean;
  minute?: number | null;
  phase: string;
  abvObs?: number | null;
  tempSpirit?: number | null;
  abv20?: number | null;
  cumVol?: number | null;
  flowRate?: number | null;
  vaporTemp?: number | null;
  potTemp?: number | null;
  coolTemp?: number | null;
  note?: string | null;
}): Promise<SaveResult> {
  const { supabase, err } = await writer(input.entityId);
  if (err) return fail(err);
  const { error } = await supabase.from("log_distill_run").insert({
    entity_id: input.entityId,
    run_id: input.runId,
    pot_no: input.potNo,
    batch: input.batch,
    product_name: input.productName,
    minute: input.minute ?? null,
    phase: input.phase,
    abv_obs: input.abvObs ?? null,
    temp_spirit: input.tempSpirit ?? null,
    abv20: input.abv20 ?? null,
    cum_vol: input.cumVol ?? null,
    flow_rate: input.flowRate ?? null,
    vapor_temp: input.vaporTemp ?? null,
    pot_temp: input.potTemp ?? null,
    cool_temp: input.coolTemp ?? null,
    note: input.note ?? null,
    is_redistill: input.isRedistill ?? false,
  });
  if (error) return fail(error.message);
  revalidatePath("/production");
  return { ok: true };
}

// ── P3: ปิด batch = log_distill 1 แถว (RPC, unique guard) ───────────────────────
export async function closeBatchAction(input: {
  /** ทาง Y (D189) — กิจการของจอ */
  entityId: string;
  date: string;
  productName: string;
  batch: string;
  vol: number;
  abv: number;
}): Promise<SaveResult> {
  const supabase = await db();
  const { data, error } = await supabase.rpc("fn_close_batch", {
    p_entity: input.entityId,
    p_date: input.date,
    p_product_name: input.productName,
    p_batch: input.batch,
    p_vol: input.vol,
    p_abv: input.abv,
  });
  if (error) return fail(error.message);
  const res = data as { ok: boolean; error?: string };
  if (!res.ok) return fail(res.error ?? "ปิด batch ไม่สำเร็จ");
  revalidatePath("/production");
  return { ok: true, data };
}

// ── บันทึกค่าติดตามหมัก — Log_FermentMonitor ────────────────────────────────────
export async function saveFermentMonitorAction(input: {
  /** ทาง Y (D189) — กิจการของจอ */
  entityId: string;
  date: string;
  time?: string;
  batch: string;
  productName: string;
  ph?: number | null;
  brix?: number | null;
  temp?: number | null;
  note?: string | null;
}): Promise<SaveResult> {
  const { supabase, err } = await writer(input.entityId);
  if (err) return fail(err);
  const { error } = await supabase.from("log_ferment_monitor").insert({
    entity_id: input.entityId,
    measure_date: input.date,
    measure_time: input.time ?? null,
    batch: input.batch,
    product_name: input.productName,
    ph: input.ph ?? null,
    brix: input.brix ?? null,
    temp: input.temp ?? null,
    note: input.note ?? null,
  });
  if (error) return fail(error.message);
  revalidatePath("/production");
  return { ok: true };
}

// ── บันทึกปรุง/ปรับดีกรี — Log_Dilute ───────────────────────────────────────────
export async function saveDiluteAction(input: {
  /** ทาง Y (D189) — กิจการของจอ */
  entityId: string;
  date: string;
  productName: string;
  bottleSize?: string | null;
  startVol?: number | null;
  startAbv?: number | null;
  water?: number | null;
  finalVol?: number | null;
  finalAbv?: number | null;
  note?: string | null;
}): Promise<SaveResult> {
  const { supabase, err } = await writer(input.entityId);
  if (err) return fail(err);
  const { error } = await supabase.from("log_dilute").insert({
    entity_id: input.entityId,
    dilute_date: input.date,
    product_name: input.productName,
    bottle_size: input.bottleSize ?? null,
    start_vol: input.startVol ?? null,
    start_abv: input.startAbv ?? null,
    water: input.water ?? null,
    final_vol: input.finalVol ?? null,
    final_abv: input.finalAbv ?? null,
    note: input.note ?? null,
  });
  if (error) return fail(error.message);
  revalidatePath("/production");
  return { ok: true };
}

// ── บันทึกบรรจุ/จ่ายขวด — Log_Product (trigger อัปเดต stock) ─────────────────────
export async function saveProductAction(input: {
  /** ทาง Y (D189) — กิจการของจอ */
  entityId: string;
  date: string;
  transType: string;
  productId: string;
  amount: number;
  note?: string | null;
}): Promise<SaveResult> {
  const { supabase, err } = await writer(input.entityId);
  if (err) return fail(err);
  const { error } = await supabase.from("log_product").insert({
    entity_id: input.entityId,
    doc_date: input.date,
    trans_type: input.transType,
    product_id: input.productId,
    amount: input.amount,
    note: input.note ?? null,
  });
  if (error) return fail(error.message);
  revalidatePath("/production");
  return { ok: true };
}

// ── ซ่อม/คำนวณสต็อกใหม่ทั้งหมด (recompute_stock_product) ─────────────────────────
// D227 (0133) — RPC คืน {before, fixed, after, by_entity} (นับด้วย fn_stock_drift) → ส่งต่อใน data
//   ให้จอแปลงเป็นป้ายด้วย recomputeResultMessage · ปุ่มกดเองไม่จด STOCK_DRIFT (ผู้คุมตัดสิน)
//   ★ ด่านจริงอยู่ใน SQL (0074 · tenant + prod.write) · ซ่อมทั้งลูกค้าทุกกิจการเหมือนเดิม
export async function recomputeStockAction(): Promise<SaveResult> {
  const supabase = await db();
  const { data, error } = await supabase.rpc("recompute_stock_product");
  if (error) return fail(error.message);
  revalidatePath("/production");
  return { ok: true, data };
}

// ── D78 สุราแช่: รินน้ำสุราออกจากถังหมัก (+ ปรุงให้พร้อมบรรจุ) ────────────────────────
export async function getRecentDrawsAction(limit?: number) { return getRecentDraws(limit); }
export async function getRemainingFermentedVolAction(productName: string): Promise<number> {
  return getRemainingFermentedVol(productName);
}

/** ผ่าน RPC เพราะต้องแปลง unique_violation เป็นข้อความไทย (1 batch = 1 แถว เหมือน closeBatchAction) */
export async function saveDrawAction(input: {
  /** ทาง Y (D189) — กิจการของจอ */
  entityId: string;
  date: string;
  productName: string;
  batch: string;
  vol: number;
  abv: number;
  adjustDate?: string | null;
  water?: number | null;
  finalVol?: number | null;
  finalAbv?: number | null;
  note?: string | null;
}): Promise<SaveResult> {
  const supabase = await db();
  const { data, error } = await supabase.rpc("fn_draw_fermented", {
    p_entity: input.entityId,
    p_date: input.date,
    p_product_name: input.productName,
    p_batch: input.batch,
    p_vol: input.vol,
    p_abv: input.abv,
    p_adjust_date: input.adjustDate || null,
    p_water: input.water ?? null,
    p_final_vol: input.finalVol ?? null,
    p_final_abv: input.finalAbv ?? null,
    p_note: input.note || null,
  });
  if (error) return fail(mapDbError(error));
  const res = data as { ok: boolean; error?: string };
  if (!res.ok) return fail(res.error ?? "บันทึกการรินน้ำสุราไม่สำเร็จ");
  revalidatePath("/production");
  return { ok: true, data };
}

export async function updateDrawLogAction(entityId: string, id: number, patch: {
  date: string; productName: string; batch: string;
  vol: number | null; abv: number | null;
  adjustDate?: string | null; water: number | null;
  finalVol: number | null; finalAbv: number | null; note?: string;
}): Promise<SaveResult> {
  const { supabase, err } = await writer(entityId);
  if (err) return fail(err);
  const { error } = await supabase.from("log_ferment_draw").update({
    draw_date: patch.date,
    product_name: patch.productName,
    batch: patch.batch,
    vol: patch.vol,
    abv: patch.abv,
    adjust_date: patch.adjustDate || null,
    water: patch.water,
    final_vol: patch.finalVol,
    final_abv: patch.finalAbv,
    note: patch.note || null,
  }).eq("id", id).eq("entity_id", entityId);
  // 23505 = ชน unique(batch) — ข้อความกลางว่า "ชื่อ/เลขที่ซ้ำ" ไม่บอกว่าซ้ำเรื่องอะไร
  // ที่นี่รู้อยู่แล้วว่าซ้ำคือ "ครั้งที่หมัก" → บอกให้ตรงเรื่อง (เหมือน fn_draw_fermented)
  if (error?.code === "23505") {
    return fail(`ครั้งที่หมัก "${patch.batch}" รินไปแล้ว (1 batch = 1 แถว ตามกฎ ภส.)`);
  }
  if (error) return fail(mapDbError(error));
  revalidatePath("/production");
  return { ok: true };
}

export async function deleteDrawLogAction(entityId: string, id: number): Promise<SaveResult> {
  const { supabase, err } = await writer(entityId);
  if (err) return fail(err);
  const { error } = await supabase.from("log_ferment_draw").delete().eq("id", id).eq("entity_id", entityId);
  if (error) return fail(mapDbError(error));
  revalidatePath("/production");
  return { ok: true };
}

// ══════════════════════════════════════════════════════════════════════════════
//  D94 — กลั่นหลายรอบ (ล็อตกลั่นซ้ำ)
//
//  🚨 ทุกตัวเรียก RPC เพราะเขียนข้ามตาราง (ล็อต + log_dilute + log_material)
//     ต้องอยู่ใน transaction เดียว — ล้มกลางทาง = ยอดบนฟอร์ม ภส. ค้างครึ่ง ๆ กลาง ๆ
//  🚨 ข้อความหมายเหตุที่จะพิมพ์ลงฟอร์ม สร้างจาก `lotNoteText()` ฝั่ง lib ที่มีเทสคุม
//     **ห้ามประกอบข้อความใน SQL หรือในคอมโพเนนต์** (D84/D88)
// ══════════════════════════════════════════════════════════════════════════════
export async function getRedistillLotsAction(limit?: number) { return getRedistillLots(limit); }
/** แท็บรายงานสรรพสามิต — ล็อตที่อาจค้าง ณ สิ้นเดือนที่ดูอยู่ (อ่านครบ ไม่ใช่ N ล่าสุด) */
export async function getRedistillLotsAtMonthEndAction(month: string) {
  return getRedistillLotsAtMonthEnd(month);
}
export async function getRedistillMaterialsAction(docRefs: string[]) {
  return getRedistillMaterials(docRefs);
}
export async function getNextLotNumberAction(entityId: string, dateISO: string): Promise<string> {
  return getNextLotNumber(entityId, dateISO);
}

/** เปิดล็อต = ยกสุราออกจากถัง (RPC เขียนแถว "ยกไปปรุง" ลงฟอร์มให้ทันทีในตัว) */
export async function openRedistillLotAction(input: {
  /** ทาง Y (D189) — กิจการของจอ */
  entityId: string;
  lotNo: string;
  productName: string;
  drawDate: string;
  drawVol: number;
  drawAbv: number;
  note?: string | null;
}): Promise<SaveResult> {
  const supabase = await db();
  const lot: RedistillLot = {
    lot_no: input.lotNo, product_name: input.productName,
    draw_date: input.drawDate, draw_vol: input.drawVol, draw_abv: input.drawAbv,
  };
  const { data, error } = await supabase.rpc("fn_open_redistill_lot", {
    p_entity: input.entityId,
    p_lot_no: input.lotNo,
    p_product_name: input.productName,
    p_draw_date: input.drawDate,
    p_draw_vol: input.drawVol,
    p_draw_abv: input.drawAbv,
    p_leg_note: lotNoteText(lot, []).draw,
    p_note: input.note ?? null,
  });
  if (error) return fail(mapDbError(error));
  const res = data as { ok: boolean; error?: string };
  if (!res.ok) return fail(res.error ?? "เปิดล็อตไม่สำเร็จ");
  revalidatePath("/production");
  return { ok: true, data: res };
}

/** บันทึก/แก้รอบกลั่นซ้ำ + ตัดสมุนไพรเข้าบัญชีวัตถุดิบ (ภส.๐๗-๐๑/๑) */
export async function saveRedistillRoundAction(input: {
  /** ทาง Y (D189) — กิจการของจอ */
  entityId: string;
  /** ★ ล็อต + รอบ **หลังรวมรอบที่กำลังบันทึกแล้ว** — ใช้คิดหมายเหตุที่จะพิมพ์ลงฟอร์ม */
  lot: RedistillLot;
  rounds: RedistillRound[];
  lotNo: string;
  roundNo: number;
  soakDate?: string | null;
  distillDate?: string | null;
  startVol?: number | null;
  startAbv?: number | null;
  endVol?: number | null;
  endAbv?: number | null;
  note?: string | null;
  materials: { material_id: string; amount: number }[];
}): Promise<SaveResult> {
  const supabase = await db();
  const { data, error } = await supabase.rpc("fn_save_redistill_round", {
    p_entity: input.entityId,
    p_lot_no: input.lotNo,
    p_round_no: input.roundNo,
    // ★ รูปแบบเดียวกับที่ RPC ตรวจซ้ำ — ประกอบที่ lib จุดเดียว
    p_doc_ref: materialDocRef(input.lotNo, input.roundNo),
    p_soak_date: input.soakDate || null,
    p_distill_date: input.distillDate || null,
    p_start_vol: input.startVol ?? null,
    p_start_abv: input.startAbv ?? null,
    p_end_vol: input.endVol ?? null,
    p_end_abv: input.endAbv ?? null,
    p_note: input.note ?? null,
    p_materials: input.materials,
    // 🔴 หมายเหตุบนฟอร์มต้องตามทัน — แช่แล้วต้องขึ้นว่าแช่ (0062)
    p_draw_note: lotNoteText(input.lot, input.rounds).draw,
  });
  if (error) return fail(mapDbError(error));
  const res = data as { ok: boolean; error?: string };
  if (!res.ok) return fail(res.error ?? "บันทึกรอบไม่สำเร็จ");
  revalidatePath("/production");
  return { ok: true, data: res };
}

export async function deleteRedistillRoundAction(input: {
  /** ทาง Y (D189) — กิจการของจอ */
  entityId: string;
  lot: RedistillLot;
  /** รอบที่ **เหลืออยู่หลังลบแล้ว** — ลบรอบที่แช่รอบเดียวออก หมายเหตุต้องกลับเป็น "ยกไปกลั่นซ้ำ" */
  rounds: RedistillRound[];
  roundNo: number;
}): Promise<SaveResult> {
  const supabase = await db();
  const lotNo = input.lot.lot_no;
  const { data, error } = await supabase.rpc("fn_delete_redistill_round", {
    p_entity: input.entityId,
    p_lot_no: lotNo, p_round_no: input.roundNo, p_doc_ref: materialDocRef(lotNo, input.roundNo),
    p_draw_note: lotNoteText(input.lot, input.rounds).draw,
  });
  if (error) return fail(mapDbError(error));
  const res = data as { ok: boolean; error?: string };
  if (!res.ok) return fail(res.error ?? "ลบรอบไม่สำเร็จ");
  revalidatePath("/production");
  return { ok: true, data: res };
}

/** ปิดล็อต = ปรับดีกรีเสร็จ → เขียนแถว "ปรุงเสร็จ" ลงฟอร์ม */
export async function closeRedistillLotAction(input: {
  /** ทาง Y (D189) — กิจการของจอ */
  entityId: string;
  lot: RedistillLot;
  rounds: RedistillRound[];
  diluteDate: string;
  water?: number | null;
  finalVol: number;
  finalAbv: number;
}): Promise<SaveResult> {
  const supabase = await db();
  const close = {
    diluteDate: input.diluteDate, water: input.water ?? null,
    finalVol: input.finalVol, finalAbv: input.finalAbv,
  };
  const notes = lotNoteText(input.lot, input.rounds, close);
  const { data, error } = await supabase.rpc("fn_close_redistill_lot", {
    p_entity: input.entityId,
    p_lot_no: input.lot.lot_no,
    p_dilute_date: input.diluteDate,
    p_water: input.water ?? null,
    p_final_vol: input.finalVol,
    p_final_abv: input.finalAbv,
    p_draw_note: notes.draw,
    p_final_note: notes.final,
  });
  if (error) return fail(mapDbError(error));
  const res = data as { ok: boolean; error?: string };
  if (!res.ok) return fail(res.error ?? "ปิดล็อตไม่สำเร็จ");
  revalidatePath("/production");
  return { ok: true, data: res };
}

/** ถอนการปิดล็อต — ลบแถว "ปรุงเสร็จ" ออกจากฟอร์ม แล้วคืนหมายเหตุท่อนแรก */
export async function reopenRedistillLotAction(input: {
  /** ทาง Y (D189) — กิจการของจอ */
  entityId: string;
  lot: RedistillLot;
  rounds: RedistillRound[];
}): Promise<SaveResult> {
  const supabase = await db();
  const { data, error } = await supabase.rpc("fn_reopen_redistill_lot", {
    p_entity: input.entityId,
    p_lot_no: input.lot.lot_no,
    p_draw_note: lotNoteText(input.lot, input.rounds).draw,
  });
  if (error) return fail(mapDbError(error));
  const res = data as { ok: boolean; error?: string };
  if (!res.ok) return fail(res.error ?? "ถอนการปิดล็อตไม่สำเร็จ");
  revalidatePath("/production");
  return { ok: true, data: res };
}

/** ลบล็อตทั้งก้อน — RPC เก็บกวาด log_dilute / log_material / log_distill_run ให้ครบ */
export async function deleteRedistillLotAction(entityId: string, lotNo: string): Promise<SaveResult> {
  const supabase = await db();
  const { data, error } = await supabase.rpc("fn_delete_redistill_lot", { p_entity: entityId, p_lot_no: lotNo });
  if (error) return fail(mapDbError(error));
  const res = data as { ok: boolean; error?: string };
  if (!res.ok) return fail(res.error ?? "ลบล็อตไม่สำเร็จ");
  revalidatePath("/production");
  return { ok: true, data: res };
}
