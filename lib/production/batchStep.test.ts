import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { batchChunks, isFermenting, nextStep, sideStep, type BatchStage, drawableBatches } from "./batchStep";
import { isReadingDue, isReadingQuiet, lastValue, readingWarn } from "./readingDue";

const b = (stage: BatchStage, o: Partial<{ fermented: boolean; closed: unknown; drawn: unknown }> = {}) => ({ stage, fermented: false, closed: null, drawn: null, ...o });

describe("ขั้นถัดไปของ batch (D251 — จอคอมกับมือถือใช้ตัวเดียวกัน)", () => {
  it("ปุ่มหลักตามขั้น · ดูอย่างเดียว = พาไปดู ไม่ใช่บันทึก", () => {
    expect(nextStep(b("ลงหมัก"), true)).toEqual({ label: "บันทึกค่าติดตามหมัก", tab: "ติดตามหมัก" });
    expect(nextStep(b("กำลังกลั่น"), true).tab).toBe("กลั่น");
    expect(nextStep(b("รินน้ำสุราแล้ว"), true).label).toBe("ไปบรรจุ/จ่าย");
    expect(nextStep(b("ลงหมัก"), false).label).toBe("ดูแท็บ ติดตามหมัก");
  });
  it("ปุ่มรอง: สุราแช่ไปริน · สุรากลั่นไปกลั่น · กำลังกลั่นดูค่าหมัก · จบแล้ว/เพิ่งลงหมัก = ไม่มี", () => {
    expect(sideStep(b("ติดตามหมัก", { fermented: true }), true)?.label).toBe("ไปรินน้ำสุรา");
    expect(sideStep(b("ติดตามหมัก"), true)?.label).toBe("ไปกลั่น");
    expect(sideStep(b("กำลังกลั่น"), true)?.label).toBe("ค่าหมัก");
    expect(sideStep(b("ติดตามหมัก"), false)?.label).toBe("ดูแท็บ กลั่น");
    expect(sideStep(b("ลงหมัก"), true)).toBeNull();
    expect(sideStep(b("ปิด batch แล้ว", { closed: {} }), true)).toBeNull();
    expect(sideStep(b("รินน้ำสุราแล้ว", { drawn: {} }), true)).toBeNull();
  });
});

