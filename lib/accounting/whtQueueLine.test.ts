import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { whtQueueHead, WHT_QUEUE_NO_CONTACT, WHT_QUEUE_NO_CONTACT_HINT } from "./whtQueueLine";

describe("whtQueueHead — บรรทัดหัวคิวรอออก 50ทวิ (D198)", () => {
  it("ครบทุกช่อง = ชื่อ + หมวด · ยอด · ภาษี", () => {
    expect(whtQueueHead({ contactName: " ร้านทดสอบ ", category: "ค่าจ้างทำของ" }, "1,000.00", "30.00")).toEqual({
      contact: "ร้านทดสอบ",
      rest: "ค่าจ้างทำของ · ยอดที่จ่าย 1,000.00 · ภาษี 30.00",
      noContact: false,
    });
  });
  it("🪤 ไม่มีคู่ค้า/หมวด → ไม่มี `· ·` และบอกว่าไม่มีคู่ค้า", () => {
    const h = whtQueueHead({ contactName: "", category: null }, "500.00", "15.00");
    expect(h.noContact).toBe(true);
    expect(h.rest).toBe("ยอดที่จ่าย 500.00 · ภาษี 15.00");
    expect(h.rest).not.toMatch(/·\s*·/);
    expect(whtQueueHead({ contactName: "   " }, "1", "1").noContact).toBe(true);
  });
  it("คำเตือนบอกผลกับใบ 50ทวิ + ทางแก้", () => {
    expect(WHT_QUEUE_NO_CONTACT).toBe("ไม่ได้ระบุคู่ค้า");
    expect(WHT_QUEUE_NO_CONTACT_HINT).toMatch(/50ทวิ.*หน้าแก้บิล/);
  });
  it("หน้าคิวใช้ตัวนี้ ไม่ต่อสตริงเอง (อ่านซอร์ส)", () => {
    const src = readFileSync("app/(app)/accounting/_components/TaxDocsTab.tsx", "utf8")
      .split("\n").filter((l) => !l.trim().startsWith("//")).join("\n");
    expect(src).toContain("whtQueueHead(p,");
    expect(src).not.toMatch(/· <b>\{p\.contactName\}<\/b> ·/);
  });
});
