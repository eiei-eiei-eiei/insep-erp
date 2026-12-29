import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { can, ROLES } from "@/lib/shared/roles";
import { PAYROLL_TABS } from "@/lib/shared/tabs";
import { rateRowActions } from "./rowActions";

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
  it("งวดที่ลงบัญชีแล้ว: ช่องกรอกอ่านอย่างเดียว และไม่มีปุ่ม เอาออก — จอคอมกับมือถือเป็นตารางเดียวกัน", () => {
    const t = src("PeriodTab.tsx");
    expect(t).toContain('<table className="tbl tbl-cards">');
    expect(t).toMatch(/\{!locked && \(\s*<TextBtn\s+disabled=\{pending\}/);
  });
});