describe("อ่านของหลาย batch เป็นก้อน", () => {
  it("แบ่งแล้วครบทุกตัว ไม่ซ้ำ ไม่หล่น · ว่าง = ไม่ยิงเลย", () => {
    const names = Array.from({ length: 250 }, (_, i) => `${i + 1}/69`);
    const parts = batchChunks(names, 100);
    expect(parts.map((p) => p.length)).toEqual([100, 100, 50]);
    expect(parts.flat()).toEqual(names);
    expect(batchChunks([])).toEqual([]);
  });
  it("🚨 กระดานไม่ส่งรายชื่อทั้งก้อนเข้า .in() เดียว และทุกตัวอ่านผ่านตัวอ่านครบทุกแถว", () => {
    const src = readFileSync("app/(app)/production/data.ts", "utf8").replace(/\r\n/g, "\n");
    const fn = src.slice(src.indexOf("export async function getBatchBoard("), src.indexOf("export async function getHistoryBatches("));
    expect(fn).not.toMatch(/\.in\("batch", (batches|only)\)/);
    expect((fn.match(/readByBatch\(/g) ?? []).length).toBe(5);
    expect((fn.match(/\.in\("batch", names\)[^\n]*\.range\(f, t\)/g) ?? []).length).toBe(5);
  });
});

describe("จดค่าวันนี้ครบหรือยัง", () => {
  it("ยังหมักอยู่ = ลงหมัก/ติดตามหมัก เท่านั้น", () => {
    const all: BatchStage[] = ["ลงหมัก", "ติดตามหมัก", "กำลังกลั่น", "ปิด batch แล้ว", "รินน้ำสุราแล้ว"];
    expect(all.filter(isFermenting)).toEqual(["ลงหมัก", "ติดตามหมัก"]);
  });
  it("ยังหมัก + วันนี้ไม่มีค่า = ต้องจด · จดแล้ว/เริ่มกลั่นแล้ว = ไม่ต้อง", () => {
    const at = (o: Partial<Parameters<typeof isReadingDue>[0]>) => ({ fermenting: true, fermentDate: "2026-12-20", readDates: [], ...o });
    expect(isReadingDue(at({}), "2026-12-30")).toBe(true);
    expect(isReadingDue(at({ readDates: ["2026-12-29"] }), "2026-12-30")).toBe(true);
    expect(isReadingDue(at({ readDates: ["2026-12-30", "2026-12-29"] }), "2026-12-30")).toBe(false);
    expect(isReadingDue(at({ fermenting: false }), "2026-12-30")).toBe(false);
  });
  it("เงียบเกิน 60 วัน = เลิกทวง · นับจากความเคลื่อนไหวล่าสุด ไม่ใช่วันลงหมักอย่างเดียว", () => {
    const today = "2026-12-30"; // 60 วันก่อน = 2026-10-31
    const both = (fermentDate: string, readDates: string[] = [], fermenting = true) => [isReadingDue({ fermenting, fermentDate, readDates }, today), isReadingQuiet({ fermenting, fermentDate, readDates }, today)];
    expect(both("2026-10-31")).toEqual([true, false]);
    expect(both("2026-10-30")).toEqual([false, true]);
    // หมักนานแต่ยังจดอยู่ = ยังทวง · จดครั้งสุดท้ายนานแล้ว = เลิก (ลำดับวันที่ส่งมาไม่เรียงก็ได้)
    expect(both("2026-06-01", ["2026-12-01", "2026-07-01"])).toEqual([true, false]);
    expect(both("2026-06-01", ["2026-07-01"])).toEqual([false, true]);
    // ไม่รู้วันที่ = ยังทวง (ข้อมูลขาดห้ามทำให้หาย) · เริ่มกลั่นแล้ว = ไม่ใช่ทั้งสองอย่าง
    expect(both("")).toEqual([true, false]);
    expect(both("2026-01-01", [], false)).toEqual([false, false]);
  });
  it("เตือนค่าที่กระโดดจากครั้งก่อน — เฉพาะเมื่อมีค่าก่อนหน้า", () => {
    expect(readingWarn("brix", "80", 8.4)).toMatch(/8\.4/);
    expect(readingWarn("brix", "7.9", 8.4)).toBeNull();
    expect(readingWarn("ph", "5.7", 4.2)).not.toBeNull();
    expect(readingWarn("temp", "", 28)).toBeNull();
    expect(readingWarn("temp", "90", null)).toBeNull();
  });
  it("ค่าล่าสุดของช่องที่เว้นไว้ = ย้อนไปครั้งที่มีค่า", () => {
    const rows = [{ brix: 20, ph: 4.6, temp: 28 }, { brix: 18, ph: null, temp: null }];
    expect(lastValue(rows, "brix")).toBe(18);
    expect(lastValue(rows, "ph")).toBe(4.6);
    expect(lastValue([], "ph")).toBeNull();
  });
});

describe("ครั้งที่หมักที่รินได้ (D251)", () => {
  const P = [{ batch: "6/69", productName: "สุราขาว", fermented: false }, { batch: "8/69", productName: "ไวน์ก", fermented: true }, { batch: "9/69", productName: "ไวน์ข", fermented: true }];
  it("สุรากลั่นไม่อยู่ในรายการ แม้ยังไม่เลือกสุรา · เลือกสุราแล้วเหลือเฉพาะของสุรานั้น", () => {
    expect(drawableBatches(P, "").map((b) => b.batch)).toEqual(["8/69", "9/69"]);
    expect(drawableBatches(P, "ไวน์ข").map((b) => b.batch)).toEqual(["9/69"]);
    expect(drawableBatches(P, "สุราขาว")).toEqual([]);
  });
});

describe("แท็บริน/รายงานสรรพสามิตบนจอคอมใช้กติกาเดียวกับมือถือ (D251)", () => {
  const src = (f: string) => readFileSync(`app/(app)/production/_components/${f}`, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/[^\n]*/g, "$1");
  it("รายชื่อครั้งที่หมัก + ตัวที่เลือก + ที่ส่งบันทึก มาจากสมองก้อนเดียว (สุรากลั่นเข้ามาไม่ได้)", () => {
    const tab = src("DrawTab.tsx"), phone = src("DrawPhone.tsx");
    expect(tab).toMatch(/batchOptions = drawableBatches\(pending, product\)/);
    expect(tab).toMatch(/picked = batchOptions\.find\(/);
    expect(tab).toMatch(/productName: product,/);
    expect(tab).toMatch(/label: "ครั้งที่หมัก", ok: !!picked/);
    expect(phone, "มือถือไม่กรองซ้ำเอง").not.toMatch(/drawableBatches|pending\.filter/);
  });
  it("อ่านทะเบียนไม่ได้ = แถบแดง + ลองใหม่ ทั้งสองจอ ไม่ใช่ค้างโครงร่าง", () => {
    expect(src("ExciseTab.tsx")).toMatch(/if \(!loaded\) return optErr \? <LoadError err onRetry=\{retryOptions\}/);
    expect(src("ExcisePhone.tsx")).toMatch(/if \(!f\.loaded\) return f\.optErr \? <LoadError err onRetry=\{f\.retryOptions\}/);
  });
});
