import { describe, expect, it } from "vitest";
import type { BarItem } from "./types";
import {
  bigText, blankForm, bottleSize, COUNT_KEEP_MS, countRpcRows, diffText, dragLevel, entryDiff, entryOf, formValue, nextAfter,
  nextOpen, parseBook, pressForm, pressKey, qtyText, reviewCount, sameEntry, savedText, type CountBook,
} from "./countDraft";

/** golden B35 (D248) — สมุดนับสต็อก: ข้าม ≠ ศูนย์ · เวลาที่นับติดไปด้วย · ลากระดับขวด */
const GIN: BarItem = { itemId: "GIN", name: "จิน", unit: "ml", qty: 1540, costPerUnit: 1, packSize: 700, packLabel: "ขวด (700 ml)" };
const BEER: BarItem = { itemId: "BEER", name: "เบียร์", unit: "ขวด", qty: 12, costPerUnit: 60 };
const LIME: BarItem = { itemId: "LIME", name: "มะนาว", unit: "ลูก", qty: 40, costPerUnit: 3, packSize: 100, packLabel: "ถุง" };
const T = 1_800_000_000_000;

describe("ช่องกรอก", () => {
  it("ของเหลวที่มีขนาดขวด / หน่วยเป็นขวด = ลากระดับได้ · ของชิ้น/ไม่รู้ขนาดขวด = พิมพ์เลข", () => {
    expect([bottleSize(GIN), bottleSize(BEER), bottleSize(LIME)]).toEqual([700, 1, null]);
    expect(bottleSize({ unit: "ml", packSize: null })).toBeNull();
    expect(blankForm(GIN).mode).toBe("bottle");
    expect(blankForm(LIME)).toEqual({ mode: "num", unit: "pack", text: "" });
  });
  it("2 ขวดเต็ม + ขวดเปิดเหลือ 3 ส่วน 10 = 1,610 ml", () => {
    expect(formValue({ mode: "bottle", text: "2", level: 3 }, GIN)).toBe(1610);
    expect(formValue({ mode: "bottle", text: "", level: 4 }, GIN)).toBe(280);
    expect(formValue({ mode: "bottle", text: "3", level: 5 }, BEER)).toBe(3.5);
  });
  it("🚨 ยังไม่ได้กรอก = null ไม่ใช่ 0 · พิมพ์ 0 เอง = 0 (นับแล้วหมด)", () => {
    expect(formValue(blankForm(GIN), GIN)).toBeNull();
    expect(formValue({ mode: "num", unit: "base", text: "." }, GIN)).toBeNull();
    expect(formValue({ mode: "bottle", text: "0", level: 0 }, GIN)).toBe(0);
    expect(entryOf(GIN, blankForm(GIN), T)).toBeNull();
  });
  it("พิมพ์เป็นหน่วยซื้อ/หน่วยฐาน", () => {
    expect(formValue({ mode: "num", unit: "pack", text: "0.45" }, LIME)).toBe(45);
    expect(formValue({ mode: "num", unit: "base", text: "38" }, LIME)).toBe(38);
  });
  it("แป้นตัวเลข: จุดเดียว · ศูนย์นำหน้าหาย · ขวดเต็มเป็นจำนวนเต็ม · ไม่ยาวเกิน", () => {
    const type = (keys: string, whole = false) => [...keys].reduce((t, k) => pressKey(t, k, whole), "");
    expect(type("007")).toBe("7");
    expect(type("1.5.2")).toBe("1.52");
    expect(type(".5")).toBe("0.5");
    expect(type("1.5", true)).toBe("15");
    expect(type("1.23456")).toBe("1.234");
    expect(type("12345678")).toBe("123456");
    expect(pressKey("12", "⌫")).toBe("1");
    expect(pressKey("", "⌫")).toBe("");
  });
});

