import { describe, it, expect } from "vitest";
import { consentFileName, consentTable, CONSENT_HEAD } from "./consentExport";

describe("ส่งออกรายชื่อลูกค้าบาร์ที่ยินยอม → Excel (D219 เฟส 4)", () => {
  it("🚨 เบอร์โทรเป็นข้อความ — เลข 0 ข้างหน้าไม่หาย (CSV เดิมเปิดใน Excel แล้วหาย)", () => {
    const t = consentTable([{ name: "พี่โอ๊ต", phone: "0812345678", visits: "3" }]);
    expect(t[0]).toEqual(CONSENT_HEAD);
    expect(t[1][2]).toBe("0812345678");
    expect(t[1][6]).toBe(3);
  });
  it("ค่าว่าง = ช่องว่าง ไม่ใช่คำว่า null/undefined", () => {
    expect(consentTable([{}])[1]).toEqual(["", "", "", "", "", "", 0]);
  });
  it("ชื่อไฟล์ .xlsx ตามวันที่ไทย ISO", () => {
    expect(consentFileName("2026-12-15")).toBe("ลูกค้าที่ยินยอม-2026-12-15.xlsx");
  });
});
