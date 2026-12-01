"use client";

/**
 * ตรรกะ "รายการสินค้าในบิล" ที่ใช้ร่วมกันระหว่างฟอร์มบันทึกบิล (EntryTab)
 * และฟอร์มแก้บิลย้อนหลัง (EditBillModal ใน BillsTab)
 *
 * เดิมก๊อปกันคนละชุด (~150 บรรทัด) → แก้สูตร VAT-สลับช่อง/ส่วนลด ครั้งหน้าต้องแก้ 2 ที่
 * เสี่ยง "เลขตอนสร้าง ≠ เลขตอนแก้" · สูตรจริงยังอยู่ที่ lib/accounting/calc เหมือนเดิม
 * ไฟล์นี้แค่รวม state handler ไม่ได้คำนวณเงินเอง
 *
 * D98 — เพิ่ม "โหมดกรอกราคา" (A21) · D113 — เหลือช่องราคาช่องเดียว เลือกโหมดที่ปุ่มอย่างเดียว
 * 🚨 โหมดเป็นของ **บิล** ไม่ใช่ของแถว — ใบของผู้ขายตั้งราคาแบบเดียวทั้งใบ
 *    ถ้าให้แต่ละแถวมีโหมดของตัวเอง ยอดรวมบิลจะเป็นผลบวกของเลขคนละหน่วย
 */

import { useMemo, useState } from "react";
import {
  entryCalc,
  itemDiscBahtFromPct,
  effectiveVatMode,
  itemsAsEntered,
  priceFromInput,
  reinterpretPrice,
  unitPriceOf,
  round2,
  whtBaseForSave,
  whtBaseWarnings,
  type VatMode,
} from "@/lib/accounting/calc";
// D141 — ตัวประกอบ payload ย้ายไป lib (ฝั่ง server ของ Claude connector ใช้ตัวเดียวกัน)
export { hasContent, buildItemInputs, type Qty, type BillItem } from "@/lib/accounting/itemInputs";
import type { Qty, BillItem } from "@/lib/accounting/itemInputs";

export const qn = (q: Qty): number => (q === "" ? 0 : q); // ช่องว่าง = 0 ตอนคำนวณ
export const emptyItem = (cat = "", job = ""): BillItem => ({
  itemName: "", itemCategory: cat, itemJob: job, quantity: 1, exVat: 0, inVat: 0, discPct: 0, discBaht: 0,
});

/**
 * handler แก้แถวรายการ (ราคาช่องเดียว · ส่วนลด %↔บาท) — เหมือนกันทั้ง 2 ฟอร์ม
 *
 * D113 — เหลือช่องราคาช่องเดียว:
 * · `mode`      = โหมดที่ **มีผลจริง** (effVatMode) ใช้คิดส่วนลดบาท — เหมือนเดิม
 * · `inputMode` = โหมดที่ **ผู้ใช้เลือกที่ปุ่ม** บอกว่าตัวเลขในช่องคืออะไร
 *   🪤 ใช้ตัวนี้ ไม่ใช่ effVatMode — เลือก "รวม VAT" แต่ยังไม่ติ๊ก VAT แล้วช่องต้องยังโชว์
 *      เลขที่พิมพ์ไว้ ไม่ใช่สลับไปโชว์ค่าที่ถอดแล้ว (ตัวเลขบนจอเปลี่ยนเองโดยไม่ได้แตะ)
 */
