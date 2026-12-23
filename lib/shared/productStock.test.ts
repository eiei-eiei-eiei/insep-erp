import { describe, it, expect } from "vitest";
import { fillMissingStock } from "./productStock";

/** D227 — จอสต็อกต้องไม่ซ่อนสินค้าที่ไม่มีแถว stock_product (0133 เลิกสร้างแถว 0) */

type S = { product_id: string; balance: number; last_updated: string | null };
type P = { product_id: string; name: string };
const zero = (p: P): S => ({ product_id: p.product_id, balance: 0, last_updated: null });

describe("fillMissingStock", () => {
  it("สินค้าไม่มีแถวสต็อก → เติมยอด 0 · แถวที่มีอยู่ไม่แตะ · เรียงตามรหัส", () => {
    const stock: S[] = [{ product_id: "SC40", balance: 21, last_updated: "2026-12-22T15:29:00Z" }];
    const products: P[] = [{ product_id: "A01", name: "ก" }, { product_id: "SC40", name: "ข" }];
    expect(fillMissingStock(stock, products, zero)).toEqual([
      { product_id: "A01", balance: 0, last_updated: null },
      { product_id: "SC40", balance: 21, last_updated: "2026-12-22T15:29:00Z" },
    ]);
  });

  it("ทุกสินค้ามีแถวแล้ว → ได้ชุดเดิม (แถวสต็อกที่ไม่มีในทะเบียนก็ไม่ทิ้ง)", () => {
    const stock: S[] = [{ product_id: "B", balance: 1, last_updated: null }, { product_id: "X", balance: 5, last_updated: null }];
    expect(fillMissingStock(stock, [{ product_id: "B", name: "b" }], zero).map((s) => s.product_id)).toEqual(["B", "X"]);
  });

  it("รหัสซ้ำในทะเบียน → เติมครั้งเดียว", () => {
    expect(fillMissingStock([], [{ product_id: "A", name: "a" }, { product_id: "A", name: "a" }], zero)).toHaveLength(1);
  });
});
