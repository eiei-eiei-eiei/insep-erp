import { describe, it, expect } from "vitest";
import { classifyItem, classifyBill, decimals, estimateShortfall, trailingZeros } from "./d188-suspects";
import { priceFromInput } from "../../lib/accounting/calc";

/** D188 — ตัวคัดบิลที่อาจโดนบั๊ก ต้องแยก "พิมพ์ในโหมดรวม VAT" ออกจาก "พิมพ์ในโหมดไม่รวม VAT" ได้ */
describe("D188 — คัดบิลต้องสงสัย", () => {
  it("decimals", () => {
    expect(decimals(100)).toBe(0);
    expect(decimals(99.5)).toBe(1);
    expect(decimals(93.46)).toBe(2);
  });

  it("ไล่ทุกราคา 0.01–2,000: พิมพ์ในโหมด ไม่รวม VAT ต้องไม่ถูกตัดสินว่าโดน (ไม่กล่าวหาผิด)", () => {
    let flagged = 0;
    for (let c = 1; c <= 200000; c += 7) {
      const p = priceFromInput("ex", c / 100);
      const v = classifyItem(p.inVat, p.exVat);
      // 🪤 พิมพ์ 93.46 ในโหมดไม่รวม VAT → in 100.00 หน้าตาเหมือนบั๊กเป๊ะ — แยกไม่ได้โดยหลักการ
      //    สิ่งที่รับประกันได้: เลขที่พิมพ์ "กลมกว่าหรือเท่ากับ" อีกช่อง ต้องไม่โดนกล่าวหา
      const typed = c / 100;
      const roundEnough = decimals(typed) < decimals(p.inVat)
        || (decimals(typed) === decimals(p.inVat) && trailingZeros(typed) >= trailingZeros(p.inVat));
      if (v === "sure" || (v === "likely" && roundEnough)) flagged++;
    }
    expect(flagged).toBe(0);
  });

  it("เลขเต็มทั้งคู่: เลขที่มี 0 ท้ายมากกว่าคือเลขที่พิมพ์", () => {
    expect(trailingZeros(500)).toBe(2);
    expect(trailingZeros(535)).toBe(0);
    expect(trailingZeros(93.46)).toBe(0);
    expect(classifyItem(535, 500)).toBe("normal"); // พิมพ์ 500 ไม่รวม VAT
    expect(classifyItem(1605, 1500)).toBe("normal");
  });

  it("ราคากลม ๆ ที่พิมพ์ในโหมด รวม VAT ต้องถูกจับ (sure หรือ likely) — ยกเว้นพหุคูณของ 107 ที่แยกไม่ได้จริง", () => {
    const missed: number[] = [];
    for (let v = 1; v <= 5000; v++) {
      const p = priceFromInput("in", v);
      if (!["sure", "likely"].includes(classifyItem(p.inVat, p.exVat))) missed.push(v);
    }
    // 107 → 100 กับ พิมพ์ 100 ในโหมดไม่รวม VAT → 107 ได้ข้อมูลหน้าตาเดียวกันเป๊ะ (ตัดสินเป็นปกติ — เลขกลมกว่าชนะ)
    expect(missed.every((v) => v % 107 === 0)).toBe(true);
    expect(classifyItem(107, 100)).toBe("normal");
  });

  it("เคสที่เจอในเบราว์เซอร์: 100 → 93.46 · 50 → 46.73", () => {
    expect(classifyItem(100, 93.46)).not.toBe("normal");
    expect(classifyItem(50, 46.73)).not.toBe("normal");
    expect(classifyBill([{ in_vat: 100, ex_vat: 93.46 }, { in_vat: 50, ex_vat: 46.73 }])).not.toBe("normal");
    expect(estimateShortfall([{ in_vat: 100, ex_vat: 93.46, quantity: 1 }, { in_vat: 50, ex_vat: 46.73, quantity: 1 }])).toBe(9.81);
  });

  it("ข้อมูลที่ไม่มีอีกช่อง / เท่ากัน / แก้มือ = unknown (ไม่ตัดสิน)", () => {
    expect(classifyItem(0, 100)).toBe("unknown");
    expect(classifyItem(100, 100)).toBe("unknown");
    expect(classifyItem(100, 80)).toBe("unknown");
  });
});
