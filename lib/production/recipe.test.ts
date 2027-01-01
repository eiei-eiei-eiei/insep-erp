import { describe, expect, it } from "vitest";
import { isBlank, materialOnHand, recipeFrom, rowsKey, shortText, type FermentRow } from "./recipe";

const row = (o: Partial<FermentRow> = {}): FermentRow => ({ batch: "10/69", ferment_date: "2026-12-29", container_qty: 1, material_ids: "M01, M02, M03", material_amounts: "195, 2, 0.5", ...o });
const known = new Set(["M01", "M02", "M03"]);

describe("สูตรจาก batch ล่าสุด (D251)", () => {
  it("คงลำดับเดิม — ตัวแรกเป็นวัตถุดิบหลัก (ฐานคิดส่า)", () => {
    const r = recipeFrom([row()], known)!;
    expect(r.rows).toEqual([{ material_id: "M01", amount: "195" }, { material_id: "M02", amount: "2" }, { material_id: "M03", amount: "0.5" }]);
    expect(r).toMatchObject({ batch: "10/69", date: "2026-12-29", tanks: 1, gone: 0 });
  });
  it("batch ที่ลงหลายครั้ง = รวมยอดต่อวัตถุดิบ + รวมถัง", () => {
    const r = recipeFrom([row({ material_ids: "M01,M02", material_amounts: "100,0.1" }), row({ material_ids: "M01,M02", material_amounts: "50,0.2", container_qty: 2 })], known)!;
    expect(r.rows).toEqual([{ material_id: "M01", amount: "150" }, { material_id: "M02", amount: "0.3" }]);
    expect(r.tanks).toBe(3);
  });
  it("วัตถุดิบรองที่ลบไปแล้ว = ตัดออก + บอกจำนวน", () => {
    const r = recipeFrom([row()], new Set(["M01", "M03"]))!;
    expect(r.rows.map((x) => x.material_id)).toEqual(["M01", "M03"]);
    expect(r.gone).toBe(1);
  });
  it("🚨 วัตถุดิบหลักถูกลบ = แถวแรกว่างรอเลือก (มีจำนวน ⇒ ปุ่มบันทึกยังปิด) ห้ามเลื่อนตัวที่สองขึ้นมาแทน", () => {
    const r = recipeFrom([row()], new Set(["M02", "M03"]))!;
    expect(r.rows[0]).toEqual({ material_id: "", amount: "195" });
    expect(r.rows[1].material_id).toBe("M02");
  });
  it("ไม่มีข้อมูล / ไม่เหลือวัตถุดิบในทะเบียนเลย = ไม่เติม", () => {
    expect(recipeFrom([], known)).toBeNull();
    expect(recipeFrom([row({ material_ids: null, material_amounts: null })], known)).toBeNull();
    expect(recipeFrom([row()], new Set())).toBeNull();
  });
  it("รู้ว่าฟอร์มยังว่าง / ถูกแก้แล้ว", () => {
    expect(isBlank([{ material_id: "", amount: "" }])).toBe(true);
    expect(isBlank([{ material_id: "", amount: "3" }])).toBe(false);
    expect(rowsKey([{ material_id: "M01", amount: "1" }])).not.toBe(rowsKey([{ material_id: "M01", amount: "2" }]));
  });
});

describe("วัตถุดิบไม่พอ = เตือน", () => {
  const hand = materialOnHand([
    { material_id: "M01", trans_type: "รับ", amount: 100 }, { material_id: "M01", trans_type: "จ่าย", amount: "30.5" }, { material_id: "M01", trans_type: "อื่นๆ", amount: 9.5 },
  ]);
  it("คงเหลือ = รับ − อย่างอื่นทั้งหมด", () => expect(hand).toEqual({ M01: 60 }));
  it("พอ = ไม่เตือน · ไม่พอ = บอกว่าขาดเท่าไร · แถวซ้ำนับรวม", () => {
    expect(shortText([{ material_id: "M01", amount: "60" }], 0, hand, "กก.")).toBeNull();
    expect(shortText([{ material_id: "M01", amount: "75" }], 0, hand, "กก.")).toContain("คงเหลือ 60 กก. ไม่พอ 15 กก.");
    expect(shortText([{ material_id: "M01", amount: "40" }, { material_id: "M01", amount: "40" }], 1, hand)).toContain("ไม่พอ 20");
  });
  it("ไม่เคยรับเข้า = คงเหลือ 0 · อ่านคงเหลือไม่ได้/ยังไม่กรอก = ไม่เดา", () => {
    expect(shortText([{ material_id: "M09", amount: "1" }], 0, hand)).toContain("คงเหลือ 0");
    expect(shortText([{ material_id: "M01", amount: "999" }], 0, null)).toBeNull();
    expect(shortText([{ material_id: "M01", amount: "" }], 0, hand)).toBeNull();
    expect(shortText([{ material_id: "", amount: "9" }], 0, hand)).toBeNull();
  });
});
