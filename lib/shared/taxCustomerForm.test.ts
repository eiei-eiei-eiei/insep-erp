/** D125 — แปลงคู่ค้าที่บันทึกไว้กลับเป็นช่องฟอร์ม (คู่กับ branchToSave ของ S13) */
import { describe, it, expect } from "vitest";
import { branchFormOf, branchModeOnTaxIdChange, branchNoneHint, branchToSave, defaultBranchModeFor, isPersonalTaxId, taxIdToSave, validateNewCustomer } from "./taxCustomer";

describe("branchFormOf", () => {
  it("แปลงค่าที่บันทึกไว้กลับเป็นฟอร์ม", () => {
    expect(branchFormOf("", "")).toEqual({ branchMode: "hq", branchNumber: "", noTaxId: true });
    expect(branchFormOf("สำนักงานใหญ่", "0105512345678")).toMatchObject({ branchMode: "hq", noTaxId: false });
    expect(branchFormOf("00000", "0105512345678")).toMatchObject({ branchMode: "hq" });
    expect(branchFormOf("00002", "0105512345678")).toMatchObject({ branchMode: "branch", branchNumber: "2" });
    expect(branchFormOf("สาขา 13", "0105512345678")).toMatchObject({ branchMode: "branch", branchNumber: "13" });
  });
  it("🪤 สาขาที่ไม่มีตัวเลข → เลขสาขาว่าง แล้วฟอร์มฟ้อง (ไม่เดาว่าเป็นสำนักงานใหญ่)", () => {
    const f = branchFormOf("สาขาบางนา", "0105512345678");
    expect(f).toMatchObject({ branchMode: "branch", branchNumber: "" });
    expect(validateNewCustomer({ name: "ก", taxId: "0105512345678", isExport: false, ...f })).toMatch(/เลขสาขา/);
  });
  it("ไป-กลับตรงกัน: บันทึกแล้วเปิดมาแก้ แล้วบันทึกซ้ำ ได้ค่าเดิม", () => {
    for (const b of ["สำนักงานใหญ่", "00002", "00123", ""]) {
      for (const t of ["0105512345678", "1101900124901"]) {
        const f = branchFormOf(b, t);
        expect(branchToSave(f), `${b}|${t}`).toBe(b);
      }
    }
  });
  it("D223 🐛 มีเลขภาษีแต่สาขาว่าง = ไม่ระบุ (เดิมกลายเป็น สนญ. แล้วกดบันทึกเฉย ๆ ก็ได้ “(สำนักงานใหญ่)” งอกบนเอกสาร)", () => {
    expect(branchFormOf("", "1101900124901")).toEqual({ branchMode: "none", branchNumber: "", noTaxId: false });
    expect(branchFormOf(null, "0105512345678")).toEqual({ branchMode: "none", branchNumber: "", noTaxId: false });
  });
});

describe("D223 ไม่ระบุสาขา (บุคคลธรรมดา)", () => {
  const base = { name: "วรรธนัย", taxId: "1101900124901", branchNumber: "", noTaxId: false, isExport: false };
  it("บันทึกสาขาว่าง แต่เลขภาษียังอยู่ ⇒ เอกสารพิมพ์เลขโดยไม่มีวงเล็บสาขา", () => {
    const f = { ...base, branchMode: "none" as const };
    expect(validateNewCustomer(f)).toBeNull();
    expect(branchToSave(f)).toBe("");
    expect(taxIdToSave(f)).toBe("1101900124901");
  });
  it("ไม่ระบุ + เลขสาขาค้างในช่อง ⇒ ไม่ฟ้อง ไม่บันทึกเลขนั้น", () => {
    const f = { ...base, branchMode: "none" as const, branchNumber: "abc" };
    expect(validateNewCustomer(f)).toBeNull();
    expect(branchToSave(f)).toBe("");
  });
  it("ชนิดเลข: ขึ้นต้น 0 = นิติบุคคล · 1-8 = บุคคลธรรมดา · ยังไม่กรอก = ไม่ใช่บุคคล", () => {
    expect(isPersonalTaxId("0105512345678")).toBe(false);
    expect(isPersonalTaxId("1101900124901")).toBe(true);
    expect(isPersonalTaxId("3")).toBe(true);
    expect(isPersonalTaxId("")).toBe(false);
    expect(defaultBranchModeFor("1101900124901")).toBe("none");
    expect(defaultBranchModeFor("0105512345678")).toBe("hq");
    expect(defaultBranchModeFor("")).toBe("hq");
  });
  it("พิมพ์เลขแล้วช่องสาขาตามชนิดเลข — แต่ไม่ทับสิ่งที่ผู้ใช้เลือกเอง", () => {
    // ฟอร์มเปล่า (สนญ.) พิมพ์ตัวแรกเป็น 1 → ไม่ระบุ · ตัวแรกเป็น 0 → คง สนญ.
    expect(branchModeOnTaxIdChange("", "1", "hq")).toBe("none");
    expect(branchModeOnTaxIdChange("", "0", "hq")).toBe("hq");
    // บุคคลที่จด VAT: ผู้ใช้เลือก สนญ. เอง แล้วพิมพ์ต่อ → ต้องไม่เด้งกลับเป็น ไม่ระบุ
    expect(branchModeOnTaxIdChange("110190", "1101900", "hq")).toBe("hq");
    // ลบจนว่างแล้วพิมพ์เลขนิติบุคคลแทน → กลับเป็น สนญ.
    expect(branchModeOnTaxIdChange("1", "", "none")).toBe("hq");
    // เลือก "สาขาที่" ไว้ = ตั้งใจ ไม่แตะ
    expect(branchModeOnTaxIdChange("", "1", "branch")).toBe("branch");
  });
  it("คำอธิบายใต้ ไม่ระบุ: เลขนิติบุคคล = เตือน · บุคคล/ยังไม่กรอก = อธิบายเฉย ๆ", () => {
    expect(branchNoneHint("0105512345678")).toMatchObject({ tone: "warn", text: expect.stringMatching(/นิติบุคคล/) });
    expect(branchNoneHint("1101900124901")).toMatchObject({ tone: "info", text: expect.stringMatching(/ถ้าจด VAT ให้เลือกสำนักงานใหญ่/) });
    expect(branchNoneHint("")).toMatchObject({ tone: "info" });
  });
});
