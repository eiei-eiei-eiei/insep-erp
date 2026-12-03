import { describe, it, expect } from "vitest";
import { ALL_ENTITIES, accountingDefaultEntity, accountingEntryEntity, accountingScopeNote } from "./entityDefault";
import { forwardEntityError } from "./forwardCats";

const E = [{ entity_id: "EID01" }, { entity_id: "EID02" }, { entity_id: "EID03" }];

describe("D193 · ตัวเลือกกิจการของบัญชี ตั้งต้นตามแถบบน (Q3)", () => {
  it("แถบบนเลือก EID02 ⇒ หน้าบัญชีเริ่มที่ EID02 (เดิม = กิจการแรกเสมอ)", () => {
    expect(accountingDefaultEntity(E, "EID02")).toBe("EID02");
  });
  it("ไม่รู้แถบบน / แถบบนเป็นกิจการที่ไม่อยู่ในลิสต์ ⇒ กิจการแรก (พฤติกรรมเดิม)", () => {
    expect(accountingDefaultEntity(E, null)).toBe("EID01");
    expect(accountingDefaultEntity(E, "EID99")).toBe("EID01");
    expect(accountingDefaultEntity([], "EID02")).toBe("");
  });
  it("เลือก 'ทุกกิจการ' ⇒ ฟอร์มบันทึกตั้งต้นที่กิจการบนแถบบน · เลือกกิจการเดียว ⇒ กิจการนั้น", () => {
    expect(accountingEntryEntity(ALL_ENTITIES, E, "EID03")).toBe("EID03");
    expect(accountingEntryEntity(ALL_ENTITIES, E, null)).toBe("EID01");
    expect(accountingEntryEntity("EID02", E, "EID03")).toBe("EID02");
  });
  it("ข้อความบนจอขึ้นเฉพาะเมื่อตัวเลือก ≠ แถบบน", () => {
    const top = { entityId: "EID01", name: "โรงหนึ่ง" };
    expect(accountingScopeNote("EID01", top)).toBeNull();
    expect(accountingScopeNote("EID01", null)).toBeNull();
    expect(accountingScopeNote("EID02", top)).toContain("กิจการ EID02");
    expect(accountingScopeNote("EID02", top)).toContain("EID01 — โรงหนึ่ง");
    expect(accountingScopeNote(ALL_ENTITIES, top)).toContain("ทุกกิจการ");
  });
});

describe("D193 · บิลหมวดรับวัตถุดิบต้องเป็นกิจการบนแถบบน", () => {
  it("ไม่ใช่หมวดรับวัตถุดิบ / กิจการตรง / ไม่รู้แถบบน ⇒ ไม่ขวาง", () => {
    expect(forwardEntityError(false, "EID02", "EID01")).toBeNull();
    expect(forwardEntityError(true, "EID01", "EID01")).toBeNull();
    expect(forwardEntityError(true, "EID02", null)).toBeNull();
  });
  it("หมวดรับวัตถุดิบ + บิลคนละกิจการกับแถบบน ⇒ ขวางพร้อมบอกวิธีแก้", () => {
    const m = forwardEntityError(true, "EID02", "EID01")!;
    expect(m).toContain("สลับแถบบนเป็น EID02");
    expect(m).toContain("(EID01)");
  });
});
