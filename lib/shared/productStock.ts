/**
 * D227 — "ไม่มีแถวใน stock_product" = ยอด 0 สำหรับจอที่ลิสต์สต็อกสุรา
 *
 * ตั้งแต่ 0133 `recompute_stock_product` ไม่สร้างแถวยอด 0 ให้สินค้าที่ไม่เคยมีประวัติแล้ว
 * (แถวนั้นทำให้ลบสินค้าไม่ได้ · FK) ⇒ จอที่ลิสต์จาก `stock_product` ตรง ๆ จะ**ซ่อน**สินค้าที่ยังไม่เคยบรรจุ
 * ตัวนี้เติมสินค้าในทะเบียนที่ไม่มีแถวสต็อกให้เป็นยอด 0 · ใช้ร่วมกันทั้งแท็บสต็อกฝั่งผลิตและแท็บคลังฝั่งขาย
 *
 * ★ ไม่ใช้กับเมนูขาย (`menuWithStock`) — ที่นั่น "ไม่มีแถว" = ไม่รู้ (`null`) โดยตั้งใจ
 *   ถ้าเป็น 0 ใบเสนอราคาจะล็อก "หมด" สินค้าที่ยังไม่เคยบรรจุ (แผน D227 ตารางไล่ตัวอ่าน)
 */
export function fillMissingStock<S extends { product_id: string }, P extends { product_id: string }>(
  stock: readonly S[],
  products: readonly P[],
  zeroRow: (p: P) => S,
): S[] {
  const have = new Set(stock.map((s) => s.product_id));
  const out = [...stock];
  for (const p of products) {
    if (!have.has(p.product_id)) {
      out.push(zeroRow(p));
      have.add(p.product_id);
    }
  }
  return out.sort((a, b) => (a.product_id < b.product_id ? -1 : a.product_id > b.product_id ? 1 : 0));
}
