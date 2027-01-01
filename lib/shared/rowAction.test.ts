import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { menuNotes, quickActions, swipeKeys, type RowAction } from "./rowAction";
import { CUSTOMER_LEAD, LAB_LEAD, MENU_LEAD, SALE_LEAD, STOCK_LEAD } from "@/lib/bar/rowActions";

const A: RowAction[] = [
  { key: "edit", label: "แก้ไข", reason: "ล็อก" },
  { key: "meta", label: "แก้หมวด" },
  { key: "void", label: "ยกเลิก", tone: "danger", reason: "ล็อก" },
];

describe("ปุ่มของการ์ด (D244)", () => {
  it("หลังการปัดมีเฉพาะปุ่มที่กดได้ · จำกัดจำนวน", () => {
    expect(quickActions(A, 3).map((a) => a.key)).toEqual(["meta"]);
    expect(quickActions([...A, { key: "x", label: "x" }], 1)).toHaveLength(1);
  });
  it("เลือกปุ่มหลังการปัดเอง: เรียงตาม keys · ปุ่มเทา/ไม่มีในลิสต์ ไม่ขึ้น", () => {
    const L: RowAction[] = [{ key: "a", label: "a" }, { key: "b", label: "b" }, { key: "c", label: "c", reason: "ล็อก" }];
    expect(quickActions(L, 3, ["b", "c", "zz", "a"]).map((a) => a.key)).toEqual(["b", "a"]);
    expect(quickActions(L, 3, [])).toEqual([]);
  });
  it("swipeKeys: ปุ่มอันตรายอยู่ท้ายเสมอเมื่อกดได้ ไม่ถูกเบียดหลุด · กดไม่ได้ = ไม่ขึ้น", () => {
    const L = (reason: string | null): RowAction[] => [..."abc"].map((key) => ({ key, label: key })).concat([{ key: "void", label: "v", reason } as never]);
    expect(swipeKeys(L(null), ["c", "b", "a"], "void")).toEqual(["c", "b", "void"]);
    expect(swipeKeys(L("ล็อก"), ["c", "b", "a"], "void")).toEqual(["c", "b", "a"]);
  });
  it("เหตุผลซ้ำกันบอกครั้งเดียว ใต้ปุ่มสุดท้ายที่ใช้เหตุผลนั้น", () => {
    expect(menuNotes(A)).toEqual([null, null, "ล็อก"]);
    expect(menuNotes([{ key: "a", label: "a", reason: "1" }, { key: "b", label: "b", reason: "2" }])).toEqual(["1", "2"]);
  });
  it("🚨 การ์ด: ปัดซ้าย = เผยปุ่มเท่านั้น · ปัดขวาเปิดได้เฉพาะงาน `lead` (อ่านซอร์ส)", () => {
    const src = readFileSync("lib/shared/listCard.tsx", "utf8").replace(/\r\n/g, "\n");
    const up = src.slice(src.indexOf("function onUp("), src.indexOf("function onClickCapture"));
    expect(up).toContain("settle(");
    // คำสั่งเดียวที่ปล่อยนิ้วแล้วเรียกได้ = lead และต้องผ่าน swipeLead (นิ้วหลุดกลางทางไม่นับ)
    expect(up).toMatch(/if \(first && e\.type === "pointerup" && g\.now > 0 && swipeLead\(/);
    expect(up.match(/onClick/g)).toHaveLength(1);
    expect(up).toContain("first.onClick()");
    expect(up).not.toMatch(/fire\(|onOpen/);
    // ⋮ โชว์ครบทุกปุ่ม รวมปุ่มเทา + เหตุผล
    expect(src).toMatch(/disabled=\{a\.disabled \|\| Boolean\(a\.reason\)\}/);
    expect(src).toMatch(/notes\[i\] && <p/);
  });
  it("🚨 งานที่ปัดขวาแล้วเปิดเลย ต้องแค่เปิดฟอร์ม/เอกสาร (D248) — เพิ่มงานใหม่ต้องมาเติมที่นี่พร้อมเหตุผล", () => {
    const OPENS_ONLY = [
      "{SALE_LEAD}", // หน้าต่างพิมพ์ซ้ำ
      "{canWrite ? STOCK_LEAD : undefined}", // ฟอร์มรับของเข้า
      "{canWrite ? MENU_LEAD : undefined}", // ฟอร์มแก้เมนู (D249)
      "{boot.canWrite ? CUSTOMER_LEAD : undefined}", // ฟอร์มแก้ลูกค้า (D249)
      "{boot.canWrite ? LAB_LEAD : undefined}", // ฟอร์มลองรอบใหม่ — ตัดสต็อกตอนกดบันทึกในฟอร์ม (D249)
      "{PERIOD_LEAD}", // สลิปของคนนั้น (D251)
      "{EMPLOYEE_LEAD}", // ฟอร์มแก้พนักงาน (D251)
      "{ORDER_LEAD}", // แผ่นเอกสารของออเดอร์ (D251)
      "{BILL_LEAD}", // หน้าบันทึกที่เติมจากบิลเดิม ยังไม่บันทึก (บัญชี · D251)
    ];
    const files = (readdirSync("app", { recursive: true }) as string[]).filter((f) => f.endsWith(".tsx"));
    const used = files.flatMap((f) => readFileSync(`app/${f}`, "utf8").match(/(?<=\slead=)(\{[^}]*\}|"[^"]*")/g) ?? []);
    expect([...new Set(used)].sort()).toEqual([...OPENS_ONLY].sort());
    expect([SALE_LEAD, STOCK_LEAD, MENU_LEAD, CUSTOMER_LEAD, LAB_LEAD]).toEqual(["reprint", "receive", "edit", "edit", "retry"]);
  });
});
