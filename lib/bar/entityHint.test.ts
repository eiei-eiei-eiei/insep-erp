import { describe, it, expect } from "vitest";
import { barElsewhereHint } from "./entityHint";

describe("D191 · ป้ายบาร์อยู่กิจการอื่น", () => {
  const cur = { id: "EID01", name: "โรงกลั่น" };
  it("ไม่มีกิจการอื่นที่มีบาร์ = ไม่โชว์", () => {
    expect(barElsewhereHint(cur, [])).toBeNull();
    // ตัวเองอยู่ในลิสต์ (ไม่ควรเกิด แต่กันไว้) = ไม่นับ
    expect(barElsewhereHint(cur, [cur])).toBeNull();
  });
  it("บอกว่าบาร์อยู่กิจการไหน + ข้อมูลไม่ได้หาย", () => {
    const t = barElsewhereHint(cur, [{ id: "EID02", name: "บาร์" }])!;
    expect(t).toContain("กิจการ EID01 · โรงกลั่น ยังไม่มีข้อมูลบาร์");
    expect(t).toContain("อยู่กิจการ EID02 · บาร์");
    expect(t).toContain("ข้อมูลไม่ได้หาย");
  });
  it("หลายกิจการ — ระบุครบทุกตัว", () => {
    const t = barElsewhereHint(cur, [{ id: "EID02", name: "ก" }, { id: "EID03", name: "ข" }])!;
    expect(t).toContain("EID02 · ก และ EID03 · ข");
  });
});
