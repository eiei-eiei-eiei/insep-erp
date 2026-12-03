import { describe, it, expect } from "vitest";
import { payrollElsewhereHint } from "./entityHint";

describe("payrollElsewhereHint — ป้าย 'งวดเดิมอยู่กิจการอื่น' (D192)", () => {
  const cur = { id: "EID02", name: "บริษัทลูก" };
  it("ไม่มีกิจการอื่นที่มีงวด ⇒ ไม่โชว์", () => {
    expect(payrollElsewhereHint(cur, [])).toBeNull();
    // ตัวเองอยู่ในลิสต์ ไม่นับ
    expect(payrollElsewhereHint(cur, [cur])).toBeNull();
  });
  it("งวดอยู่ EID01 ⇒ บอกรหัส + ชื่อ + ย้ำว่าข้อมูลไม่หาย + กติกาแยกต่อกิจการ", () => {
    const t = payrollElsewhereHint(cur, [{ id: "EID01", name: "แพทแอนด์เอม" }])!;
    expect(t).toContain("กิจการ EID02 · บริษัทลูก ยังไม่มีงวดเงินเดือน");
    expect(t).toContain("งวดเดิมของคุณอยู่กิจการ EID01 · แพทแอนด์เอม");
    expect(t).toContain("ข้อมูลไม่ได้หาย");
    expect(t).toContain("กติกาแยกต่อกิจการ");
  });
  it("หลายกิจการ ⇒ ต่อด้วย 'และ'", () => {
    const t = payrollElsewhereHint(cur, [{ id: "EID01", name: "ก" }, { id: "EID03", name: "ข" }])!;
    expect(t).toContain("EID01 · ก และ EID03 · ข");
  });
});
