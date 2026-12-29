import { describe, expect, it } from "vitest";
import { cleanPlace, groupByPlace, NO_PLACE, PLACE_MAX, placeOptions, placesInUse } from "./places";

/** golden B37 (D248) — จุดเก็บวัตถุดิบ */
const it_ = (itemId: string, place?: string | null) => ({ itemId, place });

describe("จุดเก็บ", () => {
  it("ตัดช่องว่าง · ว่าง = ยังไม่ตั้ง · ยาวไม่เกินที่ฐานข้อมูลรับ", () => {
    expect([cleanPlace("  ตู้เย็น   เล็ก "), cleanPlace("  "), cleanPlace(null)]).toEqual(["ตู้เย็น เล็ก", null, null]);
    expect(cleanPlace("ก".repeat(39) + " ข้อความยาว")).toBe("ก".repeat(39));
    expect(cleanPlace("ก".repeat(90))!.length).toBe(PLACE_MAX);
  });
  it("เรียงตามลำดับเดินนับ แล้วชื่อที่ตั้งเอง · ยังไม่ตั้งท้ายสุด · ลำดับในกลุ่มคงเดิม", () => {
    const g = groupByPlace([it_("1", null), it_("2", "ห้องเก็บ"), it_("3", "โกดังหลัง"), it_("4", "ชั้นเหล้า"), it_("5"), it_("6", "ชั้นเหล้า")]);
    expect(g.map((x) => [x.label, x.items.map((i) => i.itemId).join("")])).toEqual([["ชั้นเหล้า", "46"], ["ห้องเก็บ", "2"], ["โกดังหลัง", "3"], [NO_PLACE, "15"]]);
  });
  it("รายชื่อให้เลือก = ที่ใช้อยู่ + ชื่อเริ่มต้น ไม่ซ้ำ", () => {
    const items = [it_("1", "ตู้เย็น"), it_("2", "โกดังหลัง"), it_("3")];
    expect(placesInUse(items)).toEqual(["ตู้เย็น", "โกดังหลัง"]);
    expect(placeOptions(items)).toEqual(["ชั้นเหล้า", "หน้าบาร์", "ตู้เย็น", "ห้องเก็บ", "โกดังหลัง"]);
  });
});
