/**
 * lib/production/batchStep — batch อยู่ขั้นไหน ควรทำอะไรต่อ (กระดาน + แผ่น batch บนมือถือ · D251)
 * ปุ่ม/ป้ายของจอคอมกับมือถือมาจากที่นี่ที่เดียว
 */
export type BatchStage = "ลงหมัก" | "ติดตามหมัก" | "กำลังกลั่น" | "ปิด batch แล้ว" | "รินน้ำสุราแล้ว";
/** ยังอยู่ในถัง — จดค่าหมักทุกวัน (เริ่มกลั่นแล้ว/ปิดแล้ว/รินแล้ว = ไม่ใช่) */
export const isFermenting = (s: BatchStage) => s === "ลงหมัก" || s === "ติดตามหมัก";
/** ชื่อ batch ต่อการอ่าน 1 ครั้ง (รายชื่ออยู่ใน URL — ยาวเกินไปฐานข้อมูลปฏิเสธทั้งคำขอ) */
export const BATCH_CHUNK = 100;
export function batchChunks(names: readonly string[], size = BATCH_CHUNK): string[][] {
  const out: string[][] = [];
  for (let i = 0; i < names.length; i += size) out.push(names.slice(i, i + size));
  return out;
}
export type BatchStep = { label: string; tab: string };

/** ขั้นถัดไปที่ควรทำ → ปุ่มกระโดดไปแท็บที่ถูกต้อง (พร้อมเลือก batch ให้เลย) */
const NEXT_STEP: Record<BatchStage, BatchStep> = {
  "ลงหมัก": { label: "บันทึกค่าติดตามหมัก", tab: "ติดตามหมัก" },
  "ติดตามหมัก": { label: "บันทึกค่าติดตามหมัก", tab: "ติดตามหมัก" },
  "กำลังกลั่น": { label: "ไปหน้ากลั่น (ต่อจากเดิม)", tab: "กลั่น" },
  "ปิด batch แล้ว": { label: "ดูประวัติ/เทียบ", tab: "ประวัติ/เทียบ" },
  // D78 สุราแช่: รินแล้วขั้นถัดไปคือบรรจุ (ไม่มีขั้นกลั่น/ปรุงแยก)
  "รินน้ำสุราแล้ว": { label: "ไปบรรจุ/จ่าย", tab: "บรรจุ/จ่าย" },
};
/** ดูอย่างเดียว = ปุ่มพาไปดูที่แท็บนั้น ไม่ใช่ "บันทึก…" (D244) */
const labelOf = (s: BatchStep, canWrite: boolean): BatchStep => ({ tab: s.tab, label: canWrite ? s.label : `ดูแท็บ ${s.tab}` });

type StepBatch = { stage: BatchStage; fermented: boolean; closed: unknown; drawn: unknown };
export const nextStep = (b: StepBatch, canWrite: boolean): BatchStep => labelOf(NEXT_STEP[b.stage], canWrite);
/** ทางเลือกที่สองข้างปุ่มหลัก · null = ไม่มี (จบแล้ว / เพิ่งลงหมัก) */
export function sideStep(b: StepBatch, canWrite: boolean): BatchStep | null {
  if (b.closed || b.drawn || b.stage === "ลงหมัก") return null;
  return labelOf(
    b.fermented ? { tab: "รินน้ำสุราแช่", label: "ไปรินน้ำสุรา" }
      : b.stage === "กำลังกลั่น" ? { tab: "ติดตามหมัก", label: "ค่าหมัก" }
        : { tab: "กลั่น", label: "ไปกลั่น" }, canWrite);
}

/** ครั้งที่หมักที่แท็บรินเลือกได้ = สุราแช่เท่านั้น (จอคอมกับมือถือ · D251) — รินสุรากลั่น = เลขฟอร์ม ภส. ผิดใบ และ DB ไม่ได้กันไว้ */
export function drawableBatches<T extends { fermented: boolean; productName: string }>(pending: readonly T[], productName: string): T[] {
  return pending.filter((b) => b.fermented && (!productName || b.productName === productName));
}
