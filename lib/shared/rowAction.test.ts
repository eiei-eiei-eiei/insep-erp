import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { menuNotes, quickActions, swipeKeys, type RowAction } from "./rowAction";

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
  it("🚨 การ์ด: ปัด = เผยปุ่มเท่านั้น (อ่านซอร์ส) — ตอนปล่อยนิ้วต้องไม่เรียกคำสั่งของแถว", () => {
    const src = readFileSync("lib/shared/listCard.tsx", "utf8").replace(/\r\n/g, "\n");
    const up = src.slice(src.indexOf("function onUp()"), src.indexOf("function onClickCapture"));
    expect(up).toContain("settle(");
    expect(up).not.toMatch(/fire\(|onClick|onOpen/);
    // ⋮ โชว์ครบทุกปุ่ม รวมปุ่มเทา + เหตุผล
    expect(src).toMatch(/disabled=\{a\.disabled \|\| Boolean\(a\.reason\)\}/);
    expect(src).toMatch(/notes\[i\] && <p/);
  });
});
