/**
 * lib/bar/sendBatch — ส่งรายการเข้าบิลโดยไม่ให้ผู้ใช้ยืนรอ (D247)
 *
 * เดิมกด "ส่งเข้าบิล" แล้วทั้งจอค้างจนระบบตอบ + โหลดข้อมูลใหม่ทั้งก้อน · ตอนนี้รายการขึ้นในบิลทันทีพร้อมป้าย "กำลังส่ง…"
 * แล้วกดเมนูต่อได้เลย
 *
 * ── 🚨 ของที่ห้ามพลาด (ส่ง = ตัดสต็อก) ──────────────────────────────────────
 * · **เน็ตหลุดกลางทาง = ไม่รู้ว่าถึงหรือไม่ถึง** — คืนเข้าถาดทันทีแล้วผู้ใช้กดส่งซ้ำ = ของเข้าบิล 2 รอบ ตัดสต็อก 2 รอบ
 *   ⇒ ต้องอ่านบิลจากระบบก่อนเสมอ: มีรายการนั้นแล้ว = ถึงแล้ว · ไม่มี = คืนถาด · อ่านไม่ได้ = ค้างไว้ที่ "ยังไม่รู้ผล" ให้กดเช็กอีกครั้ง
 * · ตัดสินจากข้อมูลที่โหลด**หลัง**รู้ผลเท่านั้น (`rev`) — ข้อมูลเก่าในจอไม่มีรายการใหม่อยู่แล้ว จะสรุปผิดว่า "ไม่ถึง"
 * · **อ่านเร็วเกินไปก็สรุปผิดได้** — คำสั่งเดิมอาจยังวิ่งอยู่ในระบบ (เปิดแอปใหม่ทันทีหลังถูกปิดกลางการส่ง · เทสจับได้)
 *   ⇒ "ถึงแล้ว" เชื่อได้ทันทีที่เห็นในบิล แต่ "ไม่ถึง" ต้องอ่านหลังกดส่งอย่างน้อย `SETTLE_MS`
 * · ส่งทีละชุดต่อบิล (ผู้เรียกปิดปุ่มจนกว่าจะรู้ผล) — `after` จึงแยกบรรทัดของชุดนี้ออกจากของเดิมได้
 * · 🪤 เครื่องอื่นเพิ่มรายการเหมือนกันเป๊ะลงบิลเดียวกันพอดีในไม่กี่วินาทีที่เน็ตหลุด = แยกไม่ออก (ไม่มีเลขอ้างอิงใน DB) ยอมรับไว้
 */
import { resolveLines } from "./discount";
import type { CartLine } from "./types";

export type SendBatch = {
  id: string;
  saleNo: string;
  /** ของดิบจากถาด (ยังเก็บ % ไว้) — ส่งไม่ถึงก็คืนถาดได้เหมือนเดิม */
  lines: CartLine[];
  /** เลขบรรทัดสูงสุดของบิลที่จอรู้ ณ ตอนกดส่ง */
  after: number;
  /** เวลาที่กดส่ง (ms) */
  at: number;
  state: "sending" | "sent" | "failed";
  /** รอบข้อมูลของจอตอนที่รู้ผล — ตัดสินได้เมื่อมีข้อมูลรอบใหม่กว่านี้ (`UNSETTLED` = ยังสรุปว่า "ไม่ถึง" ไม่ได้) */
  rev: number;
  /** ข้อความจากระบบ (ปฏิเสธ) · ไม่มี = ไม่ได้คำตอบเลย (เน็ตหลุด / ปิดแอปกลางคัน) */
  error?: string;
};

/** Supabase ตัดคำสั่งของผู้ใช้ที่นานเกิน 8 วิทิ้งเอง (ค่าตั้งต้น) ⇒ พ้น 10 วิแล้วยังไม่เห็นในบิล = ไม่มีทางโผล่ตามมาอีก */
export const SETTLE_MS = 10_000;
export const UNSETTLED = Number.MAX_SAFE_INTEGER;
/** ต้องรออีกกี่ ms ถึงจะสรุปว่า "ไม่ถึง" ได้ (นาฬิกาเครื่องถูกตั้งย้อน/ล่วงหน้าก็รอไม่เกิน SETTLE_MS) */
export const settleWait = (b: Pick<SendBatch, "at">, now: number): number => Math.min(SETTLE_MS, Math.max(0, b.at + SETTLE_MS - now));

/** บรรทัดในบิลจากระบบ — เฉพาะช่องที่ใช้เทียบ */
export type SavedLine = {
  lineNo: number;
  menuId: string | null;
  qty: number;
  price: number;
  lineDiscount: number;
  isComp: boolean;
};
export type SavedSale = { saleNo: string; lines: readonly SavedLine[] };