export function makeItemHandlers(
  items: BillItem[],
  setItems: React.Dispatch<React.SetStateAction<BillItem[]>>,
  mode: VatMode = "ex",
  setMode?: (m: VatMode) => void,
  inputMode: VatMode = mode,
) {
  const setItem = (i: number, patch: Partial<BillItem>) =>
    setItems((prev) => prev.map((it, idx) => (idx === i ? { ...it, ...patch } : it)));
  /**
   * ส่วนลดบาทของแถว คิดจาก **ราคาที่เห็นในช่อง** (โหมด in = บาทรวม VAT)
   * D188 — เดิมใช้ `mode` (โหมดที่มีผล) ⇒ เลือก "รวม VAT" แต่ไม่ติ๊ก VAT แล้วส่วนลด % คิดจาก
   * ราคาที่ถอด VAT แล้ว (ไม่ใช่เลขบนจอ) · ราคาที่ป้อนเข้าสูตรเท่ากับเลขบนจอเสมอแล้ว (itemsAsEntered)
   */
  const discOf = (it: Pick<BillItem, "exVat" | "inVat">, qty: number, pct: number) =>
    itemDiscBahtFromPct(qty, unitPriceOf(inputMode, it.exVat, it.inVat), pct);
  return {
    setItem,
    /** ตัวเลขในช่องราคา (ตามโหมดที่ผู้ใช้เลือก) */
    priceOf: (it: BillItem) => unitPriceOf(inputMode, it.exVat, it.inVat),
    /** พิมพ์ช่องราคา — เติมอีกคอลัมน์ด้วยสูตรเดิม (priceFromInput) · ไม่สลับโหมดเอง */
    onPrice: (i: number, v: number) => {
      const it = items[i];
      const p = priceFromInput(inputMode, v);
      setItem(i, { ...p, discBaht: discOf(p, qn(it.quantity), it.discPct) });
    },
    onQty: (i: number, q: Qty) => setItem(i, { quantity: q, discBaht: discOf(items[i], qn(q), items[i].discPct) }),
    onDiscPct: (i: number, v: number) => setItem(i, { discPct: v, discBaht: discOf(items[i], qn(items[i].quantity), v) }),
    onDiscBaht: (i: number, v: number) => {
      const it = items[i];
      const gross = qn(it.quantity) * unitPriceOf(inputMode, it.exVat, it.inVat);
      setItem(i, { discBaht: v, discPct: gross > 0 ? round2((v / gross) * 100) : 0 });
    },
    removeItem: (i: number) => setItems((p) => p.filter((_, idx) => idx !== i)),
    /**
     * สลับโหมดจากปุ่มบนหัวการ์ด
     * D113: ตัวเลขในช่องคงเดิม เปลี่ยนแค่ความหมาย (reinterpretPrice) แล้วเติมอีกคอลัมน์ใหม่
     * แล้วต้องคิดส่วนลดบาทของทุกแถวใหม่ด้วย
     * 🪤 ไม่คิดใหม่ = ส่วนลด % บนจอกับยอดส่วนลดบาทที่ใช้จริงจะไม่ตรงกันเงียบ ๆ
     */
    changeVatMode: (m: VatMode) => {
      if (m === inputMode) return;
      setMode?.(m);
      setItems((prev) => prev.map((it) => {
        const p = reinterpretPrice(inputMode, m, it.exVat, it.inVat);
        const next = { ...it, ...p };
        return it.discPct > 0
          ? { ...next, discBaht: itemDiscBahtFromPct(qn(it.quantity), unitPriceOf(m, p.exVat, p.inVat), it.discPct) }
          : next;
      }));
    },
  };
}

/**
 * ยอดของบิล: โหมดปกติ = คำนวณจาก entryCalc · โหมดแก้เอง = ค่าที่ผู้ใช้กรอก
 * (บิลเจ้าอื่นบางใบปัดทศนิยมไม่ตรงสูตร ต้องคงเลขเดิมไว้ให้ตรงใบจริง)
 */
