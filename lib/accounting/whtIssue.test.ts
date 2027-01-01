import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { whtDocOf, whtFormOf, whtFormText, whtIssueInput, whtIssueResult, whtUpdateInput } from "./whtIssue";

const P = { transactionId: "TR-1", contactName: "ขนส่งตัวอย่าง จำกัด", contactId: "C1", category: "ค่าขนส่ง", amount: 850, whtAmount: 8.5, transactionDateISO: "2026-12-29" };
const T = "2026-12-30";

describe("ออก 50ทวิ (D251)", () => {
  it("ค่าตั้งต้น: นิติบุคคล = ภงด.53 · บุคคล = ภงด.3 · วันที่จ่าย = วันของบิล (ไม่มี = วันนี้)", () => {
    expect(whtFormOf(P, T)).toEqual({ docNo: "", pndType: "ภ.ง.ด.53", seq: 5, otherDesc: "ค่าขนส่ง", issueDate: T, paymentDate: "2026-12-29" });
    expect(whtFormOf({ ...P, contactName: "นายช่างตัวอย่าง", transactionDateISO: "" }, T)).toMatchObject({ pndType: "ภ.ง.ด.3", paymentDate: T });
  });
  it("ที่ส่งบันทึก: 1 บิล = 1 ใบ · ยอดมาจากบิล ไม่ใช่จากฟอร์ม", () => {
    const f = { ...whtFormOf(P, T), pndType: "ภ.ง.ด.3", seq: 5, otherDesc: "ค่าบริการ" };
    expect(whtIssueInput(P, f, "6914", "EID01")).toEqual({
      docNo: "6914", txIds: ["TR-1"], contactName: P.contactName, contactId: "C1", whtAmount: 8.5, pndType: "ภ.ง.ด.3", incomeType: "ค่าบริการ",
      incomeSeq: 5, baseAmount: 850, issueDate: T, paymentDate: "2026-12-29", entityId: "EID01",
    });
    expect(whtUpdateInput("EID01", "6914", { ...f, docNo: "6914-1" })).toEqual({ entityId: "EID01", oldDocNo: "6914", newDocNo: "6914-1", issueDate: T, pndType: "ภ.ง.ด.3", incomeSeq: 5, incomeType: "ค่าบริการ" });
  });
  it("ที่พิมพ์ลงฟอร์มตรงกับที่บันทึก", () => {
    const f = whtFormOf(P, T), doc = whtDocOf(P, f, "6914", { entInfo: { name: "เรา" }, payee: { name: "ผู้รับ", address: "ที่อยู่", taxId: "0" } });
    expect(doc).toMatchObject({ docNo: "6914", payeeName: "ผู้รับ", pndType: f.pndType, seq: 5, otherDesc: "ค่าขนส่ง", amount: 850, whtAmount: 8.5, issueDateISO: T });
    expect(doc.dateText).toBeTruthy(); expect(doc.bahtText).toMatch(/บาท/);
  });
  it("บรรทัดสรุปบอกแบบ + ประเภทเงินได้ก่อนกดออก", () => {
    expect(whtFormText(whtFormOf(P, T))).toBe("ภ.ง.ด.53 · 5. ค่าจ้างทำของ/บริการ/ค่าเช่า (ม.3 เตรส)");
    // คำ "ระบุ" พิมพ์ลงใบเฉพาะข้อ 6 — ข้ออื่นห้ามขึ้นให้เข้าใจว่าจะพิมพ์
    expect(whtFormText({ ...whtFormOf(P, T), seq: 6 })).toBe("ภ.ง.ด.53 · 6. อื่นๆ (ค่าขนส่ง)");
    expect(whtFormText({ ...whtFormOf(P, T), seq: 6, otherDesc: " ", docNo: "A-1" })).toBe("ภ.ง.ด.53 · 6. อื่นๆ · เลขที่ A-1");
  });
  it("🚨 ผลหลายใบ: ไม่ได้เลย = แดง · ได้บางใบ / PDF ล้ม = เหลือง (บอกเลขที่ออกไปแล้ว) · ครบ = เขียว", () => {
    expect(whtIssueResult({ total: 2, issued: [], error: "เลขซ้ำ" })).toEqual({ ok: false, text: "เลขซ้ำ" });
    const some = whtIssueResult({ total: 3, issued: ["6914"], error: "เลขซ้ำ" });
    expect(some).toMatchObject({ ok: false, warn: true }); expect(some.text).toMatch(/1 จาก 3 ใบ \(เลขที่ 6914\).*เลขซ้ำ.*รอออก/);
    expect(whtIssueResult({ total: 1, issued: ["6914"], pdfError: "โหลดไม่ได้" })).toMatchObject({ ok: false, warn: true, text: expect.stringMatching(/บันทึก.*6914.*พิมพ์ซ้ำ/) });
    expect(whtIssueResult({ total: 2, issued: ["6914", "6915"] })).toEqual({ ok: true, text: "ออก 50ทวิ 2 ใบแล้ว (เลขที่ 6914, 6915)" });
  });
  it("จอคอมกับมือถือใช้ตัวประกอบเดียวกัน · มือถือโหลดรายการใหม่ก่อนสร้าง PDF (D162)", () => {
    const tab = readFileSync("app/(app)/accounting/_components/TaxDocsTab.tsx", "utf8"), many = readFileSync("app/(app)/accounting/_components/useWhtIssue.ts", "utf8");
    for (const s of [tab, many]) { expect(s).toMatch(/issueWhtAction\(whtIssueInput\(/); expect(s).toMatch(/whtDocOf\(/); }
    expect(many.indexOf("onIssued();")).toBeGreaterThan(many.indexOf("issueWhtAction(whtIssueInput("));
    expect(many.indexOf("await buildFiles(")).toBeGreaterThan(many.indexOf("onIssued();"));
    // เปิดหน้าต่างก่อน await ตัวแรก (กัน popup blocker) · ออกไม่ได้เลย = ปิดหน้าต่างเปล่า
    expect(many.indexOf("window.open(")).toBeLessThan(many.indexOf("await "));
    expect(many).toMatch(/issued\.length === 0\) w\?\.close\(\)/);
  });
});
