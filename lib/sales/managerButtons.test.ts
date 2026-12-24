import { describe, it, expect } from "vitest";
import fs from "node:fs";
import { managerButtonState, managerOnlyText, MANAGER_ONLY_TAIL } from "./managerButtons";

describe("D235 · ปุ่มระดับหัวหน้าฝ่ายขาย — เทาพร้อมเหตุผลแทนซ่อน", () => {
  it("สถานะปุ่ม: ไม่เกี่ยว = ซ่อน · หัวหน้า = กดได้ · พนักงานขาย = เทา · ผู้ดูอย่างเดียว = ซ่อน", () => {
    expect(managerButtonState({ canConfig: true, canWrite: true, relevant: false })).toBe("hidden");
    expect(managerButtonState({ canConfig: false, canWrite: true, relevant: false })).toBe("hidden");
    expect(managerButtonState({ canConfig: true, canWrite: true, relevant: true })).toBe("enabled");
    expect(managerButtonState({ canConfig: false, canWrite: true, relevant: true })).toBe("grey");
    expect(managerButtonState({ canConfig: false, canWrite: false, relevant: true })).toBe("hidden");
  });

  it("ประโยคเหตุผล: 1 ปุ่ม = ประโยคเดิมของ D144 · หลายปุ่มเรียงตามแถว · ไม่มี = null", () => {
    expect(managerOnlyText(["payments"])).toBe("แก้/ยกเลิกการรับเงินได้เฉพาะหัวหน้าฝ่ายขายขึ้นไป");
    expect(managerOnlyText(["cancel"])).toBe("ยกเลิกออเดอร์ได้เฉพาะหัวหน้าฝ่ายขายขึ้นไป");
    expect(managerOnlyText(["cancel", "creditNote", "payments"])).toBe(`ออกใบลดหนี้ · แก้/ยกเลิกการรับเงิน · ยกเลิกออเดอร์ ${MANAGER_ONLY_TAIL}`);
    expect(managerOnlyText(["revive"])).toBe("ฟื้นออเดอร์ได้เฉพาะหัวหน้าฝ่ายขายขึ้นไป");
    expect(managerOnlyText([])).toBeNull();
  });

  it("จอใช้ตัวกลาง: ปุ่มหัวหน้าในแถวออเดอร์/กล่องใบลดหนี้/แผนงวด ตัดสินด้วย managerButtonState + เหตุผลบนจอ (ไม่ใช่ title= อย่างเดียว · ไม่ซ่อนด้วย canCancel ตรง ๆ)", () => {
    const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\{\/\*[\s\S]*?\*\/\}/g, "").replace(/^\s*\/\/.*$/gm, "");
    const tab = strip(fs.readFileSync("app/(app)/sales/_components/OrdersTab.tsx", "utf8"));
    // เดิม: {canCancel && o.status === "ยกเลิก" && (…ฟื้น…)} · {canCancel && o.status !== "ยกเลิก" && (…ยกเลิก…)} — ซ่อนจากพนักงานขาย
    expect(tab).not.toMatch(/\{canCancel && (o\.status|boot\.isVat|\()/);
    for (const b of ["voidDeposit", "creditNote", "payments", "revive", "cancel"]) expect(tab, b).toMatch(new RegExp(`mgr\\("${b}"`));
    expect(tab).toMatch(/managerOnlyText\(/);
    expect(tab).not.toMatch(/title=\{canCancel \?/);
    const cn = strip(fs.readFileSync("app/(app)/sales/_components/CreditNoteListDialog.tsx", "utf8"));
    expect(cn).toMatch(/managerOnlyText\(\["revive"\]\)/);
    const plan = strip(fs.readFileSync("app/(app)/sales/_components/PlanPanel.tsx", "utf8"));
    expect(plan).toMatch(/managerButtonState\(/);
    expect(plan).toMatch(/managerOnlyText\(\["voidInstallmentInvoice"\]\)/);
  });
});