export const lastLineNo = (lines: readonly { lineNo: number }[]): number => lines.reduce((a, l) => Math.max(a, l.lineNo), 0);

/** เลขบรรทัดล่าสุดที่จอรู้ + ชุดที่ระบบรับไปแล้วแต่จอยังไม่ได้โหลด (1 รายการ = 1 เลขบรรทัด) — จุดเริ่มนับของชุดถัดไป */
export function afterOf(sale: SavedSale, batches: readonly SendBatch[]): number {
  const unseen = inFlight(batches, sale).filter((b) => b.state === "sent");
  return lastLineNo(sale.lines) + unseen.reduce((a, b) => a + b.lines.length, 0);
}

const satang = (v: number | null | undefined) => Math.round((v ?? 0) * 100);
const same = (a: CartLine, b: SavedLine) =>
  a.menuId === b.menuId &&
  a.qty === b.qty &&
  satang(a.price) === satang(b.price) &&
  Boolean(a.isComp) === b.isComp &&
  satang(a.lineDiscount) === satang(b.lineDiscount);

/** รายการของชุดนี้อยู่ในบิลครบแล้วหรือยัง (นับรายการที่ถูกยกเลิกไปแล้วด้วย — ถึงแล้วคือถึงแล้ว) */
export function arrived(b: Pick<SendBatch, "lines" | "after">, saved: readonly SavedLine[]): boolean {
  const pool = saved.filter((l) => l.lineNo > b.after);
  return resolveLines(b.lines).every((l) => {
    const i = pool.findIndex((p) => same(l, p));
    if (i < 0) return false;
    pool.splice(i, 1);
    return true;
  });
}

/** ชุดที่ต้องแสดงต่อท้ายบิล (ของที่ระบบมีแล้วไม่แสดงซ้ำ — ไม่งั้นยอดบนจอเบิ้ลชั่วขณะที่ข้อมูลใหม่มาถึง) */
export function inFlight(batches: readonly SendBatch[], sale: SavedSale): SendBatch[] {
  return batches.filter((b) => b.saleNo === sale.saleNo && !arrived(b, sale.lines));
}

export type ReturnedBatch = SendBatch & { /** บิลไม่ได้เปิดอยู่แล้ว (ปิด/ยกเลิกจากอีกเครื่อง) */ saleGone: boolean };

/**
 * ชุดไหนจบแล้ว · ชุดไหนต้องคืนเข้าถาด
 * `rev` = รอบข้อมูลปัจจุบันของจอ · `sales` = บิลที่เปิดอยู่จากข้อมูลรอบนั้น
 */
export function settleBatches(
  batches: readonly SendBatch[],
  rev: number,
  sales: readonly SavedSale[],
): { done: string[]; back: ReturnedBatch[] } {
  const done: string[] = [];
  const back: ReturnedBatch[] = [];
  for (const b of batches) {
    if (b.state === "sending") continue;
    const sale = sales.find((s) => s.saleNo === b.saleNo);
    // เน็ตหลุดตอนรับคำตอบ แต่เห็นรายการในบิลแล้ว = ถึง (หลักฐานอยู่ในบิล ไม่ต้องรอรอบข้อมูล)
    if (b.state === "failed" && sale && arrived(b, sale.lines)) { done.push(b.id); continue; }
    if (rev <= b.rev) continue;
    done.push(b.id);
    if (b.state === "sent") continue; // ระบบตอบว่าสำเร็จ + มีข้อมูลรอบใหม่แล้ว
    back.push({ ...b, saleGone: !sale });
  }
  return { done, back };
}

/** บอกผู้ใช้ว่าทำไมรายการกลับมารอส่ง */
export function returnedText(b: Pick<ReturnedBatch, "error" | "saleGone">): string {
  if (b.error) return `ส่งไม่สำเร็จ: ${b.error} — รายการกลับมารอส่ง ยังไม่ตัดสต็อก`;
  if (b.saleGone) return "เน็ตหลุดตอนส่ง และบิลนี้ปิดไปแล้ว — ดูที่ประวัติบิลก่อนว่ารายการล่าสุดถึงบิลไหม";
  return "เน็ตหลุดตอนส่ง — ตรวจแล้วรายการยังไม่ถึงบิล กลับมารอส่งแล้ว กดส่งใหม่ได้เลย";
}

/** ชุดที่จดไว้ในเครื่องก่อนแอปถูกปิดกลางคัน — ไม่รู้ผล ต้องเช็กกับระบบก่อน */
export function restoreBatches(raw: unknown, rev: number): SendBatch[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((b): b is SendBatch => Boolean(b) && typeof b.id === "string" && typeof b.saleNo === "string" && Array.isArray(b.lines) && typeof b.after === "number" && typeof b.at === "number")
    .map((b) => (b.state === "sent" ? { ...b, rev } : { ...b, state: "failed", rev: UNSETTLED }));
}
