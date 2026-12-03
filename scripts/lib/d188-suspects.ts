/**
 * D188 — จับบิลเก่าที่อาจโดนบั๊ก "รวม VAT แต่ไม่ติ๊ก VAT" (ตัวช่วยล้วน ๆ ไม่มี side effect · เทสได้)
 *
 * ใช้โดย `scripts/find-d188-suspects.ts` (อ่านอย่างเดียว)
 *
 * บั๊ก: ผู้ใช้พิมพ์ราคาในโหมด "รวม VAT" ⇒ เก็บ in_vat = เลขที่พิมพ์ · ex_vat = round2(in_vat ÷ 1.07)
 *       ไม่ติ๊ก VAT ⇒ สูตรใช้ ex_vat ⇒ บิลต่ำกว่าเงินจ่ายจริง 6.54%
 * ปกติ: ผู้ใช้พิมพ์ในโหมด "ไม่รวม VAT" ⇒ ex_vat = เลขที่พิมพ์ · in_vat = round2(ex_vat × 1.07)
 *
 * ⇒ ดูว่า "ช่องไหนเป็นต้นฉบับ ช่องไหนถูกคำนวณจากอีกช่อง"
 *   · ex = round2(in/1.07) แต่ in ≠ round2(ex×1.07)  → ต้นฉบับคือ in = **โดนแน่**
 *   · in = round2(ex×1.07) แต่ ex ≠ round2(in/1.07)  → ต้นฉบับคือ ex = ปกติ
 *   · ได้ทั้งสองทาง (เช่น 100 ↔ 93.46)               → ใช้ความกลมของเลข: คนพิมพ์เลขกลมกว่า
 *   · ไม่เข้าทั้งคู่ (แก้มือ/ข้อมูลย้ายมา)             → ไม่ตัดสิน
 * 🪤 นี่คือการ "คัดให้คนดู" ไม่ใช่การตัดสิน — ผู้ใช้ต้องเทียบกับใบเสร็จจริงเอง ห้ามแก้ยอดอัตโนมัติ
 */

export type Verdict = "sure" | "likely" | "normal" | "unknown";

const r2 = (v: number) => Math.round((v + Number.EPSILON) * 100) / 100;
const same = (a: number, b: number) => Math.abs(a - b) < 0.005;

/** จำนวนตำแหน่งทศนิยมที่มีความหมาย (0 = เลขเต็ม · 1 = .x0 · 2 = .xx) */
export function decimals(v: number): number {
  const c = Math.round(Math.abs(v) * 100);
  if (c % 100 === 0) return 0;
  return c % 10 === 0 ? 1 : 2;
}

/** จำนวน 0 ท้ายของส่วนเต็ม (500 → 2 · 535 → 0 · 1070 → 1) · มีทศนิยม = 0 */
export function trailingZeros(v: number): number {
  let c = Math.round(Math.abs(v) * 100);
  if (c === 0 || c % 100 !== 0) return 0;
  c /= 100;
  let z = 0;
  while (c % 10 === 0) { c /= 10; z++; }
  return z;
}

export function classifyItem(inVat: number, exVat: number): Verdict {
  const i = Number(inVat) || 0;
  const e = Number(exVat) || 0;
  if (i <= 0 || e <= 0 || same(i, e)) return "unknown";
  const fromIn = same(e, r2(i / 1.07)); // ex ถูกคำนวณจาก in
  const fromEx = same(i, r2(e * 1.07)); // in ถูกคำนวณจาก ex
  if (fromIn && !fromEx) return "sure";
  if (fromEx && !fromIn) return "normal";
  if (fromIn && fromEx) {
    const di = decimals(i), de = decimals(e);
    if (di !== de) return di < de ? "likely" : "normal";
    // ทศนิยมเท่ากัน (เลขเต็มทั้งคู่ เช่น 500 ↔ 535) → เลขที่มี 0 ท้ายมากกว่าคือเลขที่คนพิมพ์
    const zi = trailingZeros(i), ze = trailingZeros(e);
    // 🪤 พิมพ์ 107 ในโหมดรวม VAT ↔ ex 100 หน้าตาเหมือนพิมพ์ 100 ในโหมดไม่รวม VAT เป๊ะ → ตัดสินเป็นปกติ
    //    (เลขกลมกว่าชนะ) · 0 ท้ายเท่ากันจริง ๆ → ไม่ตัดสิน
    return zi > ze ? "likely" : ze > zi ? "normal" : "unknown";
  }
  return "unknown";
}

/** ระดับของทั้งบิล = รายการที่หนักที่สุด */
export function classifyBill(items: { in_vat: number; ex_vat: number }[]): Verdict {
  const v = items.map((it) => classifyItem(it.in_vat, it.ex_vat));
  if (v.includes("sure")) return "sure";
  if (v.includes("likely")) return "likely";
  if (v.includes("normal")) return "normal";
  return "unknown";
}

/**
 * ยอดที่น่าจะขาด (ประมาณ) = Σ จำนวน × (in − ex) ของรายการที่ต้องสงสัย
 * ⚠️ ไม่รวมผลของส่วนลด — เป็นตัวเลขให้คนดูความใหญ่ ไม่ใช่ยอดไปแก้
 */
export function estimateShortfall(items: { in_vat: number; ex_vat: number; quantity: number }[]): number {
  let s = 0;
  for (const it of items) {
    const v = classifyItem(it.in_vat, it.ex_vat);
    if (v === "sure" || v === "likely") s += (Number(it.quantity) || 0) * (Number(it.in_vat) - Number(it.ex_vat));
  }
  return r2(s);
}
