import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { shipLines, shipWarnings, stockAfterMove, stockUnknownText, stockShortText } from "./shipCheck";

const menu = [
  { name: "เหล้าทดสอบ 700", itemCode: "P-1", multiplier: 1 },
  { name: " เหล้าทดสอบ 700 (ลัง 12) ", itemCode: "P-1", multiplier: 12 },
  { name: "ค่าขนส่ง", itemCode: "", multiplier: 1 },
  { name: "แก้วทดสอบ", itemCode: "G-1", multiplier: 1 },
];
const stock = [{ itemCode: "P-1", itemName: "เหล้าทดสอบ", unit: "ขวด", currentStock: 20 }, { itemCode: "G-1", itemName: "แก้ว", unit: "ใบ", currentStock: 3 }];

describe("D251 เทียบของในใบกับสต็อกก่อนส่ง", () => {
  it("ขวด + ลังของสินค้าเดียวกันรวมกันก่อนเทียบ (ตัดจริงทั้งใบ) · trim ชื่อแบบเดียวกับ DB", () => {
    const l = shipLines([{ name: "เหล้าทดสอบ 700", qty: 9 }, { name: "เหล้าทดสอบ 700 (ลัง 12)", qty: 1 }], menu, stock);
    expect(l.map((x) => x.stock)).toEqual([{ before: 20, after: -1, unit: "ขวด" }, { before: 20, after: -1, unit: "ขวด" }]);
    expect(l.every((x) => x.short)).toBe(true);
    expect(shipLines([{ name: "เหล้าทดสอบ 700", qty: 8 }, { name: "เหล้าทดสอบ 700 (ลัง 12)", qty: 1 }], menu, stock).some((x) => x.short)).toBe(false); // พอดีหมด = ไม่เตือน
  });
  it("ไม่รู้ยอด ≠ ไม่พอ: ไม่ผูกสินค้า · นอกระบบ · ไม่มีแถวสต็อก", () => {
    const l = shipLines([{ name: "ค่าขนส่ง", qty: 1 }, { name: "งานสั่งทำ", qty: 5 }, { name: "เหล้าทดสอบ 700", qty: 1 }], menu, []);
    expect(l.map((x) => [x.stock, x.short])).toEqual([[null, false], [null, false], [null, false]]);
  });
  it("คำเตือน: ยังไม่ติ๊กครบ · ของไม่พอ · ครบแล้วไม่เตือน", () => {
    const ok = shipLines([{ name: "แก้วทดสอบ", qty: 3 }], menu, stock), bad = shipLines([{ name: "แก้วทดสอบ", qty: 4 }, { name: "ค่าขนส่ง", qty: 1 }], menu, stock);
    expect(shipWarnings(ok, [0])).toEqual([]);
    expect(shipWarnings(ok, [])).toEqual(["ยังไม่ได้ติ๊กว่าหยิบแล้ว 1 จาก 1 รายการ"]);
    expect(shipWarnings(bad, [0, 0, 9])).toEqual(["ยังไม่ได้ติ๊กว่าหยิบแล้ว 1 จาก 2 รายการ", "ของในคลังไม่พอ 1 รายการ — ส่งได้ แต่ยอดคลังจะติดลบ"]);
    expect(shipWarnings(bad, [0, 1])).toHaveLength(1);
  });
  it("กติกาจับคู่ตรงกับ fn_confirm_fulfillment ตัวล่าสุด", () => {
    const dir = "supabase/migrations", last = (fn: string) => readFileSync(`${dir}/${readdirSync(dir).filter((f) => f.endsWith(".sql")).sort().reverse().find((f) => readFileSync(`${dir}/${f}`, "utf8").includes(`create or replace function ${fn}(`))}`, "utf8");
    const s = last("fn_confirm_fulfillment");
    expect(s).toContain("trim(sm.menu_name) = trim(soi.item_name)");
    expect(s).toContain("v_real := it.qty * it.multiplier;");
    expect(s).toContain("if it.product_id is null or trim(it.product_id) = '' then continue; end if;");
    const m = last("fn_manual_stock_move");
    expect(m).toContain("v_after := coalesce(v_before,0) + abs(v_qty)");
    expect(m).toContain("v_after := coalesce(v_before,0) - abs(v_qty)");
    expect(m).toContain("v_after := coalesce(v_before,0) + v_qty");
  });
  it("ยังเทียบไม่ได้ต้องบอก · เทียบแล้วเงียบ", () => {
    expect(stockUnknownText({ err: true, loaded: true })).toMatch(/อ่านยอดในคลังไม่ได้/);
    expect(stockUnknownText({ err: false, loaded: false })).toMatch(/กำลังเช็ค/);
    expect(stockUnknownText({ err: false, loaded: true })).toBeNull();
  });
  it("ใบเสนอราคา: เกินของในคลัง = บอก · ไม่ผูกสต็อก/นอกระบบ/พอดี = เงียบ", () => {
    const menu = [{ name: "ขวด", stockQty: 3 }, { name: "หมด", stockQty: 0 }, { name: "บริการ", stockQty: null }];
    const say = (name: string, qty: number) => stockShortText(menu, { name, qty });
    expect([say("ขวด", 4), say("ขวด", 3), say("หมด", 1), say("บริการ", 99), say("สั่งทำ", 9)]).toEqual(["ในคลังเหลือ 3", undefined, "ในคลังเหลือ 0", undefined, undefined]);
  });
  it("ใบเสนอราคา: จอคอมกับมือถือใช้กติกาเดียวกัน — ของหมดใส่ได้พร้อมเตือน · แก้ราคาได้", () => {
    const src = (f: string) => readFileSync(`app/(app)/sales/_components/${f}.tsx`, "utf8").replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "");
    for (const f of ["QuotationTab", "QuotationPhone"]) expect(src(f), f).toContain("stockShortText(boot.menu, it)");
    expect(src("useQuotation")).not.toMatch(/stockQty/);
    expect(src("QuotationTab")).not.toMatch(/disabled=\{m\.stockQty/);
    expect(src("QuotationTab")).toMatch(/<LinePrice /);
  });
  it("ยอดหลังปรับมือ", () => {
    expect([stockAfterMove(10, "IN", 5), stockAfterMove(10, "OUT", 12), stockAfterMove(10, "ADJUST", -3), stockAfterMove(10, "ADJUST", 3), stockAfterMove(0.1, "IN", 0.2)]).toEqual([15, -2, 7, 13, 0.3]);
  });
});