describe("ผลต่างบนจอ", () => {
  it("ขาด/เกิน/ตรง/ข้าม", () => {
    expect(diffText(GIN, null)).toContain("ข้ามได้");
    expect(diffText(GIN, { v: 1540, sys: 1540 })).toBe("ตรงกับระบบ");
    expect(diffText(GIN, { v: 1400, sys: 1540 })).toBe("ขาด 0.2 ขวด");
    expect(diffText(GIN, { v: 1750, sys: 1540 })).toBe("เกิน 0.3 ขวด");
    expect(qtyText({ unit: "g" }, 1234.5)).toBe("1,234.5 g");
  });
  it("จอแสดง 2 ตำแหน่ง — ต่างน้อยกว่านั้น = ตรง", () => {
    expect(entryDiff({ v: 33.33, sys: 33.3333 })).toBe(0);
    expect(entryDiff({ v: 33.32, sys: 33.3333 })).not.toBe(0);
  });
});

describe("สมุดในเครื่อง", () => {
  const book: CountBook = {
    GIN: entryOf(GIN, { mode: "bottle", text: "2", level: 0 }, T)!,
    LIME: sameEntry(LIME, "2026-12-30T12:00:00.000Z", T + 5_000),
  };
  it("เก็บแล้วอ่านกลับได้เท่าเดิม", () => expect(parseBook(JSON.stringify(book), T + 60_000)).toEqual({ book, expired: 0 }));
  it("เกิน 7 วัน = ต้องนับใหม่ และบอกจำนวน", () => {
    const got = parseBook(JSON.stringify(book), T + COUNT_KEEP_MS + 1_000);
    expect([Object.keys(got.book), got.expired]).toEqual([["LIME"], 1]);
  });
  it("ข้อมูลเสีย = ข้ามบรรทัด ไม่ล้ม", () => {
    for (const bad of [null, "", "{", "[]", "5", '{"A":null,"B":{"v":"1"}}', '{"A":{"v":1,"sys":2}}']) expect(parseBook(bad, T), String(bad)).toEqual({ book: {}, expired: 0 });
  });
  it("🚨 ส่งเฉพาะตัวที่นับ พร้อม 'กี่วินาทีที่แล้ว' · ตัวที่แตะว่าตรงส่งเวลาที่อ่านยอดไปด้วย", () => {
    expect(countRpcRows(book, T + 65_000)).toEqual([
      { item: "GIN", qty: 1400, ago: 65 },
      { item: "LIME", qty: 40, ago: 60, same: true, base: "2026-12-30T12:00:00.000Z" },
    ]);
    expect(countRpcRows(book, T - 99_000).map((r) => r.ago)).toEqual([0, 0]); // นาฬิกาถูกปรับถอยหลัง
  });
  it("ตัวถัดไปที่ยังไม่นับ วนกลับต้น · ครบแล้ว = -1", () => {
    const ids = ["A", "GIN", "B", "LIME"];
    const done = new Set(["GIN", "LIME"]);
    expect(nextOpen(ids, done, 0)).toBe(2);
    expect(nextOpen(ids, done, 2)).toBe(0);
    expect(nextOpen(["GIN", "LIME"], done, 0)).toBe(-1);
    expect(nextOpen([], done, 0)).toBe(-1);
  });
  it("ปุ่ม ถัดไป/ข้าม ไม่วนกลับไปตัวที่ข้ามแล้ว — หมดแล้วไปหน้าตรวจ", () => {
    const ids = ["A", "GIN", "B", "LIME"];
    const done = new Set(["GIN", "LIME"]);
    expect(nextAfter(ids, done, 0)).toBe(2);
    expect(nextAfter(ids, done, 2)).toBe(-1);
    expect(nextAfter(ids, done, -1)).toBe(0);
  });
});