export function useBillAmounts(input: {
  items: BillItem[];
  discount: number;
  hasVat: boolean;
  hasWht: boolean;
  whtRate: number;
  /** D179 — true = คิดยอดเหมือนไม่ได้กรอกฐาน (แบ่งงวด) · ค่าที่กรอกยังเก็บไว้ ให้ด่านตอนบันทึกเห็นและบอกผู้ใช้ */
  ignoreWhtBase?: boolean;
}) {
  const { items, discount, hasVat, hasWht, whtRate, ignoreWhtBase = false } = input;
  const [manualAmt, setManualAmt] = useState(false);
  const [ovAfterDisc, setOvAfterDisc] = useState(0);
  const [ovVat, setOvVat] = useState(0);
  const [ovWht, setOvWht] = useState(0);
  /**
   * D179 — ยอดที่ใช้คิดหัก ณ ที่จ่าย ที่ผู้ใช้กรอกเอง · "" = ตามยอดหลังหักส่วนลด (ค่าปริยาย)
   * ★ เก็บเป็น "" แทนการก๊อปยอดบิลมาใส่ — แก้รายการแล้วฐานตามไปเอง จนกว่าผู้ใช้จะพิมพ์ทับ
   */
  const [whtBaseInput, setWhtBaseInput] = useState<number | "">("");
  /** โหมดที่ผู้ใช้เลือก (ค่าปริยาย ex = พฤติกรรมเดิม) */
  const [vatMode, setVatMode] = useState<VatMode>("ex");
  /** 🚨 โหมดที่มีผลจริง — ไม่ติ๊ก VAT = ไม่มีอะไรให้ถอด ตกกลับ ex เสมอ */
  const effVatMode = effectiveVatMode(vatMode, hasVat);
  const customBase = whtBaseInput === "" ? null : whtBaseInput;
  const calcBase = ignoreWhtBase ? null : customBase;

  /**
   * D188 — รายการที่ "ป้อนเข้าสูตร" = เลขที่ผู้ใช้เห็นในช่อง (รวม VAT แต่ไม่ติ๊ก VAT = ราคาที่พิมพ์)
   * 🚨 ทั้งยอดบิล (entryCalc) และรายการที่บันทึก (buildItemInputs) ต้องใช้ชุดนี้ชุดเดียว
   *    ไม่งั้นยอดบิลกับ ex_vat ของรายการในบิลใบเดียวกันจะไม่ตรงกัน
   */
  const calcItems = useMemo(() => itemsAsEntered(items, vatMode, hasVat), [items, vatMode, hasVat]);
  const calc = useMemo(
    () => entryCalc({ items: calcItems.map((it) => ({ quantity: qn(it.quantity), exVat: it.exVat, inVat: it.inVat, discBaht: it.discBaht })), discount, hasVat, hasWht, whtRate, vatMode, whtBase: calcBase }),
    [calcItems, discount, hasVat, hasWht, whtRate, vatMode, calcBase],
  );

  const effAfterDisc = manualAmt ? ovAfterDisc : calc.amountAfterDiscount;
  const effVat = manualAmt ? ovVat : calc.vatAmount;
  const effWht = manualAmt ? ovWht : calc.whtAmount;
  const effNet = round2(effAfterDisc + effVat - effWht);
  /** ยอดที่ใช้คิดหัก ณ ที่จ่ายที่มีผลจริง (แสดงบนจอ + ใช้เตือน) */
  const effWhtBase = customBase ?? effAfterDisc;
  /** ค่าที่ส่งลง transactions.wht_base (null = ตามยอดบิล) */
  const whtBaseSave = whtBaseForSave(hasWht, customBase, effAfterDisc);
  const whtWarns = whtBaseWarnings({ hasWht, whtBase: effWhtBase, afterDiscount: effAfterDisc, whtRate, whtAmount: effWht });

  return {
    calc,
    /** D188 — ส่งเข้า buildItemInputs เสมอ (ห้ามส่ง items ดิบ) */
    calcItems,
    manualAmt, setManualAmt,
    ovAfterDisc, setOvAfterDisc,
    ovVat, setOvVat,
    ovWht, setOvWht,
    whtBaseInput, setWhtBaseInput, effWhtBase, whtBaseSave, whtWarns,
    vatMode, setVatMode, effVatMode,
    effAfterDisc, effVat, effWht, effNet,
    unlockAmounts: () => { setOvAfterDisc(effAfterDisc); setOvVat(effVat); setOvWht(effWht); setManualAmt(true); },
    lockAmounts: () => setManualAmt(false),
  };
}
