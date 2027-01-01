import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { can, ROLES } from "@/lib/shared/roles";
import { PAYROLL_TABS } from "@/lib/shared/tabs";
import { EMPLOYEE_LEAD, PERIOD_LEAD, employeeRowActions, periodRowActions, rateRowActions } from "./rowActions";

const src = (f: string) => readFileSync(`app/(app)/payroll/_components/${f}`, "utf8").replace(/\r\n/g, "\n");

describe("ปุ่มของหน้าเงินเดือน (D244 รอบ 3)", () => {
  it("🚨 ทุกบทบาทที่เข้าหน้าได้ เขียนได้ด้วย — ถ้าวันหนึ่งมีบทบาทดูอย่างเดียว เทสนี้แดง ต้องไล่ซ่อนปุ่มก่อน", () => {
    for (const r of ROLES) if (can(r, "pay.read")) expect(can(r, "pay.write"), r).toBe(true);
  });
  it("ชุดอัตรา: มีสิทธิ์ตั้งค่า = แก้ไข/ลบ · ไม่มี = ไม่มีปุ่ม", () => {
    expect(rateRowActions(true).map((a) => a.key)).toEqual(["edit", "delete"]);
    expect(rateRowActions(false)).toEqual([]);
  });
  it("แท็บตั้งค่าการคำนวณเปิดได้เฉพาะ pay.config (ปุ่มแก้/ลบอัตราอยู่ในนั้น)", () => {
    expect(PAYROLL_TABS.find((t) => t.slug === "config")?.cap).toBe("pay.config");
    expect(src("ConfigTab.tsx")).toContain("rateRowActions(true)");
  });
  it("งวดที่ลงบัญชีแล้ว: ช่องกรอกอ่านอย่างเดียว และไม่มีปุ่ม เอาออก (ตารางจอคอม)", () => {
    const t = src("PeriodTab.tsx");
    expect(t).toContain('<table className="tbl tbl-cards">');
    expect(t).toMatch(/\{!locked && \(\s*<TextBtn\s+disabled=\{pending\}/);
  });
  it("🚨 งวดบนมือถือ (D251): ลงบัญชีแล้ว แก้/เอาออกเป็นปุ่มเทาพร้อมเหตุผล แต่ดูสลิปได้ · ร่าง = กดได้ทุกปุ่ม", () => {
    const blocked = (l: boolean) => periodRowActions(l).filter((a) => a.reason).map((a) => a.key);
    expect(blocked(true)).toEqual(["edit", "remove"]);
    expect(blocked(false)).toEqual([]);
    expect(periodRowActions(true).map((a) => a.key)).toEqual(periodRowActions(false).map((a) => a.key));
    expect(PERIOD_LEAD).toBe("slip");
    // แผ่นรายคนของงวดที่ล็อก = ไม่มีช่องกรอก (ช่องทั้งหมดอยู่หลังเงื่อนไขนี้)
    expect(src("PeriodPhone.tsx")).toContain("{locked ? <Notice>งวดนี้ลงบัญชีแล้ว ดูได้อย่างเดียว</Notice> : (");
  });
  it("พนักงานบนมือถือ: มีแต่แก้ไข — ไม่มีปุ่มลบ (มีประวัติเงินเดือนผูกอยู่)", () => {
    expect(employeeRowActions().map((a) => a.key)).toEqual(["edit"]);
    expect(EMPLOYEE_LEAD).toBe("edit");
  });
  it("ไฟล์หน้าตามือถือแค่วาง — ไม่เรียก action เอง", () => {
    for (const f of ["PeriodPhone.tsx", "EmployeesPhone.tsx", "FilingPhone.tsx", "ReportPhone.tsx", "PhoneBar.tsx"]) expect(src(f), f).not.toMatch(/import \{[^}]*\} from "\.\.\/(read-)?actions"/);
  });
});