describe("แป้นตัวเลข + ลากระดับขวด", () => {
  const press = (item: BarItem, keys: string) => [...keys].reduce(pressForm, blankForm(item));
  it("ขวด: เลข = ขวดเต็ม · จุดตามด้วยเลข = ส่วนสิบของขวดที่เปิด", () => {
    const f = press(GIN, "2.5");
    expect(f).toMatchObject({ text: "2", level: 5 });
    expect(formValue(f, GIN)).toBe(1750);
    expect(bigText(press(GIN, "2."), GIN)).toBe("2.");
    expect(formValue(press(GIN, ".4"), GIN)).toBe(280);
  });
  it("ลบทีละขั้น: ระดับก่อน แล้วค่อยขวดเต็ม · ลบหมด = ยังไม่ได้นับ (ไม่ใช่ 0)", () => {
    expect(press(GIN, "2.5⌫")).toMatchObject({ text: "2", level: 0 });
    expect(formValue(press(GIN, "2.5⌫⌫"), GIN)).toBeNull();
    expect(formValue(press(GIN, "0"), GIN)).toBe(0);
  });
  it("🚨 กดจุดค้างไว้แล้วไปตัวอื่น = ยังไม่ได้นับ ไม่ใช่นับได้ศูนย์ · 2. = 2 ขวด", () => {
    expect([formValue(press(GIN, "."), GIN), formValue(press(LIME, "."), LIME)]).toEqual([null, null]);
    expect(formValue(press(GIN, "2."), GIN)).toBe(1400);
    expect(formValue(press(LIME, ".5"), LIME)).toBe(50);
  });
  it("ลากระดับทั้งที่ยังไม่พิมพ์ = ใช้ขวดเต็มจากระบบ (1,540 ml = 2 ขวดกับ 0.2) · ยอดติดลบ = เริ่มที่ 0", () => {
    expect(formValue(dragLevel(blankForm(GIN), GIN, 7), GIN)).toBe(1890);
    expect(dragLevel(blankForm(GIN), { ...GIN, qty: -300 }, 3)).toMatchObject({ text: "0", level: 3 });
    expect(dragLevel(press(GIN, "4"), GIN, 99)).toMatchObject({ text: "4", level: 10 });
  });
  it("ตัวเลขใหญ่: ยังไม่กรอก = ยอดในระบบ · ของชิ้นตามหน่วยที่เลือก", () => {
    expect(bigText(blankForm(GIN), GIN)).toBe("2.2");
    expect(bigText(blankForm(LIME), LIME)).toBe("0.4");
    expect(bigText(press(LIME, "12.5"), LIME)).toBe("12.5");
  });
});

describe("หน้าตรวจ + ข้อความหลังบันทึก", () => {
  const items = [GIN, BEER, LIME];
  it("ใช้ผลจากฐานข้อมูล (หักที่ขายระหว่างนับแล้ว) · ต่างมากสุดขึ้นก่อน", () => {
    const r = reviewCount({}, items, [
      { item: "LIME", status: "adjusted", before: 40, after: 38, moved: 0 },
      { item: "GIN", status: "adjusted", before: 1450, after: 610, moved: -90 },
      { item: "BEER", status: "newer", before: 12, after: 12 },
      { item: "GONE", status: "gone" },
    ]);
    expect(r.diffs.map((d) => [d.item.itemId, d.before, d.after, d.moved])).toEqual([["GIN", 1450, 610, -90], ["LIME", 40, 38, 0]]);
    expect([r.newer.map((i) => i.itemId), r.gone, r.same]).toEqual([["BEER"], 1, 0]);
    expect(savedText(r)).toEqual({ text: "บันทึกการนับ 2 ตัว · ปรับยอด 2 · มีคนนับทีหลังแล้ว 1 ตัว (ใช้ยอดของเขา) · ไม่พบวัตถุดิบ 1 ตัว", partial: true });
  });
  it("ถามฐานข้อมูลไม่ได้ = ใช้ยอดที่จอจำไว้", () => {
    const r = reviewCount({ GIN: { v: 700, sys: 1540, at: T }, BEER: { v: 12, sys: 12, at: T } }, items, null);
    expect([r.diffs.length, r.same]).toEqual([1, 1]);
    expect(savedText(r)).toEqual({ text: "บันทึกการนับ 2 ตัว · ปรับยอด 1 · ตรง 1", partial: false });
  });
});
